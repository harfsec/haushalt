// =====================================================================
// Haushalts-App – Version 2 (mit Statistik, Profil, Level, KI-Sortierung)
// Heute, Haushalt (Räume und Routinen), Meins (private Todos mit
// Dumpliste), Verlauf, Einstellungen. Punkte 🍃 für die Fairness im
// Haushalt, Energie 🔋 für einen selbst, flexibler Putzslot mit Timer.
//
// Aufbau dieser Datei:
//   1. Firebase starten und Grundwerte
//   2. Hilfsfunktionen (Fälligkeit, Punkte, Energie, Datum, Texte)
//   3. Daten live aus der Datenbank laden
//   4. Aktionen (Abhaken, Rückgängig, Speichern …)
//   5. Bildschirme zeichnen
//   6. Klicks und Formulare verarbeiten
// =====================================================================

import {
  initializeApp, getAuth, onAuthStateChanged, signInWithEmailAndPassword,
  createUserWithEmailAndPassword, signOut, setPersistence, browserLocalPersistence,
  initializeFirestore, persistentLocalCache, collection, doc, onSnapshot, query, where,
  addDoc, setDoc, updateDoc, deleteDoc, writeBatch, runTransaction, getDocs, increment, deleteField,
} from "./vendor/firebase.js";
import { firebaseConfig } from "./firebase-config.js";
import { CATALOG, ROUTINES, OUTSIDE, NEW_IN_V2 } from "./catalog.js";

// ---------------------------------------------------------------------
// 1. Firebase starten und Grundwerte
// ---------------------------------------------------------------------
const fb = initializeApp(firebaseConfig);
const auth = getAuth(fb);
setPersistence(auth, browserLocalPersistence); // angemeldet bleiben
// Lokaler Zwischenspeicher: Die App zeigt Daten auch ohne Netz sofort an.
const db = initializeFirestore(fb, { localCache: persistentLocalCache() });

const DAY = 24 * 60 * 60 * 1000;

// Anspruch pro Raum: verändert alle Intervalle im Raum auf einmal
const STRICTNESS = {
  locker: { label: "locker", factor: 1.5, hint: "alles 1,5× so lange Abstände" },
  normal: { label: "normal", factor: 1, hint: "Intervalle wie eingetragen" },
  streng: { label: "streng", factor: 0.7, hint: "alles etwas öfter (0,7× Abstand)" },
};

// Hinweis im Bearbeiten-Fenster: was gilt gerade wirklich, wenn der Raum nicht „normal“ ist?
function strictnessNote(t) {
  const level = state.settings.strictness?.[t.room] || "normal";
  if (level === "normal" || !t.days) return "";
  const eff = intervalDays(t); // inkl. Roboter-Intervall, falls eingeschaltet
  const shown = eff >= 2 ? Math.round(eff) : round1(eff);
  return `<p class="muted small-note">Anspruch im Raum ist „${STRICTNESS[level].label}“. Gerade gilt daher: alle ${String(shown).replace(".", ",")} Tage.</p>`;
}

// Anstrengung einer Aufgabe und Energie pro angefangene 10 Minuten
const EFFORT = { 1: "leicht", 2: "mittel", 3: "schwer" };
const ENERGY_PER_10_MIN = { 1: 2, 2: 4, 3: 6 };

// Morgenfrage „Wie voll ist dein Akku heute?“ (100 = voller Akku)
const LEVELS = [
  { value: 50, label: "Wenig" },
  { value: 75, label: "Normal" },
  { value: 100, label: "Voll" },
];
const DEFAULT_LEVEL = 75; // solange die Frage noch nicht beantwortet ist

// Vorgeschlagene Rubriken für eigene Todos (eigene kommen beim Eintippen dazu)
const CATEGORIES = [
  "Einkauf", "Papierkram und Behörden", "Arbeit", "Auto", "Gesundheit",
  "Anrufe und Nachrichten", "Projekte", "Haushalt extra", "Irgendwann und Ideen",
];

// Wiederholung für eigene Todos (in Tagen)
const REPEATS = [[0, "nicht wiederholen"], [1, "täglich"], [7, "wöchentlich"], [14, "alle 2 Wochen"],
  [30, "monatlich"], [90, "alle 3 Monate"], [182, "halbjährlich"], [365, "jährlich"]];

const WEEKDAYS = ["Montag", "Dienstag", "Mittwoch", "Donnerstag", "Freitag", "Samstag", "Sonntag"];
const DEFAULT_SLOT = { weekday: 5, time: "10:00", minutes: 120 }; // Samstag 10 Uhr, 2 Stunden

// EP und Level (nur zum Spaß): EP gibt es für Haushaltsaufgaben (und weniger für Todos),
// pro Aufgabe nur einmal pro Intervall und höchstens 300 EP am Tag.
const XP_PER_POINT = 10;
const XP_DAILY_CAP = 300;
// EP für Todos (eigene und gemeinsame): halb so viel wie Haushalt, eigenes Tageslimit
const XP_PER_POINT_TODO = 5;
const XP_TODO_DAILY_CAP = 100;

// Adresse der KI-Funktion bei Firebase (siehe functions/index.js)
const AI_URL = `https://europe-west3-${firebaseConfig.projectId}.cloudfunctions.net/sortTodos`;

// Alles, was die App gerade weiß, steht in diesem einen Objekt.
const state = {
  user: null,          // angemeldete Person (Firebase)
  members: {},         // uid -> { name, email, energy: { "2026-12-18": 75 } }
  tasks: [],           // alle Haushaltsaufgaben
  tasksLoaded: false,
  completions: [],     // erledigte Haushaltsaufgaben der letzten 30 Tage (beide sehen sie)
  energyLog: [],       // verbrauchte Energie durch private Todos (ohne Titel, beide sehen sie)
  todos: [],           // eigene Todos (nur für mich lesbar)
  privateLog: [],      // eigene erledigte Todos der letzten 30 Tage (nur für mich lesbar)
  settings: { robot: true },
  settingsLoaded: false,
  tab: "heute",        // heute | haushalt | meins | verlauf | einstellungen
  haushaltView: "raeume", // raeume | routinen
  historyFilter: "alle",  // alle | <uid>
  openAreas: new Set(),   // aufgeklappte Räume und Routinen
  showWeek: false,        // Wochenansicht der Energie aufgeklappt?
  slotEditing: false,     // Putzslot: Auswahl „Selbst wählen“ gerade in Bearbeitung?
  slotOpen: false,        // Putzslot-Kachel aufgeklappt (Planen vor dem Start)?
  stats: {},              // dayKey -> { uid: { points, xp, energyHousehold, energyOwn, count, minutes } }
  statsLoaded: false,
  completionsLoaded: false,
  energyLogLoaded: false,
  statsPeriod: "woche",   // woche | monat | jahr
  statsOffset: 0,         // 0 = aktuelle Periode, -1 = davor …
  scrollToDay: null,      // nach dem Zeichnen zu diesem Tag im Verlauf springen
  aiBusy: false,          // KI sortiert gerade
  shared: [],             // gemeinsame Todos (beide dürfen alles)
  shopping: [],           // gemeinsame Einkaufsliste
  shopDrafts: {},         // angefangener Text in der leeren Zeile, je Kategorie
  shopBusy: false,        // KI sortiert gerade Einkaufsartikel
  plan: null,             // mein Tagesplan für heute (Uhrzeiten auf dem Zeitstrahl)
  heuteView: localStorage.getItem("heuteView") || "liste",
  todoScope: "meine",     // Todos-Bereich: "meine" oder "gemeinsam"
  dumpText: "",           // was gerade im Gedanken-Feld steht (bleibt beim Neuzeichnen erhalten)
  sheet: null,            // offenes Fenster: { type: "task" | "todo" | "slot", data }
  lastAction: null,       // für „Rückgängig“
  authError: "",
};

let unsubscribers = []; // Live-Verbindungen, die beim Abmelden beendet werden

// ---------------------------------------------------------------------
// 2. Hilfsfunktionen
// ---------------------------------------------------------------------

// Punkte-Regel (Fairness): 1 Punkt + 1 Punkt je angefangene 10 Minuten.
function points(minutes) {
  return 1 + Math.ceil((Number(minutes) || 0) / 10);
}

// Anstrengung: eingestellt, sonst automatisch (bis 5 Minuten leicht, sonst mittel)
function effortOf(item) {
  if (item.effort) return Number(item.effort);
  return (Number(item.minutes) || 10) <= 5 ? 1 : 2;
}

// Energie-Regel: je angefangene 10 Minuten 2 (leicht), 4 (mittel) oder 6 (schwer).
// Wer aus Erfahrung einen besseren Wert kennt, trägt ihn direkt ein („energy“).
function energyOf(item) {
  if (Number(item.energy) > 0) return Number(item.energy);
  const blocks = Math.max(1, Math.ceil((Number(item.minutes) || 10) / 10));
  return blocks * ENERGY_PER_10_MIN[effortOf(item)];
}

function routines() {
  return state.settings.routines || ROUTINES;
}
const isRoutine = (area) => routines().includes(area);

// Welches Intervall gilt gerade? Mit Roboter ggf. das längere, dazu der Anspruch des Raums.
function intervalDays(task) {
  const base = state.settings.robot && task.robotDays ? task.robotDays : task.days;
  const level = state.settings.strictness?.[task.room] || "normal";
  return Math.max(0.5, base * STRICTNESS[level].factor);
}

// Wie „voll“ ist eine Aufgabe? 1 = gerade erledigt, 0 = genau jetzt fällig, < 0 = überfällig.
function freshness(task) {
  const elapsed = Date.now() - (task.lastDoneAt || 0);
  return 1 - elapsed / (intervalDays(task) * DAY);
}

// Zustand für Farbe und Text
function status(f) {
  if (f <= 0) return "due";     // überfällig
  if (f <= 0.3) return "soon";  // bald fällig
  return "fresh";               // frisch
}
const STATUS_TEXT = { fresh: "frisch", soon: "bald fällig", due: "dran" };

// Balken eines Raums: gewichteter Durchschnitt.
// Häufige Aufgaben zählen mehr als seltene (Gewicht = 1 / Intervall),
// damit z. B. „Backofen alle 90 Tage“ den Balken nicht künstlich voll hält.
function areaFill(tasks) {
  let sum = 0, weights = 0;
  for (const t of tasks) {
    const w = 1 / intervalDays(t);
    sum += w * Math.max(0, Math.min(1, freshness(t)));
    weights += w;
  }
  return weights ? sum / weights : 1;
}

// Aufgaben, die gerade angezeigt werden (Roboter-Aufgaben nur mit Roboter)
function visibleTasks() {
  return state.tasks.filter((t) => !t.robotTask || state.settings.robot);
}

// „alle 2 Wochen“, „alle 3 Tage“ …
function intervalText(days) {
  if (days % 30 === 0) return days === 30 ? "jeden Monat" : `alle ${days / 30} Monate`;
  if (days % 7 === 0) return days === 7 ? "jede Woche" : `alle ${days / 7} Wochen`;
  return days === 1 ? "täglich" : `alle ${days} Tage`;
}

// „heute“, „gestern“, „vor 3 Tagen“ …
function agoText(ms) {
  const days = Math.floor((startOfDay(Date.now()) - startOfDay(ms)) / DAY);
  if (days <= 0) return "heute";
  if (days === 1) return "gestern";
  if (days < 14) return `vor ${days} Tagen`;
  if (days < 60) return `vor ${Math.round(days / 7)} Wochen`;
  return `vor ${Math.round(days / 30)} Monaten`;
}

function startOfDay(ms) {
  const d = new Date(ms);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}

// Montag 0:00 der Woche, in der „ms“ liegt
function startOfWeek(ms = Date.now()) {
  const d = new Date(ms);
  const weekday = (d.getDay() + 6) % 7; // Montag = 0
  d.setDate(d.getDate() - weekday);
  return startOfDay(d.getTime());
}

// Datum als Text „2026-12-18“ (so speichern wir Tage)
function dayKey(ms) {
  const d = new Date(ms);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}
function keyToMs(key) {
  const [y, m, d] = key.split("-").map(Number);
  return new Date(y, m - 1, d).getTime();
}
const todayKey = () => dayKey(Date.now());

function timeText(ms) {
  return new Date(ms).toLocaleTimeString("de-DE", { hour: "2-digit", minute: "2-digit" });
}
function dateText(ms, opts = { weekday: "short", day: "numeric", month: "numeric" }) {
  return new Date(ms).toLocaleDateString("de-DE", opts);
}
function durationText(min) {
  min = Math.round(min);
  if (min < 60) return `${min} min`;
  const h = Math.floor(min / 60), m = min % 60;
  return m ? `${h} h ${m} min` : `${h} h`;
}

// Fälligkeit eines Todos: „heute“, „morgen“, „überfällig seit 2 Tagen“, „Fr., 20.12.“
// Uhrzeit, die das Todo heute im Zeitstrahl bekommen hat (nur wenn es keine eigene Uhrzeit hat)
function plannedTime(todo) {
  if (!todo.id || todo.dueTime || !isDueToday(todo)) return null;
  const at = state.plan?.slots?.[`${todo.shared ? "s" : "o"}:${todo.id}`];
  return at == null ? null : minText(at);
}

function dueText(todo) {
  if (!todo.dueDate) return "";
  const diff = Math.round((keyToMs(todo.dueDate) - startOfDay(Date.now())) / DAY);
  let text;
  if (diff === 0) text = "heute";
  else if (diff === 1) text = "morgen";
  else if (diff === -1) text = "seit gestern fällig";
  else if (diff < 0) text = `seit ${-diff} Tagen fällig`;
  else text = dateText(keyToMs(todo.dueDate));
  const time = todo.dueTime || plannedTime(todo);
  return time ? `${text}, ${time}` : text;
}
// Wann wurde ein Todo zuletzt erledigt? (normale: doneAt, wiederkehrende: lastDoneAt)
const doneTime = (todo) => (todo.done ? todo.doneAt : todo.lastDoneAt) || 0;
// Erledigte Todos der letzten 24 Stunden (für „Erledigt“ unten in Heute)
function recentDone() {
  const since = Date.now() - DAY;
  return [...state.todos, ...state.shared].filter((t) => doneTime(t) > since)
    .sort((a, b) => doneTime(b) - doneTime(a));
}
const isDueToday = (todo) => !todo.done && todo.dueDate && todo.dueDate <= todayKey();

const round1 = (x) => Math.round(x * 10) / 10;

function memberName(uid) {
  return state.members[uid]?.name || "?";
}
function partnerUid() {
  return Object.keys(state.members).find((uid) => uid !== state.user?.uid);
}

