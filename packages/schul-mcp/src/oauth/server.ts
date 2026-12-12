/**
 * Authorization server + resource server helpers (OAuth 2.1 for MCP, see docs/claude-ai-oauth.md):
 * metadata (RFC 8414 / RFC 9728), authorization code with PKCE S256, RFC 8707 resource binding,
 * RFC 9207 iss, rotating refresh tokens with reuse detection, revocation (RFC 7009).
 * Pending authorization flows and codes live in memory (short-lived); tokens are stored hashed.
 */
import { pkceS256, randomToken } from "../crypto";
import { log, logId } from "../log";
import type { Store } from "../store";
import { type ClientRegistry, clientDisplayHost, OAuthClientError, redirectMatches } from "./clients";

export const SCOPE = "schule";
const FLOW_TTL_MS = 15 * 60_000;
const CODE_TTL_MS = 60_000;
const MAX_FLOWS = 5_000;
/** A refresh token may be used again within this time (lost response / parallel refresh) without revoking the family. */
const REFRESH_GRACE_MS = 30_000;

export type Flow = {
  id: string;
  /** Secret bound to a cookie in the browser that started the flow (login-CSRF protection). */
  bind: string;
  clientId: string;
  clientHost: string;
  loopback: boolean;
  redirectUri: string;
  state?: string;
  codeChallenge: string;
  resource: string;
  createdAt: number;
};

type Code = { userId: string; clientId: string; redirectUri: string; codeChallenge: string; resource: string; expiresAt: number };

export type OAuthOptions = {
  publicUrl: string;
  accessTokenTtlS: number;
  refreshTokenTtlDays: number;
  now?: () => number;
};

/** RFC 8707 canonical form: lowercase scheme/host, no default port, no trailing slash, no fragment. */
export function canonicalResource(raw: string): string | undefined {
  try {
    const u = new URL(raw);
    if (u.hash) return undefined;
    const path = u.pathname.replace(/\/+$/, "");
    return `${u.protocol}//${u.host}${path}${u.search}`.toLowerCase();
  } catch {
    return undefined;
  }
}

export class OAuthError extends Error {
  constructor(
    public error: string,
    public description: string,
    public status = 400,
  ) {
    super(description);
    this.name = "OAuthError";
  }
}

export class OAuthServer {
  readonly issuer: string;
  readonly resource: string;
  private flows = new Map<string, Flow>();
  private codes = new Map<string, Code>();
  private readonly now: () => number;

  constructor(
    private store: Store,
    readonly clients: ClientRegistry,
    private opts: OAuthOptions,
  ) {
    this.issuer = opts.publicUrl;
    this.resource = `${opts.publicUrl}/mcp`;
    this.now = opts.now ?? Date.now;
  }

  // ---------- metadata ----------

  protectedResourceMetadata() {
    return {
      resource: this.resource,
      authorization_servers: [this.issuer],
      scopes_supported: [SCOPE],
      bearer_methods_supported: ["header"],
      resource_name: "Schule (WebUntis + itslearning)",
    };
  }

  authorizationServerMetadata() {
    return {
      issuer: this.issuer,
      authorization_endpoint: `${this.issuer}/authorize`,
      token_endpoint: `${this.issuer}/token`,
      registration_endpoint: `${this.issuer}/register`,
      revocation_endpoint: `${this.issuer}/revoke`,
      response_types_supported: ["code"],
      grant_types_supported: ["authorization_code", "refresh_token"],
      code_challenge_methods_supported: ["S256"],
      token_endpoint_auth_methods_supported: ["none"],
      revocation_endpoint_auth_methods_supported: ["none"],
      scopes_supported: [SCOPE, "offline_access"],
      client_id_metadata_document_supported: true,
      authorization_response_iss_parameter_supported: true,
      service_documentation: `${this.issuer}/`,
    };
  }

  /** WWW-Authenticate value for 401 on /mcp. */
  challenge(error?: "invalid_token"): string {
    const parts = [`resource_metadata="${this.issuer}/.well-known/oauth-protected-resource/mcp"`, `scope="${SCOPE}"`];
    if (error) parts.unshift(`error="${error}"`);
    return `Bearer ${parts.join(", ")}`;
  }

