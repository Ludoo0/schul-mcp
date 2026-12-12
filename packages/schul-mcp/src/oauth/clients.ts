/**
 * OAuth clients: Client ID Metadata Documents (CIMD, from an allowlist only) and Dynamic Client
 * Registration (DCR, redirect URIs from an allowlist only). See docs/claude-ai-oauth.md.
 */
import { log } from "../log";
import type { OAuthClient, Store } from "../store";

/** CIMD client ids we fetch (no other URLs are ever fetched → no SSRF). */
export const DEFAULT_CIMD_CLIENTS = [
  "https://claude.ai/oauth/mcp-oauth-client-metadata",
  "https://claude.ai/oauth/claude-code-client-metadata",
];

const CLAUDE_CALLBACK = "https://claude.ai/api/mcp/auth_callback";
const LOOPBACK_HOSTS = new Set(["localhost", "127.0.0.1"]);
const CIMD_TTL_MS = 60 * 60_000;
const MAX_DOC_BYTES = 64 * 1024;

export class OAuthClientError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "OAuthClientError";
  }
}

function parse(u: string): URL | undefined {
  try {
    return new URL(u);
  } catch {
    return undefined;
  }
}

function isLoopback(u: URL) {
  return u.protocol === "http:" && LOOPBACK_HOSTS.has(u.hostname);
}

/** Redirect URIs we accept at all: the claude.ai callback, or a loopback /callback (Claude Code, any port). */
export function redirectAllowed(uri: string): boolean {
  if (uri === CLAUDE_CALLBACK) return true;
  const u = parse(uri);
  return !!u && isLoopback(u) && u.pathname === "/callback" && !u.search && !u.hash && !u.username && !u.password;
}

/** RFC 8252: exact match, except that the port of a loopback redirect URI may differ. */
export function redirectMatches(registered: string[], requested: string): boolean {
  if (!redirectAllowed(requested)) return false;
  if (registered.includes(requested)) return true;
  const r = parse(requested);
  if (!r || !isLoopback(r)) return false;
  return registered.some((x) => {
    const g = parse(x);
    return !!g && isLoopback(g) && g.hostname === r.hostname && g.pathname === r.pathname && !g.search;
  });
}

export class ClientRegistry {
  private cimdCache = new Map<string, { client: OAuthClient; at: number }>();

  constructor(
    private store: Store,
    private opts: { cimdAllowlist?: string[]; fetchImpl?: typeof fetch; now?: () => number; maxDcrClients?: number } = {},
  ) {}

  private get now() {
    return this.opts.now ?? Date.now;
  }

  isCimd(clientId: string): boolean {
    return (this.opts.cimdAllowlist ?? DEFAULT_CIMD_CLIENTS).includes(clientId);
  }

  /** Resolves a client id (CIMD URL from the allowlist, or a registered DCR client). */
  async resolve(clientId: string): Promise<OAuthClient> {
    if (clientId.startsWith("https://")) {
      if (!this.isCimd(clientId)) throw new OAuthClientError("This client is not allowed to connect.");
      const hit = this.cimdCache.get(clientId);
      if (hit && this.now() - hit.at < CIMD_TTL_MS) return hit.client;
      const client = await this.fetchCimd(clientId);
      this.cimdCache.set(clientId, { client, at: this.now() });
      this.store.saveClient(client);
      return client;
    }
    const c = this.store.getClient(clientId);
    if (c?.kind !== "dcr") throw new OAuthClientError("Unknown client.");
    return c;
  }

  private async fetchCimd(url: string): Promise<OAuthClient> {
    let doc: { client_id?: unknown; redirect_uris?: unknown; client_name?: unknown };
    try {
      const res = await (this.opts.fetchImpl ?? fetch)(url, {
        redirect: "manual",
        headers: { Accept: "application/json", "User-Agent": "schul-mcp" },
        signal: AbortSignal.timeout(5_000),
      });
      if (!res.ok) throw new Error(`status ${res.status}`);
      const text = await res.text();
      if (text.length > MAX_DOC_BYTES) throw new Error("document too large");
      doc = JSON.parse(text);
    } catch (e) {
      log.warn("CIMD fetch failed", { error: e instanceof Error ? e.message : String(e) });
      throw new OAuthClientError("The client metadata could not be loaded.");
    }
    if (doc.client_id !== url) throw new OAuthClientError("Client metadata does not match the client id.");
    const uris = Array.isArray(doc.redirect_uris) ? doc.redirect_uris.filter((x): x is string => typeof x === "string") : [];
    if (!uris.length) throw new OAuthClientError("Client metadata has no redirect URIs.");
    return { clientId: url, kind: "cimd", redirectUris: uris, clientName: typeof doc.client_name === "string" ? doc.client_name : null };
  }

  /** RFC 7591 registration (public clients only, allowlisted redirect URIs). */
  register(body: unknown): OAuthClient {
    const b = (body ?? {}) as Record<string, unknown>;
    const uris = Array.isArray(b.redirect_uris) ? b.redirect_uris : [];
    if (uris.length > 10) throw new OAuthClientError("At most 10 redirect_uris are allowed.");
    if (!uris.length || !uris.every((u) => typeof u === "string" && u.length <= 200 && redirectAllowed(u))) {
      throw new OAuthClientError("redirect_uris must only contain the claude.ai callback or a loopback /callback URI.");
    }
    const method = b.token_endpoint_auth_method ?? "none";
    if (method !== "none") throw new OAuthClientError("Only public clients (token_endpoint_auth_method=none) are supported.");
    const clientName = typeof b.client_name === "string" ? b.client_name.slice(0, 100) : null;
    const client: OAuthClient = {
      clientId: `dcr_${crypto.randomUUID().replace(/-/g, "")}`,
      kind: "dcr",
      redirectUris: uris as string[],
      clientName,
    };
    this.store.saveClient(client);
    this.store.pruneDcrClients(this.opts.maxDcrClients ?? 500);
    return client;
  }
}

/** Host shown on the consent screen (spec: show the client id host / redirect host, not the self-declared name). */
export function clientDisplayHost(client: OAuthClient, redirectUri: string): string {
  if (client.kind === "cimd") return new URL(client.clientId).host;
  return new URL(redirectUri).host;
}
