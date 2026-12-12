# Plan: Ein Schul-Connector für claude.ai, mehrere Nutzer

Stand: 2026-12-12 · Repo: `Z:\dev\schule\schul-mcp` · Kontext: Vault-Notiz `Projekte/Schul-MCP-Server.md`

## Ziel (für `/goal`)

> Baue aus `untis-mcp` und `itslearning-mcp` **einen** MCP-Server `schul-mcp`, den man als **ein** Custom Connector in claude.ai (Web, Desktop, Handy) hinzufügt. Ein **kleiner Kreis per Einladung** meldet sich per OAuth an und verbindet sein **eigenes** itslearning- und/oder Untis-Konto. Read-only und Schwärzung bleiben wie bisher. Schreib Anleitungen zum Hinzufügen in claude.ai (für Ludo und für eingeladene Nutzer). Arbeite die Phasen unten der Reihe nach ab. Eine Phase ist erst fertig, wenn alle ihre Abnahmekriterien erfüllt sind.

## Spielregeln für die Umsetzung

- **Git:** Identität `Ludo <dev.ludoo@gmail.com>`, keine Claude-Attribution. Nach jeder fertigen Phase **ein lokaler Commit** (`feat(schul-mcp): Phase N – …`). **Push, Tag, Release, Deploy, DNS, Dokploy- und claude.ai-Änderungen nur nach ausdrücklicher Rückfrage** und dann warten.
- **Nichts kaputt machen:** Die laufenden Server (`untis-mcp:0.1.0`, `itslearning-mcp:0.3.2` in Dokploy, Briefing-Automatik) laufen weiter, bis Phase 6 freigegeben ist. Beide Pakete bleiben eigenständig startbar (für Selbst-Hoster).
- **Nie echte Daten:** Tests nur mit Fake-Daten. Keine Live-Logins gegen itslearning/Untis ohne Rückfrage, weil ein falsches Passwort Konten sperren kann. **Pro Konto nur eine laufende Instanz** (rotierende Refresh-Tokens).
- **Geheimnisse** nie ins Git, nie in den Vault, nie in Logs oder Tool-Ausgaben.
- **Prüfen nach jeder Phase:** `bun run lint`, `bun run typecheck`, `bun test` in allen betroffenen Paketen, Docker-Build für die betroffenen Images (Docker Desktop vorher starten, sonst melden).
- **Blockiert?** Bei unklaren Anforderungen (z. B. wenn die claude.ai-Doku etwas anderes sagt als hier) anhalten, Optionen mit Empfehlung nennen und fragen.
- **Vault:** Nach jeder Phase `Projekte/Schul-MCP-Server.md` (Verlauf, Offen) aktualisieren.

## Zielbild

```mermaid
flowchart LR
  subgraph Clients[Ludos und eingeladene claude.ai-Accounts]
    W[claude.ai Web] & D[Desktop-App] & H[Handy-App]
  end
  Clients -->|OAuth 2.1 + Bearer| T[Traefik HTTPS + Rate-Limit]
  CC[Claude Code / Briefing] -->|statischer Admin-Key| T
  T --> S[schul-mcp<br/>ein Server, ein /mcp]
  S --> A[OAuth + Seiten<br/>Einladung, Einwilligung, Konten verbinden]
  S --> P[Konto-Pool<br/>Kontext pro Nutzer, LRU]
  S --> DB[(SQLite<br/>Secrets AES-256-GCM)]
  P --> IL[(itslearning)]
  P --> WU[(WebUntis)]
```

**Kernentscheidungen** (am 2026-12-12 mit Ludo festgelegt bzw. hier vorgeschlagen):

