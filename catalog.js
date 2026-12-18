// Vorgefertigter Aufgabenkatalog.
// Wird nur EINMAL beim allerersten Start in die Datenbank geschrieben.
// Danach ändert ihr alles direkt in der App (Dauer, Intervall, Löschen, Neu).
//
// Felder:
//   room       Raum, in dem die Aufgabe im Balken mitzählt
//   name       Name der Aufgabe
//   days       Intervall in Tagen (ohne Roboter)
//   robotDays  längeres Intervall, wenn der Roboter-Schalter an ist (sonst weglassen)
//   minutes    geschätzte Dauer in Minuten (daraus werden die Punkte berechnet)
//   robotTask  true = Wartungsaufgabe für den Roboter (nur sichtbar, wenn Roboter an)
//   effort     Anstrengung: 1 = leicht, 2 = mittel, 3 = schwer (weglassen = automatisch)

export const CATALOG = [
  // Küche
  { room: "Küche", name: "Geschirrspüler ausräumen", days: 2, minutes: 5 },
  { room: "Küche", name: "Arbeitsflächen abwischen", days: 2, minutes: 5 },
  { room: "Küche", name: "Spüle reinigen", days: 7, minutes: 5 },
  { room: "Küche", name: "Herd reinigen", days: 7, minutes: 10 },
  { room: "Küche", name: "Kühlschrank aussortieren", days: 7, minutes: 10 },
  { room: "Küche", name: "Mikrowelle reinigen", days: 14, minutes: 5 },
  { room: "Küche", name: "Kühlschrank auswischen", days: 30, minutes: 20, effort: 3 },
  { room: "Küche", name: "Backofen reinigen", days: 90, minutes: 30, effort: 3 },
  { room: "Küche", name: "Boden saugen", days: 7, robotDays: 30, minutes: 10 },
  { room: "Küche", name: "Boden wischen", days: 14, robotDays: 42, minutes: 15 },

  // Bad
  { room: "Bad", name: "Waschbecken und Spiegel", days: 7, minutes: 10 },
  { room: "Bad", name: "Toilette putzen", days: 7, minutes: 10 },
  { room: "Bad", name: "Handtücher wechseln", days: 7, minutes: 5 },
  { room: "Bad", name: "Dusche oder Badewanne", days: 14, minutes: 20, effort: 3 },
  { room: "Bad", name: "Abfluss reinigen", days: 60, minutes: 10 },
  { room: "Bad", name: "Boden wischen", days: 7, robotDays: 21, minutes: 10 },

  // Wohnzimmer
  { room: "Wohnzimmer", name: "Aufräumen", days: 3, minutes: 10 },
  { room: "Wohnzimmer", name: "Pflanzen gießen", days: 7, minutes: 5 },
  { room: "Wohnzimmer", name: "Staub wischen", days: 14, minutes: 15 },
  { room: "Wohnzimmer", name: "Saugen", days: 7, robotDays: 30, minutes: 15 },
  { room: "Wohnzimmer", name: "Wischen", days: 14, robotDays: 42, minutes: 15 },

  // Schlafzimmer
  { room: "Schlafzimmer", name: "Bett beziehen", days: 28, minutes: 15 },
  { room: "Schlafzimmer", name: "Staub wischen", days: 14, minutes: 10 },
  { room: "Schlafzimmer", name: "Matratze lüften und drehen", days: 90, minutes: 10, effort: 3 },
  { room: "Schlafzimmer", name: "Saugen", days: 7, robotDays: 30, minutes: 10 },

  // Flur
  { room: "Flur", name: "Schuhe und Jacken aufräumen", days: 7, minutes: 5 },
  { room: "Flur", name: "Saugen", days: 7, robotDays: 30, minutes: 5 },
  { room: "Flur", name: "Wischen", days: 14, robotDays: 42, minutes: 10 },

  // Büro
  { room: "Büro", name: "Schreibtisch aufräumen", days: 7, minutes: 10 },
  { room: "Büro", name: "Staub wischen", days: 14, minutes: 10 },
  { room: "Büro", name: "Papierkram ablegen", days: 14, minutes: 15 },
  { room: "Büro", name: "Saugen", days: 7, robotDays: 30, minutes: 10 },

  // Extrazimmer (Umzugskram, 3D-Drucker)
  { room: "Extrazimmer", name: "Aufräumen", days: 30, minutes: 20 },
  { room: "Extrazimmer", name: "3D-Drucker säubern", days: 30, minutes: 10 },
  { room: "Extrazimmer", name: "Saugen", days: 14, robotDays: 30, minutes: 10 },

  // Garage
  { room: "Garage", name: "Garage fegen", days: 60, minutes: 20 },
  { room: "Garage", name: "Garage aufräumen", days: 90, minutes: 30, effort: 3 },

  // Wäsche
  { room: "Wäsche", name: "Wäsche waschen", days: 3, minutes: 10 },
  { room: "Wäsche", name: "Wäsche aufhängen", days: 3, minutes: 10 },
  { room: "Wäsche", name: "Wäsche zusammenlegen und wegräumen", days: 3, minutes: 15 },
  { room: "Wäsche", name: "Waschmaschine reinigen", days: 30, minutes: 10 },

  // Müll (Abholtage kommen später als feste Termine dazu)
  { room: "Müll", name: "Restmüll rausbringen", days: 3, minutes: 5 },
  { room: "Müll", name: "Biomüll rausbringen", days: 3, minutes: 5 },
  { room: "Müll", name: "Papier und Gelber Sack", days: 7, minutes: 5 },
  { room: "Müll", name: "Glas und Pfand wegbringen", days: 14, minutes: 15 },

  // Balkon
  { room: "Balkon", name: "Balkonpflanzen gießen", days: 3, minutes: 5 },
  { room: "Balkon", name: "Balkon fegen", days: 14, minutes: 10 },
  { room: "Balkon", name: "Balkonmöbel abwischen", days: 30, minutes: 15 },

  // Keller
  { room: "Keller", name: "Keller fegen", days: 60, minutes: 15 },
  { room: "Keller", name: "Keller aufräumen", days: 90, minutes: 30, effort: 3 },

  // Allgemein
  { room: "Allgemein", name: "Einkaufen", days: 7, minutes: 45 },
  { room: "Allgemein", name: "Treppenhaus", days: 28, minutes: 20 },
  { room: "Allgemein", name: "Fenster putzen", days: 90, minutes: 60, effort: 3 },
  { room: "Allgemein", name: "Lichtschalter und Türgriffe abwischen", days: 30, minutes: 10 },
  { room: "Allgemein", name: "Heizkörper abstauben", days: 90, minutes: 15 },
  { room: "Allgemein", name: "Vorräte prüfen (Putzmittel, Klopapier)", days: 14, minutes: 5 },
  { room: "Allgemein", name: "Bettdecken und Kissen waschen", days: 180, minutes: 20 },

  // Roboter (Kombigerät mit Station) – nur sichtbar, wenn der Roboter-Schalter an ist
  { room: "Roboter", name: "Boden freiräumen vor dem Lauf", days: 3, minutes: 5, robotTask: true },
  { room: "Roboter", name: "Frischwasser auffüllen, Schmutzwasser leeren", days: 3, minutes: 5, robotTask: true },
  { room: "Roboter", name: "Wischpads und Station reinigen", days: 7, minutes: 10, robotTask: true },
  { room: "Roboter", name: "Bürsten von Haaren befreien", days: 14, minutes: 10, robotTask: true },
  { room: "Roboter", name: "Filter reinigen", days: 14, minutes: 5, robotTask: true },
  { room: "Roboter", name: "Sensoren und Räder abwischen", days: 30, minutes: 5, robotTask: true },
  { room: "Roboter", name: "Staubbeutel der Station wechseln", days: 60, minutes: 5, robotTask: true },
  { room: "Roboter", name: "Filter und Bürsten tauschen", days: 180, minutes: 10, robotTask: true },
];

// Diese Bereiche sind keine Räume, sondern „Routinen“ (eigener Umschalter im Haushalt-Tab).
export const ROUTINES = ["Müll", "Wäsche", "Roboter", "Allgemein"];

// Diese Räume stehen im Haushalt-Tab unter „Drumherum“ (unter den Zimmern der Wohnung).
export const OUTSIDE = ["Balkon", "Keller", "Garage", "Garten"];

// Räume, die mit Version 2 neu dazugekommen sind (werden bei bestehenden Daten einmalig ergänzt)
export const NEW_IN_V2 = ["Büro", "Extrazimmer", "Garage"];
