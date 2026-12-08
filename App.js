import React, { useState, useEffect, useCallback } from "react";
import {
  View,
  Text,
  TextInput,
  ScrollView,
  TouchableOpacity,
  Modal,
  Alert,
  StyleSheet,
  useColorScheme,
} from "react-native";
import { StatusBar } from "expo-status-bar";
import { SafeAreaProvider, SafeAreaView } from "react-native-safe-area-context";
import * as SQLite from "expo-sqlite";
import * as FileSystem from "expo-file-system";
import * as Sharing from "expo-sharing";

const db = SQLite.openDatabaseSync("paisapal.db");

const LIGHT = {
  bg: "#F5F6FA",
  card: "#FFFFFF",
  text: "#14151C",
  muted: "#787C8A",
  border: "#E3E5EE",
  primary: "#6B3FE7",
  green: "#15995A",
  red: "#E03B3B",
  orange: "#EF8C12",
  blue: "#2563EB",
};

const DARK = {
  bg: "#0F1017",
  card: "#1A1C25",
  text: "#F3F4F9",
  muted: "#9AA0B2",
  border: "#2A2D3A",
  primary: "#8B6DFF",
  green: "#2FC77C",
  red: "#FF6161",
  orange: "#FBB024",
  blue: "#5EA2FA",
};

const EXPENSE_CATS = [
  "Food",
  "Transport",
  "Rent",
  "Utilities",
  "Shopping",
  "Health",
  "Education",
  "Entertainment",
  "Other",
];

const INCOME_CATS = ["Salary", "Business", "Freelance", "Interest", "Gift", "Other"];

const METHODS = ["Cash", "Bank", "eSewa", "Khalti", "IME Pay", "Card", "Other"];

const TABS = [
  "Home",
  "Money",
  "Savings",
  "Dues",
  "Activity",
  "Budgets",
  "Reports",
  "Profile",
];

function today() {
  return new Date().toISOString().slice(0, 10);
}

function thisMonth() {
  return new Date().toISOString().slice(0, 7);
}

function nowStamp() {
  return new Date().toISOString();
}

function num(v) {
  const n = Number(String(v || "").replace(/,/g, ""));
  return isFinite(n) ? n : 0;
}

function money(v, cur) {
  const n = Number(v || 0);
  return cur + " " + n.toFixed(2);
}

function setupDb() {
  db.execSync(
    "PRAGMA journal_mode = WAL;" +
      "CREATE TABLE IF NOT EXISTS profile (id INTEGER PRIMARY KEY, name TEXT, currency TEXT, theme TEXT);" +
      "CREATE TABLE IF NOT EXISTS txns (id INTEGER PRIMARY KEY AUTOINCREMENT, type TEXT, amount REAL, category TEXT, method TEXT, note TEXT, tdate TEXT, created TEXT);" +
      "CREATE TABLE IF NOT EXISTS goals (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT, target REAL, saved REAL, tdate TEXT, note TEXT, done INTEGER, created TEXT);" +
      "CREATE TABLE IF NOT EXISTS ghist (id INTEGER PRIMARY KEY AUTOINCREMENT, gid INTEGER, action TEXT, amount REAL, note TEXT, created TEXT);" +
      "CREATE TABLE IF NOT EXISTS dues (id INTEGER PRIMARY KEY AUTOINCREMENT, kind TEXT, person TEXT, total REAL, paid REAL, ddate TEXT, note TEXT, status TEXT, created TEXT);" +
      "CREATE TABLE IF NOT EXISTS dhist (id INTEGER PRIMARY KEY AUTOINCREMENT, did INTEGER, amount REAL, note TEXT, created TEXT);" +
      "CREATE TABLE IF NOT EXISTS budgets (id INTEGER PRIMARY KEY AUTOINCREMENT, month TEXT, category TEXT, cap REAL, UNIQUE(month, category));" +
      "CREATE TABLE IF NOT EXISTS alerts (id INTEGER PRIMARY KEY AUTOINCREMENT, title TEXT, message TEXT, level TEXT, created TEXT);"
  );
  const row = db.getFirstSync("SELECT COUNT(*) AS c FROM profile");
  if (!row || row.c === 0) {
    db.runSync(
      "INSERT INTO profile (id, name, currency, theme) VALUES (1, 'Friend', 'NPR', 'System')"
    );
  }
}