| Thema | Entscheidung |
|---|---|
| Nutzerkreis | Kleiner Kreis, **nur mit Einladungscode** (einmalig verwendbar, läuft ab) |
| Connector | **Einer für beides**, Tools behalten die Präfixe `untis_…` und `itslearning_…`. Hat ein Nutzer ein System nicht verbunden, melden dessen Tools strukturiert „nicht verbunden“ |
| Identität | **Kein eigenes Passwort-System.** Der Nutzer wird über sein verbundenes Schulkonto erkannt (itslearning: Instanz + Benutzer, Untis: Schule + Benutzer). Erneutes Verbinden des Connectors = erneute Schulanmeldung |
| itslearning | Passwort nur **einmal** beim Verbinden für den Password-Grant verwenden, **nicht speichern**. Gespeichert wird nur der rotierende Refresh-Token (verschlüsselt). Ist er ungültig, muss der Nutzer neu verbinden (kein Passwort-Fallback wie im Einzelbetrieb) |
| Untis | Der QR-Code-Link enthält das App-Secret für TOTP. Er muss gespeichert werden, deshalb verschlüsselt |
| Speicher | `bun:sqlite` in `/data`. Secrets mit AES-256-GCM, Master-Key aus Datei-Secret (`SCHUL_MASTER_KEY_FILE`). Pseudonym-Schlüssel pro Nutzer per HKDF aus Master-Key + Nutzer-ID |
| Statischer Key | `MCP_API_KEY` bleibt als **Admin-Zugang** und gehört fest zum Konto des Besitzers. Damit laufen Claude Code und Briefing ohne OAuth weiter |
| Nicht im Umfang | SSO-only-Schulen, Elternkonten im Mehrbenutzerbetrieb, Schreibzugriffe, offene Registrierung |

---

## Phase 0 – Recherche, Ausgangslage, Anleitung (klein)

1. **claude.ai-Anforderungen prüfen**, aus der aktuellen Doku und nicht aus dem Gedächtnis: Custom Connectors (Pläne und Limits, Free = 1 eigener Connector?), Auth-Optionen („No sign-in“ mit Request-Headern, OAuth), benötigte OAuth-Bausteine (Protected Resource Metadata RFC 9728, Authorization Server Metadata RFC 8414, Dynamic Client Registration RFC 7591 und/oder Client ID Metadata Documents, PKCE S256), **erlaubte Redirect-URIs** (claude.ai/claude.com-Callback), Token-Laufzeiten und Refresh, Nutzung auf Mobil/Desktop. Außerdem: wie Claude Code OAuth-Connectors nutzt (localhost-Callback). Ergebnis mit Quellen-Links in `docs/claude-ai-oauth.md`. **Weicht etwas von diesem Plan ab: anhalten und fragen.**
2. **Anleitung schreiben** (Deutsch, für Schüler verständlich, mit Schritt-für-Schritt-Liste): `docs/claude-ai-anleitung.md`
   - Teil A „Für Ludo, jetzt“: die bestehenden zwei Server per „No sign-in“ + Header `Authorization: Bearer <KEY>` hinzufügen, wo der Key liegt (Pfad, nicht der Key), Connector pro Chat aktivieren, Handy-App, Fehlerbilder.
   - Teil B „Für eingeladene Nutzer, nach Phase 4“: URL eintragen → Anmelden → Einladungscode → Einwilligung → itslearning/Untis verbinden → testen („Was steht morgen an?“). Außerdem Trennen und Löschen.
   - Hinweis: Ein Connector gilt für den ganzen claude.ai-Account (Web, Desktop, Handy, Claude Code). Lokale Claude-Code-Einträge danach entfernen, sonst gibt es doppelte Tools.
   - Link aus dem Root-`README.md`.
3. Ausgangslage festhalten: Tests beider Pakete grün (Anzahl notieren).

**Abnahme:** beide Docs vorhanden und verlinkt; offene Abweichungen dem Nutzer gemeldet.

## Phase 1 – Bun-Workspace und Bibliotheks-Schnitt (ohne Verhaltensänderung)

