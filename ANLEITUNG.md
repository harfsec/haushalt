# Haushalts-App – Einrichtung (Version 2)

Version 2 kann: **Heute** (Liste oder Zeitstrahl mit „Tag vorschlagen“ und „Jetzt dran“, alles Fällige plus Todos, Energie-Akku mit Morgenfrage und Wochenansicht), **Haushalt** (Räume und Routinen mit gewichteten Balken, Anspruch pro Raum, flexibler Putzslot mit Timer), **Todos** (private und gemeinsame Todos; privat: mit Dumpliste, Rubriken, Terminen, Wiederholung und Notizen), **Einkauf** (gemeinsame Einkaufsliste, mit KI nach Kategorien sortiert, eigene Kategorien, leere Zeile je Kategorie zum direkten Eintragen ohne KI, Verschieben per Ziehen), **Verlauf** (Woche, Monat, Jahr mit Grafiken und Zahlen für beide), **Profil** (Bild, Level, stressige Phase), **Einstellungen** (Erscheinungsbild, Roboter, Putzslot, KI-Sortierung, Admin-Bereich mit Datenbank-Reset). Punkte 🍃 für die Fairness, Energie 🔋 für einen selbst.

## Update von Version 1 auf Version 2 (einmalig, ca. 3 min)

Damit die privaten Todos wirklich nur für die eigene Person lesbar sind, müssen die Firestore-Regeln einmal erneuert werden:

1. https://console.firebase.google.com > euer Projekt > „Firestore Database“ > Reiter „Regeln“.
2. Den ganzen Inhalt der neuen Datei `firestore.rules` einfügen.
3. In der Zeile mit `ADRESSE-TIM@example.com` wieder eure **zwei E-Mail-Adressen** eintragen (wie vorher, kleingeschrieben).
4. „Veröffentlichen“.

Beim ersten Öffnen von Version 2 ergänzt die App automatisch Büro, Extrazimmer und Garage. Bestehende Aufgaben und der Verlauf bleiben erhalten.

## Update B: Regeln für die Statistik (einmalig, ca. 2 min)

Update B speichert Tageszahlen in einer neuen Sammlung `stats`. Dafür die Regeln noch einmal erneuern, genau wie oben: Inhalt von `firestore.rules` einfügen, eure zwei E-Mail-Adressen eintragen, „Veröffentlichen“. Ohne diesen Schritt bleibt die Statistik leer.

## Update „Einkauf und gemeinsame Todos“: Regeln (einmalig, ca. 2 min)

Die Einkaufsliste und die gemeinsamen Todos liegen in zwei neuen Sammlungen (`shopping`, `sharedTodos`). Regeln wieder wie oben erneuern: Inhalt von `firestore.rules` einfügen, eure zwei E-Mail-Adressen eintragen, „Veröffentlichen“. Ohne diesen Schritt bleiben beide Listen leer.

## Teil A: Firebase einrichten (ca. 15 min, am besten am Computer)

1. Öffne https://console.firebase.google.com und lege ein neues Projekt an, z. B. „haushalt“. Google Analytics kannst du ausschalten.
2. **Anmeldung:** Links „Build“ > „Authentication“ > „Get started“. Unter „Sign-in method“ **E-Mail/Passwort** aktivieren und speichern.
3. **Datenbank:** „Build“ > „Firestore Database“ > „Datenbank erstellen“. Standort **europe-west3 (Frankfurt)**, Modus „Produktion“.
4. **Regeln:** In Firestore auf den Reiter „Regeln“. Den Inhalt der Datei `firestore.rules` einfügen, eure **zwei E-Mail-Adressen** eintragen (kleingeschrieben) und „Veröffentlichen“.
5. **Web-App registrieren:** Zahnrad oben links > „Projekteinstellungen“ > „Allgemein“ > unten bei „Meine Apps“ das Web-Symbol `</>`. Name z. B. „haushalt-web“. Danach siehst du einen Block `const firebaseConfig = { … }`.
6. **Diesen Block an Claude schicken.** Die Werte sind nicht geheim, eure Daten schützen die Regeln aus Schritt 4.

## Teil B: App online stellen (ca. 5 min)

Der Code liegt im GitHub-Repo `harfsec/haushalt`. GitHub Pages macht daraus eine Webseite.

