// =====================================================================
// KI-Sortierung für die Dumpliste (läuft bei Firebase, nicht im Handy)
//
// Zwei Aufgaben:
// 1. „Gedanken ausschütten“ (mode: "dump"): Du schreibst wild durcheinander,
//    die KI macht daraus einzelne, klare Todos mit Rubrik, Dauer, Anstrengung,
//    Notiz und ggf. Datum. Mit einem Änderungswunsch überarbeitet sie ihre Liste.
// 2. Sortieren (ohne mode): vorhandene unsortierte Todos bekommen eine Rubrik.
// Gespeichert wird nichts – die App zeigt die Vorschläge nur an, du bestätigst.
//
// Der API-Schlüssel liegt geschützt als Firebase-Secret „ANTHROPIC_API_KEY“
// und ist nie im Code oder auf GitHub.
// =====================================================================

import { onRequest } from "firebase-functions/v2/https";
import { defineSecret } from "firebase-functions/params";
import { initializeApp } from "firebase-admin/app";
import { getAuth } from "firebase-admin/auth";
import { getFirestore } from "firebase-admin/firestore";
import Anthropic from "@anthropic-ai/sdk";

initializeApp();
const ANTHROPIC_API_KEY = defineSecret("ANTHROPIC_API_KEY");

// Kleines, günstiges Modell (Claude Haiku 5.5): für Sortieren völlig ausreichend
const MODEL = "claude-haiku-5-5";
const MAX_TODOS = 30;        // mehr auf einmal wird nicht angenommen
const MAX_TITLE = 300;       // Zeichen pro Todo
const MAX_TEXT = 4000;       // Zeichen Fließtext beim Ausschütten
const MAX_WISH = 500;        // Zeichen Änderungswunsch

// So sollen die Vorschläge aussehen (die KI muss sich genau daran halten)
const SCHEMA = {
  type: "object",
  properties: {
    suggestions: {
      type: "array",
      items: {
        type: "object",
        properties: {
          id: { type: "string" },
          category: { type: "string" },
          minutes: { type: "integer" },
          effort: { type: "integer", enum: [1, 2, 3] },
        },
        required: ["id", "category", "minutes", "effort"],
        additionalProperties: false,
      },
    },
  },
  required: ["suggestions"],
  additionalProperties: false,
};

// So sollen die neuen Todos beim Ausschütten aussehen
const DUMP_SCHEMA = {
  type: "object",
  properties: {
    todos: {
      type: "array",
      items: {
        type: "object",
        properties: {
          title: { type: "string" },
          category: { type: "string" },
          minutes: { type: "integer" },
          effort: { type: "integer", enum: [1, 2, 3] },
          notes: { type: "string" },
          dueDate: { type: "string" },
        },
        required: ["title", "category", "minutes", "effort", "notes", "dueDate"],
        additionalProperties: false,
      },
    },
  },
  required: ["todos"],
  additionalProperties: false,
};

const DUMP_SYSTEM =
  "Du hilfst einer Person, ihren Kopf zu leeren. Sie schreibt ungeordnet auf, was ihr durch den Kopf geht. " +
  "Mache daraus einzelne, klare Todos auf Deutsch: kurzer Titel, der mit der Tätigkeit beginnt (z. B. „Zahnarzttermin vereinbaren“). " +
  "Fasse Doppeltes zusammen, teile Verschiedenes auf, lass reine Gefühle oder Gedanken ohne Aufgabe weg. " +
  "Wichtige Details (Namen, Nummern, Orte) kommen in notes, sonst notes leer lassen. " +
  "Nutze möglichst eine der vorhandenen Rubriken; nur wenn keine passt, schlage eine neue, kurze deutsche Rubrik vor. " +
  "Schätze realistisch die Dauer in Minuten und die Anstrengung (1 leicht, 2 mittel, 3 schwer). " +
  "dueDate nur setzen, wenn ein Zeitpunkt genannt wird (Format JJJJ-MM-TT, ausgehend vom heutigen Datum), sonst leer lassen. " +
  "Wenn eine bisherige Liste und ein Änderungswunsch mitkommen, überarbeite die bisherige Liste genau nach dem Wunsch " +
  "und lass alles andere so, wie es ist.";

const clean = (s, n) => String(s ?? "").replace(/\s+/g, " ").trim().slice(0, n);