1. Root-`package.json` mit `workspaces: ["packages/*"]`, ein Root-`bun.lock` (Paket-Locks entfernen), gemeinsame Version von Bun, Biome und TS. CI- und Release-Workflows, Dependabot (`bun` im Root) und Dockerfiles anpassen: Build-Kontext = Repo-Root, `bun install --production --filter <paket>`.
2. Beide Pakete bekommen einen **Bibliotheks-Einstieg** `src/lib.ts` mit:
   - `createUntisAccount(global, account, storage)` bzw. `createItslearningAccount(...)` → `AppContext` (heute in `createApp` vermischt: Konto-Konfiguration und globale Konfiguration trennen; `Config` aufteilen in `GlobalConfig` (Limits, Sprache, Zeitzone, Datei-Größe) und `AccountConfig` (Instanz, Zugangsdaten bzw. Token-Speicher, Datenordner))
   - `registerUntisTools(server, ctx)` / `registerItslearningTools(server, ctx)` und die `INSTRUCTIONS`-Texte
   - Token- und Secret-Speicherung hinter einem Interface (`SecretStore`: lesen/schreiben/löschen), Standard-Implementierung = heutige Datei (`state.json`), damit Phase 3 eine DB-Variante einsetzen kann
3. Bestehende Einstiege (`server.ts`, `app.ts`) nutzen `lib.ts`. Verhalten, Env-Variablen und Images bleiben **identisch**.

**Abnahme:** alle bisherigen Tests grün und unverändert in der Anzahl; beide Images bauen; `docker run` mit `/healthz` → 200; keine Änderung an Tool-Namen, Schemas und Ausgaben (Snapshot-Vergleich der `tools/list`-Antwort vorher/nachher).

## Phase 2 – Kombinierter Server `packages/schul-mcp` (noch ein Nutzer)

1. Neues Paket `packages/schul-mcp`: ein `/mcp`-Endpunkt, registriert beide Tool-Sets, gemeinsame `INSTRUCTIONS` (kurz: was es gibt, mit `untis_overview`/`itslearning_overview` starten, Schwärzungsregeln).
2. Konfiguration per Env wie bisher, beide Konten optional (`UNTIS_*`, `ITSL_*`). Fehlt ein Konto, melden dessen Tools `NOT_CONNECTED` als strukturierten Fehler. Werden sie gar nicht registriert, ist das per Option wählbar: **Standard = registrieren + Fehler**, damit die Tool-Liste stabil bleibt.
3. Gemeinsame Infrastruktur nur einmal: HTTP (`/healthz`, Origin-Check, Bearer), Logger mit Secret-Registry (doppelte `log.ts` beider Pakete zusammenführen oder beide Secret-Registries befüllen; **Test, dass Secrets beider Systeme maskiert werden**).
4. Dockerfile (gehärtet wie bisher: non-root, `read_only`, `cap_drop`), `compose.yaml`, README, CHANGELOG `0.1.0`, Release-Workflow um `schul-mcp` erweitern, Image `ghcr.io/ludoo0/schul-mcp`.

**Abnahme:** Tests für Registrierung beider Tool-Sets, `NOT_CONNECTED`, Bearer/Origin, Secret-Maskierung; `tools/list` enthält alle Tools beider Server mit identischen Schemas; Image baut, Healthcheck ok.

## Phase 3 – Mehrbenutzer-Kern

1. **Speicher** `src/store/`: SQLite-Schema mit Migrationen:
   - `users` (id, created_at, last_seen_at, consent_version)
   - `accounts` (user_id, system `untis|itslearning`, instance, login_hash, secret_enc, status, updated_at); eindeutig je (system, instance, login_hash)
   - `invites` (code_hash, expires_at, used_by, note)
   - OAuth-Tabellen für Phase 4 (clients, codes, tokens: **nur Hashes** der Tokens)
   Verschlüsselung AES-256-GCM mit zufälliger Nonce, Master-Key ≥ 32 Byte aus Datei. Startet nicht ohne Key.