// Text sicher ins HTML schreiben (verhindert kaputte Anzeige bei Sonderzeichen)
function esc(s) {
  return String(s ?? "").replace(/[&<>"']/g, (c) =>
    ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}

// ----- Energie -----

// Wie viel Energie hat jemand an einem Tag (Antwort auf die Morgenfrage)?
function energyBudget(uid, key = todayKey()) {
  return state.members[uid]?.energy?.[key] ?? null;
}

// Wie viel Energie hat jemand zwischen „from“ und „to“ verbraucht?
// Zählt Haushaltsaufgaben und private Todos (die nur als Zahl ohne Titel).
function energySpent(uid, from, to) {
  const inRange = (x) => x.by === uid && x.at >= from && x.at < to;
  const household = state.completions.filter(inRange)
    .reduce((s, c) => s + (c.energy ?? energyOf(c)), 0);
  const own = state.energyLog.filter(inRange).reduce((s, e) => s + e.energy, 0);
  return household + own;
}
const spentToday = (uid) => energySpent(uid, startOfDay(Date.now()), startOfDay(Date.now()) + DAY);

// ----- Putzslot -----

// Wann ist der Putzslot in dieser Woche? (Standardtermin oder für diese Woche verschoben)
function slotThisWeek() {
  const slot = { ...DEFAULT_SLOT, ...(state.settings.slot || {}) };
  const weekKey = dayKey(startOfWeek());
  const override = state.settings.slotOverrides?.[weekKey];
  let at;
  if (override) at = override;
  else {
    const [h, m] = slot.time.split(":").map(Number);
    const d = new Date(startOfWeek());
    d.setDate(d.getDate() + Number(slot.weekday));
    d.setHours(h, m, 0, 0);
    at = d.getTime();
  }
  return { at, minutes: slot.minutes, moved: !!override, weekKey };
}

// Stand des Putzslots in dieser Woche.
// status: "open" (noch nicht angefangen), "running" (läuft), "paused" (pausiert), "done" (erledigt)
// usedMin: schon verbrauchte Minuten, leftMin: was noch übrig ist.
function slotState() {
  const plan = slotThisWeek();
  const saved = state.settings.slotWeek;
  const cur = saved && saved.weekKey === plan.weekKey
    ? saved
    : { weekKey: plan.weekKey, usedMin: 0, status: "open", selected: [], firstStartedAt: null, sessions: 0 };
  const running = cur.status === "running";
  const used = (cur.usedMin || 0) + (running ? (Date.now() - cur.startedAt) / 60000 : 0);
  const leftMin = Math.max(0, Math.ceil(plan.minutes - used));
  // Ist die Zeit abgelaufen, gilt der Slot als erledigt (und zählt mit)
  const timeUp = running && leftMin === 0;
  const status = timeUp ? "done" : cur.status;
  const sessions = (cur.sessions || 0) + (timeUp ? 1 : 0);
  // Wer ist diese Woche dabei? (Standard: alle). Aufgabenzeit = Restzeit × Personen
  const all = Object.keys(state.members);
  const people = (cur.people || all).filter((u) => all.includes(u));
  const n = Math.max(1, people.length);
  return { ...plan, ...cur, selected: cur.selected || [], status, leftMin, usedNow: used, sessions, people, capMin: leftMin * n };
}

// Wie viele Tage hat die Woche noch (heute mitgezählt, bis Sonntag)?
function daysLeftInWeek() {
  return 7 - ((new Date().getDay() + 6) % 7);
}
function daysLeftText() {
  const n = daysLeftInWeek();
  return n === 1 ? "nur noch heute" : `noch ${n} Tage diese Woche`;
}

// Alle Aufgaben, die gerade sichtbar sind, die dringendsten zuerst
function byUrgency() {
  return [...visibleTasks()].sort((a, b) => freshness(a) - freshness(b));
}

// Modus 1 (automatisch): die fälligsten Aufgaben, bis die Zeit voll ist
function slotSuggestions(minutesLeft) {
  const picked = [];
  let used = 0;
  for (const t of byUrgency()) {
    if (status(freshness(t)) === "fresh") break;
    if (used + t.minutes <= minutesLeft) { picked.push(t); used += t.minutes; }
  }
  return picked;
}

// Modus 2 (selbst wählen): ausgewählte Aufgaben, die in diesem Slot noch nicht erledigt sind
function slotSelectedOpen(slot) {
  const since = slot.firstStartedAt || Infinity;
  return slot.selected
    .map((id) => state.tasks.find((t) => t.id === id))
    .filter((t) => t && !(t.lastDoneAt >= since));
}

// ---------------------------------------------------------------------
// 3. Daten live laden
// ---------------------------------------------------------------------
onAuthStateChanged(auth, (user) => {
  unsubscribers.forEach((u) => u());
  unsubscribers = [];
  state.user = user;
  state.tasksLoaded = state.settingsLoaded = false;
  if (!user) return render();
  const since = Date.now() - 30 * DAY;

  // Personen (Name, Energie pro Tag)
  unsubscribers.push(onSnapshot(collection(db, "members"), (snap) => {
    state.members = {};
    snap.forEach((d) => (state.members[d.id] = d.data()));
    render();
  }, showDbError));

  // Einstellungen (beim allerersten Start: Katalog anlegen)
  unsubscribers.push(onSnapshot(doc(db, "settings", "main"), (snap) => {
    if (!snap.exists()) seedCatalog();
    else { state.settings = snap.data(); state.settingsLoaded = true; migrateToV2(); migrateToV3(); }
    render();
  }, showDbError));

  // Haushaltsaufgaben
  unsubscribers.push(onSnapshot(collection(db, "tasks"), (snap) => {
    state.tasks = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
    state.tasksLoaded = true;
    migrateToV2();
    render();
  }, showDbError));

  // Erledigte Haushaltsaufgaben der letzten 30 Tage (Wochenbilanz, Energie, Verlauf)
  unsubscribers.push(onSnapshot(
    query(collection(db, "completions"), where("at", ">=", since)),
    (snap) => {
      state.completions = snap.docs.map((d) => ({ id: d.id, ...d.data() })).sort((a, b) => b.at - a.at);
      state.completionsLoaded = true;
      migrateToV3();
      render();
    }, showDbError));

  // Energie aus privaten Todos (nur Zahlen, keine Titel)
  unsubscribers.push(onSnapshot(
    query(collection(db, "energyLog"), where("at", ">=", since)),
    (snap) => {
      state.energyLog = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
      state.energyLogLoaded = true;
      migrateToV3();
      render();
    }, showDbError));

  // Tageszahlen für die Statistik (ein Dokument pro Tag, etwa 400 Tage zurück)
  unsubscribers.push(onSnapshot(
    query(collection(db, "stats"), where("date", ">=", dayKey(Date.now() - 400 * DAY))),
    (snap) => {
      state.stats = {};
      snap.forEach((d) => (state.stats[d.id] = d.data()));
      state.statsLoaded = true;
      render();
    }, showDbError));

  // Meine privaten Todos – liegen unter users/<meine id>/ und sind nur für mich lesbar
  unsubscribers.push(onSnapshot(collection(db, "users", user.uid, "todos"), (snap) => {
    state.todos = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
    render();
  }, showDbError));

  // Mein Tagesplan für heute (privat)
  unsubscribers.push(onSnapshot(doc(db, "users", user.uid, "plan", todayKey()), (snap) => {
    state.plan = snap.exists() ? snap.data() : {};
    render();
  }, showDbError));

  // Gemeinsame Todos und Einkaufsliste – beide lesen und schreiben
  unsubscribers.push(onSnapshot(collection(db, "sharedTodos"), (snap) => {
    state.shared = snap.docs.map((d) => ({ id: d.id, ...d.data(), shared: true }));
    render();
  }, showDbError));
  unsubscribers.push(onSnapshot(collection(db, "shopping"), (snap) => {
    state.shopping = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
    cleanupShopping();
    render();
  }, showDbError));

  unsubscribers.push(onSnapshot(
    query(collection(db, "users", user.uid, "log"), where("at", ">=", since)),
    (snap) => {
      state.privateLog = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
      render();
    }, showDbError));
});

function showDbError(err) {
  console.error(err);
  document.getElementById("app").innerHTML =
    `<div class="card"><b>Keine Verbindung zur Datenbank.</b>
     <p class="muted">Ist deine E-Mail-Adresse in den Firestore-Regeln eingetragen?<br>${esc(err.code || err.message)}</p>
     <button class="btn secondary" data-action="logout">Abmelden</button></div>`;
}

// Eine Katalog-Aufgabe so, wie sie in der Datenbank steht
function catalogTask(t, now) {
  return {
    room: t.room, name: t.name, days: t.days, robotDays: t.robotDays || null,
    minutes: t.minutes, robotTask: !!t.robotTask, effort: t.effort || null,
    lastDoneAt: now, lastDoneBy: null,
  };
}

// Katalog einmalig in die Datenbank schreiben.
// Die Transaktion sorgt dafür, dass das auch dann nur einmal passiert,
// wenn beide gleichzeitig die App zum ersten Mal öffnen.
async function seedCatalog() {
  await runTransaction(db, async (tx) => {
    const ref = doc(db, "settings", "main");
    const snap = await tx.get(ref);
    if (snap.exists()) return;
    tx.set(ref, { robot: true, version: 3, slot: DEFAULT_SLOT });
    const now = Date.now(); // alles startet „frisch“, damit es am ersten Tag nicht überall rot ist
    for (const t of CATALOG) tx.set(doc(collection(db, "tasks")), catalogTask(t, now));
  });
}

// Einmaliger Umbau bestehender Daten auf Version 2:
// neue Räume (Büro, Extrazimmer, Garage) ergänzen, schwere Aufgaben markieren, Putzslot anlegen.
// Es geht nichts verloren, nur Neues kommt dazu.
let migrating = false;
async function migrateToV2() {
  if (migrating || !state.settingsLoaded || !state.tasksLoaded) return;
  if ((state.settings.version || 1) >= 2) return;
  migrating = true;
  try {
    await runTransaction(db, async (tx) => {
      const ref = doc(db, "settings", "main");
      const snap = await tx.get(ref);
      if ((snap.data()?.version || 1) >= 2) return; // der/die andere war schneller
      const now = Date.now();
      const existingRooms = new Set(state.tasks.map((t) => t.room));
      for (const t of CATALOG) {
        if (NEW_IN_V2.includes(t.room) && !existingRooms.has(t.room)) {
          tx.set(doc(collection(db, "tasks")), catalogTask(t, now));
        }
      }
      // Anstrengung „schwer“ aus dem Katalog übernehmen, falls die Aufgabe noch so heißt
      for (const task of state.tasks) {
        const c = CATALOG.find((x) => x.room === task.room && x.name === task.name && x.effort);
        if (c && !task.effort) tx.update(doc(db, "tasks", task.id), { effort: c.effort });
      }
      tx.set(ref, { version: 2, slot: snap.data()?.slot || DEFAULT_SLOT }, { merge: true });
    });
  } finally {
    migrating = false;
  }
}

// Einmaliger Umbau auf Version 3: Tageszahlen für die Statistik aus den
// vorhandenen Einträgen der letzten 30 Tage nachtragen, EP-Startwerte setzen.
let migrating3 = false;
async function migrateToV3() {
  if (migrating3 || !state.settingsLoaded || !state.completionsLoaded || !state.energyLogLoaded) return;
  if ((state.settings.version || 1) !== 2) return; // erst nach Version 2, und nur einmal
  migrating3 = true;
  try {
    const days = {};
    const add = (at, uid, values) => {
      const key = dayKey(at);
      const d = (days[key] ||= { date: key });
      const u = (d[uid] ||= { points: 0, xp: 0, energyHousehold: 0, energyOwn: 0, count: 0, minutes: 0 });
      for (const [k, v] of Object.entries(values)) u[k] += v;
    };
    const xpTotal = {};
    for (const c of state.completions) {
      const xp = (c.points || 0) * XP_PER_POINT;
      add(c.at, c.by, { points: c.points || 0, xp, energyHousehold: c.energy ?? energyOf(c), count: 1, minutes: c.minutes || 0 });
      xpTotal[c.by] = (xpTotal[c.by] || 0) + xp;
    }
    for (const e of state.energyLog) add(e.at, e.by, { energyOwn: e.energy, count: 1 });
    await runTransaction(db, async (tx) => {
      const ref = doc(db, "settings", "main");
      const snap = await tx.get(ref);
      if ((snap.data()?.version || 1) !== 2) return; // der/die andere war schneller
      for (const [key, data] of Object.entries(days)) tx.set(doc(db, "stats", key), data);
      for (const [uid, xp] of Object.entries(xpTotal)) {
        if (state.members[uid]) tx.set(doc(db, "members", uid), { xp }, { merge: true });
      }
      tx.set(ref, { version: 3 }, { merge: true });
    });
  } finally {
    migrating3 = false;
  }
}

// ---------------------------------------------------------------------
// 4. Aktionen
// ---------------------------------------------------------------------
// Tageszahlen ändern (beim Abhaken +, bei „Rückgängig“ −)
function statsChange(batch, at, uid, values, sign = 1) {
  const key = dayKey(at);
  const inc = { date: key, [uid]: {} };
  for (const [k, v] of Object.entries(values)) inc[uid][k] = increment(sign * v);
  batch.set(doc(db, "stats", key), inc, { merge: true });
}

// Wie viele EP gibt diese Aufgabe gerade?
// Nur wenn sie seit mindestens dem halben Intervall nicht erledigt wurde (gegen Mehrfach-Abhaken)
// und das Tageslimit noch nicht erreicht ist.
function xpFor(task, uid) {
  const sinceLast = Date.now() - (task.lastDoneAt || 0);
  if (task.lastDoneBy && sinceLast < intervalDays(task) * DAY * 0.5) return 0;
  const s = state.stats[todayKey()]?.[uid] || {};
  const today = (s.xp || 0) - (s.xpTodo || 0); // Todo-EP zählen nicht ins Haushalts-Limit
  return Math.max(0, Math.min(points(task.minutes) * XP_PER_POINT, XP_DAILY_CAP - today));
}

// EP für ein Todo: 5 je Punkt (1 + 1 je angefangene 10 min), höchstens 100 EP am Tag aus Todos
function todoXpFor(todo, uid) {
  const today = state.stats[todayKey()]?.[uid]?.xpTodo || 0;
  return Math.max(0, Math.min(points(todo.minutes || 15) * XP_PER_POINT_TODO, XP_TODO_DAILY_CAP - today));
}

async function completeTask(taskId) {
  const task = state.tasks.find((t) => t.id === taskId);
  if (!task) return;
  const uid = state.user.uid;
  const now = Date.now();
  const energy = energyOf(task);
  const pts = points(task.minutes);
  const xp = xpFor(task, uid);
  const values = { points: pts, xp, energyHousehold: energy, count: 1, minutes: task.minutes };

  // Für „Wo du schon mal da bist …“ unter Heute
  state.alongRoom = { room: task.room, at: now };

  const batch = writeBatch(db);
  const ref = doc(collection(db, "completions"));
  batch.set(ref, {
    taskId, taskName: task.name, room: task.room, by: uid, at: now,
    minutes: task.minutes, points: pts, energy, xp,
  });
  batch.update(doc(db, "tasks", taskId), { lastDoneAt: now, lastDoneBy: uid });
  statsChange(batch, now, uid, values);
  if (xp) batch.set(doc(db, "members", uid), { xp: increment(xp) }, { merge: true });
  await batch.commit();

  const prev = { lastDoneAt: task.lastDoneAt, lastDoneBy: task.lastDoneBy };
  state.lastAction = async () => {
    const b = writeBatch(db);
    b.delete(ref);
    b.update(doc(db, "tasks", taskId), prev);
    statsChange(b, now, uid, values, -1);
    if (xp) b.set(doc(db, "members", uid), { xp: increment(-xp) }, { merge: true });
    await b.commit();
  };
  showToast(`${task.name} erledigt · 🍃 +${pts} · 🔋 ${energy}${xp ? ` · ⭐ +${xp}` : ""}`, "Rückgängig", undoLast);
}

// Todos liegen an zwei Orten: privat (users/<ich>/todos) oder gemeinsam (sharedTodos)
const findTodo = (id) => state.todos.find((t) => t.id === id) || state.shared.find((t) => t.id === id);
const todoCol = (shared) => (shared ? collection(db, "sharedTodos") : collection(db, "users", state.user.uid, "todos"));
const todoDoc = (t) => (t.shared ? doc(db, "sharedTodos", t.id) : doc(db, "users", state.user.uid, "todos", t.id));

// Todo abhaken (eigenes oder gemeinsames). Wiederkehrende Todos springen auf den nächsten Termin.
// who: wer war dabei (bei gemeinsamen Todos). Die Energie wird aufgeteilt (aufgerundet),
// jede beteiligte Person bekommt ihren Anteil abgezogen und eigene EP (im eigenen Tageslimit).
async function completeTodo(todoId, who = null) {
  const todo = findTodo(todoId);
  if (!todo) return;
  const uid = state.user.uid;
  const now = Date.now();
  const energy = energyOf(todo);
  const people = who && who.length ? who : [uid];
  const share = Math.ceil(energy / people.length);
  const batch = writeBatch(db);
  const todoRef = todoDoc(todo);
  // Eigener Verlauf (privat): nur, wenn ich selbst dabei war
  const logRef = people.includes(uid) ? doc(collection(db, "users", uid, "log")) : null;
  if (logRef) batch.set(logRef, { title: todo.title, category: todo.category || null, at: now, minutes: todo.minutes || null, energy: share });
  const parts = people.map((p) => {
    const ref = doc(collection(db, "energyLog"));
    batch.set(ref, { by: p, at: now, energy: share }); // für die gemeinsame Energie-Anzeige, ohne Titel
    const xp = todoXpFor(todo, p);
    statsChange(batch, now, p, { energyOwn: share, count: 1, xp, xpTodo: xp });
    if (xp) batch.set(doc(db, "members", p), { xp: increment(xp) }, { merge: true });
    return { uid: p, energyLog: ref.id, energy: share, xp };
  });
  const prev = { done: !!todo.done, doneAt: todo.doneAt || null, dueDate: todo.dueDate || null, doneBy: todo.doneBy || null,
    lastDoneAt: todo.lastDoneAt || null, lastDoneTime: todo.lastDoneTime || null, doneRef: todo.doneRef || null };
  // doneRef: damit man es später in den Details wieder zurückholen kann (inkl. Energie und EP)
  const doneRef = { log: logRef?.id || null, by: uid, at: now, energy, prevDue: todo.dueDate || null, parts };
  if (todo.repeatDays) {
    // lastDoneAt/lastDoneTime: damit es heute noch unter „Erledigt“ und blass im Zeitstrahl steht
    batch.update(todoRef, { dueDate: dayKey(now + todo.repeatDays * DAY), lastDoneAt: now, lastDoneTime: todo.dueTime || null, doneRef });
  } else {
    batch.update(todoRef, { done: true, doneAt: now, doneBy: uid, doneRef });
  }
  await batch.commit();
  state.lastAction = async () => {
    const b = writeBatch(db);
    reverseDone(b, doneRef);
    b.update(todoRef, prev);
    await b.commit();
  };
  const mine = parts.find((x) => x.uid === uid);
  const shareText = people.length > 1 ? ` · je 🔋 ${share}` : ` · 🔋 ${share}`;
  showToast(`${todo.title} erledigt${shareText}${mine?.xp ? ` · ⭐ +${mine.xp}` : ""}`, "Rückgängig", undoLast);
}

// Energie, Verlauf, Statistik und EP eines erledigten Todos wieder herausnehmen
function reverseDone(batch, r) {
  const uid = state.user.uid;
  if (r.log && r.by === uid) batch.delete(doc(db, "users", uid, "log", r.log));
  const parts = r.parts || [{ uid: r.by, energyLog: r.energyLog, energy: r.energy, xp: r.xp || 0 }]; // ältere Einträge
  for (const p of parts) {
    if (p.energyLog) batch.delete(doc(db, "energyLog", p.energyLog));
    statsChange(batch, r.at, p.uid, { energyOwn: p.energy, count: 1, xp: p.xp || 0, xpTodo: p.xp || 0 }, -1);
    if (p.xp) batch.set(doc(db, "members", p.uid), { xp: increment(-p.xp) }, { merge: true });
  }
}

// Gemeinsames Todo abhaken: erst fragen, wer dabei war (alle sind vorausgewählt)
function startCompleteTodo(id) {
  const todo = findTodo(id);
  if (todo?.shared && Object.keys(state.members).length > 1) {
    state.sheet = { type: "who", id, who: Object.keys(state.members) };
    render();
    return true;
  }
  completeTodo(id);
  return false;
}

function whoSheet() {
  const sh = state.sheet;
  const todo = findTodo(sh.id);
  if (!todo) return "";
  const energy = energyOf(todo);
  const n = sh.who.length;
  const uids = [state.user.uid, ...Object.keys(state.members).filter((u) => u !== state.user.uid)];
  return `
    <div class="sheet-bg" data-action="close">
      <div class="sheet">
        ${sheetTop("Wer war dabei?")}
        <p class="muted">${esc(todo.title)} · 🔋 ${energy}. Die Energie wird auf alle aufgeteilt, die mitgemacht haben.</p>
        <div class="chips">${uids.map((u) => `
          <button type="button" class="chip ${sh.who.includes(u) ? "active" : ""}" data-action="who-toggle" data-uid="${u}">${u === state.user.uid ? "Ich" : esc(memberName(u))}</button>`).join("")}</div>
        <p class="muted">${n ? `Je 🔋 ${Math.ceil(energy / n)}` : "Tippe an, wer mitgemacht hat."}</p>
        <button class="btn" data-action="who-done" ${n ? "" : "disabled"}>✓ Erledigt</button>
        <button type="button" class="btn secondary" data-action="close">Abbrechen</button>
      </div>
    </div>`;
}

// „Doch nicht erledigt“: Todo zurückholen. Energie, Statistik und EP werden wieder herausgenommen.
async function reopenTodo(todoId) {
  const todo = findTodo(todoId);
  if (!todo) return;
  const uid = state.user.uid;
  const r = todo.doneRef;
  const batch = writeBatch(db);
  if (r && r.by === uid) reverseDone(batch, r);
  if (todo.repeatDays) {
    batch.update(todoDoc(todo), { dueDate: r?.prevDue || todayKey(), lastDoneAt: null, lastDoneTime: null, doneRef: null });
  } else {
    batch.update(todoDoc(todo), { done: false, doneAt: null, doneBy: null, doneRef: null });
  }
  await batch.commit();
  showToast(`${todo.title} ist wieder offen`);
}

async function undoLast() {
  const undo = state.lastAction;
  state.lastAction = null;
  if (undo) await undo();
}

async function saveTask(form) {
  const f = new FormData(form);
  const unit = Number(f.get("unit"));
  const robotVal = f.get("robotDays");
  const room = (f.get("newRoom") || "").trim() || f.get("room");
  const data = {
    name: f.get("name").trim(),
    room,
    minutes: Math.max(1, Number(f.get("minutes"))),
    days: Math.max(1, Math.round(Number(f.get("every")) * unit)),
    robotDays: robotVal ? Math.max(1, Math.round(Number(robotVal) * unit)) : null,
    effort: Number(f.get("effort")) || null,
    energy: Number(f.get("energy")) || null,
  };
  if (!data.name || !data.room) return alert("Bitte Name und Bereich angeben.");

  // Neuer Bereich, der als Routine angelegt werden soll
  if (f.get("newRoom") && f.get("asRoutine") && !isRoutine(room)) {
    setDoc(doc(db, "settings", "main"), { routines: [...routines(), room] }, { merge: true });
  }

  // Fenster sofort schließen, dann speichern (sonst blitzt kurz der alte Stand auf)
  const id = state.sheet.data.id;
  closeSheet();
  if (id) {
    await updateDoc(doc(db, "tasks", id), data);
    pushDownPlan({ [`t:${id}`]: { minutes: data.minutes } });
  } else {
    await addDoc(collection(db, "tasks"), { ...data, robotTask: false, lastDoneAt: Date.now(), lastDoneBy: null });
  }
}

async function deleteTask() {
  const t = state.sheet.data;
  if (!confirm(`„${t.name}“ wirklich löschen?`)) return;
  await deleteDoc(doc(db, "tasks", t.id));
  closeSheet();
}

// Dumpliste: jede Zeile wird ein eigenes Todo in „Unsortiert“
async function dumpThoughts(text, shared = false) {
  const lines = text.split("\n").map((l) => l.trim()).filter(Boolean);
  if (!lines.length) return;
  const batch = writeBatch(db);
  const now = Date.now();
  lines.forEach((title, i) => {
    batch.set(doc(todoCol(shared)), { createdBy: state.user.uid,
      title, category: null, inbox: true, done: false, createdAt: now + i,
      minutes: null, effort: null, energy: null, dueDate: null, dueTime: null, repeatDays: 0, notes: "",
    });
  });
  await batch.commit();
  showToast(shared ? `${lines.length === 1 ? "Ein Todo" : `${lines.length} Todos`} hinzugefügt`
    : lines.length === 1 ? "Notiert" : `${lines.length} Gedanken notiert`);
}

async function saveTodo(form) {
  const f = new FormData(form);
  const category = (f.get("newCategory") || "").trim() || f.get("category") || null;
  const data = {
    title: f.get("title").trim(),
    category,
    inbox: !category,
    minutes: Number(f.get("minutes")) || null,
    effort: Number(f.get("effort")) || null,
    energy: Number(f.get("energy")) || null,
    dueDate: f.get("dueDate") || null,
    dueTime: f.get("dueTime") || null,
    repeatDays: Number(f.get("repeatDays")) || 0,
    notes: f.get("notes") || "",
  };
  if (!data.title) return alert("Bitte einen Titel angeben.");
  if (data.repeatDays && !data.dueDate) data.dueDate = todayKey(); // Wiederholung braucht einen Start
  const t = state.sheet.data;
  // Uhrzeit kam aus dem Zeitstrahl: Änderungen dort im Tagesplan speichern, nicht als feste Uhrzeit
  const planned = plannedTime(t);
  const key = t.id ? `${t.shared ? "s" : "o"}:${t.id}` : null;
  let planStart; // neue Startzeit im Tagesplan, falls im Fenster geändert
  if (planned && data.dueDate === t.dueDate && !data.repeatDays === !t.repeatDays) {
    if (data.dueTime !== planned) {
      planStart = data.dueTime ? toMin(data.dueTime) : null;
      await savePlan({ slots: { [key]: data.dueTime ? toMin(data.dueTime) : deleteField() } });
    }
    data.dueTime = null;
  }
  // Länger geworden oder verschoben? Dann rutscht im Zeitstrahl alles Spätere nach hinten
  if (key && isDueToday({ ...t, ...data }) && !(t.shared && f.get("scope") !== "gemeinsam") && !(!t.shared && f.get("scope") === "gemeinsam")) {
    const o = { minutes: data.minutes || 15 };
    if (planStart !== undefined) o.start = planStart;
    if (data.dueTime) o.start = toMin(data.dueTime), o.fixed = toMin(data.dueTime);
    setTimeout(() => pushDownPlan({ [key]: o }), 0);
  }
  const shared = f.get("scope") === "gemeinsam";
  closeSheet(); // sofort schließen, dann speichern
  if (!t.id) {
    await addDoc(todoCol(shared), { ...data, done: false, createdAt: Date.now(), createdBy: state.user.uid });
  } else if (!!t.shared !== shared) {
    // In die andere Liste umziehen: dort neu anlegen, hier löschen
    const batch = writeBatch(db);
    batch.set(doc(todoCol(shared)), { ...data, done: false, createdAt: t.createdAt || Date.now(), createdBy: t.createdBy || state.user.uid });
    batch.delete(todoDoc(t));
    await batch.commit();
    showToast(shared ? "Zu den gemeinsamen Todos verschoben" : "Zu deinen Todos verschoben");
  } else {
    // Schon erledigt und Energie geändert? Dann auch Tagesenergie, Verlauf und Statistik nachziehen
    const r = t.doneRef;
    const uid = state.user.uid;
    const newEnergy = energyOf({ ...t, ...data });
    if (r && r.by === uid && newEnergy !== r.energy) {
      const b = writeBatch(db);
      const parts = r.parts || [{ uid: r.by, energyLog: r.energyLog, energy: r.energy, xp: r.xp || 0 }];
      const share = Math.ceil(newEnergy / parts.length);
      for (const p of parts) {
        b.update(doc(db, "energyLog", p.energyLog), { energy: share });
        statsChange(b, r.at, p.uid, { energyOwn: share - p.energy });
      }
      if (r.log) b.update(doc(db, "users", uid, "log", r.log), { energy: share });
      b.update(todoDoc(t), { ...data, doneRef: { ...r, energy: newEnergy, parts: parts.map((p) => ({ ...p, energy: share })) } });
      await b.commit();
    } else {
      await updateDoc(todoDoc(t), data);
    }
  }
}

async function deleteTodo() {
  const t = state.sheet.data;
  if (!confirm(`„${t.title}“ wirklich löschen?`)) return;
  await deleteDoc(todoDoc(t));
  closeSheet();
}

// Morgenfrage beantworten
async function setEnergyLevel(value) {
  await setDoc(doc(db, "members", state.user.uid), { energy: { [todayKey()]: value } }, { merge: true });
}

// Putzslot: Standardtermin und/oder nur diese Woche verschieben
async function saveSlot(form) {
  const f = new FormData(form);
  const slot = {
    weekday: Number(f.get("weekday")),
    time: f.get("time") || DEFAULT_SLOT.time,
    minutes: Math.max(15, Math.round(Number(f.get("hours")) * 60)),
  };
  const overrides = { ...(state.settings.slotOverrides || {}) };
  const weekKey = dayKey(startOfWeek());
  const moved = f.get("thisWeek");
  if (moved) overrides[weekKey] = new Date(moved).getTime();
  else delete overrides[weekKey];
  // Alte Verschiebungen aufräumen (älter als diese Woche)
  for (const k of Object.keys(overrides)) if (k < weekKey) delete overrides[k];
  closeSheet();
  await updateDoc(doc(db, "settings", "main"), { slot, slotOverrides: overrides });
  // Wer ist dabei? Fällt jemand weg, fliegt bei „Selbst wählen“ Überzähliges raus (zurück nach „Anstehend“)
  if (Object.keys(state.members).length > 1) {
    const people = f.getAll("people");
    const cur = slotState();
    const list = people.length ? people : Object.keys(state.members);
    const cap = Math.max(0, Math.ceil(slot.minutes - (cur.usedNow || 0))) * list.length;
    let selected = cur.selected;
    if (state.settings.slotMode === "manual") {
      let used = 0;
      selected = byUrgency().filter((t) => cur.selected.includes(t.id))
        .filter((t) => (used + t.minutes <= cap ? ((used += t.minutes), true) : false)).map((t) => t.id);
    }
    await saveSlotWeek({ people: list, selected });
  }
}

// Putzslot-Stand dieser Woche speichern (gilt für beide)
async function saveSlotWeek(changes) {
  const cur = slotState();
  const next = {
    weekKey: cur.weekKey, usedMin: cur.usedMin || 0, status: cur.status,
    selected: cur.selected, firstStartedAt: cur.firstStartedAt || null, startedAt: cur.startedAt || null,
    sessions: cur.sessions || 0, people: cur.people || null,
    ...changes,
  };
  await updateDoc(doc(db, "settings", "main"), { slotWeek: next });
}

// Starten oder nach einer Pause weitermachen. Nach „erledigt“ startet ein weiterer Slot mit voller Zeit.
async function startSlot() {
  const cur = slotState();
  const now = Date.now();
  if (cur.status === "done") {
    // weiterer Slot in derselben Woche: volle Zeit, Zähler bleibt
    return saveSlotWeek({ status: "running", startedAt: now, usedMin: 0, firstStartedAt: now, selected: [] });
  }
  await saveSlotWeek({ status: "running", startedAt: now, firstStartedAt: cur.firstStartedAt || now });
}

// Pausieren: die verbrauchte Zeit wird gemerkt, die Restzeit bleibt für diese Woche
async function pauseSlot() {
  const cur = slotState();
  await saveSlotWeek({ status: "paused", usedMin: cur.usedNow, startedAt: null });
}

// Fertig: Slot ist für diese Woche erledigt, der Zähler geht eins hoch
async function finishSlot() {
  const cur = slotState();
  state.slotEditing = false;
  closeSheet();
  await saveSlotWeek({ status: "done", usedMin: cur.usedNow, startedAt: null, sessions: (cur.sessions || 0) + 1 });
}

// Abbrechen: Session beenden und die Zeit wieder auf voll setzen (zählt nicht als erledigt)
async function resetSlot() {
  state.slotEditing = false;
  closeSheet();
  await saveSlotWeek({ status: "open", usedMin: 0, startedAt: null, firstStartedAt: null });
}

async function toggleSlotPick(taskId) {
  const cur = slotState();
  const selected = cur.selected.includes(taskId)
    ? cur.selected.filter((id) => id !== taskId)
    : [...cur.selected, taskId];
  await saveSlotWeek({ selected });
}

async function setStrictness(area, level) {
  await setDoc(doc(db, "settings", "main"), { strictness: { [area]: level } }, { merge: true });
}

function closeSheet() {
  state.sheet = null;
  render();
  window.scrollTo(0, state.scrollBeforeSheet || 0);
}

let toastTimer;
function showToast(text, buttonText, onButton) {
  const el = document.getElementById("toast");
  el.innerHTML = `<span>${esc(text)}</span>${buttonText ? `<button>${esc(buttonText)}</button>` : ""}`;
  el.hidden = false;
  el.style.display = "flex";
  if (onButton) el.querySelector("button").onclick = () => { hideToast(); onButton(); };
  clearTimeout(toastTimer);
  toastTimer = setTimeout(hideToast, 5000);
}
function hideToast() {
  const el = document.getElementById("toast");
  el.hidden = true;
  el.style.display = "none";
}

// Erscheinungsbild: wird pro Gerät gespeichert (jeder kann es anders haben)
function applyTheme() {
  const theme = localStorage.getItem("theme") || "auto";
  document.documentElement.dataset.theme = theme;
  const dark = theme === "dark" || (theme === "auto" && matchMedia("(prefers-color-scheme: dark)").matches);
  document.querySelector('meta[name="theme-color"]')?.setAttribute("content", dark ? "#1c1b19" : "#f6f3ee");
}
applyTheme();
matchMedia("(prefers-color-scheme: dark)").addEventListener?.("change", applyTheme);

// ---------------------------------------------------------------------
// 5. Bildschirme zeichnen
// ---------------------------------------------------------------------
function render() {
  const app = document.getElementById("app");
  if (!state.user) return (app.innerHTML = loginView());
  if (!state.members[state.user.uid]) return (app.innerHTML = nameView());

  const views = { heute: todayView, haushalt: haushaltView,
    meins: meinsView,
    einkauf: einkaufView, verlauf: historyView, einstellungen: settingsView };
  const sheets = { task: taskSheet, todo: todoSheet, slot: slotSheet, slotEnd: slotEndSheet,
    reset: resetSheet, profile: profileSheet, ai: aiSheet, aiDump: aiDumpSheet, check: checkSheet,
    shopItem: shopItemSheet, shopCat: shopCatSheet, plan: planSheet, order: orderSheet, who: whoSheet };
  // Das Fenster (.sheet-bg) scrollt selbst – Position merken, damit es beim Neuzeichnen nicht nach oben springt
  const sheetScroll = document.querySelector(".sheet-bg")?.scrollTop || 0;
  const html = headerView() + views[state.tab]() + navView() + (state.sheet ? sheets[state.sheet.type]() : "");
  if (!renderAroundTyping(app, html)) app.innerHTML = html;
  // Fenster bleibt beim Neuzeichnen an derselben Stelle
  const sheetEl = document.querySelector(".sheet-bg");
  if (sheetEl && sheetScroll) sheetEl.scrollTop = sheetScroll;
  // Solange ein Fenster offen ist, scrollt nur das Fenster, nicht die Liste dahinter
  document.body.classList.toggle("sheet-open", !!state.sheet);
  if (state.scrollToDay) {
    document.getElementById(`day-${state.scrollToDay}`)?.scrollIntoView({ block: "start" });
    state.scrollToDay = null;
  }
}

// Wird gerade in der leeren Zeile einer Einkaufs-Kategorie getippt, bleibt genau dieses Feld stehen und
// nur alles drumherum wird neu gezeichnet. Sonst würde die iPhone-Tastatur nach jedem Artikel zuklappen.
function renderAroundTyping(app, html) {
  let old = document.activeElement?.closest?.(".shop-add");
  if (!old) return false;
  const page = document.createElement("div");
  page.innerHTML = html;
  let fresh = [...page.querySelectorAll(".shop-add")].find((f) => f.dataset.cat === old.dataset.cat);
  if (!fresh) return false;
  // Von der Zeile nach außen: auf jeder Ebene die Nachbarn davor und danach austauschen
  while (old !== app) {
    while (old.previousSibling) old.previousSibling.remove();
    while (old.nextSibling) old.nextSibling.remove();
    const all = [...fresh.parentNode.childNodes];
    const at = all.indexOf(fresh);
    old.before(...all.slice(0, at));
    old.after(...all.slice(at + 1));
    old = old.parentNode;
    fresh = fresh.parentNode;
  }
  return true;
}

function loginView() {
  return `
    <h1>Haushalt</h1>
    <p class="muted">Meldet euch beide mit eurer E-Mail an.</p>
    <form id="login" class="card">
      <label>E-Mail</label><input name="email" type="email" autocomplete="email" required>
      <label>Passwort (mind. 6 Zeichen)</label><input name="password" type="password" autocomplete="current-password" required>
      <button class="btn" data-mode="login">Anmelden</button>
      <button class="btn secondary" data-mode="signup">Konto anlegen</button>
      ${state.authError ? `<p class="error">${esc(state.authError)}</p>` : ""}
    </form>`;
}

function nameView() {
  return `
    <h1>Willkommen</h1>
    <form id="name" class="card">
      <label>Wie heißt du? (wird bei „wer zuletzt“ angezeigt)</label>
      <input name="name" required maxlength="20">
      <button class="btn">Los geht’s</button>
    </form>`;
}

// Farbe einer Person (bleibt immer gleich, egal wer angemeldet ist)
function personColor(uid) {
  return Object.keys(state.members).sort().indexOf(uid) === 1 ? "var(--person-b)" : "var(--accent)";
}

// Rundes Profilbild oder Buchstabe. Antippen öffnet die Profilansicht.
function avatar(uid, { big = false } = {}) {
  const photo = state.members[uid]?.photo;
  const cls = `avatar ${big ? "big" : ""}`;
  const action = big ? "" : `data-action="profile" data-uid="${uid}"`;
  if (photo) return `<img class="${cls}" src="${esc(photo)}" alt="${esc(memberName(uid))}" ${action}>`;
  return `<div class="${cls}" style="background:${personColor(uid)}" title="${esc(memberName(uid))}" ${action}>${esc(memberName(uid)[0])}</div>`;
}

// Datum und Punkte von heute 🍃 pro Person (ich zuerst), z. B. „🍃 6 (T)  🍃 4 (L)“
function headerView() {
  const today = startOfDay(Date.now());
  const me = state.user.uid;
  const uids = [me, ...Object.keys(state.members).filter((u) => u !== me)];
  const date = new Date().toLocaleDateString("de-DE", { weekday: "long", day: "numeric", month: "long" });
  const pills = uids.map((uid) => {
    const sum = state.completions.filter((c) => c.by === uid && c.at >= today).reduce((s, c) => s + c.points, 0);
    return `<div class="pill" title="Punkte heute: ${esc(memberName(uid))}"><span class="leaf">🍃</span><b>${sum}</b>${avatar(uid)}</div>`;
  }).join("");
  return `<div class="header"><div class="muted">${esc(date)}</div><div class="balance points">${pills}</div></div>`;
}

// Eine Haushaltsaufgabe mit Haken
// showArea: Raum oder Routine dazuschreiben (überall, wo Aufgaben gemischt stehen)
function taskRow(t, { showArea = false, who = null } = {}) {
  const st = status(freshness(t));
  const last = t.lastDoneBy ? `${esc(memberName(t.lastDoneBy))}, ${agoText(t.lastDoneAt)}` : "noch nicht abgehakt";
  return `
    <div class="task">
      <button class="check" data-action="done" data-id="${t.id}" aria-label="Erledigt">✓</button>
      <div class="info" data-action="edit-task" data-id="${t.id}">
        <div class="name">${esc(t.name)}${showArea ? ` <span class="area">· ${esc(t.room)}</span>` : ""}</div>
        <div class="meta"><span class="dot ${st}"></span>${t.minutes} min · <span class="energy-text">🔋 ${energyOf(t)}</span> · ${STATUS_TEXT[st]} · ${last}</div>
        ${who ? `<div class="meta who">👤 ${who === state.user.uid ? "Ich" : esc(memberName(who))}</div>` : ""}
      </div>
    </div>`;
}

// Ein eigenes Todo mit Haken
function todoRow(t, opts = {}) {
  const parts = [];
  if (t.dueDate) parts.push(`<span class="${t.dueDate < todayKey() ? "overdue" : ""}">${esc(dueText(t))}</span>`);
  if (t.repeatDays) parts.push("↻");
  if (t.minutes) parts.push(`${t.minutes} min`);
  parts.push(`<span class="energy-text">🔋 ${energyOf(t)}</span>`);
  if (t.notes) parts.push("📝");
  if (t.shared && opts.showShared) parts.unshift("👥");
  return `
    <div class="task">
      <button class="check" data-action="todo-done" data-id="${t.id}" aria-label="Erledigt">✓</button>
      <div class="info" data-action="edit-todo" data-id="${t.id}">
        <div class="name">${esc(t.title)}</div>
        <div class="meta">${parts.join(" · ")}</div>
      </div>
    </div>`;
}

// Energie-Karte: Morgenfrage oder Balken „34 von 75“
// Aufgaben, die für den Putzslot dieser Woche ausgewählt sind, solange er nicht vorbei ist.
// Die stehen nur in der Putzslot-Karte, nicht zusätzlich unter Haushalt oder Anstehend.
function slotOwnedIds() {
  const slot = slotState();
  if (slot.status === "done") return [];
  // „Automatisch“: die Aufgaben, die der Slot gerade vorschlägt; „Selbst wählen“: die ausgewählten
  if (state.settings.slotMode !== "manual") return slotSuggestions(slot.capMin).map((t) => t.id);
  return slot.selected;
}

// Haushaltsaufgaben, die ich mir für heute geholt habe (und heute noch nicht erledigt sind)
function pulledTasks() {
  const ids = state.plan?.pull || [];
  const today = startOfDay(Date.now());
  const owned = slotOwnedIds();
  return visibleTasks().filter((t) => ids.includes(t.id) && !owned.includes(t.id) && !((t.lastDoneAt || 0) >= today && t.lastDoneBy))
    .sort((a, b) => freshness(a) - freshness(b));
}

// „Anstehend“: fällige Haushaltsaufgaben, die noch nicht im Tag sind, und Todos ohne Datum
function pendingLists() {
  const ids = state.plan?.pull || [];
  const owned = slotOwnedIds();
  const tasks = visibleTasks().filter((t) => status(freshness(t)) === "due" && !ids.includes(t.id) && !owned.includes(t.id))
    .sort((a, b) => freshness(a) - freshness(b));
  const todos = [...state.todos, ...state.shared].filter((t) => !t.done && !t.dueDate)
    .sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0));
  return { tasks, todos };
}