1. Auf github.com das Repo `haushalt` öffnen > „Settings“ > links „Pages“.
2. Bei „Source“ **Deploy from a branch** wählen, Branch **main**, Ordner **/ (root)**, „Save“.
3. Steht dort, dass Pages für private Repos ein Upgrade braucht: unter „Settings“ > „General“ ganz unten („Danger Zone“) > „Change visibility“ auf **Public** stellen und Schritt 2 wiederholen. Eure Haushaltsdaten liegen nicht im Repo, sondern in Firebase und sind durch die Regeln geschützt.
4. Nach 1–2 Minuten ist die App unter **https://harfsec.github.io/haushalt/** erreichbar.
5. In Firebase unter „Authentication“ > „Settings“ > „Autorisierte Domains“ die Domain **harfsec.github.io** hinzufügen.

Jede Änderung, die Claude ins Repo lädt, ist danach automatisch nach 1–2 Minuten online.

## Teil C: Auf beide iPhones

1. Die App-Adresse in **Safari** öffnen.
2. Teilen-Symbol > „Zum Home-Bildschirm“.
3. App vom Home-Bildschirm starten, „Konto anlegen“ mit der E-Mail aus den Regeln, Namen eingeben.
4. Beim allerersten Start legt die App den Aufgabenkatalog automatisch an. Alle Aufgaben starten „frisch“.

## Teil D: KI-Sortierung einschalten (einmalig, ca. 10 min, am Computer)

Voraussetzung: Blaze-Tarif ist aktiv und du hast einen API-Schlüssel von console.anthropic.com. Den Schlüssel **nirgends** in GitHub oder in die App einfügen, nur in Schritt 4.

1. https://shell.cloud.google.com öffnen (mit demselben Google-Konto wie Firebase). Unten erscheint ein schwarzes Terminal.
2. Diese Zeile einfügen und Enter:
   `git clone https://github.com/harfsec/haushalt && cd haushalt/functions && npm install && cd ..`
3. Anmelden: `npx firebase-tools login --no-localhost`
   Fragen mit `Y` beantworten, den angezeigten Link öffnen, anmelden, den Code zurück ins Terminal kopieren.
4. Schlüssel sicher hinterlegen: `npx firebase-tools functions:secrets:set ANTHROPIC_API_KEY --project haushalts-app-91a5d`
   Wenn gefragt wird, den Schlüssel einfügen (man sieht beim Tippen nichts, das ist normal) und Enter.
5. Hochladen: `npx firebase-tools deploy --only functions --project haushalts-app-91a5d --force`
   Das dauert beim ersten Mal ein paar Minuten. Am Ende steht „Deploy complete!“.
6. In der App: Einstellungen > „KI-Sortierung“ einschalten. In „Meins“ erscheint dann über der Dumpliste der Knopf „✨ Sortieren“.

**KI-Funktion aktualisieren** (wenn ein Update das sagt): Cloud Shell öffnen und eingeben:
`cd ~/haushalt && git pull && npx firebase-tools deploy --only functions --project haushalts-app-91a5d --force`
(Falls „No such file or directory“ kommt: Schritt 2 bis 3 wiederholen, dann Schritt 5. Den Schlüssel musst du nicht neu eingeben.)

Kosten: Die App nutzt das günstigste Modell (Claude Haiku 5.5). Ein Sortiervorgang kostet weniger als 0,1 Cent. In der Anthropic-Konsole kannst du zusätzlich ein Ausgabelimit pro Monat setzen.

## Dateien

| Datei | Inhalt |
| --- | --- |
| `index.html` | Grundgerüst der Seite |
| `app.js` | die ganze App-Logik, kommentiert |
| `catalog.js` | vorgefertigte Aufgaben (wird nur beim ersten Start eingelesen) |
| `styles.css` | Aussehen und Farben |
| `firebase-config.js` | Zugangsdaten zu eurem Firebase-Projekt |
| `firestore.rules` | wer Daten lesen und schreiben darf |
| `sw.js`, `manifest.webmanifest`, `icons/` | damit es sich wie eine App verhält |
| `vendor/firebase.js` | Firebase-Bibliothek (nicht bearbeiten) |
| `functions/` | KI-Sortierung auf dem Server (Teil D) |
| `firebase.json`, `.firebaserc` | Einstellungen fürs Hochladen der KI-Funktion |