function getProfile() {
  return db.getFirstSync("SELECT * FROM profile WHERE id = 1");
}

function addAlert(title, message, level) {
  const dup = db.getFirstSync(
    "SELECT id FROM alerts WHERE title=? AND message=? AND substr(created,1,10)=? LIMIT 1",
    [title, message, today()]
  );
  if (dup) return;
  db.runSync(
    "INSERT INTO alerts (title, message, level, created) VALUES (?,?,?,?)",
    [title, message, level, nowStamp()]
  );
}

function budgetRows(month) {
  const list = db.getAllSync("SELECT * FROM budgets WHERE month=? ORDER BY category", [
    month,
  ]);
  return list.map(function (b) {
    let spent;
    if (b.category === "Overall") {
      spent = db.getFirstSync(
        "SELECT COALESCE(SUM(amount),0) AS t FROM txns WHERE type='Expense' AND substr(tdate,1,7)=?",
        [month]
      ).t;
    } else {
      spent = db.getFirstSync(
        "SELECT COALESCE(SUM(amount),0) AS t FROM txns WHERE type='Expense' AND substr(tdate,1,7)=? AND category=?",
        [month, b.category]
      ).t;
    }
    const pct = b.cap ? (spent / b.cap) * 100 : 0;
    const status = pct > 100 ? "Overspent" : pct >= 80 ? "Warning" : "Good";
    return { id: b.id, month: b.month, category: b.category, cap: b.cap, spent: spent, pct: pct, status: status };
  });
}

function runChecks() {
  const rows = budgetRows(thisMonth());
  rows.forEach(function (r) {
    if (r.status === "Overspent") {
      addAlert(
        "Budget overspent",
        r.category + " is over the limit. Spent " + r.spent.toFixed(2) + " of " + Number(r.cap).toFixed(2) + ".",
        "danger"
      );
    } else if (r.status === "Warning") {
      addAlert(
        "Budget warning",
        r.category + " has crossed 80 percent. Spent " + r.spent.toFixed(2) + " of " + Number(r.cap).toFixed(2) + ".",
        "warning"
      );
    }
  });

  const goals = db.getAllSync("SELECT * FROM goals WHERE done=1");
  goals.forEach(function (g) {
    addAlert("Savings goal completed", g.name + " has reached its target.", "success");
  });

  const dues = db.getAllSync(
    "SELECT * FROM dues WHERE status='open' AND ddate != '' AND ddate <= date('now','+2 day')"
  );
  dues.forEach(function (d) {
    const left = Number(d.total) - Number(d.paid);
    if (d.ddate < today()) {
      addAlert("Overdue payment", d.person + " is overdue. Remaining " + left.toFixed(2) + ".", "danger");
    } else {
      addAlert("Due soon", d.person + " is due on " + d.ddate + ". Remaining " + left.toFixed(2) + ".", "warning");
    }
  });
}

function getTotals() {
  const inc = db.getFirstSync("SELECT COALESCE(SUM(amount),0) AS t FROM txns WHERE type='Income'").t;
  const exp = db.getFirstSync("SELECT COALESCE(SUM(amount),0) AS t FROM txns WHERE type='Expense'").t;
  const sav = db.getFirstSync("SELECT COALESCE(SUM(saved),0) AS t FROM goals").t;
  const owed = db.getFirstSync(
    "SELECT COALESCE(SUM(total-paid),0) AS t FROM dues WHERE kind='Owed to me' AND status='open'"
  ).t;
  const owe = db.getFirstSync(
    "SELECT COALESCE(SUM(total-paid),0) AS t FROM dues WHERE kind='I owe' AND status='open'"
  ).t;
  const balance = inc - exp;
  return {
    income: inc,
    expense: exp,
    balance: balance,
    savings: sav,
    owedToMe: owed,
    iOwe: owe,
    netWorth: balance + sav + owed - owe,
  };
}