2. **Konto-Pool** `src/pool.ts`: `getContexts(userId)` → `{ untis?: AppContext, itslearning?: AppContext }`, lazy aufgebaut, LRU mit Obergrenze (z. B. 20) und Leerlauf-Timeout (z. B. 30 min). Pro Nutzer eigener Redactor/Pseudonym-Schlüssel (HKDF), eigener Datei-Cache unter `/data/users/<id>/`. **Rate-Limiter pro Schul-Instanz geteilt** (schont itslearning/Untis), zusätzlich ein Limit pro Nutzer.
3. **itslearning-Token-Rotation:** Jeder neue Refresh-Token wird sofort verschlüsselt in die DB geschrieben (atomar, pro Konto serialisiert). Ist der Refresh-Token ungültig → Konto-Status `needs_relink`, Tools melden `RELINK_REQUIRED`.
4. **Anfrage → Nutzer:** Der HTTP-Layer ermittelt aus dem Bearer-Token den Nutzer. Für den statischen Admin-Key ist das der Besitzer-Nutzer (per `OWNER_USER_ID` bzw. beim ersten Start aus den Env-Zugangsdaten angelegt). Danach wird ein frischer `McpServer` mit den Kontexten dieses Nutzers gebaut.
5. **Admin-CLI** (`bun run admin …`, im Container ausführbar): `invite create [--days 7] [--note]`, `invite list`, `user list` (nur IDs, Status, Zeitstempel, **keine Namen**), `user delete <id>`.

**Abnahme:** Tests: **Isolation** (zwei Fake-Nutzer an verschiedenen Fake-Instanzen sehen nie Daten, Pseudonyme oder Datei-Cache des anderen; auch nicht über `fileRef`s des anderen); Verschlüsselung (DB-Datei enthält kein Secret im Klartext); Token-Rotation wird persistiert; LRU-Auswurf und Neuaufbau; Löschen entfernt Konten, Tokens und Nutzerordner; Admin-Key funktioniert weiter.

## Phase 4 – OAuth und Onboarding-Seiten

Genau nach dem Ergebnis aus Phase 0 (`docs/claude-ai-oauth.md`). Voraussichtlich:

1. **Discovery:** `/.well-known/oauth-protected-resource` (verweist auf den eigenen Authorization Server), `/.well-known/oauth-authorization-server`, `401` mit `WWW-Authenticate: Bearer resource_metadata="…"` auf `/mcp`.
2. **Client-Registrierung** (DCR und/oder Client-ID-Metadata, je nach Phase 0). **Redirect-URIs nur aus einer Allowlist** (claude.ai/claude.com-Callback, `http://localhost:*` / `127.0.0.1` für Claude Code).
3. **`/authorize`** (Authorization Code + **PKCE S256 Pflicht**, `state` durchreichen) → serverseitige Seiten (schlichtes HTML, deutsch, mobil-tauglich, kein externes JS/CSS):
   1. Einladungscode (nur bei neuem Nutzer)
   2. Einwilligung und Datenschutz-Info (was gespeichert wird, Daten gehen an Anthropic, Löschen; Hinweis „unter 16: Eltern fragen“); Checkbox, `consent_version` speichern
   3. itslearning verbinden (Schul-URL aus Liste/Eingabe + Benutzer + Passwort) und/oder Untis verbinden (QR-Link einfügen). Erkennung von SSO-only-Instanzen mit verständlicher Meldung (Code existiert: `detectLoginMode`). Ein bekanntes Schulkonto → bestehender Nutzer (kein neuer Einladungscode nötig)
   4. Weiterleitung mit Code
4. **`/token`:** Code-Tausch (einmalig, ≤ 60 s gültig, PKCE prüfen), Access-Token (kurz, z. B. 1 h) und Refresh-Token (rotierend, Wiederverwendung → ganze Token-Familie sperren). Tokens zufällig (≥ 256 Bit), in der DB nur als SHA-256-Hash.
5. **`/account`:** Anmeldung wie oben über das Schulkonto. Verbundene Systeme sehen, Untis/itslearning trennen oder neu verbinden, **Konto komplett löschen**. Optional `/revoke`.
6. **Formularschutz:** CSRF-Token, `SameSite=Strict`-Cookies nur für den Flow, CSP `default-src 'self'`, `frame-ancestors 'none'`, keine Passwörter in Logs. **Login-Versuche begrenzen** pro IP und pro Schulkonto (z. B. 5/15 min), damit niemand über uns Schulkonten sperrt.
7. Anleitung Teil B (Phase 0) mit den echten Seiten abgleichen.