// Gedanken ausschütten: Fließtext -> Todo-Vorschläge
async function dump(req, res, client) {
  const text = String(req.body?.text || "").slice(0, MAX_TEXT).trim();
  const categories = Array.isArray(req.body?.categories) ? req.body.categories.slice(0, 40).map((c) => clean(c, 40)) : [];
  const today = /^\d{4}-\d{2}-\d{2}$/.test(req.body?.today) ? req.body.today : new Date().toISOString().slice(0, 10);
  const wish = clean(req.body?.wish, MAX_WISH);
  const previous = Array.isArray(req.body?.previous) ? req.body.previous.slice(0, 40) : [];
  if (!text && !previous.length) return res.json({ todos: [] });

  let content = `Heute ist ${today}.\nVorhandene Rubriken: ${categories.join(", ")}\n\nDas schwirrt mir im Kopf herum:\n${text}`;
  if (wish && previous.length) {
    const prev = previous.map((t) => ({
      title: clean(t.title, MAX_TITLE), category: clean(t.category, 40), minutes: Number(t.minutes) || 0,
      effort: Number(t.effort) || 2, notes: clean(t.notes, 500), dueDate: clean(t.dueDate, 10),
    }));
    content += `\n\nBisherige Liste:\n${JSON.stringify(prev)}\n\nMein Änderungswunsch: ${wish}`;
  }

  const response = await client.messages.create({
    model: MODEL,
    max_tokens: 6000,
    output_config: { effort: "low", format: { type: "json_schema", schema: DUMP_SCHEMA } },
    system: DUMP_SYSTEM,
    messages: [{ role: "user", content }],
  });
  if (response.stop_reason === "refusal") return res.status(422).json({ error: "Die KI hat abgelehnt" });
  const data = JSON.parse(response.content.find((b) => b.type === "text")?.text || "{}");
  const todos = (data.todos || []).slice(0, 40).map((t) => ({
    title: clean(t.title, MAX_TITLE),
    category: clean(t.category, 40),
    minutes: Math.min(600, Math.max(1, Math.round(Number(t.minutes) || 15))),
    effort: [1, 2, 3].includes(t.effort) ? t.effort : 2,
    notes: String(t.notes || "").slice(0, 1000),
    dueDate: /^\d{4}-\d{2}-\d{2}$/.test(t.dueDate) ? t.dueDate : "",
  })).filter((t) => t.title);
  return res.json({ todos });
}

export const sortTodos = onRequest(
  { region: "europe-west3", secrets: [ANTHROPIC_API_KEY], cors: true, maxInstances: 2, timeoutSeconds: 60 },
  async (req, res) => {
    if (req.method !== "POST") return res.status(405).json({ error: "Nur POST" });

    // 1. Wer fragt? Nur angemeldete Personen aus eurem Haushalt (stehen in „members“).
    try {
      const token = (req.get("Authorization") || "").replace(/^Bearer /, "");
      const user = await getAuth().verifyIdToken(token);
      const member = await getFirestore().doc(`members/${user.uid}`).get();
      if (!member.exists) return res.status(403).json({ error: "Kein Mitglied des Haushalts" });
    } catch {
      return res.status(401).json({ error: "Nicht angemeldet" });
    }

    const client = new Anthropic({ apiKey: ANTHROPIC_API_KEY.value() });

    // Gedanken ausschütten
    if (req.body?.mode === "dump") {
      try {
        return await dump(req, res, client);
      } catch (err) {
        console.error(err);
        return res.status(502).json({ error: "KI gerade nicht erreichbar" });
      }
    }

    // 2. Eingaben prüfen
    const todos = Array.isArray(req.body?.todos) ? req.body.todos.slice(0, MAX_TODOS) : [];
    const categories = Array.isArray(req.body?.categories) ? req.body.categories.slice(0, 40).map(String) : [];
    if (!todos.length) return res.json({ suggestions: [] });
    const list = todos
      .map((t) => `- id: ${String(t.id).slice(0, 40)} | ${String(t.title).slice(0, MAX_TITLE)}`)
      .join("\n");

    // 3. Claude fragen
    try {
      const response = await client.messages.create({
        model: MODEL,
        max_tokens: 4000,
        output_config: { effort: "low", format: { type: "json_schema", schema: SCHEMA } },
        system:
          "Du sortierst private Todos einer Person in Rubriken. Nutze möglichst eine der vorhandenen Rubriken. " +
          "Nur wenn wirklich keine passt, schlage eine neue, kurze deutsche Rubrik vor. " +
          "Schätze realistisch die Dauer in Minuten und die Anstrengung (1 leicht, 2 mittel, 3 schwer). " +
          "Gib für jedes Todo genau einen Vorschlag mit derselben id zurück.",
        messages: [{
          role: "user",
          content: `Vorhandene Rubriken: ${categories.join(", ")}\n\nTodos:\n${list}`,
        }],
      });

      if (response.stop_reason === "refusal") return res.status(422).json({ error: "Die KI hat abgelehnt" });
      const text = response.content.find((b) => b.type === "text")?.text || "{}";
      const data = JSON.parse(text);
      const ids = new Set(todos.map((t) => String(t.id)));
      const suggestions = (data.suggestions || [])
        .filter((s) => ids.has(s.id))
        .map((s) => ({
          id: s.id,
          category: String(s.category).slice(0, 40),
          minutes: Math.min(600, Math.max(1, Math.round(s.minutes))),
          effort: [1, 2, 3].includes(s.effort) ? s.effort : 2,
        }));
      return res.json({ suggestions });
    } catch (err) {
      console.error(err);
      return res.status(502).json({ error: "KI gerade nicht erreichbar" });
    }
  },
);
