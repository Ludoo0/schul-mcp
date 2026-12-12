# Security model – schul-mcp

schul-mcp stores credentials for the school accounts of several people (mostly minors) and gives an AI client read access to their school data. Report problems privately: **Security → Advisories → [Report a vulnerability](https://github.com/Ludoo0/schul-mcp/security/advisories/new)**.

## What is stored

| Data | How |
|---|---|
| itslearning refresh token, Untis app secret, school URL, user name | AES-256-GCM (random nonce, AAD = user + system), key derived (HKDF) from `SCHUL_MASTER_KEY` |
| itslearning password | **never stored** – used once for the password grant (the owner's password may come from the environment) |
| Which school account belongs to which user | keyed HMAC of `system|instance|username` (no plain lookup) |
| OAuth access/refresh tokens, invite codes | SHA-256 hashes only |
| Pending authorizations, codes, account-page sessions | memory only, short-lived |
| File cache, teacher directory | `/data/users/<id>/<system>/`, per user |

## Threat model

| Attacker | Protection | Residual risk |
|---|---|---|
| Stranger on the internet | Invite codes (single use, expire), OAuth with PKCE S256, `resource`-bound tokens, rate limits on `/token`, `/register` and on credential checks | – |
| Someone abusing the server to test passwords or lock school accounts | itslearning/WebUntis are only contacted for school accounts already registered here or with a valid invite code; then ≤ 5 checks per school account, ≤ 10 per IP (IPv6 per /64) and ≤ 120 overall within 15 min | An invited user (or a leaked invite) can test ≤ 5 passwords per account per 15 min until the invite is used |
| Someone abusing the server to send credentials elsewhere (SSRF) | itslearning/Untis hosts must match `ITSL_ALLOWED_HOSTS` / `UNTIS_ALLOWED_HOSTS`; CIMD documents only fetched from a fixed allowlist (claude.ai) | – |
| Malicious OAuth client / phishing via redirect | Redirect URIs: exact claude.ai callback or loopback `/callback` (Claude Code) only; consent page shows the client host and warns for loopback clients | A user can still be tricked into approving a local client they did not start |
| Login CSRF on `/authorize` | Flow bound to a cookie of the browser that started it, Origin check on form posts | – |
| Stolen Claude refresh token | Rotation with reuse detection (whole family revoked; a 30 s grace period tolerates lost responses), revocation, account deletion revokes everything | Until detected, a thief can read the user's (redacted) data |
| Another invited user | Per-user contexts, data directories, pseudonym secrets; school accounts can belong to one user only; file references are resolved with the caller's own login | – |
| Flooding (DCR, pending logins) | `/register` 20/h, `/authorize` 30/min per IP; oldest pending logins evicted first; registered clients with live tokens are never pruned | – |
| Server compromise | Secrets encrypted with a key outside the database; no passwords stored | With database **and** master key all stored refresh tokens/app secrets can be used. Keep the host updated, SSH with keys only, back up the master key separately |
| XSS / clickjacking on pages | All output escaped, CSP `default-src 'none'` (style by hash, no scripts), `frame-ancestors 'none'`, `no-store` | – |

## Operating rules

- Run behind a TLS reverse proxy on port 443; set `TRUST_PROXY=true` only when exactly one proxy appends `X-Forwarded-For`.
- One server instance per database (in-memory flows, sessions and rate limits).
- **One running instance per school account:** do not run the single `itslearning-mcp` server for an account that is also connected here (rotating refresh tokens).
- Rotate `SCHUL_MASTER_KEY` only together with a re-connect of all users (stored secrets become unreadable).
- Logs contain no names, school accounts, tokens or content; users appear as short hash ids.

Inherited from the single servers: see [untis-mcp/SECURITY.md](../untis-mcp/SECURITY.md) and [itslearning-mcp/SECURITY.md](../itslearning-mcp/SECURITY.md) for redaction and what counts as a leak.
