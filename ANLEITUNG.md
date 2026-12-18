# Haushalts-App – Einrichtung (Version 2)

Version 2 kann: **Heute** (alles Fällige plus eigene Todos, Energie-Akku mit Morgenfrage und Wochenansicht), **Haushalt** (Räume und Routinen mit gewichteten Balken, Anspruch pro Raum, flexibler Putzslot mit Timer), **Meins** (private Todos mit Dumpliste, Rubriken, Terminen, Wiederholung und Notizen), **Verlauf** (nach Tagen, Filter pro Person), **Einstellungen** (Erscheinungsbild hell, dunkel oder automatisch, Roboter, Putzslot). Punkte 🍃 für die Fairness, Energie 🔋 für einen selbst.

## Update von Version 1 auf Version 2 (einmalig, ca. 3 min)

Damit die privaten Todos wirklich nur für die eigene Person lesbar sind, müssen die Firestore-Regeln einmal erneuert werden:

1. https://console.firebase.google.com > euer Projekt > „Firestore Database“ > Reiter „Regeln“.
2. Den ganzen Inhalt der neuen Datei `firestore.rules` einfügen.
3. In der Zeile mit `ADRESSE-TIM@example.com` wieder eure **zwei E-Mail-Adressen** eintragen (wie vorher, kleingeschrieben).
4. „Veröffentlichen“.

Beim ersten Öffnen von Version 2 ergänzt die App automatisch Büro, Extrazimmer und Garage. Bestehende Aufgaben und der Verlauf bleiben erhalten.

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
