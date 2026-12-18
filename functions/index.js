// =====================================================================
// KI-Sortierung für die Dumpliste (läuft bei Firebase, nicht im Handy)
//
// Die App schickt die unsortierten Todos hierher. Diese Funktion fragt
// Claude, in welche Rubrik jedes Todo gehört, wie lange es etwa dauert
// und wie anstrengend es ist, und gibt die Vorschläge zurück.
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

    // 2. Eingaben prüfen
    const todos = Array.isArray(req.body?.todos) ? req.body.todos.slice(0, MAX_TODOS) : [];
    const categories = Array.isArray(req.body?.categories) ? req.body.categories.slice(0, 40).map(String) : [];
    if (!todos.length) return res.json({ suggestions: [] });
    const list = todos
      .map((t) => `- id: ${String(t.id).slice(0, 40)} | ${String(t.title).slice(0, MAX_TITLE)}`)
      .join("\n");

    // 3. Claude fragen
    const client = new Anthropic({ apiKey: ANTHROPIC_API_KEY.value() });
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