// In den heutigen Tag holen: Haushaltsaufgabe in den Tagesplan, Todo bekommt das heutige Datum
async function pullIntoToday(key) {
  const [kind, id] = key.split(":");
  if (kind === "t") await savePlan({ pull: [...new Set([...(state.plan?.pull || []), id])] });
  else {
    const todo = findTodo(id);
    if (todo) await updateDoc(todoDoc(todo), { dueDate: todayKey() });
  }
}

// Was heute eingeplant ist: geholte Haushaltsaufgaben und Todos für heute
function todayLists() {
  const due = pulledTasks();
  const todos = [...state.todos, ...state.shared].filter(isDueToday)
    .sort((a, b) => (a.dueDate + (a.dueTime || "")).localeCompare(b.dueDate + (b.dueTime || "")));
  return { due, todos, need: [...due, ...todos].reduce((s, x) => s + energyOf(x), 0) };
}

function energyCard() {
  const me = state.user.uid;
  const budget = energyBudget(me);
  if (budget == null) {
    return `
      <div class="card energy-card">
        <div class="energy-title">🔋 Wie voll ist dein Akku heute?</div>
        <div class="choice">${LEVELS.map((l) =>
          `<button class="btn secondary" data-action="level" data-value="${l.value}">${l.label}<small>${l.value}</small></button>`).join("")}</div>
      </div>`;
  }
  const spent = spentToday(me);
  const pct = Math.min(100, Math.round((spent / budget) * 100));
  const partner = partnerUid();
  const pBudget = partner ? energyBudget(partner) : null;
  const partnerLine = partner
    ? `<div class="muted">${esc(memberName(partner))}: ${pBudget == null ? "Akku heute noch nicht angegeben" : `${spentToday(partner)} von ${pBudget}`}</div>` : "";
  return `
    <div class="card energy-card">
      <div class="room-head" data-action="toggle-week">
        <span class="energy-title">🔋 ${spent} von ${budget} Energie</span>
        <span class="muted">Woche ${state.showWeek ? "▾" : "▸"}</span>
      </div>
      <div class="bar energy-bar" data-action="toggle-week"><div style="width:${pct}%"></div></div>
      <div class="row-between">
        <span class="muted">${spent >= budget ? "Akku leer. Alles Weitere ist Bonus." : `Noch ${budget - spent} übrig`} · Heute geplant: 🔋 ${todayLists().need}</span>
        <button class="link small" data-action="change-level">ändern</button>
      </div>
      ${partnerLine}
      ${state.showWeek ? weekChart(me) : ""}
    </div>`;
}

// Wochenansicht: ein Balken pro Tag (verbraucht im Verhältnis zum Akku des Tages)
function weekChart(uid) {
  const start = startOfWeek();
  let total = 0;
  const cols = WEEKDAYS.map((name, i) => {
    const from = start + i * DAY; // (Zeitumstellung: höchstens 1 Stunde Versatz, fürs Diagramm egal)
    const dayStart = startOfDay(from + DAY / 2);
    const spent = energySpent(uid, dayStart, startOfDay(dayStart + DAY + DAY / 2));
    const budget = energyBudget(uid, dayKey(dayStart)) ?? DEFAULT_LEVEL;
    total += spent;
    const h = Math.min(100, Math.round((spent / budget) * 100));
    const isToday = dayKey(dayStart) === todayKey();
    return `<div class="day ${isToday ? "today" : ""}">
      <div class="col"><div style="height:${h}%"></div></div>
      <div class="num">${spent || ""}</div><div class="lbl">${name.slice(0, 2)}</div></div>`;
  }).join("");
  return `<div class="week">${cols}</div><div class="muted">Diese Woche: ${total} Energie verbraucht</div>`;
}

// Putzslot-Karte. Auf „Heute“ kompakt (compact), im Haushalt-Tab vollständig.
// Zugeklappt öffnet ein Tipp irgendwo auf die Kachel die Aufgabenliste (zum Planen vor dem Start).
function slotCard({ compact = false } = {}) {
  const slot = slotState();
  const isToday = dayKey(slot.at) === todayKey();
  const when = `${isToday ? "heute" : dateText(slot.at, { weekday: "short", day: "numeric", month: "numeric" })}, ${timeText(slot.at)}`;
  const isSunday = daysLeftInWeek() === 1;
  const sessionsText = slot.sessions ? `${slot.sessions}× erledigt diese Woche` : "";

  // Erledigt: kurzer Hinweis mit Zähler, ein weiterer Slot ist möglich
  if (slot.status === "done") {
    return `
      <div class="card slot done">
        <div class="room-head"><span class="name">✓ Putzslot diese Woche erledigt${slot.sessions > 1 ? ` (${slot.sessions}×)` : ""}</span>
          <button class="link" data-action="slot-start">Weiteren starten</button></div>
      </div>`;
  }

  const left = `noch ${durationText(slot.leftMin)} übrig · ${daysLeftText()}`;

  if (slot.status === "running") {
    return `
      <div class="card slot running">
        <div class="room-head"><span class="name">⏱ Putzslot läuft${slot.sessions ? ` · ${slot.sessions + 1}. Mal` : ""}</span><span class="slot-left">noch ${durationText(slot.leftMin)}</span></div>
        <div class="bar"><div class="fresh" style="width:${Math.round((slot.leftMin / slot.minutes) * 100)}%"></div></div>
        ${slotTaskList(slot)}
        <div class="row">
          <button class="btn secondary" data-action="slot-pause">Pausieren</button>
          <button class="btn secondary" data-action="slot-end">Beenden</button>
        </div>
      </div>`;
  }

  // Offen oder pausiert
  const paused = slot.status === "paused";
  const past = !paused && Date.now() > slot.at;
  const title = paused ? "⏸ Putzslot pausiert" : `🧹 Putzslot ${past ? "noch offen" : esc(when)}`;
  const warn = isSunday && slot.leftMin > 0 ? `<p class="hint">Heute ist der letzte Tag der Woche.</p>` : "";
  const open = state.slotOpen;
  const startBtn = `<button class="link" data-action="slot-start">${paused ? "Weitermachen" : "Starten"}</button>`;
  // Zugeklappt: ganze Kachel tippbar. Aufgeklappt: nur der Kopf (damit Tipps in der Liste nichts zuklappen)
  const cardAction = open ? "" : `data-action="slot-toggle"`;
  const headAction = open ? `data-action="slot-toggle"` : "";
  const picked = state.settings.slotMode === "manual" ? slotSelectedOpen(slot).length : slotSuggestions(slot.capMin).length;
  const more = `<span class="muted small">${open ? "▾" : picked ? `▸ ${picked} Aufgabe${picked === 1 ? "" : "n"} geplant` : "▸ Aufgaben planen"}</span>`;

  if (compact) {
    return `
      <div class="card slot tappable" ${cardAction}>
        <div class="room-head" ${headAction}><span class="name">${title}</span>${startBtn}</div>
        <div class="row-between" ${headAction}><span class="muted">${left}</span>${more}</div>
        ${sessionsText ? `<div class="muted">${sessionsText}</div>` : ""}
        ${warn}
        ${open ? slotTaskList(slot) : ""}
      </div>`;
  }
  return `
    <div class="card slot tappable" ${cardAction}>
      <div class="room-head" ${headAction}>
        <span class="name">${title}</span>
        <span class="muted">${paused ? "" : `${durationText(slot.minutes)}${slot.moved ? " · verschoben" : ""}`}</span>
      </div>
      <div class="row-between" ${headAction}><span class="muted">${left}${!paused && past ? ` · geplant war ${esc(when)}` : ""}</span>${more}</div>
      ${sessionsText ? `<div class="muted">${sessionsText}</div>` : ""}
      ${warn}
      ${open ? slotTaskList(slot) : ""}
      <div class="row">
        <button class="btn secondary" data-action="${paused ? "slot-end" : "slot-edit"}">${paused ? "Beenden" : "Verschieben"}</button>
        <button class="btn" data-action="slot-start">${paused ? "Weitermachen" : "Jetzt starten"}</button>
      </div>
    </div>`;
}

// Abfrage beim Beenden: fertig oder abbrechen?
function slotEndSheet() {
  const slot = slotState();
  return `
    <div class="sheet-bg" data-action="close">
      <div class="sheet">
        ${sheetTop("Putzslot beenden")}
        <p class="muted">Bisher ${durationText(slot.usedNow)} geputzt, noch ${durationText(slot.leftMin)} übrig.</p>
        <button class="btn" data-action="slot-finish">Fertig: Slot für diese Woche abschließen</button>
        <p class="muted small-note">Zählt als erledigt. Ein weiterer Slot ist trotzdem möglich.</p>
        <button class="btn secondary" data-action="slot-reset">Abbrechen und Zeit zurücksetzen</button>
        <p class="muted small-note">Die Session zählt nicht, die volle Zeit steht wieder zur Verfügung.</p>
        <button class="btn secondary" data-action="close">Weiter putzen</button>
      </div>
    </div>`;
}

