# schul-mcp – notes for Claude

Combined, multi-user MCP server (WebUntis + itslearning) with an OAuth authorization server for claude.ai connectors. Part of the monorepo `schul-mcp` (Bun workspace; run `bun install` in the repo root).

| Path | Purpose |
|---|---|
| `src/http.ts` | Routing: `/mcp` (bearer → user), OAuth endpoints, pages |
| `src/oauth/` | Authorization server (`server.ts`), client handling CIMD/DCR (`clients.ts`) |
| `src/pool.ts` | Per-user contexts built from `untis-mcp` / `itslearning-mcp` library entry points (`src/lib.ts` there) |
| `src/store.ts` | SQLite; secrets encrypted (`crypto.ts`), tokens and invites hashed |
| `src/connect.ts` | Connecting school accounts (host allowlist, rate limits, user resolution, invites) |
| `src/web/` | HTML pages (German), strict CSP |

Rules:
- Tool names/schemas/outputs come from the single packages and must not change here.
- Never store passwords; never log names, school accounts, tokens or content (use `logId`).
- Tests (`bun test`) use fakes only (`test/helpers.ts`); never contact real itslearning/WebUntis.
- Commits, pushes and any other git/GitHub write operation only after explicit approval (global rules in `~/.claude/CLAUDE.md`). Main branch **`main`**, release tags `schul-mcp-vX.Y.Z`.