function Card(props) {
  const c = props.c;
  return (
    <View style={[s.card, { backgroundColor: c.card, borderColor: c.border }, props.style]}>
      {props.children}
    </View>
  );
}

function Btn(props) {
  return (
    <TouchableOpacity
      onPress={props.onPress}
      style={[s.btn, { backgroundColor: props.color }, props.style]}
    >
      <Text style={s.btnText}>{props.label}</Text>
    </TouchableOpacity>
  );
}

function Field(props) {
  const c = props.c;
  return (
    <View style={{ marginBottom: 10 }}>
      {props.label ? <Text style={{ color: c.muted, fontSize: 12, marginBottom: 5 }}>{props.label}</Text> : null}
      <TextInput
        value={props.value}
        onChangeText={props.onChangeText}
        placeholder={props.placeholder || props.label}
        placeholderTextColor={c.muted}
        keyboardType={props.numeric ? "numeric" : "default"}
        multiline={props.multiline}
        style={{
          borderWidth: 1,
          borderColor: c.border,
          backgroundColor: c.card,
          color: c.text,
          borderRadius: 12,
          paddingHorizontal: 12,
          paddingVertical: 11,
          minHeight: props.multiline ? 110 : 44,
          fontSize: 15,
          textAlignVertical: props.multiline ? "top" : "center",
        }}
      />
    </View>
  );
}

function Pills(props) {
  const c = props.c;
  return (
    <View style={{ marginBottom: 10 }}>
      {props.label ? <Text style={{ color: c.muted, fontSize: 12, marginBottom: 6 }}>{props.label}</Text> : null}
      <ScrollView horizontal showsHorizontalScrollIndicator={false}>
        {props.options.map(function (o) {
          const on = o === props.value;
          return (
            <TouchableOpacity
              key={o}
              onPress={function () {
                props.onChange(o);
              }}
              style={{
                paddingHorizontal: 14,
                paddingVertical: 9,
                borderRadius: 999,
                borderWidth: 1,
                marginRight: 8,
                backgroundColor: on ? c.primary : c.card,
                borderColor: on ? c.primary : c.border,
              }}
            >
              <Text style={{ color: on ? "#fff" : c.text, fontWeight: "700", fontSize: 13 }}>{o}</Text>
            </TouchableOpacity>
          );
        })}
      </ScrollView>
    </View>
  );
}

function Bar(props) {
  const c = props.c;
  let p = props.pct;
  if (!isFinite(p) || p < 0) p = 0;
  if (p > 100) p = 100;
  return (
    <View style={{ height: 10, borderRadius: 999, backgroundColor: c.border, overflow: "hidden", marginTop: 8 }}>
      <View style={{ height: 10, width: p + "%", backgroundColor: props.color || c.primary }} />
    </View>
  );
}