// Aufgabenliste im Putzslot: Modus „Automatisch“ oder „Selbst wählen“
// Wer ist dabei und wie viel Aufgabenzeit ergibt das?
function peopleLine(slot) {
  if (Object.keys(state.members).length < 2) return "";
  const names = slot.people.map((u) => (u === state.user.uid ? "Ich" : memberName(u))).join(" + ");
  return `<div class="row-between people-line"><span class="muted">👥 ${esc(names)} · ${durationText(slot.capMin)} Aufgabenzeit</span>
    <button class="link small" data-action="slot-edit">ändern</button></div>`;
}

// Aufgaben fair verteilen: die längsten zuerst, jeweils an die Person mit am wenigsten Minuten
function assignPeople(tasks, people) {
  if (!people || people.length < 2) return {};
  const load = Object.fromEntries(people.map((u) => [u, 0]));
  const who = {};
  for (const t of [...tasks].sort((a, b) => b.minutes - a.minutes)) {
    const u = people.reduce((best, x) => (load[x] < load[best] ? x : best), people[0]);
    who[t.id] = u;
    load[u] += t.minutes;
  }
  return who;
}

function slotTaskList(slot) {
  const manual = state.settings.slotMode === "manual";
  const modes = `
    <div class="segmented small">
      <button class="${!manual ? "active" : ""}" data-action="slot-mode" data-mode="auto">Automatisch</button>
      <button class="${manual ? "active" : ""}" data-action="slot-mode" data-mode="manual">Selbst wählen</button>
    </div>`;

  if (!manual) {
    const tasks = slotSuggestions(slot.capMin);
    const who = assignPeople(tasks, slot.people);
    return modes + peopleLine(slot) + (tasks.length
      ? `<div class="muted">Die dringendsten Aufgaben, die in die restliche Zeit passen:</div>
         <div class="room-tasks">${tasks.map((t) => taskRow(t, { showArea: true, who: who[t.id] })).join("")}</div>`
      : `<div class="muted">Nichts Fälliges mehr, das in die Zeit passt. Stark!</div>`);
  }

  // Selbst wählen: Auswahl nur im Bearbeiten-Modus änderbar (damit Scrollen nichts verstellt)
  if (state.slotEditing) {
    const picked = new Set(slot.selected);
    const sum = byUrgency().filter((t) => picked.has(t.id)).reduce((s, t) => s + t.minutes, 0);
    const rows = byUrgency().map((t) => {
      const st = status(freshness(t));
      return `
        <div class="pick ${picked.has(t.id) ? "selected" : ""}" data-action="slot-pick" data-id="${t.id}">
          <span class="box">${picked.has(t.id) ? "✓" : ""}</span>
          <div class="info"><div class="name">${esc(t.name)} <span class="area">· ${esc(t.room)}</span></div>
          <div class="meta"><span class="dot ${st}"></span>${t.minutes} min · ${STATUS_TEXT[st]}</div></div>
        </div>`;
    }).join("");
    return modes + peopleLine(slot) + `
      <div class="row-between sticky-sum"><span class="${sum > slot.capMin ? "overdue" : "muted"}">Ausgewählt: ${durationText(sum)} von ${durationText(slot.capMin)}</span>
        <button class="btn small" data-action="slot-edit-picks">Fertig</button></div>
      <div class="muted">Oben stehen die dringendsten. Tippe an, was du machen willst.</div>
      <div class="room-tasks">${rows}</div>`;
  }
  const open = slotSelectedOpen(slot);
  const who = assignPeople(open, slot.people);
  return modes + peopleLine(slot) + `
    <div class="row-between"><span class="muted">${open.length ? `${open.length} ausgewählt` : "Noch nichts ausgewählt"}</span>
      <button class="link" data-action="slot-edit-picks">Auswahl bearbeiten</button></div>
    ${open.length ? `<div class="room-tasks">${open.map((t) => taskRow(t, { showArea: true, who: who[t.id] })).join("")}</div>` : ""}`;
}

// „Heute“: alles Fällige aus dem Haushalt und meine Todos für heute, ohne Obergrenze
function todayView() {
  const { due, todos, need } = todayLists();

  // Hinweis, wenn alles zusammen mehr Energie braucht, als heute übrig ist
  const me = state.user.uid;
  const budget = energyBudget(me);
  let hint = "";
  if (budget != null) {
    const left = budget - spentToday(me);
    if (left > 0 && need > left) {
      hint = `<p class="hint">Alles zusammen bräuchte 🔋 ${need}, du hast noch ${left}. Such dir aus, was heute wirklich wichtig ist. Der Rest darf warten.</p>`;
    }
  }

  if (state.heuteView === "zeit") return timelineView();
  return `
    <h1>Heute</h1>
    ${heuteSwitch()}
    ${slotCard({ compact: true })}
    ${energyCard()}
    ${hint}
    ${!due.length && !todos.length ? `<div class="card empty">Noch nichts eingeplant. Hol dir unten etwas aus „Anstehend“ oder lass dir den Tag vorschlagen.</div>` : ""}
    ${due.length ? `<h2>Haushalt</h2><div class="card">${due.map((t) => taskRow(t, { showArea: true })).join("")}</div>` : ""}
    ${alongCard()}
    ${todos.length ? `<h2>Todos</h2><div class="card">${todos.map((t) => todoRow(t, { showShared: true })).join("")}</div>` : ""}
    ${pendingSection()}
    ${doneSection()}`;
}

// Unten in „Heute“: „Anstehend (n)“ zum Aufklappen, mit „＋ Heute“ pro Eintrag
function pendingSection() {
  const { tasks, todos } = pendingLists();
  const n = tasks.length + todos.length;
  if (!n) return "";
  const row = (key, title, meta, edit) => `
    <div class="task pending-row">
      <div class="info" ${edit}><div class="name">${esc(title)}</div><div class="meta">${meta}</div></div>
      <button class="btn small secondary" data-action="pull" data-key="${esc(key)}">＋ Heute</button>
    </div>`;
  return `
    <button class="link done-toggle" data-action="toggle-pending">Anstehend (${n}) ${state.showPending ? "▾" : "▸"}</button>
    ${state.showPending ? `<div class="card pending-list">
      ${tasks.length ? `<button class="btn small ai-btn" data-action="plan-suggest">✨ Tag vorschlagen</button>` : ""}
      ${tasks.length ? `<div class="muted small-note">Haushalt · fällig</div>` : ""}
      ${tasks.map((t) => row(`t:${t.id}`, t.name, `${esc(t.room)} · ${t.minutes} min · 🔋 ${energyOf(t)}`, `data-action="edit-task" data-id="${t.id}"`)).join("")}
      ${todos.length ? `<div class="muted small-note">Todos ohne Datum</div>` : ""}
      ${todos.map((t) => row(`${t.shared ? "s" : "o"}:${t.id}`, t.title, `${t.shared ? "👥 · " : ""}${t.category ? esc(t.category) + " · " : ""}🔋 ${energyOf(t)}`, `data-action="edit-todo" data-id="${t.id}"`)).join("")}
    </div>` : ""}`;
}

// Unten in „Heute“: was in den letzten 24 Stunden erledigt wurde, zum Aufklappen
function doneSection() {
  const done = recentDone();
  if (!done.length) return "";
  return `
    <button class="link done-toggle" data-action="toggle-done">Erledigt (${done.length}) ${state.showDone ? "▾" : "▸"}</button>
    ${state.showDone ? `<div class="card done-list">${done.map((t) => `
      <div class="task done-row">
        <span class="check on">✓</span>
        <div class="info" data-action="edit-todo" data-id="${t.id}">
          <div class="name">${esc(t.title)}</div>
          <div class="meta">${t.shared ? "👥 · " : ""}erledigt ${minText(new Date(doneTime(t)).getHours() * 60 + new Date(doneTime(t)).getMinutes())}${dayKey(doneTime(t)) !== todayKey() ? " (gestern)" : ""}</div>
        </div>
      </div>`).join("")}
      <p class="muted small-note">Verschwindet hier nach 24 Stunden.</p></div>` : ""}`;
}

// Nach dem Abhaken: bald fällige Aufgaben im selben Raum gleich mitmachen (höchstens 3, 10 Minuten lang)
function alongCard() {
  const a = state.alongRoom;
  if (!a || Date.now() - a.at > 10 * 60 * 1000) return "";
  const soon = visibleTasks().filter((t) => t.room === a.room && status(freshness(t)) === "soon")
    .sort((x, y) => freshness(x) - freshness(y)).slice(0, 3);
  if (!soon.length) return "";
  return `
    <div class="card along-card">
      <div class="row-between"><b>Wo du schon mal dabei bist · ${esc(a.room)}</b>
        <button class="link" data-action="along-close" aria-label="Ausblenden">✕</button></div>
      <p class="muted small-note">Das ist bald dran und passt gerade gut dazu:</p>
      ${soon.map((t) => taskRow(t)).join("")}
    </div>`;
}

// Umschalter oben in „Heute“
function heuteSwitch() {
  const zeit = state.heuteView === "zeit";
  return `
    <div class="segmented">
      <button class="${!zeit ? "active" : ""}" data-action="heute-view" data-view="liste">Liste</button>
      <button class="${zeit ? "active" : ""}" data-action="heute-view" data-view="zeit">Zeitstrahl</button>
    </div>`;
}

// ----- Zeitstrahl -----

const PX_PER_MIN = 1.8;   // Höhe auf dem Bildschirm pro Minute
const GAP_MIN = 5;        // kleine Pause zwischen zwei Blöcken beim Vorschlagen
const toMin = (hhmm) => { const [h, m] = String(hhmm).split(":").map(Number); return h * 60 + (m || 0); };
const minText = (min) => `${String(Math.floor(min / 60)).padStart(2, "0")}:${String(Math.round(min % 60)).padStart(2, "0")}`;
const nowMin = () => { const d = new Date(); return d.getHours() * 60 + d.getMinutes(); };

// Mein Tag: von wann bis wann (Standard 7 bis 22 Uhr, in den Optionen änderbar)
function myDay() {
  const d = state.members[state.user.uid]?.day || {};
  return { start: toMin(d.start || "07:00"), end: toMin(d.end || "22:00") };
}

const taskItem = (t) => ({ key: `t:${t.id}`, id: t.id, title: t.name, sub: t.room, minutes: t.minutes || 10,
  energy: energyOf(t), kind: "task" });

// Alles, was heute Zeit braucht: fällige Haushaltsaufgaben, Todos für heute, der Putzslot
function dayItems() {
  const items = [];
  const slot = slotState();
  const slotToday = dayKey(slot.at) === todayKey() && slot.status !== "done";
  if (slotToday) {
    const d = new Date(slot.at);
    items.push({ key: "slot", title: "🧹 Putzslot", minutes: slot.leftMin || slot.minutes, energy: 0, kind: "slot",
      fixed: d.getHours() * 60 + d.getMinutes() });
  }
  // Haushaltsaufgaben, die ich mir für heute geholt habe
  pulledTasks().forEach((t) => items.push(taskItem(t)));
  [...state.todos, ...state.shared].filter(isDueToday).forEach((t) => items.push({
    key: `${t.shared ? "s" : "o"}:${t.id}`, id: t.id, title: t.title, sub: t.shared ? "👥 gemeinsam" : t.category || "",
    minutes: t.minutes || 15, energy: energyOf(t), kind: "todo", fixed: t.dueTime ? toMin(t.dueTime) : null }));
  const plan = state.plan || {};
  const skip = plan.skip || [];
  return items.filter((i) => !skip.includes(i.key)).map((i) => ({
    ...i, start: plan.slots?.[i.key] ?? i.fixed ?? null,
  }));
}

async function savePlan(changes) {
  await setDoc(doc(db, "users", state.user.uid, "plan", todayKey()), changes, { merge: true });
}

// „Tag vorschlagen“: Fälliges der Reihe nach in freie Lücken legen, bis der Akku voll verplant ist
async function suggestDay() {
  // Erst was schon im Tag ist, dann Fälliges aus „Anstehend“ (dringendstes zuerst)
  const items = [...dayItems(), ...pendingLists().tasks.map((t) => ({ ...taskItem(t), pending: true }))];
  const pull = [...(state.plan?.pull || [])];
  const { start, end } = myDay();
  const from = Math.max(start, Math.ceil(nowMin() / 15) * 15);
  const busy = items.filter((i) => i.start != null).map((i) => [i.start, i.start + i.minutes]);
  const me = state.user.uid;
  const budget = energyBudget(me);
  let energyLeft = budget == null ? Infinity : budget - spentToday(me)
    - items.filter((i) => i.start != null && i.start + i.minutes > nowMin()).reduce((s, i) => s + i.energy, 0);
  const slots = { ...(state.plan?.slots || {}) };
  let placed = 0, skipped = 0;
  for (const it of items.filter((i) => i.start == null)) {
    if (it.energy > energyLeft) { skipped++; continue; }
    // erste Lücke suchen, in die es passt
    let t = from;
    for (const [a, b] of [...busy].sort((x, y) => x[0] - y[0])) {
      if (t + it.minutes <= a) break;
      if (b + GAP_MIN > t) t = Math.max(t, b + GAP_MIN);
    }
    if (t + it.minutes > end) { skipped++; continue; }
    slots[it.key] = t;
    if (it.pending) pull.push(it.id);
    busy.push([t, t + it.minutes]);
    energyLeft -= it.energy;
    placed++;
  }
  await savePlan({ slots, pull });
  showToast(placed
    ? `${placed} eingeplant${skipped ? `, ${skipped} passen heute nicht mehr rein` : ""}`
    : "Heute passt nichts mehr rein, und das ist okay.");
}

// Blättern im Zeitstrahl: ‹ Heute · Morgen › (bis 7 Tage voraus)
const TL_MAX_DAYS = 7;
function dayNav() {
  const d = state.tlDay || 0;
  const ms = startOfDay(Date.now()) + d * DAY + DAY / 2; // Mittag, damit Zeitumstellung nicht stört
  const title = d === 0 ? "Heute" : d === 1 ? "Morgen" : dateText(ms, { weekday: "short", day: "numeric", month: "numeric" });
  return `
    <div class="day-nav">
      <button class="link" data-action="tl-day" data-step="-1" ${d === 0 ? "disabled" : ""} aria-label="Tag zurück">‹</button>
      <h1>${esc(title)}</h1>
      <button class="link" data-action="tl-day" data-step="1" ${d >= TL_MAX_DAYS ? "disabled" : ""} aria-label="Tag vor">›</button>
    </div>`;
}

// Putzslot an einem bestimmten Tag (Standardtermin oder für diese Woche verschoben)
function slotOnDay(dayMs) {
  const slot = { ...DEFAULT_SLOT, ...(state.settings.slot || {}) };
  const week = startOfWeek(dayMs);
  const override = state.settings.slotOverrides?.[dayKey(week)];
  let at = override;
  if (!at) {
    const [h, m] = slot.time.split(":").map(Number);
    const d = new Date(week);
    d.setDate(d.getDate() + Number(slot.weekday));
    d.setHours(h, m, 0, 0);
    at = d.getTime();
  }
  if (dayKey(at) !== dayKey(dayMs)) return null;
  const d = new Date(at);
  return { start: d.getHours() * 60 + d.getMinutes(), minutes: slot.minutes };
}

// Ein späterer Tag: nur anzeigen, was schon feststeht (Todos mit diesem Datum, Putzslot).
// Kein „Tag vorschlagen“, keine Reihenfolge, damit Vorausplanen nicht zur Beschäftigung wird.
function futureTimelineView() {
  const { start, end } = myDay();
  const dayMs = startOfDay(Date.now()) + state.tlDay * DAY + DAY / 2;
  const key = dayKey(dayMs);
  const todos = [...state.todos, ...state.shared].filter((t) => !t.done && t.dueDate === key);
  const timed = todos.filter((t) => t.dueTime).map((t) => ({ id: t.id, title: t.title, kind: "todo",
    start: toMin(t.dueTime), minutes: t.minutes || 15, energy: energyOf(t), sub: t.shared ? "👥 gemeinsam" : "" }));
  const slot = slotOnDay(dayMs);
  if (slot) timed.push({ title: "🧹 Putzslot", kind: "slot", start: slot.start, minutes: slot.minutes, energy: 0 });
  const loose = todos.filter((t) => !t.dueTime);
  const y = (min) => (min - start) * PX_PER_MIN;
  const hours = [];
  for (let h = Math.ceil(start / 60); h * 60 <= end; h++) hours.push(`<div class="tl-hour" style="top:${y(h * 60)}px"><span>${String(h).padStart(2, "0")}</span></div>`);
  const blocks = timed.filter((i) => i.start + i.minutes > start && i.start < end).map((i) => `
    <div class="tl-block ${i.kind} ${i.minutes < 25 ? "short" : ""}" style="top:${y(Math.max(i.start, start))}px;height:${Math.max(18, (i.start + i.minutes - Math.max(i.start, start)) * PX_PER_MIN - 2)}px"
         ${i.id ? `data-action="edit-todo" data-id="${i.id}"` : ""}>
      <div class="tl-title">${esc(i.title)}</div>
      <div class="tl-meta">${minText(i.start)}–${minText(i.start + i.minutes)} · ${durationText(i.minutes)}${i.energy ? ` · 🔋 ${i.energy}` : ""}</div>
    </div>`).join("");
  const need = todos.reduce((s, t) => s + energyOf(t), 0);
  return `
    ${dayNav()}
    ${heuteSwitch()}
    <div class="muted tl-sum">${todos.length ? `${todos.length} Todo${todos.length === 1 ? "" : "s"} · 🔋 ${need}.` : "Noch nichts eingetragen."} Planen kannst du den Tag, wenn er da ist.</div>
    ${loose.length ? `
      <h2>Ohne Uhrzeit <span class="muted">${loose.length}</span></h2>
      <div class="card tl-loose">${loose.map((t) => `
        <div class="tl-chip todo" data-action="edit-todo" data-id="${t.id}">
          <b>${esc(t.title)}</b><span class="muted">${durationText(t.minutes || 15)} · 🔋 ${energyOf(t)}</span></div>`).join("")}
      </div>` : ""}
    <div class="card timeline" style="height:${(end - start) * PX_PER_MIN + 20}px">${hours.join("")}${blocks}</div>`;
}

function timelineView() {
  if (state.tlDay > 0) return futureTimelineView();
  const items = dayItems();
  const { start, end } = myDay();
  const now = nowMin();
  const planned = items.filter((i) => i.start != null).sort((a, b) => a.start - b.start);
  const loose = items.filter((i) => i.start == null);
  const plannedMin = planned.filter((i) => i.start + i.minutes > now).reduce((s, i) => s + Math.min(i.minutes, i.start + i.minutes - Math.max(now, i.start)), 0);
  const freeMin = Math.max(0, end - Math.max(now, start) - plannedMin);
  // Jetzt dran: was gerade läuft oder als Nächstes kommt; sonst das Wichtigste ohne Uhrzeit
  const next = planned.find((i) => i.start + i.minutes > now) || loose[0];

  // Sichtbar ab einer Stunde vor jetzt (Vergangenes muss man nicht sehen)
  // Mit „Früher anzeigen“ ab Tagesbeginn
  const lateTop = Math.min(Math.max(start, Math.floor((now - 60) / 60) * 60), end - 60);
  const top = state.tlEarly ? Math.min(start, lateTop) : lateTop;
  const earlyBtn = lateTop > start
    ? `<button class="link tl-early" data-action="tl-early">${state.tlEarly ? "Vergangenes ausblenden ▴" : `Früher anzeigen (ab ${minText(start)}) ▾`}</button>` : "";
  const height = (end - top) * PX_PER_MIN;
  const y = (min) => (min - top) * PX_PER_MIN;
  const hours = [];
  for (let h = Math.ceil(top / 60); h * 60 <= end; h++) hours.push(`<div class="tl-hour" style="top:${y(h * 60)}px"><span>${String(h).padStart(2, "0")}</span></div>`);
  // Hat etwas vor dem sichtbaren Bereich angefangen, wird nur der sichtbare Rest gezeichnet
  const blocks = planned.filter((i) => i.start + i.minutes > top && i.start < end).map((i) => `
    <div class="tl-block ${i.kind} ${i.minutes < 25 ? "short" : ""} ${i.start + i.minutes <= now ? "past" : ""} ${next && next.key === i.key ? "next" : ""}"
         style="top:${y(Math.max(i.start, top))}px;height:${Math.max(18, (i.start + i.minutes - Math.max(i.start, top)) * PX_PER_MIN - 2)}px" data-action="plan-item" data-key="${esc(i.key)}">
      <div class="tl-title">${esc(i.title)}</div>
      <div class="tl-meta">${minText(i.start)}–${minText(i.start + i.minutes)} · ${durationText(i.minutes)}${i.energy ? ` · 🔋 ${i.energy}` : ""}</div>
    </div>`).join("");
  const plan = state.plan || {};
  const doneBlocks = recentDone().filter((t) => dayKey(doneTime(t)) === todayKey()).map((t) => {
    const key = `${t.shared ? "s" : "o"}:${t.id}`;
    const time = t.done ? t.dueTime : t.lastDoneTime;
    const at = plan.slots?.[key] ?? (time ? toMin(time) : null);
    if (at == null) return "";
    const mins = t.minutes || 15;
    if (at + mins <= top || at >= end) return "";
    return `
    <div class="tl-block todo done-block ${mins < 25 ? "short" : ""}" style="top:${y(Math.max(at, top))}px;height:${Math.max(18, (at + mins - Math.max(at, top)) * PX_PER_MIN - 2)}px" data-action="edit-todo" data-id="${t.id}">
      <div class="tl-title">✓ ${esc(t.title)}</div>
      <div class="tl-meta">${minText(at)}–${minText(at + mins)} · erledigt</div>
    </div>`;
  }).join("");
  const nowLine = now >= top && now <= end ? `<div class="tl-now" style="top:${y(now)}px"></div>` : "";

  const doneBtn = (i) => i.kind === "slot"
    ? `<button class="btn" data-action="tab" data-tab="haushalt">Zum Putzslot</button>`
    : `<button class="btn" data-action="plan-done" data-key="${esc(i.key)}">✓ Erledigt</button>`;

  return `
    ${dayNav()}
    ${heuteSwitch()}
    ${next ? `
      <div class="card now-card">
        <div class="muted">${next.start == null ? "Als Nächstes" : next.start <= now ? "Jetzt dran" : `Als Nächstes um ${minText(next.start)}`}</div>
        <div class="now-title">${esc(next.title)}</div>
        <div class="muted">${durationText(next.minutes)}${next.energy ? ` · 🔋 ${next.energy}` : ""}${next.sub ? ` · ${esc(next.sub)}` : ""}</div>
        ${doneBtn(next)}
      </div>` : `<div class="card empty">Für heute ist nichts mehr offen. Genieß es.</div>`}
    <div class="row-between tl-sum"><span class="muted">Geplant ${durationText(plannedMin)} · frei ${durationText(freeMin)}</span>
      ${loose.length || pendingLists().tasks.length ? `<button class="btn small ai-btn" data-action="plan-suggest">✨ Tag vorschlagen</button>` : ""}</div>
    ${planned.filter((i) => i.start + i.minutes > now).length > 1
      ? `<button class="btn secondary" data-action="plan-order">⠿ Reihenfolge ändern</button>` : ""}
    ${loose.length ? `
      <h2>Noch ohne Uhrzeit <span class="muted">${loose.length}</span></h2>
      <div class="card tl-loose">${loose.map((i) => `
        <div class="tl-chip ${i.kind}" data-action="plan-item" data-key="${esc(i.key)}">
          <b>${esc(i.title)}</b><span class="muted">${durationText(i.minutes)}${i.energy ? ` · 🔋 ${i.energy}` : ""}</span></div>`).join("")}
      </div>` : ""}
    ${earlyBtn}
    <div class="card timeline" style="height:${height + 20}px">${hours.join("")}${doneBlocks}${blocks}${nowLine}</div>`;
}