  // ---------- authorization ----------

  /**
   * Validates an authorization request. Errors before the redirect URI is trusted are thrown as
   * OAuthClientError (show a page); later errors return a redirect URL with error=… (RFC 6749 4.1.2.1).
   */
  async startFlow(q: URLSearchParams): Promise<{ flow: Flow } | { redirect: string }> {
    this.prune();
    const clientId = q.get("client_id") ?? "";
    const redirectUri = q.get("redirect_uri") ?? "";
    if (!clientId) throw new OAuthClientError("client_id is missing.");
    const client = await this.clients.resolve(clientId);
    if (!redirectUri || !redirectMatches(client.redirectUris, redirectUri)) {
      throw new OAuthClientError("The redirect URI is not registered for this client.");
    }
    const state = q.get("state") ?? undefined;
    const fail = (error: string, description: string) => ({ redirect: this.errorRedirect(redirectUri, error, description, state) });

    if (q.get("response_type") !== "code") return fail("unsupported_response_type", "Only response_type=code is supported.");
    const challenge = q.get("code_challenge") ?? "";
    if (q.get("code_challenge_method") !== "S256" || !/^[A-Za-z0-9_-]{43,128}$/.test(challenge)) {
      return fail("invalid_request", "PKCE with code_challenge_method=S256 is required.");
    }
    const resource = this.checkResource(q.get("resource"));
    if (!resource) return fail("invalid_target", "Unknown resource.");

    const u = new URL(redirectUri);
    const flow: Flow = {
      id: randomToken("f_", 24),
      bind: randomToken("", 24),
      clientId: client.clientId,
      clientHost: clientDisplayHost(client, redirectUri),
      loopback: u.protocol === "http:",
      redirectUri,
      state,
      codeChallenge: challenge,
      resource,
      createdAt: this.now(),
    };
    this.flows.set(flow.id, flow);
    this.prune();
    this.store.touchClient(client.clientId);
    return { flow };
  }

  getFlow(id: string, bind: string | undefined): Flow | undefined {
    const f = this.flows.get(id);
    if (!f || !bind || f.bind !== bind || this.now() - f.createdAt > FLOW_TTL_MS) return undefined;
    return f;
  }

  /** Completes a flow for a user: issues a single-use code and returns the redirect URL. */
  approve(flow: Flow, userId: string): string {
    this.flows.delete(flow.id);
    const code = randomToken("c_", 32);
    this.codes.set(code, {
      userId,
      clientId: flow.clientId,
      redirectUri: flow.redirectUri,
      codeChallenge: flow.codeChallenge,
      resource: flow.resource,
      expiresAt: this.now() + CODE_TTL_MS,
    });
    const u = new URL(flow.redirectUri);
    u.searchParams.set("code", code);
    if (flow.state !== undefined) u.searchParams.set("state", flow.state);
    u.searchParams.set("iss", this.issuer);
    log.info("Authorization granted", { user: logId(userId), client: flow.clientHost });
    return u.toString();
  }

  deny(flow: Flow): string {
    this.flows.delete(flow.id);
    return this.errorRedirect(flow.redirectUri, "access_denied", "The user denied access.", flow.state);
  }

  private errorRedirect(redirectUri: string, error: string, description: string, state?: string): string {
    const u = new URL(redirectUri);
    u.searchParams.set("error", error);
    u.searchParams.set("error_description", description);
    if (state !== undefined) u.searchParams.set("state", state);
    u.searchParams.set("iss", this.issuer);
    return u.toString();
  }

  /** Accepts the canonical MCP URL (or no resource parameter → this server). */
  private checkResource(raw: string | null): string | undefined {
    if (raw === null || raw === "") return this.resource;
    const c = canonicalResource(raw);
    return c === this.resource || c === this.issuer ? this.resource : undefined;
  }

  // ---------- token endpoint ----------