function HomeScreen(props) {
  const c = props.c;
  const p = props.profile;
  const [t, setT] = useState(getTotals());
  const [alerts, setAlerts] = useState([]);
  const [showAlerts, setShowAlerts] = useState(false);
  const [recent, setRecent] = useState([]);

  const load = useCallback(function () {
    setT(getTotals());
    setRecent(db.getAllSync("SELECT * FROM txns ORDER BY tdate DESC, id DESC LIMIT 12"));
    setAlerts(db.getAllSync("SELECT * FROM alerts ORDER BY id DESC LIMIT 30"));
  }, []);

  useEffect(load, [props.tick]);

  const cards = [
    ["Available balance", t.balance, c.blue],
    ["Income", t.income, c.green],
    ["Expense", t.expense, c.red],
    ["Savings", t.savings, c.primary],
    ["Owed to me", t.owedToMe, c.green],
    ["I owe", t.iOwe, c.orange],
  ];

  return (
    <ScrollView contentContainerStyle={s.page}>
      <View style={s.rowBetween}>
        <View>
          <Text style={{ color: c.text, fontSize: 24, fontWeight: "900" }}>Namaste, {p.name}</Text>
          <Text style={{ color: c.muted, marginTop: 3 }}>Your money at a glance</Text>
        </View>
        <TouchableOpacity
          onPress={function () {
            setShowAlerts(true);
          }}
          style={{ backgroundColor: c.orange, paddingHorizontal: 13, paddingVertical: 10, borderRadius: 12 }}
        >
          <Text style={{ color: "#fff", fontWeight: "800" }}>Alerts {alerts.length}</Text>
        </TouchableOpacity>
      </View>

      <View style={s.grid}>
        {cards.map(function (x) {
          return (
            <Card key={x[0]} c={c} style={{ width: "48%" }}>
              <Text style={{ color: c.muted, fontSize: 12, marginBottom: 7 }}>{x[0]}</Text>
              <Text style={{ color: x[2], fontSize: 16, fontWeight: "900" }}>{money(x[1], p.currency)}</Text>
            </Card>
          );
        })}
      </View>

      <View style={s.grid}>
        <Btn
          label="+ Income"
          color={c.green}
          style={{ width: "48%" }}
          onPress={function () {
            props.go("Money");
          }}
        />
        <Btn
          label="+ Expense"
          color={c.red}
          style={{ width: "48%" }}
          onPress={function () {
            props.go("Money");
          }}
        />
        <Btn
          label="+ Saving"
          color={c.primary}
          style={{ width: "48%" }}
          onPress={function () {
            props.go("Savings");
          }}
        />
        <Btn
          label="+ Due"
          color={c.orange}
          style={{ width: "48%" }}
          onPress={function () {
            props.go("Dues");
          }}
        />
      </View>

      <Text style={[s.h2, { color: c.text }]}>Recent activity</Text>
      {recent.length === 0 ? (
        <Card c={c}>
          <Text style={{ color: c.muted }}>Nothing yet. Add your first income or expense.</Text>
        </Card>
      ) : (
        recent.map(function (r) {
          return (
            <Card key={r.id} c={c}>
              <Text style={{ color: r.type === "Income" ? c.green : c.red, fontWeight: "900" }}>
                {r.type} · {r.category}
              </Text>
              <Text style={{ color: c.text, fontSize: 16, fontWeight: "800", marginTop: 4 }}>
                {money(r.amount, p.currency)}
              </Text>
              <Text style={{ color: c.muted, marginTop: 4 }}>
                {r.method} · {r.tdate} {r.note ? "· " + r.note : ""}
              </Text>
            </Card>
          );
        })
      )}

      <Modal visible={showAlerts} animationType="slide">
        <SafeAreaView style={{ flex: 1, backgroundColor: c.bg }}>
          <ScrollView contentContainerStyle={s.page}>
            <Text style={[s.h1, { color: c.text }]}>Notifications</Text>
            {alerts.length === 0 ? (
              <Card c={c}>
                <Text style={{ color: c.muted }}>No alerts yet.</Text>
              </Card>
            ) : (
              alerts.map(function (a) {
                const col = a.level === "danger" ? c.red : a.level === "warning" ? c.orange : c.green;
                return (
                  <Card key={a.id} c={c}>
                    <Text style={{ color: col, fontWeight: "900" }}>{a.title}</Text>
                    <Text style={{ color: c.text, marginTop: 4 }}>{a.message}</Text>
                    <Text style={{ color: c.muted, marginTop: 4, fontSize: 12 }}>{a.created.slice(0, 16).replace("T", " ")}</Text>
                  </Card>
                );
              })
            )}
            <Btn
              label="Close"
              color={c.primary}
              onPress={function () {
                setShowAlerts(false);
              }}
            />
          </ScrollView>
        </SafeAreaView>
      </Modal>
    </ScrollView>
  );
}

