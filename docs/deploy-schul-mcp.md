# Umstellung auf schul-mcp (Phase 6, Schritt für Schritt)

Voraussetzung: Branch `feat/multiuser-connector` ist gemergt. Alle Schritte erst nach eigener Entscheidung ausführen.

## 1. Release

1. Auf GitHub: **Packages** → (nach dem ersten Release) `schul-mcp` → *Package settings* → *Manage Actions access* → Repo `schul-mcp` mit **Write**. Dasselbe für `untis-mcp` und `itslearning-mcp`, falls die einmal aus dem Monorepo released werden.
2. `git tag schul-mcp-v0.1.0 && git push origin schul-mcp-v0.1.0` → der Release-Workflow baut `ghcr.io/ludoo0/schul-mcp:0.1.0` (amd64 + arm64).
   Erstes Paket noch nicht vorhanden? Dann legt der erste Push es an (dem Repo gehörend), Schritt 1 entfällt dafür.

## 2. Dokploy (Projekt Schule, Stack schul-mcp)

1. Neuer Service im Compose (neben den alten), Vorlage `packages/schul-mcp/compose.yaml`:
   - Image `ghcr.io/ludoo0/schul-mcp:0.1.0`, kein veröffentlichter Port, Volume `schul-mcp-data:/data`
   - File-Mounts: `master_key` (`openssl rand -hex 32`, **zusätzlich getrennt sichern**), `mcp_api_key` (neuer Key)
   - Env: `PUBLIC_URL=https://schule.ludoo.dev`, `TRUST_PROXY=true`, `SCHUL_MASTER_KEY_FILE`, `MCP_API_KEY_FILE`, `OPERATOR_CONTACT=…`
   - Härtung wie bei den anderen: `read_only`, `tmpfs /tmp`, `cap_drop: [ALL]`, `no-new-privileges`
2. Domain `schule.ludoo.dev` → Service-Port 3000, Let's Encrypt, Middleware `schulmcp-ratelimit`. DNS-CNAME auf `cloud01.ludoo.dev` (nur DNS, ohne Proxy, IPv4-Eintrag muss existieren).
3. Prüfen: `curl https://schule.ludoo.dev/healthz` → 200, `curl -X POST https://schule.ludoo.dev/mcp` → 401 mit `resource_metadata`.

## 3. Eigene Konten umziehen (eine Instanz pro Konto!)

1. Alte Services `untis-mcp` und `itslearning-mcp` **stoppen**.
2. Entweder Owner-Konten per Env (`UNTIS_QR_URL_FILE`, `ITSL_BASE_URL`, `ITSL_USERNAME`, `ITSL_PASSWORD_FILE`) – dann klappt der Admin-Key sofort –, oder später ganz normal per OAuth verbinden (der gleiche Schulaccount landet beim Owner, wenn er per Env gesetzt ist).
3. Mit dem Admin-Key testen:
   ```bash
   curl -s -X POST https://schule.ludoo.dev/mcp -H "Authorization: Bearer $KEY" \
     -H "Content-Type: application/json" -H "Accept: application/json, text/event-stream" \
     -d '{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"untis_overview","arguments":{}}}'
   ```

## 4. Briefing umstellen

In `Z:\dev\ai\claude-skills\server\schul-briefing\` die MCP-Konfiguration auf **einen** Server ändern (`http://schul-mcp:3000/mcp` im internen Netz, Header `Authorization: Bearer <mcp_api_key>`), Tool-Namen bleiben gleich. Deployen mit `deploy.py`, dann im Container `bash /app/run.sh --selftest`.

## 5. claude.ai und Claude Code

1. claude.ai: alte Connectors entfernen, neuen hinzufügen (Anleitung Teil B in `docs/claude-ai-anleitung.md`).
2. Claude Code: `claude mcp remove untis -s user`, `claude mcp remove itslearning -s user`, dann entweder per OAuth `claude mcp add --transport http --scope user schule https://schule.ludoo.dev/mcp` + `/mcp` → Authenticate, oder mit Admin-Key `--header "Authorization: Bearer <KEY>"`.

## 6. Einladen

```bash
# Dokploy → Terminal im Container schul-mcp
bun run admin invite create --days 7 --note "Vorname"
```
Code und Link auf die Anleitung weitergeben. Nach ein paar Tagen stabilem Betrieb die alten Services aus dem Stack entfernen.

## Notfall

- Nutzer sperren/löschen: `bun run admin user list` → `bun run admin user delete <id>`.
- Verdacht auf Einbruch: Container stoppen, alle Nutzer bitten, ihr itslearning-Passwort zu ändern und in WebUntis einen neuen QR-Code zu erzeugen (macht gespeicherte Secrets wertlos), Master-Key neu erzeugen, DB löschen.