  async token(form: URLSearchParams): Promise<Record<string, unknown>> {
    const grant = form.get("grant_type");
    const clientId = form.get("client_id") ?? "";
    if (!clientId) throw new OAuthError("invalid_client", "client_id is missing.", 401);
    try {
      await this.clients.resolve(clientId);
    } catch {
      throw new OAuthError("invalid_client", "Unknown client.", 401);
    }
    this.store.touchClient(clientId);
    if (form.get("resource") && !this.checkResource(form.get("resource"))) {
      throw new OAuthError("invalid_target", "Unknown resource.");
    }

    if (grant === "authorization_code") {
      const code = form.get("code") ?? "";
      const c = this.codes.get(code);
      this.codes.delete(code); // single use, also on failure
      if (!c || c.expiresAt < this.now()) throw new OAuthError("invalid_grant", "The authorization code is invalid or expired.");
      if (c.clientId !== clientId) throw new OAuthError("invalid_grant", "The code was issued to another client.");
      if ((form.get("redirect_uri") ?? "") !== c.redirectUri) throw new OAuthError("invalid_grant", "redirect_uri does not match.");
      const verifier = form.get("code_verifier") ?? "";
      if (!/^[A-Za-z0-9._~-]{43,128}$/.test(verifier) || pkceS256(verifier) !== c.codeChallenge) {
        throw new OAuthError("invalid_grant", "PKCE verification failed.");
      }
      if (!this.store.getUser(c.userId)) throw new OAuthError("invalid_grant", "The account no longer exists.");
      return this.issue(c.userId, clientId, randomToken("fam_", 16), c.resource);
    }

    if (grant === "refresh_token") {
      const token = form.get("refresh_token") ?? "";
      const row = this.store.getToken(token);
      if (row?.kind !== "refresh" || row.clientId !== clientId) throw new OAuthError("invalid_grant", "Invalid refresh token.");
      if (row.revoked || row.expiresAt < this.now()) throw new OAuthError("invalid_grant", "The refresh token is no longer valid.");
      if (!this.store.markRefreshUsed(token, this.now())) {
        if (row.usedAt !== null && this.now() - row.usedAt <= REFRESH_GRACE_MS) {
          // Retry of a refresh whose response got lost, or two parallel refreshes: issue another pair
          return this.issue(row.userId, clientId, row.familyId, row.resource);
        }
        // A rotated refresh token was used again → possible theft: revoke the whole family
        this.store.revokeFamily(row.familyId);
        log.warn("Refresh token reuse detected – token family revoked", { user: logId(row.userId) });
        throw new OAuthError("invalid_grant", "The refresh token is no longer valid.");
      }
      return this.issue(row.userId, clientId, row.familyId, row.resource);
    }

    throw new OAuthError("unsupported_grant_type", "Only authorization_code and refresh_token are supported.");
  }

  private issue(userId: string, clientId: string, familyId: string, resource: string) {
    const access = randomToken("sma_", 32);
    const refresh = randomToken("smr_", 32);
    const t = this.now();
    const base = { userId, clientId, familyId, resource, scope: SCOPE };
    this.store.saveToken(access, { ...base, kind: "access", expiresAt: t + this.opts.accessTokenTtlS * 1000 });
    this.store.saveToken(refresh, { ...base, kind: "refresh", expiresAt: t + this.opts.refreshTokenTtlDays * 86_400_000 });
    return {
      access_token: access,
      token_type: "Bearer",
      expires_in: this.opts.accessTokenTtlS,
      refresh_token: refresh,
      scope: SCOPE,
    };
  }

  /** RFC 7009: revokes the token's whole family; unknown tokens are ignored. */
  revoke(form: URLSearchParams) {
    const row = this.store.getToken(form.get("token") ?? "");
    if (row) this.store.revokeFamily(row.familyId);
  }

  /** Resource server check: user id for a valid access token bound to this server, else undefined. */
  verifyAccessToken(token: string): string | undefined {
    const row = this.store.getToken(token);
    if (row?.kind !== "access" || row.revoked || row.expiresAt < this.now() || row.resource !== this.resource) return undefined;
    return row.userId;
  }

  private prune() {
    const t = this.now();
    for (const [k, f] of this.flows) if (t - f.createdAt > FLOW_TTL_MS) this.flows.delete(k);
    for (const [k, c] of this.codes) if (c.expiresAt < t) this.codes.delete(k);
    // Flood protection: drop the oldest pending flows instead of all of them
    for (const k of this.flows.keys()) {
      if (this.flows.size <= MAX_FLOWS) break;
      this.flows.delete(k);
    }
  }
}
