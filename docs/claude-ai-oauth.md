# claude.ai Connectors: Anforderungen an Auth und Transport

Recherche vom 2026-12-12, nur aus offiziellen Quellen (Links unten). „UNBESTÄTIGT“ heißt: keine offizielle Aussage gefunden.

## Was daraus für schul-mcp folgt (Umsetzungsentscheidungen)

| Thema | Umsetzung |
|---|---|
| Client-Registrierung | **CIMD** (Client ID Metadata Document) als Hauptweg, **DCR** (RFC 7591) als Fallback. AS-Metadaten: `client_id_metadata_document_supported: true`, `token_endpoint_auth_methods_supported: ["none"]`, `registration_endpoint`. |
| Erlaubte Clients | Allowlist für CIMD-URLs: `https://claude.ai/oauth/mcp-oauth-client-metadata` (claude.ai Web/Desktop/Handy) und `https://claude.ai/oauth/claude-code-client-metadata` (Claude Code). Andere `client_id`-URLs werden **nicht** abgerufen (Schutz vor SSRF). Bei DCR sind nur die Redirect-URIs aus der Allowlist erlaubt. |
| Redirect-URIs | `https://claude.ai/api/mcp/auth_callback` exakt; Loopback `http://localhost/callback` und `http://127.0.0.1/callback` mit **beliebigem Port** (RFC 8252). |
| Discovery | `401` mit `WWW-Authenticate: Bearer resource_metadata="…"`; PRM unter `/.well-known/oauth-protected-resource/mcp` **und** `/.well-known/oauth-protected-resource`; `resource` = exakte MCP-URL; `authorization_servers` = ein Eintrag (der eigene Server); AS-Metadaten unter `/.well-known/oauth-authorization-server` (Issuer = Origin). |
| PKCE / resource / iss | `S256` Pflicht. `resource` (RFC 8707) wird bei Authorize und Token geprüft (kanonische Form) und an den Token gebunden. `iss` in der Authorize-Antwort (RFC 9207), Metadaten `authorization_response_iss_parameter_supported: true`. |
| Tokens | Access-Token mit `expires_in` (1 h), rotierende Refresh-Tokens (Public Clients), `invalid_grant` für tote Refresh-Tokens, Wiederverwendung → Familie sperren. `/token` nimmt `application/x-www-form-urlencoded`, `/register` JSON. |
| Scopes | Ein Scope `schule`; `offline_access` in den AS-Metadaten, nicht in der PRM. |
| Transport | Streamable HTTP, zustandslos mit JSON-Antworten (wie heute), nur Port 443, IPv4-Erreichbarkeit nötig. |
| Origin | Fehlender `Origin` ist ok. Ein vorhandener `Origin` wird nur gegen eine Allowlist geprüft, die standardmäßig `https://claude.ai` und `https://claude.com` enthält (Anthropic warnt: strikte Origin-Prüfung lehnt ihre Anfragen ab). |
| Static Header (heute) | „No sign-in“ bzw. „API key“ mit Header `Authorization: Bearer <KEY>` ist auf allen Plänen erlaubt (Standard-Header, keine Freigabe nötig). |

## Einzelergebnisse