// Antippen eines Blocks: Uhrzeit setzen, aus dem Plan nehmen, erledigen
function planSheet() {
  const it = dayItems().find((i) => i.key === state.sheet.key);
  if (!it) return "";
  const { start } = myDay();
  const suggestion = it.start ?? Math.max(start, Math.ceil(nowMin() / 15) * 15);
  return `
    <div class="sheet-bg" data-action="close">
      <form id="plan" class="sheet">
        ${sheetTop(it.title)}
        <p class="muted">${durationText(it.minutes)}${it.energy ? ` · 🔋 ${it.energy}` : ""}${it.sub ? ` · ${esc(it.sub)}` : ""}</p>
        <label>Uhrzeit</label>
        <input name="time" type="time" step="300" value="${minText(suggestion)}">
        <button class="btn">Einplanen</button>
        ${it.start != null ? `<button type="button" class="btn secondary" data-action="plan-unset" data-key="${esc(it.key)}">Uhrzeit entfernen</button>` : ""}
        ${it.kind !== "slot" ? `<button type="button" class="btn energy" data-action="plan-done" data-key="${esc(it.key)}">✓ Erledigt</button>` : ""}
        <button type="button" class="btn secondary" data-action="plan-skip" data-key="${esc(it.key)}">Heute nicht</button>
      </form>
    </div>`;
}

// Reihenfolge ändern: Geplantes als Liste, mit dem Griff ziehen, Uhrzeiten werden neu berechnet.
// Feste Termine (Todo mit Uhrzeit, Putzslot) bleiben, wo sie sind.
const isAnchor = (i) => i.fixed != null && state.plan?.slots?.[i.key] == null;

function orderSheet() {
  const items = dayItems();
  const byKey = Object.fromEntries(items.map((i) => [i.key, i]));
  const anchors = items.filter((i) => i.start != null && isAnchor(i));
  return `
    <div class="sheet-bg" data-action="close">
      <div class="sheet">
        ${sheetTop("Reihenfolge ändern")}
        <p class="muted">Zieh die Aufgaben am Griff ⠿ in die Reihenfolge, in der du sie machen willst. Die Uhrzeiten rechnet die App danach neu aus.</p>
        <div class="card order-list">${state.sheet.order.map((k) => byKey[k] ? `
          <div class="task order-item" data-key="${esc(k)}">
            <div class="info"><div class="name">${esc(byKey[k].title)}</div><div class="meta">${durationText(byKey[k].minutes)}</div></div>
            <span class="drag-handle" data-order-drag aria-label="Verschieben">⠿</span>
          </div>` : "").join("")}</div>
        ${anchors.length ? `<p class="muted small-note">Feste Termine bleiben: ${anchors.map((i) => `${esc(i.title)} um ${minText(i.start)}`).join(", ")}</p>` : ""}
        <button class="btn" data-action="order-save">Übernehmen</button>
        <button type="button" class="btn secondary" data-action="close">Abbrechen</button>
      </div>
    </div>`;
}

function openOrder() {
  const now = nowMin();
  const order = dayItems().filter((i) => i.start != null && i.start + i.minutes > now && !isAnchor(i))
    .sort((a, b) => a.start - b.start).map((i) => i.key);
  state.sheet = { type: "order", order };
  render();
}

// Nach einer Änderung (z. B. längere Dauer): was sich überschneidet, rutscht nach hinten.
// Feste Termine bleiben stehen, nichts wird nach vorne gezogen. override: {key: {minutes, start}}
async function pushDownPlan(override = {}) {
  const now = nowMin();
  const items = dayItems().map((i) => ({ ...i, ...(override[i.key] || {}) }))
    .filter((i) => i.start != null && i.start + i.minutes > now)
    .sort((a, b) => a.start - b.start || isAnchor(b) - isAnchor(a));
  const anchors = items.filter(isAnchor).map((i) => [i.start, i.start + i.minutes]);
  const slots = {};
  let prevEnd = -Infinity;
  for (const it of items) {
    let s = it.start;
    if (!isAnchor(it) && s < prevEnd) {
      s = prevEnd + GAP_MIN;
      // nicht in einen festen Termin hineinschieben
      for (const [a, b] of anchors) if (s < b && s + it.minutes > a) s = b + GAP_MIN;
      slots[it.key] = s;
    }
    prevEnd = Math.max(prevEnd, s + it.minutes);
  }
  if (Object.keys(slots).length) {
    await savePlan({ slots });
    showToast("Die Zeiten danach sind nach hinten gerutscht");
  }
}

async function saveOrder() {
  const items = dayItems();
  const byKey = Object.fromEntries(items.map((i) => [i.key, i]));
  const order = state.sheet.order.filter((k) => byKey[k]);
  const anchors = items.filter((i) => i.start != null && isAnchor(i)).map((i) => [i.start, i.start + i.minutes]);
  // Start: frühestens jetzt, sonst der bisher früheste Beginn
  let t = Math.max(Math.ceil(nowMin() / 5) * 5, Math.min(...order.map((k) => byKey[k].start ?? Infinity)));
  if (!Number.isFinite(t)) t = Math.ceil(nowMin() / 5) * 5;
  const slots = { ...(state.plan?.slots || {}) };
  for (const k of order) {
    const it = byKey[k];
    // an festen Terminen vorbeischieben
    for (const [a, b] of [...anchors].sort((x, y) => x[0] - y[0])) {
      if (t < b && t + it.minutes > a) t = b + GAP_MIN;
    }
    slots[k] = t;
    t += it.minutes + GAP_MIN;
  }
  closeSheet();
  await savePlan({ slots });
  showToast("Neue Reihenfolge übernommen");
}

// Ziehen in der Reihenfolge-Liste
let orderDrag = null;
document.addEventListener("pointerdown", (e) => {
  const handle = e.target.closest?.("[data-order-drag]");
  if (!handle) return;
  e.preventDefault();
  orderDrag = handle.closest(".order-item");
  orderDrag.classList.add("dragging-order");
});
document.addEventListener("pointermove", (e) => {
  if (!orderDrag) return;
  e.preventDefault();
  const list = orderDrag.parentElement;
  const rows = [...list.querySelectorAll(".order-item")].filter((r) => r !== orderDrag);
  const after = rows.find((r) => e.clientY < r.getBoundingClientRect().top + r.offsetHeight / 2);
  if (after) list.insertBefore(orderDrag, after); else list.appendChild(orderDrag);
}, { passive: false });
document.addEventListener("pointerup", () => {
  if (!orderDrag) return;
  orderDrag.classList.remove("dragging-order");
  state.sheet.order = [...orderDrag.parentElement.querySelectorAll(".order-item")].map((r) => r.dataset.key);
  orderDrag = null;
});

// Erledigt aus dem Zeitstrahl heraus
function completePlanItem(key) {
  const [kind, id] = key.split(":");
  if (kind === "t") completeTask(id);
  else if (kind === "o" || kind === "s") startCompleteTodo(id);
}

// „Haushalt“: Putzslot, Umschalter Räume / Routinen, Bereiche mit Balken
function haushaltView() {
  const wantRoutines = state.haushaltView === "routinen";
  const areas = {};
  for (const t of visibleTasks()) {
    if (isRoutine(t.room) === wantRoutines) (areas[t.room] ||= []).push(t);
  }

  const cards = Object.entries(areas).map(([area, tasks]) => {
    const fill = areaFill(tasks);
    const st = status(fill);
    const dueCount = tasks.filter((t) => status(freshness(t)) === "due").length;
    const open = state.openAreas.has(area);
    const sorted = [...tasks].sort((a, b) => freshness(a) - freshness(b));
    const level = state.settings.strictness?.[area] || "normal";
    return { area, fill, html: `
      <div class="card">
        <div class="room-head" data-action="toggle-area" data-area="${esc(area)}">
          <span class="name">${esc(area)}</span>
          <span class="muted">${dueCount ? `${dueCount} dran` : STATUS_TEXT[st]} ${open ? "▾" : "▸"}</span>
        </div>
        <div class="bar" data-action="toggle-area" data-area="${esc(area)}"><div class="${st}" style="width:${Math.round(fill * 100)}%"></div></div>
        ${open ? `
          <div class="room-tasks">${sorted.map(taskRow).join("")}</div>
          <div class="area-foot">
            <label class="inline">Anspruch
              <select data-action="strictness" data-area="${esc(area)}">
                ${Object.entries(STRICTNESS).map(([k, v]) => `<option value="${k}" ${k === level ? "selected" : ""}>${v.label}</option>`).join("")}
              </select>
              <span class="muted"> · ${STRICTNESS[level].hint}</span>
            </label>
            <button class="link" data-action="new-task" data-area="${esc(area)}">+ Aufgabe</button>
          </div>` : ""}
      </div>` };
  });
  cards.sort((a, b) => a.fill - b.fill); // leerste Bereiche oben

  // Räume: oben die Wohnung, darunter „Drumherum“ (Balkon, Keller, Garage, Garten)
  let list;
  if (wantRoutines) list = cards.map((c) => c.html).join("");
  else {
    const inside = cards.filter((c) => !OUTSIDE.includes(c.area)).map((c) => c.html).join("");
    const outside = cards.filter((c) => OUTSIDE.includes(c.area)).map((c) => c.html).join("");
    list = (inside ? `<h2>Wohnung</h2>${inside}` : "") + (outside ? `<h2>Drumherum</h2>${outside}` : "");
  }

  return `
    <h1>Haushalt</h1>
    ${slotCard()}
    <div class="segmented">
      <button class="${!wantRoutines ? "active" : ""}" data-action="haushalt-view" data-view="raeume">Räume</button>
      <button class="${wantRoutines ? "active" : ""}" data-action="haushalt-view" data-view="routinen">Routinen</button>
    </div>
    ${list || `<div class="card empty">Noch nichts hier.</div>`}
    <button class="btn secondary" data-action="new-task">+ Eigene Aufgabe</button>
    <button class="btn secondary" data-action="check-open-sheet">Stand erfassen</button>
    <p class="muted small-note">Damit stellst du für alle Räume auf einmal ein, wie dringend gerade was ist. Praktisch für den Anfang oder nach einer langen Pause.</p>`;
}

// Rubriken in fester Reihenfolge: erst die vorgeschlagenen, dann eigene alphabetisch
function allCategories(list = state.todos) {
  const used = list.map((t) => t.category).filter(Boolean);
  const extra = [...new Set(used)].filter((c) => !CATEGORIES.includes(c)).sort((a, b) => a.localeCompare(b));
  return [...CATEGORIES, ...extra];
}

// „Meins“: Dumpliste oben, darunter offene Todos nach Rubrik gruppiert
const isShared = () => state.todoScope === "gemeinsam";
const scopeList = () => (isShared() ? state.shared : state.todos);

function meinsView() {
  const list = scopeList();
  const open = list.filter((t) => !t.done);
  const byDue = (a, b) =>
    (a.dueDate || "9999").localeCompare(b.dueDate || "9999") || (a.createdAt || 0) - (b.createdAt || 0);

  const groups = [];
  const inbox = open.filter((t) => t.inbox || !t.category).sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0));
  if (inbox.length) groups.push(["Unsortiert", inbox, true]);
  for (const cat of allCategories(list)) {
    const items = open.filter((t) => !t.inbox && t.category === cat).sort(byDue);
    if (items.length) groups.push([cat, items, false]);
  }

  return `
    <h1>Todos</h1>
    ${scopeSwitch()}
    <p class="muted">${isShared() ? "👥 Ihr seht und bearbeitet diese Liste beide." : "🔒 Nur du siehst diesen Bereich."}</p>
    <form id="dump" class="card">
      ${state.settings.ai ? `
      <textarea name="text" rows="6" placeholder="Was schwirrt dir im Kopf? Schreib einfach drauflos, gern wild durcheinander. Die KI macht daraus Todos.">${esc(state.dumpText)}</textarea>
      <button class="btn ai-btn" data-how="ai" ${state.aiBusy ? "disabled" : ""}>${state.aiBusy ? "KI denkt nach …" : "✨ Mit KI zu Todos machen"}</button>
      <button class="btn secondary" data-how="plain">Ohne KI notieren</button>
      <p class="muted small-note">Ohne KI wird jede Zeile ein eigenes Todo.</p>` : `
      <textarea name="text" rows="3" placeholder="Was schwirrt dir im Kopf? Ein Gedanke pro Zeile.">${esc(state.dumpText)}</textarea>
      <button class="btn">In die Liste</button>`}
    </form>
    ${groups.map(([name, items, isInbox]) => `
      <div class="row-between group-head"><h2>${esc(name)} <span class="muted">${items.length}</span></h2>
        ${isInbox && state.settings.ai ? `<button class="btn small ai-btn" data-action="ai-sort" ${state.aiBusy ? "disabled" : ""}>${state.aiBusy ? "KI sortiert …" : "✨ Sortieren"}</button>` : ""}</div>
      ${isInbox ? `<p class="muted">Tippe auf einen Eintrag, um ihm eine Rubrik zu geben${state.settings.ai ? ", oder lass die KI Vorschläge machen" : ""}.</p>` : ""}
      <div class="card ${isInbox ? "inbox" : ""}">${items.map((t) => todoRow(t)).join("")}</div>`).join("")
    || `<div class="card empty">${isShared() ? "Gerade nichts Gemeinsames offen." : "Kopf ist leer. Schön!"}</div>`}
    <button class="btn secondary" data-action="new-todo">+ Aufgabe hinzufügen</button>`;
}

// Umschalter oben in „Todos“: private oder gemeinsame Liste
function scopeSwitch() {
  const shared = state.todoScope === "gemeinsam";
  const openShared = state.shared.filter((t) => !t.done).length;
  return `
    <div class="segmented">
      <button class="${!shared ? "active" : ""}" data-action="todo-scope" data-scope="meine">🔒 Meine</button>
      <button class="${shared ? "active" : ""}" data-action="todo-scope" data-scope="gemeinsam">👥 Gemeinsam${openShared ? ` (${openShared})` : ""}</button>
    </div>`;
}

// ----- Einkaufsliste (gemeinsam, mit KI-Kategorien) -----

const NO_CAT = "Sonstiges";
const SHOP_KEEP_MS = 24 * 60 * 60 * 1000; // Abgehaktes wird nach 24 Stunden gelöscht

// Eigene Kategorien bleiben dauerhaft (für den ganzen Haushalt)
const ownShopCats = () => state.settings.shopCategories || [];
// Was passiert mit Abgehaktem bei mir? "korb" (Standard) oder "stehen"
const shopDoneMode = () => state.members[state.user.uid]?.shopDone || "korb";

// Kategorien, die es gerade gibt: eigene immer, KI-Kategorien nur solange darin etwas sichtbar ist
// (oder in ihrer leeren Zeile noch angefangener Text steht)
function shopCategories(visible) {
  const own = ownShopCats();
  const drafts = Object.keys(state.shopDrafts).filter((c) => state.shopDrafts[c].trim());
  const temp = [...new Set([...visible.map((i) => i.category || NO_CAT), ...drafts])]
    .filter((c) => !own.includes(c) && c !== NO_CAT).sort((a, b) => a.localeCompare(b));
  const hasLoose = visible.some((i) => !i.category || i.category === NO_CAT) || drafts.includes(NO_CAT);
  return [...own, ...temp, ...(hasLoose ? [NO_CAT] : [])];
}

function einkaufView() {
  const items = [...state.shopping].sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0));
  const keep = shopDoneMode() === "stehen";
  const inList = items.filter((i) => !i.done || keep);   // in den Kategorien sichtbar
  const basket = keep ? [] : items.filter((i) => i.done);  // unten im Korb
  const anyDone = items.some((i) => i.done);
  const own = ownShopCats();
  const row = (i) => `
    <div class="task shop-item ${i.done ? "in-cart" : ""}" data-item="${i.id}">
      <button class="check" data-action="shop-toggle" data-id="${i.id}" aria-label="${i.done ? "Zurück auf die Liste" : "Abhaken"}">✓</button>
      <div class="info" data-action="shop-edit" data-id="${i.id}"><div class="name">${esc(i.name)}</div>
        ${i.addedBy && i.addedBy !== state.user.uid ? `<div class="meta">von ${esc(memberName(i.addedBy))}</div>` : ""}</div>
      ${i.done ? "" : `<span class="drag-handle" data-drag="${i.id}" aria-label="Verschieben">⠿</span>`}
    </div>`;
  // Leere Zeile am Ende jeder Kategorie: Name eintippen, Enter, fertig (ohne KI)
  const addRow = (cat) => `
    <form class="task shop-add" data-cat="${esc(cat)}">
      <span class="check" aria-hidden="true"></span>
      <input name="name" value="${esc(state.shopDrafts[cat] || "")}" placeholder="Neuer Artikel" aria-label="Neuer Artikel in ${esc(cat)}" autocomplete="off" enterkeyhint="done">
      <button class="btn small-btn" aria-label="Hinzufügen">+</button>
    </form>`;
  const cards = shopCategories(inList).map((cat) => {
    const list = inList.filter((i) => (i.category || NO_CAT) === cat);
    return `
      <div class="shop-cat" data-cat="${esc(cat)}">
        <div class="row-between group-head"><h2>${esc(cat)} ${own.includes(cat) ? `<span class="muted own-mark">📌</span>` : ""}
          <span class="muted">${list.filter((i) => !i.done).length || ""}</span></h2>
          ${own.includes(cat) ? `<button class="link" data-action="shop-cat-edit" data-cat="${esc(cat)}">bearbeiten</button>` : ""}</div>
        <div class="card">${list.map(row).join("")}${addRow(cat)}</div>
      </div>`;
  }).join("");
  return `
    <h1>Einkauf</h1>
    <form id="shop" class="card row">
      <input name="name" placeholder="z. B. Hafermilch, Äpfel, Zahnpasta" autocomplete="off" ${state.shopBusy ? "disabled" : ""}>
      <button class="btn small-btn ${state.settings.ai ? "ai-btn" : ""}" ${state.shopBusy ? "disabled" : ""}>${state.shopBusy ? "…" : "+"}</button>
    </form>
    ${state.settings.ai ? `<p class="muted small-note">✨ Die KI sortiert neue Artikel in Kategorien. Mehrere mit Komma trennen.</p>` : ""}
    ${cards || `<div class="card empty">Nichts auf der Liste.</div>`}
    ${basket.length ? `
      <div class="shop-cat">
        <div class="row-between group-head"><h2>Im Korb <span class="muted">${basket.length}</span></h2></div>
        <div class="card">${basket.map(row).join("")}</div>
      </div>` : ""}
    <div class="shop-actions">
      <button class="btn secondary" data-action="shop-cat-new">+ Eigene Kategorie</button>
      ${anyDone ? `<button class="btn secondary" data-action="shop-clear">Korb leeren</button>` : ""}
    </div>
    <p class="muted small-note">Abgehaktes wird nach 24 Stunden gelöscht. In den Optionen stellst du ein, ob es bei dir in den Korb wandert oder durchgestrichen stehen bleibt.</p>`;
}

// „Milch, Eier“ → einzelne Artikel
const splitItems = (text) => text.split(/[,\n]/).map((x) => x.trim()).filter(Boolean);

