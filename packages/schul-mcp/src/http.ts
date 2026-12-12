/**
 * HTTP routing (Bun.serve):
 * - POST /mcp – MCP (stateless JSON); Bearer = OAuth access token or the static admin key (→ owner)
 * - OAuth: /.well-known/*, /authorize, /token, /register, /revoke
 * - Pages: /, /account, /datenschutz; GET /healthz
 */
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import type { App } from "./app";
import { ipKey } from "./connect";
import { safeEqual } from "./crypto";
import { log, logId } from "./log";
import { createMcpServer } from "./mcp";
import { OAuthClientError } from "./oauth/clients";
import { OAuthError } from "./oauth/server";
import { messageBox, page } from "./web/html";
import { accountRoute, authorizePage, authorizePost, privacyPage, startPage } from "./web/pages";

const MAX_BODY_BYTES = 1_048_576;
const TOUCH_INTERVAL_MS = 5 * 60_000;

const json = (status: number, body: unknown, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json", "cache-control": "no-store", ...headers },
  });

const rpcError = (status: number, message: string, headers: Record<string, string> = {}) =>
  json(status, { jsonrpc: "2.0", error: { code: -32000, message }, id: null }, headers);

function bearer(req: Request): string | undefined {
  const m = req.headers.get("authorization")?.match(/^Bearer\s+(.+)$/i);
  return m?.[1]?.trim();
}

/**
 * Client IP. With TRUST_PROXY, the entry `hops` positions from the end of X-Forwarded-For
 * (hops = number of trusted proxies that append to it, usually 1). Only safe if the server is
 * reachable through those proxies only (no published port).
 */
export function clientIp(req: Request, socketIp: string | undefined, trustProxy: boolean, hops = 1): string {
  if (trustProxy) {
    const list = (req.headers.get("x-forwarded-for") ?? "")
      .split(",")
      .map((x) => x.trim())
      .filter(Boolean);
    const ip = list[list.length - hops];
    if (ip) return ip;
  }
  return socketIp ?? "unknown";
}

