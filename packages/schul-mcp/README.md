# schul-mcp

**One** read-only MCP server for **WebUntis** and **itslearning**, made for a **custom connector in claude.ai** (web, desktop, mobile) and **several users**: everyone signs in via OAuth and connects their **own** school accounts. Invite-only.

It hosts the tools of [`untis-mcp`](../untis-mcp) and [`itslearning-mcp`](../itslearning-mcp) unchanged (same names, schemas, redaction) – per user.

- Setup guide for users: [English](../../docs/claude-ai-guide.md), [German](../../docs/claude-ai-anleitung.md)
- OAuth requirements and decisions: [docs/claude-ai-oauth.md](../../docs/claude-ai-oauth.md)
- Security model: [SECURITY.md](SECURITY.md)

## How it works

```mermaid
flowchart LR
  C[claude.ai / Claude Code] -->|OAuth 2.1 + PKCE| A[/authorize, /token/]
  A --> P[Pages: invite, consent, connect itslearning / Untis]
  C -->|Bearer access token| M[/mcp/]
  K[Automation] -->|static admin key → owner| M
  M --> Pool[Per-user contexts<br/>own cache, own pseudonyms]
  Pool --> IL[(itslearning)]
  Pool --> WU[(WebUntis)]
  P --> DB[(SQLite: AES-256-GCM secrets,<br/>hashed tokens & invites)]
```

1. A user adds the connector `https://<host>/mcp` in claude.ai. Claude discovers the OAuth server (RFC 9728 / RFC 8414) and signs in with its Client ID Metadata Document (DCR as fallback).
2. On `/authorize` the user enters an **invite code** (first time only), agrees to the privacy notice and connects **itslearning** (school URL + user name + password, used once, **not stored**) and/or **Untis** (the `untis://setschool?…` link of the Untis Mobile QR code).
3. The server stores only encrypted credentials (itslearning refresh token, Untis app secret) and issues its own access/refresh tokens to Claude.
4. Every MCP request is mapped to its user; tools run on that user's accounts only. Systems that are not connected answer `NOT_CONNECTED`, expired connections `RELINK_REQUIRED` (fix on `/account`).

Pages: `/` (start), `/account` (sign in with a school account, connect/renew/disconnect, delete everything), `/datenschutz`.

## Run (Docker)

The server must be reachable from the internet via **https on port 443** (claude.ai connects from Anthropic's cloud), e.g. behind Traefik/Caddy.

```bash
git clone https://github.com/Ludoo0/schul-mcp.git
cd schul-mcp/packages/schul-mcp
cp -r secrets.example secrets
openssl rand -hex 32 > secrets/master_key     # back this up separately!
openssl rand -hex 32 > secrets/mcp_api_key    # optional admin key (owner / automation)
PUBLIC_URL=https://schule.example.org docker compose up -d
docker compose exec schul-mcp bun run admin invite create --days 7 --note "Max"
```

Admin commands (`bun run admin …` inside the container): `invite create [--days N] [--note TEXT]`, `invite list`, `user list` (ids and status only), `user delete <id>`.

## Configuration

| Variable | Default | Meaning |
|---|---|---|
| `PUBLIC_URL` | – (required) | Public https origin, no path. OAuth issuer; the MCP endpoint is `<PUBLIC_URL>/mcp` |
| `SCHUL_MASTER_KEY` / `_FILE` | – (required) | ≥ 32 characters; encrypts stored credentials, derives pseudonym keys |
| `MCP_API_KEY` / `_FILE` | – | Static admin key → owner user (Claude Code, briefing automation) |
| `OAUTH_ENABLED` | `true` | `false` = only the admin key (single-user mode) |
| `TRUST_PROXY` / `TRUST_PROXY_HOPS` | `false` / `1` | Take the client IP from `X-Forwarded-For` (rate limits), counting `HOPS` trusted proxies from the end. Only when the container is reachable through the proxy alone (no published port) |
| `MCP_ALLOWED_ORIGINS` | `https://claude.ai,https://claude.com` | Browser origins allowed on `/mcp` (requests without `Origin` are always fine) |
| `ITSL_ALLOWED_HOSTS` / `UNTIS_ALLOWED_HOSTS` | `.itslearning.com` / `.webuntis.com` | Host suffixes users may connect (credentials are never sent anywhere else) |
| `ACCESS_TOKEN_TTL_S` / `REFRESH_TOKEN_TTL_DAYS` | `3600` / `60` | Lifetimes of the tokens issued to Claude |
| `MAX_ACTIVE_USERS` / `IDLE_MINUTES` | `20` / `30` | Users kept in memory (LRU) and idle timeout |
| `OPERATOR_CONTACT` | – | Shown on `/datenschutz` |
| `UNTIS_QR_URL`, `ITSL_BASE_URL`, `ITSL_USERNAME`, `ITSL_PASSWORD` (`_FILE`) | – | Optional owner accounts (the owner password stays in the environment) |
| `REDACTION_*`, `REDACT_TEACHERS`, `TIMEZONE`, `MAX_RANGE_DAYS`, `MAX_FILE_MB`, `CACHE_TTL_S`, `MAX_CONCURRENCY`, `MIN_REQUEST_INTERVAL_MS`, `ABSENCE_TEXTS`, `LOG_LEVEL` | as in the single servers | Shared by all users |

Data: `/data/schul-mcp.db` (SQLite) and `/data/users/<id>/` (file cache, teacher directory per user and system).

## Development

```bash
bun install          # once, in the repository root (workspace)
cd packages/schul-mcp
bun run lint && bun run typecheck && bun test
```

Tests use a fake itslearning on fetch level and never contact real services.
