# Haushalts-App – Einrichtung (Version 1)

Version 1 kann: Räume mit Balken, „Heute dran“ (max. 3), Abhaken mit einem Tap (mit Rückgängig), „wer zuletzt, wann“, Wochenbilanz in Punkten, Verlauf, eigene Aufgaben anlegen und alle Aufgaben bearbeiten (Dauer, Intervall, Raum), Roboter-Schalter.

## Teil A: Firebase einrichten (ca. 15 min, am besten am Computer)

1. Öffne https://console.firebase.google.com und lege ein neues Projekt an, z. B. „haushalt“. Google Analytics kannst du ausschalten.
2. **Anmeldung:** Links „Build“ > „Authentication“ > „Get started“. Unter „Sign-in method“ **E-Mail/Passwort** aktivieren und speichern.
3. **Datenbank:** „Build“ > „Firestore Database“ > „Datenbank erstellen“. Standort **europe-west3 (Frankfurt)**, Modus „Produktion“.
4. **Regeln:** In Firestore auf den Reiter „Regeln“. Den Inhalt der Datei `firestore.rules` einfügen, eure **zwei E-Mail-Adressen** eintragen (kleingeschrieben) und „Veröffentlichen“.
5. **Web-App registrieren:** Zahnrad oben links > „Projekteinstellungen“ > „Allgemein“ > unten bei „Meine Apps“ das Web-Symbol `</>`. Name z. B. „haushalt-web“. Danach siehst du einen Block `const firebaseConfig = { … }`.
6. **Diesen Block an Claude schicken.** Die Werte sind nicht geheim, eure Daten schützen die Regeln aus Schritt 4.

## Teil B: App online stellen

Kommt nach Teil A. Claude trägt die Konfiguration ein und bringt die App ins Netz.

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