function MoneyScreen(props) {
  const c = props.c;
  const p = props.profile;
  const [rows, setRows] = useState([]);
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState("All");
  const [open, setOpen] = useState(false);
  const [editId, setEditId] = useState(null);
  const [type, setType] = useState("Expense");
  const [amount, setAmount] = useState("");
  const [cat, setCat] = useState("Food");
  const [method, setMethod] = useState("Cash");
  const [note, setNote] = useState("");
  const [tdate, setTdate] = useState(today());

  function load() {
    let sql = "SELECT * FROM txns";
    const where = [];
    const args = [];
    if (search) {
      where.push("(category LIKE ? OR method LIKE ? OR note LIKE ?)");
      args.push("%" + search + "%", "%" + search + "%", "%" + search + "%");
    }
    if (filter !== "All") {
      where.push("type=?");
      args.push(filter);
    }
    if (where.length) sql += " WHERE " + where.join(" AND ");
    sql += " ORDER BY tdate DESC, id DESC";
    setRows(db.getAllSync(sql, args));
  }

  useEffect(load, [search, filter, props.tick]);

  function openNew(t) {
    setEditId(null);
    setType(t);
    setAmount("");
    setCat(t === "Income" ? "Salary" : "Food");
    setMethod("Cash");
    setNote("");
    setTdate(today());
    setOpen(true);
  }

  function openEdit(r) {
    setEditId(r.id);
    setType(r.type);
    setAmount(String(r.amount));
    setCat(r.category);
    setMethod(r.method);
    setNote(r.note || "");
    setTdate(r.tdate);
    setOpen(true);
  }

  function save() {
    const a = num(amount);
    if (a <= 0) {
      Alert.alert("Amount needed", "Enter an amount bigger than zero.");
      return;
    }
    if (editId) {
      db.runSync(
        "UPDATE txns SET type=?, amount=?, category=?, method=?, note=?, tdate=? WHERE id=?",
        [type, a, cat, method, note, tdate, editId]
      );
    } else {
      db.runSync(
        "INSERT INTO txns (type, amount, category, method, note, tdate, created) VALUES (?,?,?,?,?,?,?)",
        [type, a, cat, method, note, tdate, nowStamp()]
      );
    }
    runChecks();
    setOpen(false);
    props.refresh();
    load();
  }

  function remove(id) {
    Alert.alert("Delete?", "This cannot be undone.", [
      { text: "Cancel" },
      {
        text: "Delete",
        style: "destructive",
        onPress: function () {
          db.runSync("DELETE FROM txns WHERE id=?", [id]);
          runChecks();
          props.refresh();
          load();
        },
      },
    ]);
  }

  return (
    <ScrollView contentContainerStyle={s.page}>
      <Text style={[s.h1, { color: c.text }]}>Income and expenses</Text>
      <Field c={c} value={search} onChangeText={setSearch} placeholder="Search" />
      <Pills c={c} value={filter} onChange={setFilter} options={["All", "Income", "Expense"]} />

      <View style={s.grid}>
        <Btn
          label="+ Income"
          color={c.green}
          style={{ width: "48%" }}
          onPress={function () {
            openNew("Income");
          }}
        />
        <Btn
          label="+ Expense"
          color={c.red}
          style={{ width: "48%" }}
          onPress={function () {
            openNew("Expense");
          }}
        />
      </View>

      {rows.length === 0 ? (
        <Card c={c}>
          <Text style={{ color: c.muted }}>No transactions found.</Text>
        </Card>
      ) : (
        rows.map(function (r) {
          return (
            <Card key={r.id} c={c}>
              <Text style={{ color: r.type === "Income" ? c.green : c.red, fontWeight: "900" }}>
                {r.type} · {r.category}
              </Text>
              <Text style={{ color: c.text, fontSize: 17, fontWeight: "900", marginTop: 4 }}>
                {money(r.amount, p.currency)}
              </Text>
              <Text style={{ color: c.muted, marginTop: 4 }}>
                {r.method} · {r.tdate} {r.note ? "· " + r.note : ""}
              </Text>
              <View style={s.row}>
                <Btn
                  label="Edit"
                  color={c.blue}
                  style={{ flex: 1, marginRight: 8 }}
                  onPress={function () {
                    openEdit(r);
                  }}
                />
                <Btn
                  label="Delete"
                  color={c.red}
                  style={{ flex: 1 }}
                  onPress={function () {
                    remove(r.id);
                  }}
                />
              </View>
            </Card>
          );
        })
      )}

      <Modal visible={open} animationType="slide">
        <SafeAreaView style={{ flex: 1, backgroundColor: c.bg }}>
          <ScrollView contentContainerStyle={s.page}>
            <Text style={[s.h1, { color: c.text }]}>{editId ? "Edit entry" : "New entry"}</Text>
            <Pills
              c={c}
              label="Type"
              value={type}
              onChange={function (v) {
                setType(v);
                setCat(v === "Income" ? "Salary" : "Food");
              }}
              options={["Income", "Expense"]}
            />
            <Field c={c} label="Amount" value={amount} onChangeText={setAmount} numeric />
            <Pills c={c} label="Category" value={cat} onChange={setCat} options={type === "Income" ? INCOME_CATS : EXPENSE_CATS} />
            <Pills c={c} label="Payment method" value={method} onChange={setMethod} options={METHODS} />
            <Field c={c} label="Note" value={note} onChangeText={setNote} />
            <Field c={c} label="Date (YYYY-MM-DD)" value={tdate} onChangeText={setTdate} />
            <Btn label="Save" color={c.primary} onPress={save} />
            <Btn
              label="Cancel"
              color={c.muted}
              onPress={function () {
                setOpen(false);
              }}
            />
          </ScrollView>
        </SafeAreaView>
      </Modal>
    </ScrollView>
  );
}