export function createHandler(app: App) {
  const allowedOrigins = new Set(app.cfg.allowedOrigins);
  const lastTouch = new Map<string, number>();

  const userForToken = (token: string | undefined): string | undefined => {
    if (!token) return undefined;
    if (app.cfg.apiKey && safeEqual(token, app.cfg.apiKey)) return app.ownerId;
    if (!app.cfg.oauthEnabled) return undefined;
    return app.oauth.verifyAccessToken(token);
  };

  const unauthorized = (invalid: boolean) =>
    rpcError(401, "Unauthorized", {
      "WWW-Authenticate": app.cfg.oauthEnabled ? app.oauth.challenge(invalid ? "invalid_token" : undefined) : 'Bearer realm="schul-mcp"',
    });

  async function mcp(req: Request): Promise<Response> {
    const origin = req.headers.get("origin");
    if (origin && !allowedOrigins.has(origin) && origin !== app.cfg.publicUrl) {
      log.warn("http: origin rejected");
      return rpcError(403, "Origin not allowed");
    }
    const token = bearer(req);
    const userId = userForToken(token);
    if (!userId) {
      if (token) log.warn("http: invalid or expired token");
      return unauthorized(!!token);
    }
    // Stateless mode: no SSE stream (GET) and no sessions (DELETE)
    if (req.method !== "POST") return rpcError(405, "Method not allowed", { Allow: "POST" });

    const t = app.now();
    if ((lastTouch.get(userId) ?? 0) < t - TOUCH_INTERVAL_MS) {
      lastTouch.set(userId, t);
      app.store.touchUser(userId);
    }
    const server = createMcpServer(app.pool.get(userId));
    const transport = new WebStandardStreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
    try {
      await server.connect(transport);
      const res = await transport.handleRequest(req);
      log.debug("mcp", { user: logId(userId), status: res.status, ms: app.now() - t });
      return res;
    } catch (e) {
      log.error("http: error while handling the request", { error: e instanceof Error ? e.message : String(e) });
      return rpcError(500, "Internal server error");
    } finally {
      queueMicrotask(() => {
        server.close().catch(() => {});
      });
    }
  }

  async function oauthJson(fn: () => Promise<Response>): Promise<Response> {
    try {
      return await fn();
    } catch (e) {
      if (e instanceof OAuthError) return json(e.status, { error: e.error, error_description: e.description });
      if (e instanceof OAuthClientError) return json(400, { error: "invalid_client_metadata", error_description: e.message });
      log.error("oauth: internal error", { error: e instanceof Error ? e.message : String(e) });
      return json(500, { error: "server_error" });
    }
  }

  async function form(req: Request): Promise<URLSearchParams> {
    const type = req.headers.get("content-type") ?? "";
    if (!type.includes("application/x-www-form-urlencoded"))
      throw new OAuthError("invalid_request", "Use application/x-www-form-urlencoded.");
    return new URLSearchParams(await req.text());
  }

  return async function handle(req: Request, ip: string): Promise<Response> {
    const url = new URL(req.url);
    const path = url.pathname;
    const m = req.method;

    if (path === "/healthz") return m === "GET" || m === "HEAD" ? json(200, { status: "ok" }) : new Response(null, { status: 405 });
    if (path === "/mcp") return mcp(req);

    if (m === "GET" && path === "/") return startPage(app);
    if (m === "GET" && path === "/datenschutz") return privacyPage(app);
    if (path === "/account" || path.startsWith("/account/")) return accountRoute(app, req, path, ip);

    if (!app.cfg.oauthEnabled) return new Response("Not Found", { status: 404 });

    if (m === "GET" && (path === "/.well-known/oauth-protected-resource" || path === "/.well-known/oauth-protected-resource/mcp")) {
      return json(200, app.oauth.protectedResourceMetadata(), { "cache-control": "max-age=300" });
    }
    if (m === "GET" && path === "/.well-known/oauth-authorization-server") {
      return json(200, app.oauth.authorizationServerMetadata(), { "cache-control": "max-age=300" });
    }

    if (path === "/authorize") {
      if (m === "POST") return authorizePost(app, req, ip);
      if (m !== "GET") return new Response(null, { status: 405 });
      if (!app.limiter.hit(`authorize|${ipKey(ip)}`, 30, 60_000)) {
        return page("Zu viele Anfragen", messageBox("error", "Bitte warte eine Minute und versuche es dann noch einmal."), { status: 429 });
      }
      try {
        const r = await app.oauth.startFlow(url.searchParams);
        if ("redirect" in r) return new Response(null, { status: 302, headers: { location: r.redirect, "cache-control": "no-store" } });
        return authorizePage(app, r.flow, { setCookie: true });
      } catch (e) {
        const msg = e instanceof OAuthClientError ? e.message : "Ungültige Anfrage.";
        if (!(e instanceof OAuthClientError)) log.error("authorize: error", { error: e instanceof Error ? e.message : String(e) });
        return page("Verbindung nicht möglich", messageBox("error", `Diese Anfrage kann nicht angenommen werden: ${msg}`), { status: 400 });
      }
    }

    if (m === "POST" && path === "/token") {
      if (!app.limiter.hit(`token|${ipKey(ip)}`, 60, 60_000)) return json(429, { error: "slow_down" });
      return oauthJson(async () => json(200, await app.oauth.token(await form(req))));
    }
    if (m === "POST" && path === "/register") {
      if (!app.limiter.hit(`register|${ipKey(ip)}`, 20, 60 * 60_000)) return json(429, { error: "slow_down" });
      return oauthJson(async () => {
        let body: unknown;
        try {
          body = await req.json();
        } catch {
          throw new OAuthError("invalid_client_metadata", "Body must be JSON.");
        }
        const c = app.oauth.clients.register(body);
        return json(201, {
          client_id: c.clientId,
          client_id_issued_at: Math.floor(app.now() / 1000),
          client_name: c.clientName ?? undefined,
          redirect_uris: c.redirectUris,
          token_endpoint_auth_method: "none",
          grant_types: ["authorization_code", "refresh_token"],
          response_types: ["code"],
        });
      });
    }
    if (m === "POST" && path === "/revoke") {
      return oauthJson(async () => {
        app.oauth.revoke(await form(req));
        return new Response(null, { status: 200, headers: { "cache-control": "no-store" } });
      });
    }

    return new Response("Not Found", { status: 404 });
  };
}

export function startHttpServer(app: App) {
  const handle = createHandler(app);
  const server = Bun.serve({
    hostname: app.cfg.host,
    port: app.cfg.port,
    maxRequestBodySize: MAX_BODY_BYTES,
    fetch(req, srv) {
      return handle(req, clientIp(req, srv.requestIP(req)?.address, app.cfg.trustProxy, app.cfg.trustProxyHops));
    },
  });
  log.info("schul-mcp running", { host: app.cfg.host, port: server.port, oauth: app.cfg.oauthEnabled });
  return server;
}