async function addShopping(text) {
  if (!text.trim() || state.shopBusy) return;
  let items = splitItems(text).map((name) => ({ name, category: null }));
  if (state.settings.ai) {
    state.shopBusy = true;
    render();
    try {
      const token = await state.user.getIdToken();
      const existing = [...new Set(state.shopping.filter((i) => !i.done).map((i) => i.category).filter(Boolean))];
      const res = await fetch(AI_URL, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({ mode: "shop", text, own: ownShopCats(), existing }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || `Fehler ${res.status}`);
      if (data.items?.length) items = data.items;
    } catch (err) {
      showToast(`KI ging gerade nicht, Artikel stehen unter „${NO_CAT}“`);
    } finally {
      state.shopBusy = false;
    }
  }
  await saveShopItems(items);
  render();
  document.querySelector("#shop input")?.focus(); // gleich das Nächste eintippen
}

// Artikel in die Datenbank schreiben
function saveShopItems(items) {
  const batch = writeBatch(db);
  const now = Date.now();
  items.forEach((i, n) => batch.set(doc(collection(db, "shopping")),
    { name: i.name, category: i.category && i.category !== NO_CAT ? i.category : null, done: false, addedBy: state.user.uid, createdAt: now + n }));
  return batch.commit();
}

// Leere Zeile einer Kategorie: Artikel direkt dort anlegen, ohne KI. Auch hier trennt ein Komma mehrere.
function addToShopCat(form) {
  const category = form.dataset.cat;
  const input = form.elements.name;
  const items = splitItems(input.value).map((name) => ({ name, category }));
  if (!items.length) return;
  // Feld sofort leeren und nicht auf den Server warten, damit es auch bei schlechtem Netz im Laden klappt
  input.value = "";
  delete state.shopDrafts[category];
  input.focus(); // gleich das Nächste eintippen
  saveShopItems(items).catch((err) => { console.error(err); showToast("Speichern hat nicht geklappt"); });
}

async function toggleShopping(id) {
  const item = state.shopping.find((i) => i.id === id);
  if (item) await updateDoc(doc(db, "shopping", id), { done: !item.done, doneAt: item.done ? null : Date.now() });
}

async function clearShopping() {
  const done = state.shopping.filter((i) => i.done);
  await inChunks(done, (b, i) => b.delete(doc(db, "shopping", i.id)));
}

// Abgehaktes, das älter als 24 Stunden ist, aufräumen (macht jedes Gerät, das die Liste sieht)
function cleanupShopping() {
  const old = state.shopping.filter((i) => i.done && i.doneAt && Date.now() - i.doneAt > SHOP_KEEP_MS);
  if (old.length) inChunks(old, (b, i) => b.delete(doc(db, "shopping", i.id))).catch(console.error);
}

// Verschieben mit „Rückgängig“ (falls aus Versehen gezogen; die alte Rubrik kommt mit dem Artikel zurück)
async function moveShopping(id, cat) {
  const item = state.shopping.find((i) => i.id === id);
  const before = item?.category || null;
  await updateDoc(doc(db, "shopping", id), { category: cat === NO_CAT ? null : cat });
  if (item) {
    state.lastAction = () => updateDoc(doc(db, "shopping", id), { category: before });
    showToast(`${item.name} → ${cat}`, "Rückgängig", undoLast);
  }
}

// Artikel antippen: Name ändern, Kategorie wählen, löschen
function shopItemSheet() {
  const i = state.shopping.find((x) => x.id === state.sheet.id);
  if (!i) return "";
  const keep = shopDoneMode() === "stehen";
  const cats = shopCategories(state.shopping.filter((x) => !x.done || keep));
  return `
    <div class="sheet-bg" data-action="close">
      <form id="shopItem" class="sheet">
        ${sheetTop("Artikel")}
        <label>Name</label><input name="name" value="${esc(i.name)}" required>
        <label>Kategorie</label>
        <select name="category">${cats.map((c) => `<option ${c === (i.category || NO_CAT) ? "selected" : ""}>${esc(c)}</option>`).join("")}</select>
        <button class="btn">Speichern</button>
        <button type="button" class="btn danger" data-action="shop-del" data-id="${i.id}">Löschen</button>
        <button type="button" class="btn secondary" data-action="close">Abbrechen</button>
      </form>
    </div>`;
}

// Eigene Kategorie anlegen, umbenennen oder löschen
function shopCatSheet() {
  const old = state.sheet.cat || "";
  return `
    <div class="sheet-bg" data-action="close">
      <form id="shopCat" class="sheet">
        ${sheetTop(old ? "Eigene Kategorie" : "Neue eigene Kategorie")}
        <p class="muted">Eigene Kategorien bleiben dauerhaft, auch wenn sie leer sind. Die KI nutzt sie, wenn der Name eindeutig passt.</p>
        <label>Name</label><input name="name" value="${esc(old)}" placeholder="z. B. Wochenmarkt" required>
        <button class="btn">Speichern</button>
        ${old ? `<button type="button" class="btn danger" data-action="shop-cat-del">Kategorie löschen</button>` : ""}
        <button type="button" class="btn secondary" data-action="close">Abbrechen</button>
      </form>
    </div>`;
}

async function saveShopCat(form) {
  const name = new FormData(form).get("name").trim();
  const old = state.sheet.cat;
  closeSheet();
  if (!name || name === NO_CAT) return;
  const own = ownShopCats().filter((c) => c !== old && c !== name);
  const list = old ? ownShopCats().map((c) => (c === old ? name : c)).filter((c, i, a) => a.indexOf(c) === i) : [...own, name];
  await setDoc(doc(db, "settings", "main"), { shopCategories: list }, { merge: true });
  // Beim Umbenennen die Artikel mitnehmen
  if (old && old !== name) {
    const moved = state.shopping.filter((i) => i.category === old);
    await inChunks(moved, (b, i) => b.update(doc(db, "shopping", i.id), { category: name }));
  }
}

async function deleteShopCat() {
  const cat = state.sheet.cat;
  closeSheet();
  // Artikel bleiben, landen dann (falls keine KI-Kategorie mehr passt) unter „Sonstiges“
  await setDoc(doc(db, "settings", "main"), { shopCategories: ownShopCats().filter((c) => c !== cat) }, { merge: true });
}

// Ziehen und Ablegen: am Griff ⠿ anfassen, über eine andere Kategorie ziehen, loslassen
let drag = null;
document.addEventListener("pointerdown", (e) => {
  const handle = e.target.closest?.("[data-drag]");
  if (!handle) return;
  e.preventDefault();
  const row = handle.closest(".shop-item");
  const ghost = row.cloneNode(true);
  ghost.classList.add("drag-ghost");
  ghost.style.width = `${row.offsetWidth}px`;
  document.body.appendChild(ghost);
  row.classList.add("dragging");
  drag = { id: handle.dataset.drag, row, ghost, dy: e.clientY - row.getBoundingClientRect().top };
  moveGhost(e);
});
function moveGhost(e) {
  drag.ghost.style.transform = `translate(${drag.row.getBoundingClientRect().left}px, ${e.clientY - drag.dy}px)`;
  document.querySelectorAll(".shop-cat.drop-target").forEach((el) => el.classList.remove("drop-target"));
  drag.ghost.style.display = "none";
  const over = document.elementFromPoint(e.clientX, e.clientY)?.closest(".shop-cat[data-cat]");
  drag.ghost.style.display = "";
  over?.classList.add("drop-target");
  drag.over = over?.dataset.cat || null;
}
document.addEventListener("pointermove", (e) => { if (drag) { e.preventDefault(); moveGhost(e); } }, { passive: false });
document.addEventListener("pointerup", () => {
  if (!drag) return;
  const { id, over, ghost, row } = drag;
  drag = null;
  ghost.remove();
  row.classList.remove("dragging");
  document.querySelectorAll(".shop-cat.drop-target").forEach((el) => el.classList.remove("drop-target"));
  const item = state.shopping.find((i) => i.id === id);
  if (item && over && over !== (item.category || NO_CAT)) moveShopping(id, over);
});

// ----- Stand erfassen: wie dringend ist was gerade? -----

// Vier einfache Stufen; daraus wird „zuletzt erledigt“ zurückgerechnet
const CHECK_LEVELS = [
  ["clean", "Sauber", 0.9], ["ok", "Geht so", 0.5], ["soon", "Bald dran", 0.15], ["due", "Dringend", -0.2],
];

// Aus dem Balken die passende Stufe ablesen (für die Anzeige „so steht es gerade“)
function levelOf(f) {
  return f > 0.7 ? "clean" : f > 0.3 ? "ok" : f > 0 ? "soon" : "due";
}

function checkSheet() {
  const sh = state.sheet;
  const areas = {};
  for (const t of visibleTasks()) (areas[t.room] ||= []).push(t);
  const names = Object.keys(areas).sort((a, b) =>
    (isRoutine(a) - isRoutine(b)) || (OUTSIDE.includes(a) - OUTSIDE.includes(b)) || a.localeCompare(b));
  // active = gerade neu ausgewählt; now = so steht es im Moment (gestrichelt umrandet)
  const chips = (attrs, picked, now) => `<div class="check-chips">${CHECK_LEVELS.map(([k, label]) =>
    `<button type="button" class="chip ${k} ${picked === k ? "active" : ""} ${!picked && now === k ? "now" : ""}" ${attrs} data-level="${k}">${label}</button>`).join("")}</div>`;
  const cards = names.map((area) => {
    const open = sh.open.includes(area);
    const level = sh.areas[area];
    return `
      <div class="card check-area">
        <div class="row-between"><b>${esc(area)}</b>
          <button type="button" class="link" data-action="check-open" data-area="${esc(area)}">${open ? "Weniger ▾" : "Einzeln ▸"}</button></div>
        ${chips(`data-action="check-area" data-area="${esc(area)}"`, level, levelOf(areaFill(areas[area])))}
        ${open ? areas[area].map((t) => `
          <div class="check-task"><div class="name">${esc(t.name)}</div>
            ${chips(`data-action="check-task" data-id="${t.id}"`, sh.tasks[t.id] || level, levelOf(freshness(t)))}</div>`).join("") : ""}
      </div>`;
  }).join("");
  const n = visibleTasks().filter((t) => sh.tasks[t.id] || sh.areas[t.room]).length;
  return `
    <div class="sheet-bg" data-action="close">
      <div class="sheet">
        ${sheetTop("Stand erfassen")}
        <p class="muted">Wie sieht es gerade aus? Tippe pro Raum eine Stufe an. Unter „Einzeln“ kannst du einzelne Aufgaben anders einstellen. Was du nicht antippst, bleibt wie es ist. Gestrichelt umrandet ist, wie es gerade steht.</p>
        ${cards}
        <button class="btn" data-action="check-save" ${n ? "" : "disabled"}>${n} Aufgabe${n === 1 ? "" : "n"} übernehmen</button>
        <button type="button" class="btn secondary" data-action="close">Abbrechen</button>
      </div>
    </div>`;
}

async function saveCheck() {
  const sh = state.sheet;
  const factor = Object.fromEntries(CHECK_LEVELS.map(([k, , f]) => [k, f]));
  const now = Date.now();
  const list = visibleTasks().filter((t) => sh.tasks[t.id] || sh.areas[t.room]);
  closeSheet();
  // „zuletzt erledigt“ so setzen, dass der Balken zur gewählten Stufe passt
  await inChunks(list, (b, t) => {
    const f = factor[sh.tasks[t.id] || sh.areas[t.room]];
    b.update(doc(db, "tasks", t.id), { lastDoneAt: Math.round(now - (1 - f) * intervalDays(t) * DAY), lastDoneBy: null });
  });
  showToast(`Stand für ${list.length} Aufgaben übernommen`);
}

// ----- Statistik -----

const MONTHS = ["Jan", "Feb", "Mär", "Apr", "Mai", "Jun", "Jul", "Aug", "Sep", "Okt", "Nov", "Dez"];

// Gewählter Zeitraum (Woche, Monat oder Jahr) mit seinen Balken (Tage oder Monate)
function statsRange() {
  const now = new Date();
  const off = state.statsOffset;
  const buckets = [];
  let from, to, label;
  if (state.statsPeriod === "woche") {
    const d = new Date(startOfWeek());
    d.setDate(d.getDate() + off * 7);
    from = d.getTime();
    for (let i = 0; i < 7; i++) {
      const a = new Date(from); a.setDate(a.getDate() + i);
      const b = new Date(a); b.setDate(b.getDate() + 1);
      buckets.push({ from: a.getTime(), to: b.getTime(), label: WEEKDAYS[i].slice(0, 2) });
    }
    to = buckets[6].to;
    label = off === 0 ? "Diese Woche" : off === -1 ? "Letzte Woche"
      : `${dateText(from, { day: "numeric", month: "numeric" })} – ${dateText(to - DAY, { day: "numeric", month: "numeric", year: "2-digit" })}`;
  } else if (state.statsPeriod === "monat") {
    const first = new Date(now.getFullYear(), now.getMonth() + off, 1);
    from = first.getTime();
    to = new Date(first.getFullYear(), first.getMonth() + 1, 1).getTime();
    for (let a = new Date(first); a.getTime() < to; a.setDate(a.getDate() + 1)) {
      const b = new Date(a); b.setDate(b.getDate() + 1);
      const day = a.getDate();
      buckets.push({ from: a.getTime(), to: b.getTime(), label: day === 1 || day % 5 === 0 ? String(day) : "" });
    }
    label = first.toLocaleDateString("de-DE", { month: "long", year: "numeric" });
  } else {
    const year = now.getFullYear() + off;
    from = new Date(year, 0, 1).getTime();
    to = new Date(year + 1, 0, 1).getTime();
    for (let m = 0; m < 12; m++) {
      buckets.push({ from: new Date(year, m, 1).getTime(), to: new Date(year, m + 1, 1).getTime(), label: MONTHS[m][0] });
    }
    label = String(year);
  }
  return { from, to, label, buckets };
}

// Summen einer Person zwischen „from“ und „to“ aus den Tageszahlen
function sumStats(uid, from, to) {
  const sum = { points: 0, xp: 0, energyHousehold: 0, energyOwn: 0, count: 0, minutes: 0, budgetSum: 0, budgetDays: 0 };
  for (let d = new Date(from); d.getTime() < to; d.setDate(d.getDate() + 1)) {
    const key = dayKey(d.getTime());
    const v = state.stats[key]?.[uid];
    if (v) for (const k of Object.keys(v)) if (k in sum) sum[k] += v[k] || 0;
    const budget = energyBudget(uid, key);
    if (budget != null) { sum.budgetSum += budget; sum.budgetDays++; }
  }
  return sum;
}

// Balkendiagramm als SVG. series: [{ color, values }]; stacked = übereinander statt nebeneinander
function barChart(labels, series, { stacked = false, unit = "" } = {}) {
  const W = 340, H = 130, top = 14, bottom = 18;
  const n = labels.length;
  const totals = labels.map((_, i) => stacked
    ? series.reduce((s, ser) => s + ser.values[i], 0)
    : Math.max(...series.map((ser) => ser.values[i])));
  const max = Math.max(1, ...totals);
  const slot = W / n;
  const barW = stacked ? Math.max(2, slot * 0.6) : Math.max(1.5, (slot * 0.7) / series.length);
  const y = (v) => H - bottom - (v / max) * (H - top - bottom);
  let bars = "";
  labels.forEach((_, i) => {
    let base = 0;
    series.forEach((ser, j) => {
      const v = ser.values[i];
      if (!v) return;
      const x = stacked ? i * slot + (slot - barW) / 2 : i * slot + (slot - barW * series.length) / 2 + j * barW;
      const y1 = stacked ? y(base + v) : y(v);
      const y0 = stacked ? y(base) : y(0);
      bars += `<rect x="${x.toFixed(1)}" y="${y1.toFixed(1)}" width="${barW.toFixed(1)}" height="${Math.max(0.5, y0 - y1).toFixed(1)}" rx="1.5" fill="${ser.color}"/>`;
      base += v;
    });
  });
  const texts = labels.map((l, i) => l
    ? `<text x="${(i * slot + slot / 2).toFixed(1)}" y="${H - 4}" text-anchor="middle">${esc(l)}</text>` : "").join("");
  return `<svg class="chart" viewBox="0 0 ${W} ${H}" role="img">
    <line x1="0" x2="${W}" y1="${y(0)}" y2="${y(0)}" class="axis"/>
    <text x="0" y="10" class="max">${Math.round(max)}${unit}</text>
    ${bars}${texts}</svg>`;
}

// Gibt es eine stressige Phase dieser Person im Zeitraum?
function stressNote(uid, from, to) {
  const phases = state.members[uid]?.stress || [];
  const hit = phases.filter((p) => keyToMs(p.from) < to && (!p.to || keyToMs(p.to) + DAY > from));
  if (!hit.length) return "";
  const p = hit[hit.length - 1];
  const since = dateText(keyToMs(p.from), { day: "numeric", month: "numeric" });
  return `<div class="muted">😮‍💨 ${esc(memberName(uid))}: stressige Phase ${p.to ? `${since} – ${dateText(keyToMs(p.to), { day: "numeric", month: "numeric" })}` : `seit ${since}`}</div>`;
}

// Verlauf: Zeitraum wählen, Zahlen für mich, die andere Person und gemeinsam, Grafiken, Einträge
function historyView() {
  const me = state.user.uid;
  const partner = partnerUid();
  const people = partner ? [me, partner] : [me];
  const range = statsRange();
  const filter = state.historyFilter;

  const periods = [["woche", "Woche"], ["monat", "Monat"], ["jahr", "Jahr"]].map(([id, label]) =>
    `<button class="${state.statsPeriod === id ? "active" : ""}" data-action="stats-period" data-period="${id}">${label}</button>`).join("");

  // Zahlen-Tabelle
  const sums = Object.fromEntries(people.map((u) => [u, sumStats(u, range.from, range.to)]));
  const totalPoints = people.reduce((s, u) => s + sums[u].points, 0);
  const share = (u) => (totalPoints ? ` <span class="muted">${Math.round((sums[u].points / totalPoints) * 100)} %</span>` : "");
  const avgBudget = (u) => (sums[u].budgetDays ? Math.round(sums[u].budgetSum / sums[u].budgetDays) : "–");
  const row = (label, fn) => `<tr><th>${label}</th>${people.map((u) => `<td>${fn(u)}</td>`).join("")}</tr>`;
  const table = `
    <table class="stats-table">
      <tr><th></th>${people.map((u) => `<td class="who">${avatar(u)}<span>${esc(u === me ? "Ich" : memberName(u))}</span></td>`).join("")}</tr>
      ${row(`<span class="points-text">🍃 Punkte</span>`, (u) => `${sums[u].points}${share(u)}`)}
      ${row("Erledigt", (u) => sums[u].count)}
      ${row(`<span class="energy-text">🔋 Haushalt</span>`, (u) => sums[u].energyHousehold)}
      ${row(`<span class="energy-text">🔋 Meins</span>`, (u) => sums[u].energyOwn)}
      ${row("Ø Akku", avgBudget)}
      ${row("⭐ EP", (u) => sums[u].xp)}
    </table>
    ${people.length > 1 ? `<div class="muted">Zusammen: ${totalPoints} Punkte, ${people.reduce((s, u) => s + sums[u].count, 0)} erledigt</div>` : ""}
    ${people.map((u) => stressNote(u, range.from, range.to)).join("")}`;

  // Grafiken: Punkte pro Tag/Monat (beide nebeneinander) und Energie der gewählten Person
  const labels = range.buckets.map((b) => b.label);
  const pointsChart = barChart(labels, people.map((u) => ({
    color: personColor(u), values: range.buckets.map((b) => sumStats(u, b.from, b.to).points),
  })));
  const energyUid = filter === "alle" ? me : filter;
  const energyChart = barChart(labels, [
    { color: "var(--energy)", values: range.buckets.map((b) => sumStats(energyUid, b.from, b.to).energyHousehold) },
    { color: "var(--energy-light)", values: range.buckets.map((b) => sumStats(energyUid, b.from, b.to).energyOwn) },
  ], { stacked: true });
  const legend = people.map((u) => `<span><i style="background:${personColor(u)}"></i>${esc(u === me ? "Ich" : memberName(u))}</span>`).join("");

  const chips = [["alle", "Alle"], [me, "Ich"], ...(partner ? [[partner, memberName(partner)]] : [])]
    .map(([id, label]) => `<button class="chip ${filter === id ? "active" : ""}" data-action="history-filter" data-id="${id}">${esc(label)}</button>`).join("");

  return `
    <h1>Verlauf</h1>
    <div class="segmented">${periods}</div>
    <div class="period-nav">
      <button class="link" data-action="stats-prev">◀</button>
      <b>${esc(range.label)}</b>
      <button class="link" data-action="stats-next" ${state.statsOffset >= 0 ? "disabled" : ""}>▶</button>
    </div>
    <div class="card">${table}</div>
    <div class="card">
      <div class="chart-title">🍃 Punkte</div>
      ${pointsChart}
      <div class="legend">${legend}</div>
    </div>
    <div class="card">
      <div class="chart-title">🔋 Energie ${esc(energyUid === me ? "(ich)" : `(${memberName(energyUid)})`)}</div>
      ${energyChart}
      <div class="legend"><span><i style="background:var(--energy)"></i>Haushalt</span><span><i style="background:var(--energy-light)"></i>Meins</span></div>
    </div>
    <div class="chips">${chips}</div>
    ${state.statsPeriod === "woche" ? entriesList(range, filter) : `<p class="muted">Einzelne Einträge siehst du in der Wochenansicht.</p>`}`;
}

// Einzelne Einträge der gewählten Woche, nach Tagen gruppiert (nur die letzten 30 Tage sind geladen)
function entriesList(range, filter) {
  const me = state.user.uid;
  const entries = [
    ...state.completions.map((c) => ({
      at: c.at, by: c.by, name: c.taskName, minutes: c.minutes, points: c.points,
      energy: c.energy ?? energyOf(c), private: false,
    })),
    // Eigene Todos sieht nur man selbst
    ...state.privateLog.map((l) => ({
      at: l.at, by: me, name: l.title, minutes: l.minutes, points: 0, energy: l.energy,
      private: true, category: l.category,
    })),
  ].filter((e) => (filter === "alle" || e.by === filter) && e.at >= range.from && e.at < range.to)
    .sort((a, b) => b.at - a.at);

  const days = {};
  for (const e of entries) (days[dayKey(e.at)] ||= []).push(e);

  const dayLabel = (key) => {
    const diff = Math.round((startOfDay(Date.now()) - keyToMs(key)) / DAY);
    if (diff === 0) return "Heute";
    if (diff === 1) return "Gestern";
    return dateText(keyToMs(key), { weekday: "long", day: "numeric", month: "long" });
  };

  const html = Object.entries(days).map(([key, list]) => {
    const min = list.reduce((s, e) => s + (e.minutes || 0), 0);
    const pts = list.reduce((s, e) => s + e.points, 0);
    const en = list.reduce((s, e) => s + e.energy, 0);
    const rows = list.map((e) => `
      <div class="task"><div class="info">
        <div class="name">${e.private ? "🔒 " : ""}${esc(e.name)}</div>
        <div class="meta">${esc(memberName(e.by))} · ${timeText(e.at)}${e.minutes ? ` · ${e.minutes} min` : ""}${e.points ? ` · <span class="points-text">🍃 ${e.points}</span>` : ""} · <span class="energy-text">🔋 ${e.energy}</span>${e.category ? ` · ${esc(e.category)}` : ""}</div>
      </div></div>`).join("");
    return `
      <h2 id="day-${key}">${esc(dayLabel(key))}</h2>
      <p class="muted day-sum">${list.length} erledigt · ${durationText(min)}${pts ? ` · 🍃 ${pts}` : ""} · 🔋 ${en}</p>
      <div class="card">${rows}</div>`;
  }).join("");

  const old = range.to < Date.now() - 30 * DAY;
  return `
    <div class="row-between jump"><span class="muted">Zu einem Tag springen</span>
      <input type="date" data-action="jump-day" max="${todayKey()}"></div>
    ${html || `<div class="card empty">${old ? "Einzelne Einträge gibt es nur für die letzten 30 Tage." : "In dieser Woche noch nichts erledigt."}</div>`}`;
}

function settingsView() {
  const theme = localStorage.getItem("theme") || "auto";
  const opt = (v, label) => `<option value="${v}" ${theme === v ? "selected" : ""}>${label}</option>`;
  const slot = { ...DEFAULT_SLOT, ...(state.settings.slot || {}) };
  return `
    <h1>Einstellungen</h1>
    <div class="card">
      <label class="first">Erscheinungsbild</label>
      <select data-action="theme">${opt("auto", "Automatisch (wie iPhone)")}${opt("light", "Hell")}${opt("dark", "Dunkel")}</select>
    </div>
    <div class="card switch">
      <div><b>Saug- und Wischroboter</b><div class="muted">Längere Intervalle fürs Saugen und Wischen, dazu Roboter-Aufgaben</div></div>
      <input type="checkbox" data-action="robot" ${state.settings.robot ? "checked" : ""}>
    </div>
    <div class="card switch" data-action="slot-edit">
      <div><b>Putzslot</b><div class="muted">${WEEKDAYS[slot.weekday]}, ${esc(slot.time)} · ${durationText(slot.minutes)}</div></div>
      <span class="muted">ändern ▸</span>
    </div>
    <div class="card switch">
      <div><b>✨ KI-Sortierung</b><div class="muted">Erst einschalten, wenn die Einrichtung (ANLEITUNG, Teil D) erledigt ist</div></div>
      <input type="checkbox" data-action="ai" ${state.settings.ai ? "checked" : ""}>
    </div>
    <form id="day" class="card">
      <label class="first">Mein Tag für den Zeitstrahl (nur für dich)</label>
      <div class="row">
        <div><label>von</label><input name="start" type="time" value="${minText(myDay().start)}"></div>
        <div><label>bis</label><input name="end" type="time" value="${minText(myDay().end)}"></div>
      </div>
      <button class="btn secondary">Speichern</button>
    </form>
    <div class="card">
      <label class="first">Einkaufsliste: abgehakte Artikel (nur für dich)</label>
      <select data-action="shop-done">
        <option value="korb" ${shopDoneMode() === "korb" ? "selected" : ""}>In den Korb legen</option>
        <option value="stehen" ${shopDoneMode() === "stehen" ? "selected" : ""}>Durchgestrichen stehen lassen</option>
      </select>
      <p class="muted small-note">Endgültig gelöscht wird nach 24 Stunden oder mit „Korb leeren“.</p>
    </div>
    <div class="card switch" data-action="profile" data-uid="${state.user.uid}">
      <div><b>Profil</b><div class="muted">Name, Bild, Level, stressige Phase</div></div>
      <span class="muted">öffnen ▸</span>
    </div>
    <div class="card muted">
      <p><b class="points-text">🍃 Punkte</b> (Fairness im Haushalt): 1 + 1 je angefangene 10 Minuten.</p>
      <p><b class="energy-text">🔋 Energie</b> (für dich selbst): je angefangene 10 Minuten 2 (leicht), 4 (mittel) oder 6 (schwer). Ein voller Akku hat 100. Bei jeder Aufgabe kannst du einen eigenen Wert eintragen, wenn du aus Erfahrung weißt, wie anstrengend sie ist.</p>
    </div>
    <button class="btn secondary" data-action="logout">Abmelden</button>
    <h2>Admin</h2>
    <div class="card admin">
      <div><b>Datenbank zurücksetzen</b><div class="muted">Löscht alle Einträge und setzt die Aufgaben auf den Standard-Katalog zurück. Mit doppelter Sicherheitsabfrage.</div></div>
      <button class="btn danger" data-action="reset-open">Datenbank zurücksetzen</button>
    </div>`;
}

// ----- Profil, Level -----

// Level aus EP: Level 2 braucht 500 EP, jedes weitere Level 250 EP mehr als das vorige.
// Höchstes Level ist 30 (bei normalem Tempo etwa zwei Jahre).
const MAX_LEVEL = 30;
const LEVEL_TITLES = [
  [1, "Krümelkämpfer"], [4, "Spülschwamm-Azubi"], [7, "Wäscheflüsterer"],
  [10, "Fleckenjäger"], [13, "Ordnungshüter"], [16, "Staubsauger-Dompteur"],
  [19, "Putzprofi"], [22, "Haushaltsheld"], [25, "Großmeister des Glanzes"],
  [30, "Haushaltslegende 👑"],
];
function levelInfo(xp) {
  let level = 1, need = 500, rest = Math.max(0, xp || 0);
  while (level < MAX_LEVEL && rest >= need) { rest -= need; level++; need = 500 + (level - 1) * 250; }
  let title = LEVEL_TITLES[0][1];
  for (const [from, name] of LEVEL_TITLES) if (level >= from) title = name;
  return { level, into: rest, need, title, max: level >= MAX_LEVEL };
}

function openStress(uid) {
  return (state.members[uid]?.stress || []).find((p) => !p.to);
}

function profileSheet() {
  const uid = state.sheet.uid;
  const me = uid === state.user.uid;
  const m = state.members[uid] || {};
  const lv = levelInfo(m.xp);
  const now = new Date();
  const week = sumStats(uid, startOfWeek(), Date.now() + DAY).points;
  const month = sumStats(uid, new Date(now.getFullYear(), now.getMonth(), 1).getTime(), Date.now() + DAY).points;
  const year = sumStats(uid, new Date(now.getFullYear(), 0, 1).getTime(), Date.now() + DAY).points;
  return `
    <div class="sheet-bg" data-action="close">
      <div class="sheet">
        ${sheetTop(me ? "Mein Profil" : memberName(uid))}
        <div class="profile-head">
          ${avatar(uid, { big: true })}
          <div><div class="profile-name">${esc(memberName(uid))}</div>
          <div class="level">⭐ Level ${lv.level} · ${lv.title}</div></div>
        </div>
        <div class="bar xp-bar"><div style="width:${lv.max ? 100 : Math.round((lv.into / lv.need) * 100)}%"></div></div>
        <div class="muted">${lv.max ? "Höchstes Level erreicht" : `${lv.into} von ${lv.need} EP bis Level ${lv.level + 1}`} · insgesamt ${m.xp || 0} EP</div>
        <div class="card stat-row">
          <div><b class="points-text">${week}</b><span>🍃 Woche</span></div>
          <div><b class="points-text">${month}</b><span>🍃 Monat</span></div>
          <div><b class="points-text">${year}</b><span>🍃 Jahr</span></div>
        </div>
        ${openStress(uid) ? `<p class="hint">😮‍💨 Gerade eine stressige Phase (seit ${dateText(keyToMs(openStress(uid).from), { day: "numeric", month: "numeric" })}).</p>` : ""}
        ${me ? `
          <div class="card switch">
            <div><b>Stressige Phase</b><div class="muted">Zeigt in der Statistik, dass gerade weniger Zeit und Kraft da ist</div></div>
            <input type="checkbox" data-action="stress" ${openStress(uid) ? "checked" : ""}>
          </div>
          <label class="btn secondary file-btn">Profilbild wählen<input type="file" accept="image/*" data-action="photo" hidden></label>
          ${m.photo ? `<button class="btn secondary" data-action="photo-remove">Bild entfernen</button>` : ""}
          <form id="rename">
            <label>Dein Name</label>
            <input name="name" value="${esc(memberName(uid))}" maxlength="20">
            <button class="btn secondary">Name speichern</button>
          </form>
          <p class="muted">EP gibt es für Haushaltsaufgaben (pro Aufgabe einmal pro halbem Intervall, höchstens ${XP_DAILY_CAP} EP am Tag) und für Todos (halb so viel, höchstens ${XP_TODO_DAILY_CAP} EP am Tag).</p>` : ""}
      </div>
    </div>`;
}

// Profilbild verkleinern (160 × 160 Pixel) und direkt in der Datenbank speichern
async function savePhoto(file) {
  if (!file) return;
  const img = await createImageBitmap(file);
  const size = 160;
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = size;
  const side = Math.min(img.width, img.height); // quadratischer Ausschnitt aus der Mitte
  canvas.getContext("2d").drawImage(img, (img.width - side) / 2, (img.height - side) / 2, side, side, 0, 0, size, size);
  const photo = canvas.toDataURL("image/jpeg", 0.8);
  await setDoc(doc(db, "members", state.user.uid), { photo }, { merge: true });
  showToast("Profilbild gespeichert");
}

async function toggleStress(on) {
  const uid = state.user.uid;
  const phases = [...(state.members[uid]?.stress || [])];
  if (on) phases.push({ from: todayKey(), to: null });
  else { const p = phases.find((x) => !x.to); if (p) p.to = todayKey(); }
  await setDoc(doc(db, "members", uid), { stress: phases }, { merge: true });
}

// ----- Testdaten zurücksetzen -----

// Zwei Schritte: erst fragen, dann genau sagen, was passiert, und bestätigen lassen
function resetSheet() {
  const step = state.sheet.step || 1;
  if (step === 1) {
    return `
      <div class="sheet-bg" data-action="close">
        <div class="sheet">
          ${sheetTop("Datenbank zurücksetzen")}
          <p><b>Möchtest du die Datenbank wirklich zurücksetzen?</b></p>
          <button class="btn danger" data-action="reset-step2">Ja</button>
          <button class="btn secondary" data-action="close">Nein</button>
        </div>
      </div>`;
  }
  return `
    <div class="sheet-bg" data-action="close">
      <form id="reset" class="sheet">
        ${sheetTop("Bist du sicher?")}
        <p>Wenn du auf <b>Bestätigen</b> tippst, werden alle Einträge gelöscht (Verlauf, Punkte, Energie, Statistik, Putzslot dieser Woche) und alle Aufgaben auf den Standard-Aufgabenkatalog zurückgesetzt. Eigene Aufgaben und geänderte Zeiten gehen dabei verloren. Das lässt sich nicht rückgängig machen.</p>
        <label class="check-label"><input type="checkbox" name="xp" checked> Auch EP und Level von euch beiden zurücksetzen</label>
        <label class="check-label"><input type="checkbox" name="todos"> Auch meine eigenen Todos aus „Meins“ löschen</label>
        <p class="muted">Eure Namen, Profilbilder, die Einkaufsliste und gemeinsame Todos bleiben. ${partnerUid() ? `Die privaten Todos von ${esc(memberName(partnerUid()))} bleiben, die kann nur die Person selbst löschen.` : ""}</p>
        <button class="btn danger">Bestätigen</button>
        <button type="button" class="btn secondary" data-action="close">Abbrechen</button>
      </form>
    </div>`;
}

// Viele Dokumente in Portionen löschen oder ändern (eine Portion darf höchstens 500 Schritte haben)
async function inChunks(items, fn) {
  for (let i = 0; i < items.length; i += 400) {
    const batch = writeBatch(db);
    items.slice(i, i + 400).forEach((x) => fn(batch, x));
    await batch.commit();
  }
}

async function resetData(form) {
  const f = new FormData(form);
  closeSheet();
  showToast("Wird zurückgesetzt …");
  const uid = state.user.uid;
  const removeAll = async (...path) => {
    const snap = await getDocs(collection(db, ...path));
    await inChunks(snap.docs, (b, d) => b.delete(d.ref));
  };
  await removeAll("completions");
  await removeAll("energyLog");
  await removeAll("stats");
  await removeAll("users", uid, "log");
  if (f.get("todos")) await removeAll("users", uid, "todos");
  await inChunks(Object.keys(state.members), (b, u) => b.update(doc(db, "members", u), f.get("xp") ? { xp: 0, energy: {}, stress: [] } : { energy: {}, stress: [] }));
  // Aufgaben: zurück auf den Standard-Katalog, alles startet „frisch“
  const now = Date.now();
  await removeAll("tasks");
  await inChunks(CATALOG, (b, t) => b.set(doc(collection(db, "tasks")), catalogTask(t, now)));
  await updateDoc(doc(db, "settings", "main"), { slotWeek: null, strictness: {}, routines: ROUTINES });
  state.lastAction = null;
  showToast("Zurückgesetzt");
}

// ----- KI-Sortierung -----

// Unsortierte Todos an die KI-Funktion schicken (nur Titel und Rubrik-Liste)
async function aiSort() {
  const list = scopeList();
  const inbox = list.filter((t) => !t.done && (t.inbox || !t.category));
  if (!inbox.length || state.aiBusy) return;
  state.aiBusy = true;
  render();
  try {
    const token = await state.user.getIdToken();
    const res = await fetch(AI_URL, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        todos: inbox.slice(0, 30).map((t) => ({ id: t.id, title: t.title })),
        categories: allCategories(list),
      }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || `Fehler ${res.status}`);
    state.sheet = { type: "ai", suggestions: data.suggestions || [], shared: isShared() };
  } catch (err) {
    showToast(`KI-Sortierung ging nicht: ${err.message}`);
  } finally {
    state.aiBusy = false;
    render();
  }
}

