# schul-mcp

[![CI](https://github.com/Ludoo0/schul-mcp/actions/workflows/ci.yml/badge.svg)](https://github.com/Ludoo0/schul-mcp/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/github/license/Ludoo0/schul-mcp)](LICENSE)

Read-only [Model Context Protocol](https://modelcontextprotocol.io) servers for school platforms, usable as a claude.ai connector. They let AI agents (Claude or any other MCP client) read a student's school data, and they **redact personal data** before anything leaves the server.

**Ask things like:**
- "Which lessons are cancelled tomorrow?"
- "What homework is due this week?"
- "When is my next exam?"

> **Unofficial.** This project is not affiliated with, endorsed by or supported by Untis GmbH or itslearning AS. "WebUntis", "Untis" and "itslearning" are trademarks of their owners.

| Package | Platform | Image | Docs |
|---|---|---|---|
| [`untis-mcp`](packages/untis-mcp) | WebUntis (timetable, changes, homework, exams, messages) | `ghcr.io/ludoo0/untis-mcp` | [README](packages/untis-mcp/README.md) |
| [`itslearning-mcp`](packages/itslearning-mcp) | itslearning (tasks, news, announcements, messages, course files) | `ghcr.io/ludoo0/itslearning-mcp` | [README](packages/itslearning-mcp/README.md) |
| [`schul-mcp`](packages/schul-mcp) | **Both in one server**, multi-user with OAuth for claude.ai connectors (web, desktop, mobile), invite-only | `ghcr.io/ludoo0/schul-mcp` | [README](packages/schul-mcp/README.md) |

**Use it in claude.ai:** step-by-step guide in [English](docs/claude-ai-guide.md) or [German](docs/claude-ai-anleitung.md). To run your own server, see the [`schul-mcp` README](packages/schul-mcp/README.md#run-docker). Background on the design and the redaction: [WebUntis und itslearning per MCP mit Claude verbinden](https://ludoo.dev/blog/webuntis-itslearning-mcp-claude) (article in German).

Both servers share the same principles: **read-only** (no submissions, no messages, no confirmations), allowlist outputs instead of raw API responses, pseudonyms for other people, and secrets that never appear in tool output or logs.

## Layout

A Bun workspace: one `bun.lock` in the root, every package has its own `package.json`, `Dockerfile`, `compose.yaml`, docs and tests. `untis-mcp` and `itslearning-mcp` stay standalone servers and also offer a library entry point (`src/lib.ts`) that `schul-mcp` builds on.

```bash
git clone https://github.com/Ludoo0/schul-mcp.git
cd schul-mcp
bun install                          # once, for all packages
cd packages/untis-mcp                # or itslearning-mcp / schul-mcp
bun run lint && bun run typecheck && bun test
```

Docker images are built with the repository root as context: `docker build -f packages/<package>/Dockerfile .`

## Releases

Each package is versioned and released on its own. A tag `<package>-v<version>` (matching `version` in the package's `package.json` and a section in its `CHANGELOG.md`) publishes a multi-arch image to GHCR and creates a GitHub release:

```bash
git tag untis-mcp-v0.1.1 && git push origin untis-mcp-v0.1.1
git tag schul-mcp-v0.1.0 && git push origin schul-mcp-v0.1.0
```

Image names are the same as before the monorepo, so existing deployments keep working.

## History

The packages were developed in separate repositories ([untis-mcp](https://github.com/Ludoo0/untis-mcp), [itslearning-mcp](https://github.com/Ludoo0/itslearning-mcp), now archived) and merged here with their full git history. Old tags `vX.Y.Z` were renamed to `<package>-vX.Y.Z`.

## Security

Redaction leaks are security issues. Please report them privately, see [SECURITY.md](SECURITY.md).
