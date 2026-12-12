# Changelog

All notable changes to schul-mcp are documented here. Format: [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), versions: [SemVer](https://semver.org/).

## [Unreleased]

## [0.1.1] - 2026-12-12

### Fixed
- Sign-in and account forms failed with "Ungültige Anfrage." in browsers: the pages sent `Referrer-Policy: no-referrer`, so browsers posted the forms with `Origin: null`, which the Origin check rejected. Pages now use `same-origin`.

## [0.1.0] - 2026-12-12

### Added
- One MCP server for WebUntis and itslearning: all tools of both servers, unchanged, per user.
- Multi-user mode: OAuth 2.1 authorization server for claude.ai custom connectors (Client ID Metadata Documents, Dynamic Client Registration as fallback, PKCE S256, RFC 8707 resource binding, RFC 9207 `iss`, rotating refresh tokens with reuse detection, revocation).
- Pages to connect itslearning (password used once, not stored) and Untis (QR link), invite codes, privacy notice with consent, account page (renew, disconnect, delete).
- Encrypted SQLite storage (AES-256-GCM), per-user data directories and pseudonym secrets, shared rate limiters per school instance.
- Static admin key mapped to the owner user (automation, Claude Code) and owner accounts from the environment.
- Admin commands: invites, user list, user deletion.

[Unreleased]: https://github.com/Ludoo0/schul-mcp/compare/schul-mcp-v0.1.1...HEAD
[0.1.1]: https://github.com/Ludoo0/schul-mcp/compare/schul-mcp-v0.1.0...schul-mcp-v0.1.1
[0.1.0]: https://github.com/Ludoo0/schul-mcp/releases/tag/schul-mcp-v0.1.0