// Vorschläge der KI anzeigen: du entscheidest, was übernommen wird
function aiSheet() {
  const list = state.sheet.suggestions;
  const cats = allCategories(state.sheet.shared ? state.shared : state.todos);
  const rows = list.map((sug) => {
    const t = findTodo(sug.id);
    if (!t) return "";
    const options = [...new Set([...cats, sug.category])];
    return `
      <div class="ai-row">
        <label class="check-label"><input type="checkbox" name="use-${sug.id}" checked> <b>${esc(t.title)}</b></label>
        <div class="row">
          <select name="cat-${sug.id}">${options.map((c) => `<option ${c === sug.category ? "selected" : ""}>${esc(c)}</option>`).join("")}</select>
          <input name="min-${sug.id}" type="number" inputmode="numeric" min="1" value="${sug.minutes}" aria-label="Minuten">
          <select name="eff-${sug.id}">${Object.entries(EFFORT).map(([k, v]) => `<option value="${k}" ${Number(k) === sug.effort ? "selected" : ""}>${v}</option>`).join("")}</select>
        </div>
        ${cats.includes(sug.category) ? "" : `<div class="muted">Neue Rubrik vorgeschlagen</div>`}
      </div>`;
  }).join("");
  return `
    <div class="sheet-bg" data-action="close">
      <form id="ai" class="sheet">
        ${sheetTop("✨ Vorschläge der KI")}
        <p class="muted">Rubrik, Minuten, Anstrengung. Häkchen weg = bleibt unsortiert.</p>
        ${rows || `<div class="card empty">Keine Vorschläge bekommen.</div>`}
        <button class="btn">Übernehmen</button>
        <button type="button" class="btn secondary" data-action="close">Abbrechen</button>
      </form>
    </div>`;
}

async function applyAi(form) {
  const f = new FormData(form);
  const list = state.sheet.suggestions;
  closeSheet();
  const batch = writeBatch(db);
  let n = 0;
  for (const sug of list) {
    const t = findTodo(sug.id);
    if (!f.get(`use-${sug.id}`) || !t) continue;
    batch.update(todoDoc(t), {
      category: f.get(`cat-${sug.id}`), inbox: false,
      minutes: Number(f.get(`min-${sug.id}`)) || null, effort: Number(f.get(`eff-${sug.id}`)) || null,
    });
    n++;
  }
  await batch.commit();
  showToast(`${n} Todos einsortiert`);
}

// ----- KI: Gedanken ausschütten -----

