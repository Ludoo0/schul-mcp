# schul-mcp

[![CI](https://github.com/Ludoo0/schul-mcp/actions/workflows/ci.yml/badge.svg)](https://github.com/Ludoo0/schul-mcp/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/github/license/Ludoo0/schul-mcp)](LICENSE)

Read-only [Model Context Protocol](https://modelcontextprotocol.io) servers for school platforms. They let AI agents (Claude or any other MCP client) read a student's school data, and they **redact personal data** before anything leaves the server.

| Package | Platform | Image | Docs |
|---|---|---|---|
| [`untis-mcp`](packages/untis-mcp) | WebUntis (timetable, changes, homework, exams, messages) | `ghcr.io/ludoo0/untis-mcp` | [README](packages/untis-mcp/README.md) |
| [`itslearning-mcp`](packages/itslearning-mcp) | itslearning (tasks, news, announcements, messages, course files) | `ghcr.io/ludoo0/itslearning-mcp` | [README](packages/itslearning-mcp/README.md) |

Both servers share the same principles: **read-only** (no submissions, no messages, no confirmations), allowlist outputs instead of raw API responses, pseudonyms for other people, and secrets that never appear in tool output or logs.

## Layout

Each package is self-contained (own `package.json`, `bun.lock`, `Dockerfile`, `compose.yaml`, docs and tests). Work inside the package folder:

```bash
git clone https://github.com/Ludoo0/schul-mcp.git
cd schul-mcp/packages/untis-mcp      # or packages/itslearning-mcp
bun install
bun run lint && bun run typecheck && bun test
```

## Releases

Each package is versioned and released on its own. A tag `<package>-v<version>` (matching `version` in the package's `package.json` and a section in its `CHANGELOG.md`) publishes a multi-arch image to GHCR and creates a GitHub release:

```bash
git tag untis-mcp-v0.1.1 && git push origin untis-mcp-v0.1.1
```

Image names are the same as before the monorepo, so existing deployments keep working.

## History

The packages were developed in separate repositories ([untis-mcp](https://github.com/Ludoo0/untis-mcp), [itslearning-mcp](https://github.com/Ludoo0/itslearning-mcp), now archived) and merged here with their full git history. Old tags `vX.Y.Z` were renamed to `<package>-vX.Y.Z`.

## Security

Redaction leaks are security issues. Please report them privately, see [SECURITY.md](SECURITY.md).