1. **Auth-Arten:** OAuth (DCR und CIMD standardmäßig unterstützt), statische Header (`static_headers`, alle Pläne), keine Auth. Reihenfolge ohne manuell eingetragenen Client: von Anthropic hinterlegte Credentials → CIMD → DCR. CIMD wird gewählt, wenn die AS-Metadaten `client_id_metadata_document_supported: true` **und** `none` bei den Auth-Methoden enthalten. DCR registriert bei jeder neuen Verbindung einen neuen Client. [A][B][D]
2. **Dialog in claude.ai:** „OAuth / Sign in now“, „Sign in when needed“, „API key“, „No sign-in“. Bis zu 4 Request-Header; `authorization`, `x-api-key`, `x-auth-token` sind ohne Freigabe erlaubt, Werte werden wörtlich gesendet (also `Bearer ` mit eintragen). Auth-Einstellungen sind nachträglich nicht änderbar (Connector entfernen und neu anlegen). [D]
3. **CIMD-Clients:** claude.ai `https://claude.ai/oauth/mcp-oauth-client-metadata` (redirect `https://claude.ai/api/mcp/auth_callback`, `token_endpoint_auth_method: none`); Claude Code `https://claude.ai/oauth/claude-code-client-metadata` (Loopback `/callback`). Der AS muss das Dokument abrufen, `client_id` == URL prüfen, `redirect_uri` exakt abgleichen und auf der Zustimmungsseite den Host der `client_id` zeigen. [A][B]
4. **Discovery:** PRM-Fallback zuerst `/.well-known/oauth-protected-resource/<pfad>`, dann Root. Nur der erste `authorization_servers`-Eintrag zählt. AS: RFC 8414 vor OIDC. Metadaten werden ca. 5 min gecacht. [A][B][C]
5. **`resource`-Parameter:** wird bei Authorize und Token gesendet, kanonisch (Schema/Host klein, ohne Slash am Ende, Pfad enthalten). [C]
6. **Timeouts:** Discovery/Registrierung/Token 10 s, Refresh 30 s. [A]
7. **Refresh:** Claude erneuert reaktiv bei 401 und proaktiv bis 5 min vor Ablauf. Ohne Refresh-Tokens müssen Nutzer sich ständig neu anmelden. Konkrete Laufzeiten: UNBESTÄTIGT. [A][G]
8. **Transport:** Streamable HTTP empfohlen; zustandsloser JSON-Modus funktioniert (Anthropics eigenes Beispiel). Exakte Protokollversionen von claude.ai: UNBESTÄTIGT, die SDK-Aushandlung reicht. Limits: ca. 150.000 Zeichen pro Tool-Ergebnis, 240 s pro Aufruf. [B][E]
9. **Netz:** öffentlich, nur Port 443, IPv4 nötig, keine privaten Adressen. Anthropic-Egress: `160.79.104.0/21`, `153.61.208.0/20` (nicht als einzige Zugangskontrolle nutzen). [C][G][IP]
10. **Pläne/Geräte:** Custom Connectors auf allen Plänen, Free: einer. Hinzugefügte Connectors gelten im ganzen Account (Web, Desktop, Handy). Hinzufügen direkt in der Handy-App: UNBESTÄTIGT. [D][G]
11. **Claude Code:** eigene CIMD, DCR als Fallback, zufälliger Callback-Port (`--callback-port`), `localhost` und `127.0.0.1` akzeptieren, Issuer wird geprüft. Login per `/mcp` oder `claude mcp login <name>`. [CC]
12. **MCP-Spec 2026-07-28:** CIMD SHOULD, DCR MAY (veraltet), `iss` SHOULD. Server: PRM Pflicht, Audience prüfen, Tokens nie aus Query-String, 401 bei ungültigen Tokens. [MCP-auth][MCP-http]

## Quellen

- [A] https://claude.com/docs/connectors/building/authentication
- [B] https://claude.com/docs/connectors/building/lazy-authentication
- [C] https://claude.com/docs/connectors/building/troubleshooting
- [D] https://claude.com/docs/connectors/custom/add-unlisted
- [E] https://claude.com/docs/connectors/building
- [F] https://claude.com/docs/connectors/building/testing
- [G] https://support.claude.com/en/articles/11175166-getting-started-with-custom-connectors-using-remote-mcp
- [IP] https://platform.claude.com/docs/en/api/ip-addresses
- [CC] https://code.claude.com/docs/en/mcp
- [MCP-auth] https://modelcontextprotocol.io/specification/latest/basic/authorization
- [MCP-http] https://modelcontextprotocol.io/specification/2026-07-28/basic/transports/streamable-http