**Abnahme:** Tests für den kompletten Flow mit Fake-itslearning/Untis: Discovery-Dokumente, DCR, falscher/fehlender PKCE-Verifier, falsche Redirect-URI, abgelaufener/benutzter Code, Refresh-Rotation und Wiederverwendungs-Erkennung, abgelaufener/benutzter Einladungscode, CSRF, Login-Limit, Konto löschen → Token ungültig. Danach **mit Rückfrage**: lokaler End-to-End-Test mit dem MCP Inspector oder Claude Code gegen `localhost` (OAuth-Flow mit localhost-Callback), nur mit Ludos eigenen Konten.

## Phase 5 – Härtung, Datenschutz, Review

1. Bedrohungsmodell kurz in `packages/schul-mcp/SECURITY.md` (Angreifer: fremder claude.ai-Nutzer, geleakter Token, Server-Einbruch, böswilliger Eingeladener). Was hilft wogegen, was bleibt Restrisiko.
2. Datenschutz-Info als Seite `/datenschutz` (kurz, ehrlich: Betreiber, Zweck, gespeicherte Daten, keine Passwörter, Löschung, Weitergabe an Anthropic durch den Nutzer selbst, Kontakt). Rechtliche Prüfung **nicht** behaupten.
3. Logs prüfen: keine Nutzernamen, Schulkonten, Tokens oder Inhalte; Nutzer nur als kurze Hash-ID.
4. Backup-Hinweis: DB ist ohne Master-Key wertlos. Master-Key getrennt sichern. Key-Rotation als Admin-Befehl oder dokumentierter Ablauf.
5. `/security-review` bzw. `/code-review high` auf den gesamten Umbau, gefundene Probleme beheben.

**Abnahme:** Review-Befunde behoben oder begründet offen gelassen; alle Tests grün; Images bauen.

## Phase 6 – Deployment und Umstellung (nur mit Freigabe, Schritt für Schritt)

Jeder Punkt einzeln nach Rückfrage:

1. Release `schul-mcp-v0.1.0` (Tag pushen) → GHCR. Vorher bei GHCR dem Repo Schreibrecht für das neue Paket geben.
2. Dokploy-Stack `schul-mcp`: neuer Service `schul-mcp` neben den alten, Master-Key und Admin-Key als File-Mounts, Volume `/data`, Domain (Vorschlag `schule.ludoo.dev`, DNS-CNAME über Dokploy/Cloudflare), Rate-Limit-Middleware.
3. Ludo: Besitzer-Konto anlegen (Env-Zugangsdaten → Migration in die DB), **alte Einzel-Server stoppen, bevor der neue dieselben Konten nutzt** (eine Instanz pro Konto).
4. Briefing (`Z:\dev\ai\claude-skills\server\schul-briefing`) auf den einen Endpunkt umstellen (`mcp.json` mit einem Server), Selbsttest `bash /app/run.sh --selftest`.
5. claude.ai: Ludo ersetzt die alten Connectors durch den neuen (OAuth). Lokale Claude-Code-Einträge `untis`/`itslearning` entfernen, ggf. `schul-mcp` per OAuth oder Admin-Key neu anlegen.
6. Erste Einladung mit einem Testnutzer, Rückmeldung einholen.
7. Alte Services aus dem Stack entfernen (nach einigen Tagen stabilem Betrieb). Vault-Notizen (`Schul-MCP-Server`, `Eigene MCP-Server remote betreiben`, `Homelab & Server`) aktualisieren.

**Abnahme:** Briefing kommt pünktlich, claude.ai auf Handy und Web funktioniert für Ludo und einen Testnutzer, alte Endpunkte aus.

---

## Risiken (bewusst akzeptiert, siehe Vault)

- Nutzer geben ihr Schulpasswort auf einer fremden Seite ein (Vertrauen; Phishing-Muster) → nur Eingeladene, klare Datenschutz-Info, Passwort wird nicht gespeichert.
- Die verschlüsselte Token-DB ist ein lohnendes Ziel → Master-Key getrennt, Server aktuell halten, Login-Limits.
- Inoffizielle App-Schnittstellen: Eine Sperre durch itslearning/Untis träfe auch andere Nutzer.
- DSGVO: Ludo ist verantwortlich für die Daten der Eingeladenen und der Mitschüler in deren Daten (oft minderjährig).
- Daten der Nutzer gehen über claude.ai an Anthropic (geschwärzt).