// Fließtext (und ggf. bisherige Liste + Änderungswunsch) an die KI schicken
async function aiDump(text, wish = "", previous = []) {
  if (state.aiBusy) return;
  if (!text.trim()) return showToast("Schreib erst etwas ins Feld.");
  state.aiBusy = true;
  render();
  try {
    const token = await state.user.getIdToken();
    const res = await fetch(AI_URL, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
      body: JSON.stringify({ mode: "dump", text, wish, previous, categories: allCategories(scopeList()), today: todayKey() }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || `Fehler ${res.status}`);
    state.sheet = { type: "aiDump", text, todos: (data.todos || []).map((t) => ({ ...t, use: true })), wish: "", shared: isShared() };
  } catch (err) {
    showToast(`KI ging gerade nicht: ${err.message}`);
  } finally {
    state.aiBusy = false;
    render();
  }
}

// Vorschläge mit allen Feldern zum Nachbearbeiten anzeigen
function aiDumpSheet() {
  const { todos, wish } = state.sheet;
  const cats = allCategories(state.sheet.shared ? state.shared : state.todos);
  const rows = todos.map((t, i) => {
    const options = [...new Set([...cats, t.category].filter(Boolean))];
    return `
      <div class="ai-row ${t.use ? "" : "off"}">
        <div class="row ai-title">
          <input type="checkbox" name="use-${i}" ${t.use ? "checked" : ""} aria-label="Übernehmen">
          <input name="title-${i}" value="${esc(t.title)}" aria-label="Titel">
        </div>
        <div class="row">
          <select name="cat-${i}" aria-label="Rubrik">${options.map((c) => `<option ${c === t.category ? "selected" : ""}>${esc(c)}</option>`).join("")}</select>
          <input name="min-${i}" type="number" inputmode="numeric" min="1" value="${t.minutes}" aria-label="Minuten">
          <select name="eff-${i}" aria-label="Anstrengung">${Object.entries(EFFORT).map(([k, v]) => `<option value="${k}" ${Number(k) === t.effort ? "selected" : ""}>${v}</option>`).join("")}</select>
        </div>
        <div class="row">
          <input name="due-${i}" type="date" value="${esc(t.dueDate || "")}" aria-label="Datum">
          <input name="notes-${i}" value="${esc(t.notes || "")}" placeholder="Notiz (optional)" aria-label="Notiz">
        </div>
        ${cats.includes(t.category) ? "" : `<div class="muted">Neue Rubrik vorgeschlagen</div>`}
      </div>`;
  }).join("");
  const n = todos.filter((t) => t.use).length;
  return `
    <div class="sheet-bg" data-action="close">
      <form id="aiDump" class="sheet">
        ${sheetTop("✨ Deine Todos")}
        <p class="muted">Sieh dir alles an und ändere, was nicht passt. Häkchen weg = wird nicht übernommen.</p>
        ${rows || `<div class="card empty">Die KI hat keine Todos gefunden.</div>`}
        <button class="btn" data-how="apply" ${n ? "" : "disabled"}>${n} Todo${n === 1 ? "" : "s"} übernehmen</button>
        <label>Etwas anders haben? Sag es der KI:</label>
        <textarea name="wish" rows="2" placeholder="z. B. „Einkaufen als ein Todo“ oder „Steuer ist dringend, bis Freitag“">${esc(wish || "")}</textarea>
        <button class="btn secondary" data-how="wish" ${state.aiBusy ? "disabled" : ""}>${state.aiBusy ? "KI überarbeitet …" : "✨ Nochmal mit Wunsch"}</button>
        <button type="button" class="btn secondary" data-action="close">Abbrechen</button>
      </form>
    </div>`;
}

// Was gerade im Vorschlags-Fenster steht, in den Zustand übernehmen (damit nichts verloren geht)
function readAiDump(form) {
  const f = new FormData(form);
  state.sheet.todos = state.sheet.todos.map((t, i) => ({
    use: !!f.get(`use-${i}`),
    title: (f.get(`title-${i}`) || "").trim(),
    category: f.get(`cat-${i}`) || t.category,
    minutes: Number(f.get(`min-${i}`)) || t.minutes,
    effort: Number(f.get(`eff-${i}`)) || t.effort,
    dueDate: f.get(`due-${i}`) || "",
    notes: f.get(`notes-${i}`) || "",
  }));
  state.sheet.wish = f.get("wish") || "";
}

async function applyAiDump() {
  const list = state.sheet.todos.filter((t) => t.use && t.title);
  const shared = state.sheet.shared;
  closeSheet();
  if (!list.length) return;
  const batch = writeBatch(db);
  const now = Date.now();
  list.forEach((t, i) => {
    batch.set(doc(todoCol(shared)), { createdBy: state.user.uid,
      title: t.title, category: t.category || null, inbox: !t.category, done: false, createdAt: now + i,
      minutes: t.minutes || null, effort: t.effort || null, energy: null,
      dueDate: t.dueDate || null, dueTime: null, repeatDays: 0, notes: t.notes || "",
    });
  });
  await batch.commit();
  state.dumpText = "";
  render();
  showToast(`${list.length} Todo${list.length === 1 ? "" : "s"} übernommen`);
}

function navView() {
  const tabs = [["heute", "☀︎", "Heute"], ["haushalt", "⌂", "Haushalt"], ["meins", "✎", "Todos"],
    ["einkauf", "🛒", "Einkauf"], ["verlauf", "↺", "Verlauf"], ["einstellungen", "⚙︎", "Optionen"]];
  return `<nav>${tabs.map(([id, icon, label]) =>
    `<button class="${state.tab === id ? "active" : ""}" data-action="tab" data-tab="${id}"><span>${icon}</span>${label}</button>`).join("")}</nav>`;
}

// Kopf eines Fensters mit Titel und Schließen-Knopf
function sheetTop(title) {
  return `<div class="sheet-top"><h2>${esc(title)}</h2><button type="button" class="link" data-action="close">Schließen</button></div>`;
}

// Auswahl „Anstrengung“ (leer = automatisch)
function effortSelect(value) {
  return `<select name="effort">
    <option value="">automatisch</option>
    ${Object.entries(EFFORT).map(([k, v]) => `<option value="${k}" ${Number(value) === Number(k) ? "selected" : ""}>${v}</option>`).join("")}
  </select>`;
}

// Dauer wie in der Timer-App: Stunden und Minuten (auf dem iPhone als Drehrad).
// Das versteckte Feld „minutes“ enthält die Summe, damit das Speichern gleich bleibt.
function durationPicker(min) {
  const total = Number(min) || 0;
  const h = Math.min(12, Math.floor(total / 60)), m = total % 60;
  const opts = (n, cur, unit) => Array.from({ length: n }, (_, i) => `<option value="${i}" ${i === cur ? "selected" : ""}>${i} ${unit}</option>`).join("");
  return `<div class="dur">
      <select name="durH" aria-label="Stunden">${opts(13, h, "Std")}</select>
      <select name="durM" aria-label="Minuten">${opts(60, m, "Min")}</select>
      <input type="hidden" name="minutes" value="${total || ""}">
    </div>`;
}

// Bearbeiten-Fenster für Haushaltsaufgaben (auch für neue)
function taskSheet() {
  const t = state.sheet.data;
  const areas = [...new Set([...state.tasks.map((x) => x.room), t.room])].filter(Boolean).sort((a, b) => a.localeCompare(b));
  const rooms = areas.filter((a) => !isRoutine(a));
  const routs = areas.filter((a) => isRoutine(a));
  const option = (r) => `<option ${r === t.room ? "selected" : ""}>${esc(r)}</option>`;
  // Intervall in der passendsten Einheit anzeigen
  const unit = t.days % 30 === 0 ? 30 : t.days % 7 === 0 ? 7 : 1;
  const unitOpt = (v, label) => `<option value="${v}" ${unit === v ? "selected" : ""}>${label}</option>`;
  return `
    <div class="sheet-bg" data-action="close">
      <form id="task" class="sheet">
        ${sheetTop(t.id ? "Aufgabe bearbeiten" : "Neue Aufgabe")}
        <label>Name</label><input name="name" value="${esc(t.name)}" required>
        <label>Raum oder Routine</label>
        <select name="room">
          <optgroup label="Räume">${rooms.map(option).join("")}</optgroup>
          <optgroup label="Routinen">${routs.map(option).join("")}</optgroup>
        </select>
        <input name="newRoom" placeholder="… oder neuen Bereich eintippen" style="margin-top:6px">
        <label class="check-label"><input type="checkbox" name="asRoutine"> neuer Bereich ist eine Routine (kein Raum)</label>
        <label>Dauer (bestimmt die Punkte)</label>
        ${durationPicker(t.minutes)}
        <label>Intervall</label>
        <div class="row">
          <input name="every" type="number" inputmode="decimal" min="0.1" value="${round1(t.days / unit)}" step="any" required>
          <select name="unit">${unitOpt(1, "Tage")}${unitOpt(7, "Wochen")}${unitOpt(30, "Monate")}</select>
        </div>
        ${strictnessNote(t)}
        <label>Intervall mit Roboter (leer = gleich)</label>
        <input name="robotDays" type="number" inputmode="decimal" min="0.1" step="any" value="${t.robotDays ? round1(t.robotDays / unit) : ""}" placeholder="gleiche Einheit wie oben">
        <div class="row">
          <div><label>Anstrengung</label>${effortSelect(t.effort)}</div>
        </div>
        <label>Energie 🔋 (leer = automatisch)</label>
        <input name="energy" type="number" inputmode="numeric" min="1" value="${t.energy || ""}" placeholder="automatisch: ${energyOf({ ...t, energy: null })}">
        <button class="btn">Speichern</button>
        ${t.id ? `<button type="button" class="btn danger" data-action="delete-task">Löschen</button>` : ""}
        <button type="button" class="btn secondary" data-action="close">Abbrechen</button>
      </form>
    </div>`;
}

// Details eines eigenen Todos: Rubrik, Termin, Wiederholung, Notizen
function todoSheet() {
  const t = state.sheet.data;
  const cats = allCategories();
  return `
    <div class="sheet-bg" data-action="close">
      <form id="todo" class="sheet">
        ${sheetTop(t.id ? "Todo" : "Neues Todo")}
        <label>Titel</label><input name="title" value="${esc(t.title)}" required>
        <label>Liste</label>
        <select name="scope">
          <option value="meine" ${t.shared ? "" : "selected"}>🔒 Meine (nur ich)</option>
          <option value="gemeinsam" ${t.shared ? "selected" : ""}>👥 Gemeinsam (wir beide)</option>
        </select>
        <label>Rubrik</label>
        <select name="category">
          <option value="">– noch unsortiert –</option>
          ${cats.map((c) => `<option ${c === t.category ? "selected" : ""}>${esc(c)}</option>`).join("")}
        </select>
        <input name="newCategory" placeholder="… oder neue Rubrik eintippen" style="margin-top:6px">
        <div class="row">
          <div><label>Fällig am</label><input name="dueDate" type="date" value="${esc(t.dueDate || "")}"></div>
          <div><label>Uhrzeit</label><input name="dueTime" type="time" value="${esc(t.dueTime || plannedTime(t) || "")}">
            ${plannedTime(t) ? `<div class="muted small-note">aus dem Zeitstrahl</div>` : ""}</div>
        </div>
        <label>Wiederholen</label>
        <select name="repeatDays">${REPEATS.map(([d, label]) => `<option value="${d}" ${Number(t.repeatDays || 0) === d ? "selected" : ""}>${label}</option>`).join("")}</select>
        <label>Dauer</label>
        ${durationPicker(t.minutes)}
        <label>Anstrengung</label>${effortSelect(t.effort)}
        <label>Energie 🔋 (leer = automatisch)</label>
        <input name="energy" type="number" inputmode="numeric" min="1" value="${t.energy || ""}" placeholder="automatisch: ${energyOf({ ...t, energy: null })}">
        <label>Notizen</label>
        <textarea name="notes" rows="4">${esc(t.notes || "")}</textarea>
        <button class="btn">Speichern</button>
        ${t.id && !t.done ? `<button type="button" class="btn energy" data-action="todo-done-sheet" data-id="${t.id}">Erledigt</button>` : ""}
        ${t.id && (t.done || (t.repeatDays && t.lastDoneAt)) ? `<button type="button" class="btn secondary" data-action="todo-reopen" data-id="${t.id}">↩ Doch nicht erledigt</button>` : ""}
        ${t.id ? `<button type="button" class="btn danger" data-action="delete-todo">Löschen</button>` : ""}
        <button type="button" class="btn secondary" data-action="close">Abbrechen</button>
      </form>
    </div>`;
}

// Putzslot verschieben (nur diese Woche) oder Standardtermin ändern
function slotSheet() {
  const slot = { ...DEFAULT_SLOT, ...(state.settings.slot || {}) };
  const current = slotThisWeek();
  // Wert für das Feld „datetime-local“: 2026-12-19T10:00
  const local = (ms) => `${dayKey(ms)}T${timeText(ms)}`;
  return `
    <div class="sheet-bg" data-action="close">
      <form id="slot" class="sheet">
        ${sheetTop("Putzslot")}
        ${Object.keys(state.members).length > 1 ? `
          <label>Wer ist diese Woche dabei?</label>
          <div class="chips">${[state.user.uid, ...Object.keys(state.members).filter((u) => u !== state.user.uid)].map((u) => `
            <label class="chip check-chip"><input type="checkbox" name="people" value="${u}" ${slotState().people.includes(u) ? "checked" : ""}> ${u === state.user.uid ? "Ich" : esc(memberName(u))}</label>`).join("")}</div>
          <p class="muted small-note">Die Aufgabenzeit ist die Slot-Dauer mal Anzahl der Leute.</p>` : ""}
        <label>Nur diese Woche (leer = Standardtermin)</label>
        <input name="thisWeek" type="datetime-local" value="${current.moved ? local(current.at) : ""}">
        <h2>Standardtermin jede Woche</h2>
        <div class="row">
          <div><label>Tag</label><select name="weekday">${WEEKDAYS.map((d, i) => `<option value="${i}" ${Number(slot.weekday) === i ? "selected" : ""}>${d}</option>`).join("")}</select></div>
          <div><label>Uhrzeit</label><input name="time" type="time" value="${esc(slot.time)}"></div>
        </div>
        <label>Dauer in Stunden</label>
        <input name="hours" type="number" inputmode="decimal" min="0.25" step="0.25" value="${slot.minutes / 60}">
        <button class="btn">Speichern</button>
        <button type="button" class="btn secondary" data-action="close">Abbrechen</button>
      </form>
    </div>`;
}

// ---------------------------------------------------------------------
// 6. Klicks und Formulare verarbeiten
// ---------------------------------------------------------------------
document.addEventListener("click", (e) => {
  const el = e.target.closest("[data-action]");
  if (!el) return;
  const a = el.dataset.action;
  if (!state.sheet) state.scrollBeforeSheet = window.scrollY;

  // Klick auf den grauen Hintergrund schließt das Fenster, Klick ins Fenster nicht
  if (a === "close" && el.classList.contains("sheet-bg") && e.target !== el) return;

  if (a === "done" || a === "todo-done") {
    // Kurze Animation, danach erst speichern (sonst verschwindet die Zeile sofort)
    if (el.disabled) return;
    el.disabled = true;
    el.classList.add("pop");
    el.closest(".task")?.classList.add("leaving");
    const id = el.dataset.id;
    if (a === "todo-done" && findTodo(id)?.shared && Object.keys(state.members).length > 1) {
      el.disabled = false; el.classList.remove("pop"); el.closest(".task")?.classList.remove("leaving");
      startCompleteTodo(id);
      return;
    }
    setTimeout(() => (a === "done" ? completeTask(id) : completeTodo(id)), 450);
  }
  if (a === "who-toggle") {
    const u = el.dataset.uid, w = state.sheet.who;
    state.sheet.who = w.includes(u) ? w.filter((x) => x !== u) : [...w, u];
    render(); return;
  }
  if (a === "who-done") { const { id, who } = state.sheet; closeSheet(); completeTodo(id, who); return; }
  if (a === "todo-reopen") { closeSheet(); reopenTodo(el.dataset.id); }
  if (a === "todo-done-sheet") { closeSheet(); startCompleteTodo(el.dataset.id); }
  if (a === "edit-task") { state.sheet = { type: "task", data: { ...state.tasks.find((t) => t.id === el.dataset.id) } }; render(); }
  if (a === "new-task") {
    const room = el.dataset.area || (state.haushaltView === "routinen" ? routines()[0] : "Küche");
    state.sheet = { type: "task", data: { name: "", room, minutes: 10, days: 7, robotDays: null } };
    render();
  }
  if (a === "edit-todo") { state.sheet = { type: "todo", data: { ...findTodo(el.dataset.id) } }; render(); }
  if (a === "new-todo") {
    state.sheet = { type: "todo", data: { title: "", category: null, shared: state.todoScope === "gemeinsam" } };
    render();
  }
  if (a === "todo-scope") { state.todoScope = el.dataset.scope; render(); }
  if (a === "heute-view") { state.tlDay = 0; state.heuteView = el.dataset.view; localStorage.setItem("heuteView", el.dataset.view); render(); }
  if (a === "plan-suggest") suggestDay();
  if (a === "plan-order") openOrder();
  if (a === "order-save") saveOrder();
  if (a === "along-close") { state.alongRoom = null; render(); }
  if (a === "plan-item") { state.sheet = { type: "plan", key: el.dataset.key }; render(); }
  if (a === "plan-done") { if (state.sheet) closeSheet(); completePlanItem(el.dataset.key); }
  if (a === "plan-unset") { closeSheet(); savePlan({ slots: { [el.dataset.key]: deleteField() } }); }
  if (a === "plan-skip") {
    closeSheet();
    const key = el.dataset.key;
    // Haushaltsaufgabe: zurück nach „Anstehend“; sonst nur für heute ausblenden
    if (key.startsWith("t:")) savePlan({ pull: (state.plan?.pull || []).filter((id) => `t:${id}` !== key), slots: { [key]: deleteField() } });
    else savePlan({ skip: [...(state.plan?.skip || []), key] });
  }
  if (a === "shop-toggle") toggleShopping(el.dataset.id);
  if (a === "shop-del") { deleteDoc(doc(db, "shopping", el.dataset.id)); if (state.sheet) closeSheet(); }
  if (a === "shop-edit") { state.sheet = { type: "shopItem", id: el.dataset.id }; render(); }
  if (a === "shop-cat-new") { state.sheet = { type: "shopCat", cat: "" }; render(); }
  if (a === "shop-cat-edit") { state.sheet = { type: "shopCat", cat: el.dataset.cat }; render(); }
  if (a === "shop-cat-del") deleteShopCat();
  if (a === "shop-clear") clearShopping();
  if (a === "tl-day") { state.tlDay = Math.max(0, Math.min(TL_MAX_DAYS, (state.tlDay || 0) + Number(el.dataset.step))); render(); return; }
  if (a === "tl-early") { state.tlEarly = !state.tlEarly; render(); return; }
  if (a === "check-open-sheet") { state.sheet = { type: "check", areas: {}, tasks: {}, open: [] }; render(); }
  if (a === "check-area") {
    const { area, level } = el.dataset;
    state.sheet.areas[area] = state.sheet.areas[area] === level ? undefined : level;
    // Raum neu gewählt: einzelne Abweichungen in diesem Raum zurücksetzen
    for (const t of state.tasks) if (t.room === area) delete state.sheet.tasks[t.id];
    render();
  }
  if (a === "check-task") {
    const { id, level } = el.dataset;
    state.sheet.tasks[id] = state.sheet.tasks[id] === level ? undefined : level;
    render();
  }
  if (a === "check-open") {
    const o = state.sheet.open;
    state.sheet.open = o.includes(el.dataset.area) ? o.filter((x) => x !== el.dataset.area) : [...o, el.dataset.area];
    render();
  }
  if (a === "check-save") saveCheck();
  if (a === "slot-edit") { state.sheet = { type: "slot" }; render(); }
  if (a === "slot-start") startSlot();
  if (a === "slot-pause") pauseSlot();
  if (a === "slot-end") { state.sheet = { type: "slotEnd" }; render(); }
  if (a === "slot-finish") finishSlot();
  if (a === "slot-reset") resetSlot();
  if (a === "slot-toggle") { state.slotOpen = !state.slotOpen; render(); }
  if (a === "profile") { state.sheet = { type: "profile", uid: el.dataset.uid }; render(); }
  if (a === "photo-remove") setDoc(doc(db, "members", state.user.uid), { photo: null }, { merge: true });
  if (a === "reset-open") { state.sheet = { type: "reset", step: 1 }; render(); }
  if (a === "reset-step2") { state.sheet = { type: "reset", step: 2 }; render(); }
  if (a === "ai-sort") aiSort();
  if (a === "stats-period") { state.statsPeriod = el.dataset.period; state.statsOffset = 0; render(); }
  if (a === "stats-prev") { state.statsOffset--; render(); }
  if (a === "stats-next" && state.statsOffset < 0) { state.statsOffset++; render(); }
  if (a === "slot-mode") setDoc(doc(db, "settings", "main"), { slotMode: el.dataset.mode }, { merge: true });
  if (a === "slot-edit-picks") { state.slotEditing = !state.slotEditing; render(); }
  if (a === "slot-pick") toggleSlotPick(el.dataset.id);
  if (a === "close") closeSheet();
  if (a === "delete-task") deleteTask();
  if (a === "delete-todo") deleteTodo();
  if (a === "tab") { state.tab = el.dataset.tab; render(); window.scrollTo(0, 0); }
  if (a === "haushalt-view") { state.haushaltView = el.dataset.view; render(); }
  if (a === "history-filter") { state.historyFilter = el.dataset.id; render(); }
  if (a === "toggle-area") {
    const r = el.dataset.area;
    state.openAreas.has(r) ? state.openAreas.delete(r) : state.openAreas.add(r);
    render();
  }
  if (a === "toggle-pending") { state.showPending = !state.showPending; render(); return; }
  if (a === "pull") { pullIntoToday(el.dataset.key); return; }
  if (a === "toggle-done") { state.showDone = !state.showDone; render(); return; }
  if (a === "toggle-week") { state.showWeek = !state.showWeek; render(); }
  if (a === "level") setEnergyLevel(Number(el.dataset.value));
  if (a === "change-level") {
    setDoc(doc(db, "members", state.user.uid), { energy: { [todayKey()]: null } }, { merge: true });
  }
  if (a === "logout") signOut(auth);
});

document.addEventListener("change", (e) => {
  const a = e.target.dataset.action;
  if (a === "robot") setDoc(doc(db, "settings", "main"), { robot: e.target.checked }, { merge: true });
  if (a === "theme") { localStorage.setItem("theme", e.target.value); applyTheme(); }
  if (a === "strictness") setStrictness(e.target.dataset.area, e.target.value);
  if (a === "ai") setDoc(doc(db, "settings", "main"), { ai: e.target.checked }, { merge: true });
  if (a === "stress") toggleStress(e.target.checked);
  if (a === "shop-done") setDoc(doc(db, "members", state.user.uid), { shopDone: e.target.value }, { merge: true });
  if (a === "photo") savePhoto(e.target.files[0]).catch(() => showToast("Bild konnte nicht gelesen werden"));
  if (a === "jump-day" && e.target.value) {
    // Woche mit diesem Tag anzeigen und hinscrollen
    const ms = keyToMs(e.target.value);
    state.statsPeriod = "woche";
    state.statsOffset = Math.round((startOfWeek(ms) - startOfWeek()) / (7 * DAY));
    state.scrollToDay = e.target.value;
    render();
  }
});

// Zahlenfelder: beim Antippen alles markieren, damit man direkt eine neue Zahl tippen kann
document.addEventListener("focusin", (e) => {
  if (e.target.matches?.('input[type="number"]')) setTimeout(() => { try { e.target.select(); } catch {} }, 0);
});

// Energie-Vorschau sofort anpassen, wenn Dauer oder Anstrengung geändert werden
document.addEventListener("input", (e) => {
  const form = e.target.form;
  if (form?.id === "dump") state.dumpText = e.target.value;
  if (form?.matches(".shop-add")) state.shopDrafts[form.dataset.cat] = e.target.value;
  if (form?.id === "aiDump") {
    readAiDump(form);
    // Zähler auf dem Knopf und ausgegraute Zeilen sofort anpassen
    const n = state.sheet.todos.filter((t) => t.use).length;
    const btn = form.querySelector('[data-how="apply"]');
    if (btn) { btn.textContent = `${n} Todo${n === 1 ? "" : "s"} übernehmen`; btn.disabled = !n; }
    form.querySelectorAll(".ai-row").forEach((row, i) => row.classList.toggle("off", !state.sheet.todos[i]?.use));
  }
  // Drehrad Stunden/Minuten: Summe ins versteckte Feld schreiben
  if (form && ["durH", "durM"].includes(e.target.name)) {
    const total = Number(form.elements.durH.value) * 60 + Number(form.elements.durM.value);
    form.elements.minutes.value = total || "";
  }
  if (!form || !["task", "todo"].includes(form.id) || !["minutes", "effort", "durH", "durM"].includes(e.target.name)) return;
  const f = new FormData(form);
  const auto = energyOf({ minutes: Number(f.get("minutes")) || null, effort: Number(f.get("effort")) || null });
  form.elements.energy.placeholder = `automatisch: ${auto}`;
});

document.addEventListener("submit", async (e) => {
  e.preventDefault();
  const form = e.target;

  if (form.id === "login") {
    const f = new FormData(form);
    const email = f.get("email").trim().toLowerCase();
    const mode = e.submitter?.dataset.mode;
    try {
      if (mode === "signup") await createUserWithEmailAndPassword(auth, email, f.get("password"));
      else await signInWithEmailAndPassword(auth, email, f.get("password"));
      state.authError = "";
    } catch (err) {
      state.authError = {
        "auth/invalid-credential": "E-Mail oder Passwort stimmt nicht.",
        "auth/email-already-in-use": "Für diese E-Mail gibt es schon ein Konto. Bitte „Anmelden“ nutzen.",
        "auth/weak-password": "Das Passwort braucht mindestens 6 Zeichen.",
        "auth/invalid-email": "Die E-Mail-Adresse sieht nicht gültig aus.",
      }[err.code] || `Fehler: ${err.code}`;
      render();
    }
  }

  if (form.id === "name" || form.id === "rename") {
    const name = new FormData(form).get("name").trim();
    if (name) await setDoc(doc(db, "members", state.user.uid), { name, email: state.user.email }, { merge: true });
    if (form.id === "rename") showToast("Gespeichert");
  }

  if (form.id === "task") saveTask(form);
  if (form.id === "todo") saveTodo(form);
  if (form.id === "slot") saveSlot(form);
  if (form.id === "reset") resetData(form);
  if (form.id === "ai") applyAi(form);
  if (form.id === "dump") {
    const text = new FormData(form).get("text");
    if (e.submitter?.dataset.how === "ai") return aiDump(text);
    // Langer Fließtext ohne Zeilenumbruch würde ein einziges Todo – lieber nachfragen
    const t = text.trim();
    if (state.settings.ai && t.length > 80 && !t.includes("\n")
        && confirm("Das wird ein einziges Todo. Lieber mit KI aufteilen?")) return aiDump(text);
    await dumpThoughts(text, isShared());
    state.dumpText = "";
    form.reset();
  }
  if (form.id === "shop") await addShopping(new FormData(form).get("name") || "");
  if (form.matches(".shop-add")) addToShopCat(form);
  if (form.id === "shopItem") {
    const f = new FormData(form);
    const id = state.sheet.id;
    closeSheet();
    const cat = f.get("category");
    const item = state.shopping.find((i) => i.id === id);
    await updateDoc(doc(db, "shopping", id), { name: f.get("name").trim() });
    if (item && cat !== (item.category || NO_CAT)) await moveShopping(id, cat);
  }
  if (form.id === "shopCat") saveShopCat(form);
  if (form.id === "plan") {
    const key = state.sheet.key;
    const time = new FormData(form).get("time");
    closeSheet();
    if (time) savePlan({ slots: { [key]: toMin(time) } });
  }
  if (form.id === "day") {
    const f = new FormData(form);
    setDoc(doc(db, "members", state.user.uid), { day: { start: f.get("start"), end: f.get("end") } }, { merge: true });
    showToast("Gespeichert");
  }
  if (form.id === "aiDump") {
    readAiDump(form);
    if (e.submitter?.dataset.how === "wish") {
      const { text, todos, wish } = state.sheet;
      if (!wish.trim()) return showToast("Schreib erst, was anders sein soll.");
      return aiDump(text, wish, todos.filter((t) => t.use));
    }
    applyAiDump();
  }
});

// Jede Minute neu zeichnen, damit Balken und Putzslot-Timer weiterlaufen
// (nicht, solange ein Fenster offen ist oder gerade getippt wird)
setInterval(() => {
  const typing = document.activeElement?.matches?.("input, textarea, select");
  if (!state.sheet && !typing) render();
}, 60 * 1000);

// Offline-Fähigkeit und „Zum Home-Bildschirm“
if ("serviceWorker" in navigator) navigator.serviceWorker.register("sw.js");
