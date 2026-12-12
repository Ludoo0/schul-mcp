# Umstellung auf schul-mcp (Phase 6)

Ausgangslage: Stack `schul-mcp` in Dokploy (Compose, deployt mit `Z:\dev\ai\claude-skills\server\schul-briefing\deploy.py`) mit `untis-mcp`, `itslearning-mcp` und `schul-briefing`. Die Stack-Dateien für schul-mcp liegen auf dem Branch `feat/schul-mcp-connector` im Repo `claude-skills`: `compose.yaml` (neuer Service `schul-mcp`, alte Services entfernt), `run.sh` (ein MCP-Server `schule`), `deploy.py` (legt fehlende Secrets an), `SKILL.md` (Tool-Namen).

## 1. Release

1. PR in `schul-mcp` mergen, dann `git tag -s schul-mcp-v0.1.0 -m "schul-mcp v0.1.0" && git push origin schul-mcp-v0.1.0`.
2. Release-Workflow abwarten → `ghcr.io/ludoo0/schul-mcp:0.1.0`.
3. GitHub → Packages → `schul-mcp` → Package settings → **Change visibility → Public** (wie die beiden anderen Images).

## 2. DNS

CNAME `schule.ludoo.dev` → `cloud01.ludoo.dev`, nur DNS (kein Proxy).

## 3. Deploy

```powershell
cd Z:\dev\ai\claude-skills\server\schul-briefing
git checkout feat/schul-mcp-connector
$env:DOKPLOY_API_KEY = "<Dokploy-API-Key>"
python deploy.py --no-deploy --set OPERATOR_CONTACT="<Kontakt für die Datenschutz-Seite>"
```

Das lädt Compose und Dateien hoch und legt `schul_master_key` und `schul_mcp_api_key` an (nur wenn sie fehlen). Danach in Dokploy:

1. **Advanced → Mounts:** Wert von `schul_master_key` kopieren und getrennt sichern (Passwortmanager). Ohne ihn sind alle gespeicherten Verbindungen verloren.
2. **Domains:** die alten Domains `untis-mcp.ludoo.dev` und `itsl-mcp.ludoo.dev` löschen. Neue Domain `schule.ludoo.dev`, Service `schul-mcp`, Port 3000, HTTPS mit Let's Encrypt, Middleware `schulmcp-ratelimit@docker`.
3. **Deploy** auslösen. Prüfen, dass die alten Container `untis-mcp` und `itslearning-mcp` **nicht** mehr laufen (Dokploy entfernt verwaiste Services nicht immer: sonst in Dokploy → Docker die beiden Container stoppen und löschen). Die beiden dürfen nie gleichzeitig mit `schul-mcp` laufen.

## 4. Prüfen

```bash
curl https://schule.ludoo.dev/healthz        # 200
curl -X POST https://schule.ludoo.dev/mcp    # 401
```

Dokploy → Terminal im Container `schul-briefing`: `bash /app/run.sh --selftest` → `schul-mcp initialize → HTTP 200`, Push kommt an. Danach `FORCE=1 bash /app/run.sh` für ein echtes Briefing.

## 5. claude.ai und Claude Code

1. claude.ai → Customize → Connectors: alte Connectors `Untis` / `itslearning` entfernen (falls angelegt). **Add custom connector:** Name `Schule`, URL `https://schule.ludoo.dev/mcp`, ohne Header → Verbinden → auf der Seite mit dem eigenen itslearning-Konto anmelden (kein Einladungscode nötig, das Konto gehört schon dem Owner) → Datenschutz bestätigen.
2. Claude Code:
   ```bash
   claude mcp remove untis -s user
   claude mcp remove itslearning -s user
   claude mcp add --transport http --scope user schule https://schule.ludoo.dev/mcp
   ```
   Danach in Claude Code `/mcp` → `schule` → Authenticate.

## 6. Einladen (nach ein paar stabilen Tagen)

Dokploy → Terminal im Container `schul-mcp`: `bun run admin invite create --days 7 --note "Vorname"`. Code plus Link auf `docs/claude-ai-anleitung.md` (Teil B) weitergeben.

## Zurück auf die alten Server

`git checkout main` in `claude-skills`, `python deploy.py`, alte Domains wieder anlegen. Vorher `schul-mcp` stoppen.

## Notfall

- Nutzer löschen: `bun run admin user list` → `bun run admin user delete <id>`.
- Verdacht auf Einbruch: Container stoppen, alle bitten, ihr itslearning-Passwort zu ändern und in WebUntis einen neuen QR-Code zu erzeugen, Master-Key neu erzeugen, Volume `schul-mcp-data` löschen.