## Grobe Größenordnung

Phase 0–2: klein bis mittel. Phase 3–4: der Hauptteil (Speicher, Pool, OAuth, Seiten, viele Sicherheitstests). Phase 5–6: mittel, viel davon mit Rückfragen. Für Phase 3–4 lohnt sich ggf. `/hypervisor` mit getrennten Verantwortlichen (Store/Pool, OAuth/Seiten, Tests).

---

## Stand der Umsetzung (2026-12-12, Branch `feat/multiuser-connector`)

| Phase | Stand |
|---|---|
| 0 | ✅ `docs/claude-ai-oauth.md` (Recherche mit Quellen, Umsetzungsentscheidungen: CIMD vor DCR, `resource`, `iss`, Origin), `docs/claude-ai-anleitung.md` (Teil A + B), im README verlinkt |
| 1 | ✅ Bun-Workspace (ein `bun.lock`, Linker `hoisted`), `src/lib.ts` in beiden Paketen, `TokenPersistence` + `RELINK_REQUIRED` in itslearning, Dockerfiles mit Repo-Root als Kontext, CI/Release/Dependabot angepasst. `tools/list` beider Einzelserver per Snapshot unverändert |
| 2 | ✅ `packages/schul-mcp`: ein `/mcp` mit allen 25 Tools, `NOT_CONNECTED` für nicht verbundene Systeme, Admin-Key → Owner |
| 3 | ✅ SQLite-Store (AES-256-GCM, HMAC-Identitäten, Token-/Einladungs-Hashes), Konto-Pool (LRU, Leerlauf, Limiter pro Instanz, Datenordner und Pseudonym-Schlüssel pro Nutzer), Admin-CLI |
| 4 | ✅ OAuth-Server (CIMD-Allowlist, DCR, PKCE, Rotation + Reuse-Erkennung, Revoke), Seiten `/authorize`, `/account`, `/`, `/datenschutz`. Lokaler E2E-Test mit echten Konten: offen (braucht Ludo) |
| 5 | ✅ `SECURITY.md` mit Bedrohungsmodell, Datenschutz-Seite, unabhängiges Security-Review (Befunde siehe unten) |
| 6 | ⏸ vorbereitet in `docs/deploy-schul-mcp.md`, Ausführung nur durch/mit Ludo |

### Security-Review (Phase 5) – Befunde und Umsetzung

| # | Befund | Umsetzung |
|---|---|---|
| 1 | Passwort-Tests/Kontosperren ohne Einladung möglich (Login vor Einladungsprüfung) | Identität wird vor dem Login berechnet; itslearning/WebUntis nur für bekannte Konten oder mit gültiger Einladung (`/account/login` nur bekannte Konten) |
| 2 | Limiter-Reset durch Pruning, IPv6 umgeht IP-Limit | Fenster pro Schlüssel, Konto-/Globallimits nie verdrängt, IPv6 pro /64, globales Limit 120/15 min |
| 3 | Aktive DCR-Clients konnten gelöscht werden, unbegrenzte `redirect_uris` | `touchClient` bei `/authorize`/`/token`, Clients mit gültigen Tokens bleiben, max. 10 URIs à 200 Zeichen |
| 4 | Flut auf `/authorize` löschte alle offenen Anmeldungen | 30/min pro IP, älteste Flows zuerst verdrängt |
| 5 | Master-/API-Key fielen nach 5000 Secrets aus dem Log-Filter | Dauerhafte Secrets getrennt, Passwörter nach dem Versuch wieder entfernt |
| 6 | Proxy-Annahmen | `TRUST_PROXY_HOPS`, Doku: nur ohne veröffentlichten Port |
| 7 | Schreibvarianten des Benutzernamens = verschiedene Identitäten | Identität ohne Groß-/Kleinschreibung |
| 8 | Verschobenes Konto: alter Nutzer behielt gecachten Login | vorheriger Besitzer wird invalidiert |
| 9 | Kurze GCM-Tags akzeptiert | `authTagLength: 16`, Mindestlänge |
| 10 | Wiederholter Refresh (verlorene Antwort) sperrte alles | 30 s Kulanz |