function SavingsScreen(props) {
  const c = props.c;
  const p = props.profile;
  const [goals, setGoals] = useState([]);
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const [target, setTarget] = useState("");
  const [start, setStart] = useState("0");
  const [tdate, setTdate] = useState("");
  const [moveGoal, setMoveGoal] = useState(null);
  const [moveType, setMoveType] = useState("add");
  const [moveAmt, setMoveAmt] = useState("");

  function load() {
    setGoals(db.getAllSync("SELECT * FROM goals ORDER BY done ASC, id DESC"));
  }

  useEffect(load, [props.tick]);

  function saveGoal() {
    const t = num(target);
    if (!name.trim() || t <= 0) {
      Alert.alert("Missing details", "Enter a goal name and a target amount.");
      return;
    }
    const st = num(start);
    const res = db.runSync(
      "INSERT INTO goals (name, target, saved, tdate, note, done, created) VALUES (?,?,?,?,?,?,?)",
      [name.trim(), t, st, tdate, "", st >= t ? 1 : 0, nowStamp()]
    );
    if (st > 0) {
      db.runSync("INSERT INTO ghist (gid, action, amount, note, created) VALUES (?,?,?,?,?)", [
        res.lastInsertRowId,
        "add",
        st,
        "Starting amount",
        nowStamp(),
      ]);
    }
    runChecks();
    setName("");
    setTarget("");
    setStart("0");
    setTdate("");
    setOpen(false);
    props.refresh();
    load();
  }

  function saveMove() {
    const a = num(moveAmt);
    if (a <= 0) {
      Alert.alert("Amount needed", "Enter an amount bigger than zero.");
      return;
    }
    const g = moveGoal;
    let saved = Number(g.saved);
    saved = moveType === "add" ? saved + a : Math.max(0, saved - a);
    db.runSync("UPDATE goals SET saved=?, done=? WHERE id=?", [saved, saved >= Number(g.target) ? 1 : 0, g.id]);
    db.runSync("INSERT INTO ghist (gid, action, amount, note, created) VALUES (?,?,?,?,?)", [
      g.id,
      moveType,
      a,
      "",
      nowStamp(),
    ]);
    runChecks();
    setMoveGoal(null);
    setMoveAmt("");
    props.refresh();
    load();
  }

  function remove(id) {
    Alert.alert("Delete goal?", "Its history goes too.", [
      { text: "Cancel" },
      {
        text: "Delete",
        style: "destructive",
        onPress: function () {
          db.runSync("DELETE FROM ghist WHERE gid=?", [id]);
          db.runSync("DELETE FROM goals WHERE id=?", [id]);
          props.refresh();
          load();
        },
      },
    ]);
  }

  return (
    <ScrollView contentContainerStyle={s.page}>
      <Text style={[s.h1, { color: c.text }]}>Savings goals</Text>
      <Btn
        label="+ New goal"
        color={c.primary}
        onPress={function () {
          setOpen(true);
        }}
      />

      {goals.length === 0 ? (
        <Card c={c}>
          <Text style={{ color: c.muted }}>No goals yet.</Text>
        </Card>
      ) : (
        goals.map(function (g) {
          const pct = g.target ? (g.saved / g.target) * 100 : 0;
          return (
            <Card key={g.id} c={c}>
              <Text style={{ color: c.text, fontWeight: "900", fontSize: 16 }}>
                {g.name} · {Math.round(pct)}%
              </Text>
              <Text style={{ color: c.primary, fontWeight: "900", fontSize: 17, marginTop: 4 }}>
                {money(g.saved, p.currency)}
              </Text>
              <Text style={{ color: c.muted, marginTop: 3 }}>
                of {money(g.target, p.currency)} · target {g.tdate ? g.tdate : "no date"}
              </Text>
              <Bar c={c} pct={pct} color={g.done ? c.green : c.primary} />
              <View style={s.row}>
                <Btn
                  label="Add"
                  color={c.green}
                  style={{ flex: 1, marginRight: 6 }}
                  onPress={function () {
                    setMoveGoal(g);
                    setMoveType("add");
                  }}
                />
                <Btn
                  label="Take out"
                  color={c.orange}
                  style={{ flex: 1, marginRight: 6 }}
                  onPress={function () {
                    setMoveGoal(g);
                    setMoveType("withdraw");
                  }}
                />
                <Btn
                  label="Delete"
                  color={c.red}
                  style={{ flex: 1 }}
                  onPress={function () {
                    remove(g.id);
                  }}
                />
              </View>
            </Card>
          );
        })
      )}

      <Modal visible={open} animationType="slide">
        <SafeAreaView style={{ flex: 1, backgroundColor: c.bg }}>
          <ScrollView contentContainerStyle={s.page}>
            <Text style={[s.h1, { color: c.text }]}>New goal</Text>
            <Field c={c} label="Goal name" value={name} onChangeText={setName} />
            <Field c={c} label="Target amount" value={target} onChangeText={setTarget} numeric />
            <Field c={c} label="Already saved" value={start} onChangeText={setStart} numeric />
            <Field c={c} label="Target date (YYYY-MM-DD)" value={tdate} onChangeText={setTdate} />
            <Btn label="Save goal" color={c.primary} onPress={saveGoal} />
            <Btn
              label="Cancel"
              color={c.muted}
              onPress={function () {
                setOpen(false);
              }}
            />
          </ScrollView>
        </SafeAreaView>
      </Modal>

      <Modal visible={moveGoal !== null} animationType="slide">
        <SafeAreaView style={{ flex: 1, backgroundColor: c.bg }}>
          <ScrollView contentContainerStyle={s.page}>
            <Text style={[s.h1, { color: c.text }]}>
              {moveType === "add" ? "Add to savings" : "Take out savings"}
            </Text>
            <Field c={c} label="Amount" value={moveAmt} onChangeText={setMoveAmt} numeric />
            <Btn label="Save" color={moveType === "add" ? c.green : c.orange} onPress={saveMove} />
            <Btn
              label="Cancel"
              color={c.muted}
              onPress={function () {
                setMoveGoal(null);
              }}
            />
          </ScrollView>
        </SafeAreaView>
      </Modal>
    </ScrollView>
  );
}

