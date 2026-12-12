// =====================================================================
// Haushalts-App – Version 1
// Räume mit Balken, Abhaken mit einem Tap, „wer zuletzt, wann“,
// Wochenbilanz in Punkten, eigene Aufgaben, Roboter-Schalter.
//
// Aufbau dieser Datei:
//   1. Firebase starten
//   2. Hilfsfunktionen (Punkte, Fälligkeit, Texte)
//   3. Daten live aus der Datenbank laden
//   4. Aktionen (Abhaken, Rückgängig, Bearbeiten …)
//   5. Bildschirme zeichnen (Login, Heute, Räume, Verlauf, Einstellungen)
//   6. Klicks verarbeiten
// =====================================================================

import {
  initializeApp, getAuth, onAuthStateChanged, signInWithEmailAndPassword,
  createUserWithEmailAndPassword, signOut, setPersistence, browserLocalPersistence,
  initializeFirestore, persistentLocalCache, collection, doc, onSnapshot, query, where,
  addDoc, setDoc, updateDoc, deleteDoc, writeBatch, runTransaction,
} from "./vendor/firebase.js";
import { firebaseConfig } from "./firebase-config.js";
import { CATALOG } from "./catalog.js";

// ---------------------------------------------------------------------
// 1. Firebase starten
// ---------------------------------------------------------------------
const fb = initializeApp(firebaseConfig);
const auth = getAuth(fb);
setPersistence(auth, browserLocalPersistence); // angemeldet bleiben
// Lokaler Zwischenspeicher: Die App zeigt Daten auch ohne Netz sofort an.
const db = initializeFirestore(fb, { localCache: persistentLocalCache() });

// Alles, was die App gerade weiß, steht in diesem einen Objekt.
const state = {
  user: null,          // angemeldete Person (Firebase)
  members: {},         // uid -> { name, email }
  tasks: [],           // alle Aufgaben
  completions: [],     // erledigte Aufgaben der letzten 30 Tage
  settings: { robot: true },
  tab: "heute",        // heute | raeume | verlauf | einstellungen
  openRooms: new Set(),// aufgeklappte Räume
  editing: null,       // Aufgabe im Bearbeiten-Fenster (oder null)
  lastAction: null,    // für „Rückgängig“
  authError: "",
};

let unsubscribers = []; // Live-Verbindungen, die beim Abmelden beendet werden

// ---------------------------------------------------------------------
// 2. Hilfsfunktionen
// ---------------------------------------------------------------------
const DAY = 24 * 60 * 60 * 1000;

// Punkte-Regel: 1 Punkt + 1 Punkt je angefangene 10 Minuten.
// Es zählt immer die aktuell eingestellte Dauer der Aufgabe.
function points(minutes) {
  return 1 + Math.ceil((Number(minutes) || 0) / 10);
}

