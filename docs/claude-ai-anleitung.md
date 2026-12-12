# Schul-Connector in claude.ai hinzufügen

Ein Connector, den du in claude.ai hinzufügst, gehört zu deinem **Claude-Account**. Du kannst ihn danach überall nutzen, wo du angemeldet bist: claude.ai im Browser, Desktop-App, Handy-App und Claude Code. Hinzufügen geht im Browser oder in der Desktop-App.

> **Free-Plan:** nur **ein** eigener Connector. Der neue Schul-Connector (Teil B) enthält Untis **und** itslearning in einem.

---

## Teil A – Für Ludo, mit den heutigen Servern (fester Key)

Gilt, solange `untis-mcp` und `itslearning-mcp` getrennt laufen.

1. **claude.ai** öffnen → **Customize** → **Connectors** → **Add custom connector**.
2. Ausfüllen:

   | Feld | Untis | itslearning |
   |---|---|---|
   | Name | `Untis` | `itslearning` |
   | URL | `https://untis-mcp.ludoo.dev/mcp` | `https://itsl-mcp.ludoo.dev/mcp` |
   | Sign-in | **API key** oder **No sign-in** | **API key** oder **No sign-in** |
   | Request header | Name `Authorization`, Wert `Bearer <KEY>` | Name `Authorization`, Wert `Bearer <KEY>` |

   Den `<KEY>` aus der Datei kopieren (niemals in einen Chat einfügen):
   - `Z:\dev\schule\schul-mcp\packages\untis-mcp\secrets\mcp_api_key.server`
   - `Z:\dev\schule\schul-mcp\packages\itslearning-mcp\secrets\mcp_api_key.server`

   Wichtig: `Bearer ` (mit Leerzeichen) gehört **mit** in den Wert.
3. **Speichern.** In einem neuen Chat über das **+**/Werkzeug-Menü den Connector einschalten.
4. Testen: „Was steht morgen in der Schule an?“
5. **Handy:** Claude-App schließen und neu öffnen. Der Connector ist automatisch da, muss im Chat aber ggf. eingeschaltet werden.

**Wenn es nicht klappt:**

| Meldung | Ursache und Lösung |
|---|---|
| „Couldn't connect“ sofort | Key oder `Bearer ` falsch → Wert prüfen. Connector-Auth lässt sich nicht ändern: entfernen und neu anlegen. |
| Fehler 403 „Origin not allowed“ in den Server-Logs | Der Server lehnt den `Origin`-Header von claude.ai ab. In Dokploy beim Service `MCP_ALLOWED_ORIGINS=https://claude.ai,https://claude.com` setzen und neu deployen. |
| Tools tauchen in Claude Code doppelt auf | Die lokalen Einträge entfernen: `claude mcp remove untis -s user` und `claude mcp remove itslearning -s user`. |

---

## Teil B – Neuer Schul-Connector (für Ludo und Eingeladene)

Gilt, sobald `schul-mcp` läuft. Ein Connector für Untis **und** itslearning, jeder nutzt seine **eigenen** Schulkonten.

### Was du brauchst
- Einen **Einladungscode** von Ludo (nur beim ersten Mal).
- Für **itslearning:** die Adresse deiner Schule (z. B. `https://deineschule.itslearning.com`), Benutzername und Passwort. Funktioniert nur, wenn du dich bei itslearning direkt mit Benutzername und Passwort anmeldest, nicht über Microsoft/Google („Single Sign-on“).
- Für **Untis (optional):** den Link aus dem Untis-QR-Code: WebUntis im Browser → Profil → **Freigaben** → **Anzeigen** beim QR-Code für Untis Mobile. Unter dem QR-Code steht ein Link, der mit `untis://setschool?` beginnt. Den kompletten Link kopieren.

### Schritte
1. **claude.ai** → **Customize** → **Connectors** → **Add custom connector**.
2. Name `Schule`, URL: **`https://schule.ludoo.dev/mcp`** (die genaue Adresse bekommst du mit der Einladung).
3. Sign-in: **OAuth / Sign in now** (wird automatisch erkannt). OAuth-Client: die vorgeschlagene Option lassen.
4. **Connect** → eine Seite des Schul-Connectors öffnet sich:
   1. **Einladungscode** eingeben (nur beim ersten Mal).
   2. **Datenschutz-Hinweis** lesen und zustimmen. Unter 16: bitte vorher deine Eltern fragen.
   3. **itslearning verbinden** und/oder **Untis verbinden**. Dein itslearning-Passwort wird nur einmal zum Anmelden benutzt und **nicht gespeichert**.
   4. **Zugriff erlauben** → du landest wieder in claude.ai.
5. In einem Chat den Connector **Schule** einschalten und fragen: „Was steht morgen an?“
6. **Handy:** App neu öffnen, der Connector ist automatisch da.

### Später
- **Neu verbinden** (z. B. nach Passwortwechsel oder Meldung `RELINK_REQUIRED`): `https://schule.ludoo.dev/account` öffnen, oder in claude.ai beim Connector **Disconnect** und **Connect**.
- **Konto löschen:** `https://schule.ludoo.dev/account` → anmelden → **Konto löschen**. Danach sind alle gespeicherten Zugänge und Zwischenspeicher weg. Den Connector in claude.ai zusätzlich entfernen.
- **Claude Code:** `claude mcp add --transport http schule https://schule.ludoo.dev/mcp`, danach in Claude Code `/mcp` → **Authenticate**.

### Was gespeichert wird
- Ein verschlüsselter Zugangsschlüssel pro verbundenem System (itslearning: Refresh-Token, Untis: QR-Code-Schlüssel), **kein itslearning-Passwort**.
- Zwischenspeicher für heruntergeladene Dateien und Lehrernamen, nur für dich.
- Was du in claude.ai fragst und was die Tools antworten, landet bei Anthropic (wie jeder Chat). Namen anderer Personen sind dabei geschwärzt.