function DuesScreen(props) {
  const c = props.c;
  const p = props.profile;
  const [rows, setRows] = useState([]);
  const [open, setOpen] = useState(false);
  const [kind, setKind] = useState("Owed to me");
  const [person, setPerson] = useState("");
  const [total, setTotal] = useState("");
  const [paid, setPaid] = useState("0");
  const [ddate, setDdate] = useState("");
  const [payDue, setPayDue] = useState(null);
  const [payAmt, setPayAmt] = useState("");

  function load() {
    setRows(db.getAllSync("SELECT * FROM dues ORDER BY status ASC, ddate ASC, id DESC"));
  }

  useEffect(load, [props.tick]);

  function saveDue() {
    const t = num(total);
    if (!person.trim() || t <= 0) {
      Alert.alert("Missing details", "Enter a person and an amount.");
      return;
    }
    const pd = num(paid);
    db.runSync(
      "INSERT INTO dues (kind, person, total, paid, ddate, note, status, created) VALUES (?,?,?,?,?,?,?,?)",
      [kind, person.trim(), t, pd, ddate, "", pd >= t ? "closed" : "open", nowStamp()]
    );
    runChecks();
    setPerson("");
    setTotal("");
    setPaid("0");
    setDdate("");
    setOpen(false);
    props.refresh();
    load();
  }

  function savePay() {
    const a = num(payAmt);
    if (a <= 0) {
      Alert.alert("Amount needed", "Enter an amount bigger than zero.");
      return;
    }
    const d = payDue;
    const newPaid = Math.min(Number(d.total), Number(d.paid) + a);
    db.runSync("UPDATE dues SET paid=?, status=? WHERE id=?", [
      newPaid,
      newPaid >= Number(d.total) ? "closed" : "open",
      d.id,
    ]);
    db.runSync("INSERT INTO dhist (did, amount, note, created) VALUES (?,?,?,?)", [d.id, a, "", nowStamp()]);
    runChecks();
    setPayDue(null);
    setPayAmt("");
    props.refresh();
    load();
  }

  function remove(id) {
    Alert.alert("Delete?", "This cannot be undone.", [
      { text: "Cancel" },
      {
        text: "Delete",
        style: "destructive",
        onPress: function () {
          db.runSync("DELETE FROM dhist WHERE did=?", [id]);
          db.runSync("DELETE FROM dues WHERE id=?", [id]);
          props.refresh();
          load();
        },
      },
    ]);
  }

  return (
    <ScrollView contentContainerStyle={s.page}>
      <Text style={[s.h1, { color: c.text }]}>Dues and debts</Text>
      <View style={s.grid}>
        <Btn
          label="+ Owed to me"
          color={c.green}
          style={{ width: "48%" }}
          onPress={function () {
            setKind("Owed to me");
            setOpen(true);
          }}
        />
        <Btn
          label="+ I owe"
          color={c.orange}
          style={{ width: "48%" }}
          onPress={function () {
            setKind("I owe");
            setOpen(true);
          }}
        />
      </View>

      {rows.length === 0 ? (
        <Card c={c}>
          <Text style={{ color: c.muted }}>Nothing recorded yet.</Text>
        </Card>
      ) : (
        rows.map(function (d) {
          const left = Number(d.total) - Number(d.paid);
          const overdue = d.status === "open" && d.ddate && d.ddate < today();
          const col = overdue ? c.red : d.kind === "Owed to me" ? c.green : c.orange;
          const label = overdue ? "overdue" : d.status;
          return (
            <Card key={d.id} c={c}>
              <Text style={{ color: col, fontWeight: "900" }}>
                {d.kind} · {d.person} · {label}
              </Text>
              <Text style={{ color: c.text, fontSize: 17, fontWeight: "900", marginTop: 4 }}>
                {money(left, p.currency)}
              </Text>
              <Text style={{ color: c.muted, marginTop: 3 }}>
                left of {money(d.total, p.currency)} · due {d.ddate ? d.ddate : "no date"}
              </Text>
              <Bar c={c} pct={(d.paid / d.total) * 100} color={col} />
              <View style={s.row}>
                <Btn
                  label="Record payment"
                  color={c.blue}
                  