// Welches Intervall gilt gerade? Mit Roboter ggf. das längere.
function intervalDays(task) {
  if (state.settings.robot && task.robotDays) return task.robotDays;
  return task.days;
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

// Montag 0:00 dieser Woche
function startOfWeek() {
  const d = new Date();
  const weekday = (d.getDay() + 6) % 7; // Montag = 0
  return startOfDay(d.getTime() - weekday * DAY);
}

const round1 = (x) => Math.round(x * 10) / 10;

function memberName(uid) {
  return state.members[uid]?.name || "?";
}

// Text sicher ins HTML schreiben (verhindert kaputte Anzeige bei Sonderzeichen)
function esc(s) {
  return String(s ?? "").replace(/[&<>"']/g, (c) =>
    ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}

// ---------------------------------------------------------------------
// 3. Daten live laden
// ---------------------------------------------------------------------
onAuthStateChanged(auth, (user) => {
  unsubscribers.forEach((u) => u());
  unsubscribers = [];
  state.user = user;
  if (!user) return render();

  // Personen
  unsubscribers.push(onSnapshot(collection(db, "members"), (snap) => {
    state.members = {};
    snap.forEach((d) => (state.members[d.id] = d.data()));
    render();
  }, showDbError));

  // Einstellungen (beim allerersten Start: Katalog anlegen)
  unsubscribers.push(onSnapshot(doc(db, "settings", "main"), (snap) => {
    if (!snap.exists()) seedCatalog();
    else state.settings = snap.data();
    render();
  }, showDbError));

  // Aufgaben
  unsubscribers.push(onSnapshot(collection(db, "tasks"), (snap) => {
    state.tasks = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
    render();
  }, showDbError));

  // Erledigte Aufgaben der letzten 30 Tage (für Wochenbilanz und Verlauf)
  const since = Date.now() - 30 * DAY;
  unsubscribers.push(onSnapshot(
    query(collection(db, "completions"), where("at", ">=", since)),
    (snap) => {
      state.completions = snap.docs
        .map((d) => ({ id: d.id, ...d.data() }))
        .sort((a, b) => b.at - a.at);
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

// Katalog einmalig in die Datenbank schreiben.
// Die Transaktion sorgt dafür, dass das auch dann nur einmal passiert,
// wenn beide gleichzeitig die App zum ersten Mal öffnen.
async function seedCatalog() {
  await runTransaction(db, async (tx) => {
    const ref = doc(db, "settings", "main");
    const snap = await tx.get(ref);
    if (snap.exists()) return;
    tx.set(ref, { robot: true });
    const now = Date.now(); // alles startet „frisch“, damit es am ersten Tag nicht überall rot ist
    for (const t of CATALOG) {
      tx.set(doc(collection(db, "tasks")), {
        room: t.room, name: t.name, days: t.days, robotDays: t.robotDays || null,
        minutes: t.minutes, robotTask: !!t.robotTask, lastDoneAt: now, lastDoneBy: null,
      });
    }
  });
}

// ---------------------------------------------------------------------
// 4. Aktionen
// ---------------------------------------------------------------------
async function completeTask(taskId) {
  const task = state.tasks.find((t) => t.id === taskId);
  if (!task) return;
  const now = Date.now();
  const ref = await addDoc(collection(db, "completions"), {
    taskId, taskName: task.name, room: task.room,
    by: state.user.uid, at: now,
    minutes: task.minutes, points: points(task.minutes),
  });
  // Alten Stand merken, damit „Rückgängig“ ihn wiederherstellen kann
  state.lastAction = { completionId: ref.id, taskId, prevAt: task.lastDoneAt, prevBy: task.lastDoneBy };
  await updateDoc(doc(db, "tasks", taskId), { lastDoneAt: now, lastDoneBy: state.user.uid });
  showToast(`${task.name} erledigt · +${points(task.minutes)}`, "Rückgängig", undoLast);
}

async function undoLast() {
  const a = state.lastAction;
  if (!a) return;
  state.lastAction = null;
  const batch = writeBatch(db);
  batch.delete(doc(db, "completions", a.completionId));
  batch.update(doc(db, "tasks", a.taskId), { lastDoneAt: a.prevAt, lastDoneBy: a.prevBy });
  await batch.commit();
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
  };
  if (!data.name || !data.room) return alert("Bitte Name und Raum angeben.");

  if (state.editing.id) {
    await updateDoc(doc(db, "tasks", state.editing.id), data);
  } else {
    await addDoc(collection(db, "tasks"), {
      ...data, robotTask: false, lastDoneAt: Date.now(), lastDoneBy: null,
    });
  }
  state.editing = null;
  render();
}

async function deleteTask() {
  if (!confirm(`„${state.editing.name}“ wirklich löschen?`)) return;
  await deleteDoc(doc(db, "tasks", state.editing.id));
  state.editing = null;
  render();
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

// ---------------------------------------------------------------------
// 5. Bildschirme zeichnen
// ---------------------------------------------------------------------
function render() {
  const app = document.getElementById("app");
  if (!state.user) return (app.innerHTML = loginView());
  if (!state.members[state.user.uid]) return (app.innerHTML = nameView());

  const views = { heute: todayView, raeume: roomsView, verlauf: historyView, einstellungen: settingsView };
  app.innerHTML = headerView() + views[state.tab]() + navView() + (state.editing ? editView() : "");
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

// Datum und Wochenbilanz, z. B. „T 6 : 8 L“
function headerView() {
  const weekStart = startOfWeek();
  const uids = Object.keys(state.members).sort((a, b) => memberName(a).localeCompare(memberName(b)));
  const sums = uids.map((uid) => state.completions
    .filter((c) => c.by === uid && c.at >= weekStart)
    .reduce((s, c) => s + c.points, 0));
  const date = new Date().toLocaleDateString("de-DE", { weekday: "long", day: "numeric", month: "long" });

  const avatar = (uid, i) => `<div class="avatar ${i ? "b" : ""}" title="${esc(memberName(uid))}">${esc(memberName(uid)[0])}</div>`;
  const balance = uids.length === 2
    ? `${avatar(uids[0], 0)} ${sums[0]} : ${sums[1]} ${avatar(uids[1], 1)}`
    : uids.map((u, i) => `${avatar(u, i)} ${sums[i]}`).join(" ");

  return `<div class="header"><div><div class="muted">${esc(date)}</div></div>
          <div class="balance" title="Punkte diese Woche">${balance}</div></div>`;
}

// Eine Aufgabenzeile mit Haken
function taskRow(t) {
  const f = freshness(t);
  const st = status(f);
  const last = t.lastDoneBy ? `${esc(memberName(t.lastDoneBy))}, ${agoText(t.lastDoneAt)}` : "noch nicht abgehakt";
  return `
    <div class="task">
      <button class="check" data-action="done" data-id="${t.id}" aria-label="Erledigt">✓</button>
      <div class="info" data-action="edit" data-id="${t.id}">
        <div class="name">${esc(t.name)}</div>
        <div class="meta"><span class="dot ${st}"></span>${t.minutes} min · ${STATUS_TEXT[st]} · ${last}</div>
      </div>
    </div>`;
}

// „Heute dran“: höchstens 3 Aufgaben, die fälligsten zuerst
function todayView() {
  const due = visibleTasks()
    .map((t) => ({ t, f: freshness(t) }))
    .filter((x) => status(x.f) !== "fresh")
    .sort((a, b) => a.f - b.f);
  const top = due.slice(0, 3);
  const rest = due.length - top.length;

  return `
    <h1>Heute dran</h1>
    ${top.length
      ? `<div class="card">${top.map((x) => taskRow(x.t)).join("")}</div>`
      : `<div class="card empty">Alles im grünen Bereich. Genieß den Tag.</div>`}
    ${rest > 0 ? `<p class="muted">${rest} weitere Aufgaben warten unter „Räume“. Drei reichen für heute.</p>` : ""}`;
}

// Räume mit Balken
function roomsView() {
  const rooms = {};
  for (const t of visibleTasks()) (rooms[t.room] ||= []).push(t);

  const cards = Object.entries(rooms).map(([room, tasks]) => {
    const fs = tasks.map(freshness);
    // Balken und Farbe = Durchschnitt aller Aufgaben im Raum
    // (so wird nicht der ganze Raum orange, nur weil eine Kleinigkeit fällig ist)
    const avg = fs.reduce((s, f) => s + Math.max(0, Math.min(1, f)), 0) / fs.length;
    const st = status(avg);
    const open = state.openRooms.has(room);
    const sorted = [...tasks].sort((a, b) => freshness(a) - freshness(b));
    return { room, avg, html: `
      <div class="card">
        <div class="room-head" data-action="toggle-room" data-room="${esc(room)}">
          <span class="name">${esc(room)}</span>
          <span class="muted">${STATUS_TEXT[st]} ${open ? "▾" : "▸"}</span>
        </div>
        <div class="bar" data-action="toggle-room" data-room="${esc(room)}"><div class="${st}" style="width:${Math.round(avg * 100)}%"></div></div>
        ${open ? `<div class="room-tasks">${sorted.map(taskRow).join("")}</div>` : ""}
      </div>` };
  });
  cards.sort((a, b) => a.avg - b.avg); // leerste Räume oben

  return `
    <h1>Räume</h1>
    ${cards.map((c) => c.html).join("")}
    <button class="btn secondary" data-action="new">+ Eigene Aufgabe</button>`;
}

// Verlauf der letzten 30 Tage
function historyView() {
  if (!state.completions.length) return `<h1>Verlauf</h1><div class="card empty">Noch nichts erledigt.</div>`;
  const rows = state.completions.slice(0, 60).map((c) => `
    <div class="task"><div class="info">
      <div class="name">${esc(c.taskName)}</div>
      <div class="meta">${esc(memberName(c.by))} · ${agoText(c.at)} · ${c.minutes} min · ${c.points} P</div>
    </div></div>`).join("");
  return `<h1>Verlauf</h1><div class="card">${rows}</div>`;
}

function settingsView() {
  return `
    <h1>Einstellungen</h1>
    <div class="card switch">
      <div><b>Saug- und Wischroboter</b><div class="muted">Längere Intervalle fürs Saugen und Wischen, dazu Roboter-Aufgaben</div></div>
      <input type="checkbox" data-action="robot" ${state.settings.robot ? "checked" : ""}>
    </div>
    <form id="rename" class="card">
      <label>Dein Name</label>
      <input name="name" value="${esc(memberName(state.user.uid))}" maxlength="20">
      <button class="btn secondary">Speichern</button>
    </form>
    <p class="muted">Punkte: 1 + 1 je angefangene 10 Minuten der eingestellten Dauer.</p>
    <button class="btn secondary" data-action="logout">Abmelden</button>`;
}

function navView() {
  const tabs = [["heute", "☀︎", "Heute"], ["raeume", "▤", "Räume"], ["verlauf", "↺", "Verlauf"], ["einstellungen", "⚙︎", "Einstellungen"]];
  return `<nav>${tabs.map(([id, icon, label]) =>
    `<button class="${state.tab === id ? "active" : ""}" data-action="tab" data-tab="${id}"><span>${icon}</span>${label}</button>`).join("")}</nav>`;
}

// Bearbeiten-Fenster (auch für neue Aufgaben)
function editView() {
  const t = state.editing;
  const rooms = [...new Set(state.tasks.map((x) => x.room))].sort();
  // Intervall in der passendsten Einheit anzeigen
  const unit = t.days % 30 === 0 ? 30 : t.days % 7 === 0 ? 7 : 1;
  const unitOpt = (v, label) => `<option value="${v}" ${unit === v ? "selected" : ""}>${label}</option>`;
  return `
    <div class="sheet-bg" data-action="close">
      <form id="edit" class="sheet">
        <h2>${t.id ? "Aufgabe bearbeiten" : "Neue Aufgabe"}</h2>
        <label>Name</label><input name="name" value="${esc(t.name)}" required>
        <label>Raum</label>
        <select name="room">${rooms.map((r) => `<option ${r === t.room ? "selected" : ""}>${esc(r)}</option>`).join("")}</select>
        <input name="newRoom" placeholder="… oder neuen Raum eintippen" style="margin-top:6px">
        <label>Dauer in Minuten (bestimmt die Punkte)</label>
        <input name="minutes" type="number" inputmode="numeric" min="1" value="${t.minutes}" required>
        <label>Intervall</label>
        <div class="row">
          <input name="every" type="number" inputmode="numeric" min="1" value="${round1(t.days / unit)}" step="any" required>
          <select name="unit">${unitOpt(1, "Tage")}${unitOpt(7, "Wochen")}${unitOpt(30, "Monate")}</select>
        </div>
        <label>Intervall mit Roboter (leer = gleich)</label>
        <input name="robotDays" type="number" inputmode="numeric" min="1" step="any" value="${t.robotDays ? round1(t.robotDays / unit) : ""}" placeholder="gleiche Einheit wie oben">
        <button class="btn">Speichern</button>
        ${t.id ? `<button type="button" class="btn danger" data-action="delete">Löschen</button>` : ""}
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

  // Klick auf den grauen Hintergrund schließt das Fenster, Klick ins Fenster nicht
  if (a === "close" && el.classList.contains("sheet-bg") && e.target !== el) return;

  if (a === "done") completeTask(el.dataset.id);
  if (a === "edit") { state.editing = { ...state.tasks.find((t) => t.id === el.dataset.id) }; render(); }
  if (a === "new") { state.editing = { name: "", room: "Allgemein", minutes: 10, days: 7, robotDays: null }; render(); }
  if (a === "close") { state.editing = null; render(); }
  if (a === "delete") deleteTask();
  if (a === "tab") { state.tab = el.dataset.tab; render(); window.scrollTo(0, 0); }
  if (a === "toggle-room") {
    const r = el.dataset.room;
    state.openRooms.has(r) ? state.openRooms.delete(r) : state.openRooms.add(r);
    render();
  }
  if (a === "logout") signOut(auth);
});

document.addEventListener("change", (e) => {
  if (e.target.dataset.action === "robot") {
    setDoc(doc(db, "settings", "main"), { robot: e.target.checked }, { merge: true });
  }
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

  if (form.id === "edit") saveTask(form);
});

// Jede Minute neu zeichnen, damit die Balken langsam leerer werden
setInterval(() => { if (!state.editing) render(); }, 60 * 1000);

// Offline-Fähigkeit und „Zum Home-Bildschirm“
if ("serviceWorker" in navigator) navigator.serviceWorker.register("sw.js");
