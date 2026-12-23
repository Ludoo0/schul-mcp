# Schul-Connector in claude.ai hinzufügen

Ein Connector, den du in claude.ai hinzufügst, gehört zu deinem **Claude-Account**. Du kannst ihn danach überall nutzen, wo du angemeldet bist: claude.ai im Browser, Desktop-App, Handy-App und Claude Code. Hinzufügen geht im Browser oder in der Desktop-App.

> **Free-Plan:** nur **ein** eigener Connector. Das reicht, denn der Schul-Connector enthält Untis **und** itslearning in einem.

> `https://<dein-server>` steht unten für die Adresse des Servers. Du bekommst sie zusammen mit der Einladung von der Person, die ihn betreibt.

Ein Connector für Untis **und** itslearning, jeder nutzt seine **eigenen** Schulkonten.

## Was du brauchst
- Einen **Einladungscode** vom Betreiber (nur beim ersten Mal).
- Für **itslearning:** die Adresse deiner Schule (z. B. `https://deineschule.itslearning.com`), Benutzername und Passwort. Funktioniert nur, wenn du dich bei itslearning direkt mit Benutzername und Passwort anmeldest, nicht über Microsoft/Google („Single Sign-on“).
- Für **Untis (optional):** den Link aus dem Untis-QR-Code: WebUntis im Browser → Profil → **Freigaben** → **Anzeigen** beim QR-Code für Untis Mobile. Unter dem QR-Code steht ein Link, der mit `untis://setschool?` beginnt. Den kompletten Link kopieren.

## Schritte
1. **claude.ai** → **Customize** → **Connectors** → **Add custom connector**.
2. Name `Schule`, URL: **`https://<dein-server>/mcp`**.
3. Sign-in: **OAuth / Sign in now** (wird automatisch erkannt). OAuth-Client: die vorgeschlagene Option lassen.
4. **Connect** → eine Seite des Schul-Connectors öffnet sich:
   1. **Einladungscode** eingeben (nur beim ersten Mal).
   2. **Datenschutz-Hinweis** lesen und zustimmen. Unter 16: bitte vorher deine Eltern fragen.
   3. **itslearning verbinden** und/oder **Untis verbinden**. Dein itslearning-Passwort wird nur einmal zum Anmelden benutzt und **nicht gespeichert**.
   4. **Zugriff erlauben** → du landest wieder in claude.ai.
5. In einem Chat den Connector **Schule** einschalten und fragen: „Was steht morgen an?“
6. **Handy:** App neu öffnen, der Connector ist automatisch da.

## Später
- **Neu verbinden** (z. B. nach Passwortwechsel oder Meldung `RELINK_REQUIRED`): `https://<dein-server>/account` öffnen, oder in claude.ai beim Connector **Disconnect** und **Connect**.
- **Konto löschen:** `https://<dein-server>/account` → anmelden → **Konto löschen**. Danach sind alle gespeicherten Zugänge und Zwischenspeicher weg. Den Connector in claude.ai zusätzlich entfernen.
- **Claude Code:** `claude mcp add --transport http schule https://<dein-server>/mcp`, danach in Claude Code `/mcp` → **Authenticate**.

## Was gespeichert wird
- Ein verschlüsselter Zugangsschlüssel pro verbundenem System (itslearning: Refresh-Token, Untis: QR-Code-Schlüssel), **kein itslearning-Passwort**.
- Zwischenspeicher für heruntergeladene Dateien und Lehrernamen, nur für dich.
- Was du in claude.ai fragst und was die Tools antworten, landet bei Anthropic (wie jeder Chat). Namen anderer Personen sind dabei geschwärzt.

## Wenn es nicht klappt

| Meldung | Ursache und Lösung |
|---|---|
| „Couldn't connect“ sofort | Adresse prüfen: Sie muss mit `https://` beginnen und auf `/mcp` enden. |
| Einladungscode wird abgelehnt | Codes gelten nur einmal und laufen ab. Beim Betreiber einen neuen holen. |
| Fehler 403 „Origin not allowed“ (Server-Logs) | Für Betreiber: `MCP_ALLOWED_ORIGINS=https://claude.ai,https://claude.com` setzen und neu starten. |

Du willst einen eigenen Server betreiben? Siehe [README von `schul-mcp`](../packages/schul-mcp/README.md#run-docker).
