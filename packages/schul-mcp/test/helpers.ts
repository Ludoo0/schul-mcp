/** Test helpers: config, a fake itslearning (fetch level), an app served on a random port, an OAuth client. */
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { type App, type AppDeps, createApp } from "../src/app";
import { loadConfig } from "../src/config";
import { pkceS256, randomToken } from "../src/crypto";
import { createHandler } from "../src/http";

export const MASTER = `${"m".repeat(16)}aster-key-for-tests-only-0123456789`;
export const ADMIN_KEY = "a".repeat(40);
export const ITSL_URL = "https://alpha.itslearning.com";
export const ITSL_URL_B = "https://beta.itslearning.com";
export const CLAUDE_CALLBACK = "https://claude.ai/api/mcp/auth_callback";
export const CLAUDE_CIMD = "https://claude.ai/oauth/mcp-oauth-client-metadata";
export const UNTIS_QR = "untis://setschool?url=gamma.webuntis.com&school=testschule&user=schueler1&key=ABCDEFGHIJKLMNOP";

export function testConfig(env: Record<string, string> = {}, dataDir?: string) {
  return loadConfig({
    PUBLIC_URL: "http://localhost:3999",
    SCHUL_MASTER_KEY: MASTER,
    MCP_API_KEY: ADMIN_KEY,
    DATA_DIR: dataDir ?? mkdtempSync(join(tmpdir(), "schul-mcp-test-")),
    ...env,
  });
}

/** Fake itslearning: users per instance, rotating refresh tokens, person + courses per token. */
export class FakeItslearning {
  users = new Map<string, { password: string; personId: number; firstName: string; lastName: string; course: string }>();
  refresh = new Map<string, string>(); // refresh token → user key
  access = new Map<string, string>(); // access token → user key
  passwordLogins = 0;
  refreshCalls = 0;
  private n = 0;

  addUser(
    instance: string,
    username: string,
    u: { password: string; personId: number; firstName: string; lastName: string; course: string },
  ) {
    this.users.set(`${instance}|${username.toLowerCase()}`, u);
  }

  /** Invalidates all refresh tokens (e.g. password changed). */
  revokeAll() {
    this.refresh.clear();
    this.access.clear();
  }

  private issue(key: string) {
    this.n++;
    const access = `at-${this.n}-${randomToken("", 8)}`;
    const refresh = `rt-${this.n}-${randomToken("", 8)}`;
    this.access.set(access, key);
    this.refresh.set(refresh, key);
    return Response.json({ access_token: access, refresh_token: refresh, expires_in: 3600 });
  }

  fetch: typeof fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url);
    const instance = `${url.protocol}//${url.host}`;
    if (url.pathname === "/restapi/oauth2/token") {
      const p = new URLSearchParams(String(init?.body ?? ""));
      if (p.get("grant_type") === "password") {
        this.passwordLogins++;
        const key = `${instance}|${(p.get("username") ?? "").toLowerCase()}`;
        const u = this.users.get(key);
        if (!u || u.password !== p.get("password")) return Response.json({ error: "InvalidUser" }, { status: 400 });
        return this.issue(key);
      }
      this.refreshCalls++;
      const key = this.refresh.get(p.get("refresh_token") ?? "");
      if (!key) return Response.json({ error: "invalid_grant" }, { status: 400 });
      this.refresh.delete(p.get("refresh_token")!); // rotation
      return this.issue(key);
    }
    if (url.pathname === "/") return new Response('<input id="ctl00_ContentPlaceHolder1_nativeLogin">');
    const token = new Headers(init?.headers).get("authorization")?.replace(/^Bearer /, "") ?? "";
    const key = this.access.get(token);
    if (!key?.startsWith(instance)) return new Response("unauthorized", { status: 401 });
    const u = this.users.get(key)!;
    if (url.pathname === "/restapi/personal/person/v1") {
      return Response.json({
        PersonId: u.personId,
        FirstName: u.firstName,
        LastName: u.lastName,
        FullName: `${u.firstName} ${u.lastName}`,
      });
    }
    if (url.pathname === "/restapi/personal/courses/v1") {
      return Response.json({
        EntityArray: [
          {
            CourseId: u.personId * 10,
            Title: u.course,
            CourseCode: "",
            LastUpdatedUtc: "2026-11-15T10:00:00Z",
            NewNotificationsCount: 0,
            NewBulletinsCount: 0,
            HasStudentPermissions: true,
          },
        ],
        Total: 1,
        CurrentPageIndex: 0,
        PageSize: 100,
      });
    }
    return new Response("not found", { status: 404 });
  }) as typeof fetch;
}

/** Claude's CIMD document (as published), served by a fake fetch. */
export function cimdFetch(doc?: Record<string, unknown>): typeof fetch {
  return (async (input: string | URL | Request) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    if (url === CLAUDE_CIMD) {
      return Response.json(
        doc ?? { client_id: CLAUDE_CIMD, client_name: "Claude", redirect_uris: [CLAUDE_CALLBACK], token_endpoint_auth_method: "none" },
      );
    }
    if (url === "https://claude.ai/oauth/claude-code-client-metadata") {
      return Response.json({
        client_id: url,
        client_name: "Claude Code",
        redirect_uris: ["http://localhost/callback", "http://127.0.0.1/callback"],
        token_endpoint_auth_method: "none",
      });
    }
    return new Response("not found", { status: 404 });
  }) as typeof fetch;
}

export type TestEnv = {
  app: App;
  base: string;
  itsl: FakeItslearning;
  stop(): void;
};

export function startTestApp(opts: { env?: Record<string, string>; deps?: AppDeps } = {}): TestEnv {
  const itsl = new FakeItslearning();
  itsl.addUser(ITSL_URL, "anna", { password: "pw-anna", personId: 101, firstName: "Anna", lastName: "Alpha", course: "Chemie Anna" });
  itsl.addUser(ITSL_URL_B, "ben", { password: "pw-ben", personId: 202, firstName: "Ben", lastName: "Beta", course: "Physik Ben" });
  const server = Bun.serve({ port: 0, fetch: () => new Response("starting") });
  const base = `http://localhost:${server.port}`;
  const dataDir = mkdtempSync(join(tmpdir(), "schul-mcp-test-"));
  const cfg = testConfig({ PUBLIC_URL: base, ...opts.env }, dataDir);
  const app = createApp(cfg, {
    dbPath: ":memory:",
    fetchImpl: itsl.fetch,
    cimdFetch: cimdFetch(),
    connectItsl: async (input) => {
      const { connectWithPassword } = await import("itslearning-mcp");
      return connectWithPassword(input, itsl.fetch);
    },
    verifyUntis: async (qr) => (await import("untis-mcp")).parseQr(qr),
    ...opts.deps,
  });
  const handle = createHandler(app);
  server.reload({ fetch: (req) => handle(req, "203.0.113.7") });
  return {
    app,
    base,
    itsl,
    stop() {
      server.stop(true);
      app.store.close();
      rmSync(dataDir, { recursive: true, force: true });
    },
  };
}

export async function mcpClient(base: string, token: string): Promise<Client> {
  const c = new Client({ name: "test", version: "0" });
  await c.connect(
    new StreamableHTTPClientTransport(new URL(`${base}/mcp`), { requestInit: { headers: { Authorization: `Bearer ${token}` } } }),
  );
  return c;
}

/** Form post like a browser on the same origin (with cookies). */
export async function postForm(base: string, path: string, fields: Record<string, string>, cookie?: string) {
  return fetch(`${base}${path}`, {
    method: "POST",
    redirect: "manual",
    headers: { "content-type": "application/x-www-form-urlencoded", origin: base, ...(cookie ? { cookie } : {}) },
    body: new URLSearchParams(fields).toString(),
  });
}

export function cookiesFrom(res: Response): string {
  return res.headers
    .getSetCookie()
    .map((c) => c.split(";")[0])
    .join("; ");
}

export type PkceFlow = { verifier: string; challenge: string; state: string };

export function newPkce(): PkceFlow {
  const verifier = randomToken("", 48);
  return { verifier, challenge: pkceS256(verifier), state: randomToken("", 8) };
}

export function authorizeUrl(base: string, p: PkceFlow, extra: Record<string, string> = {}) {
  const q = new URLSearchParams({
    response_type: "code",
    client_id: CLAUDE_CIMD,
    redirect_uri: CLAUDE_CALLBACK,
    code_challenge: p.challenge,
    code_challenge_method: "S256",
    state: p.state,
    resource: `${base}/mcp`,
    scope: "schule",
    ...extra,
  });
  return `${base}/authorize?${q}`;
}

/** Runs the whole browser part of the flow; returns the redirect location. */
export async function authorize(base: string, p: PkceFlow, fields: Record<string, string>, extra: Record<string, string> = {}) {
  const start = await fetch(authorizeUrl(base, p, extra), { redirect: "manual" });
  const html = await start.text();
  const flow = html.match(/name="flow" value="([^"]+)"/)?.[1];
  if (!flow) return { start, html, location: start.headers.get("location") };
  const res = await postForm(base, "/authorize", { flow, action: "allow", ...fields }, cookiesFrom(start));
  return { start, res, html: res.status === 200 ? await res.text() : "", location: res.headers.get("location") };
}

export async function exchangeCode(base: string, code: string, verifier: string, extra: Record<string, string> = {}) {
  return fetch(`${base}/token`, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "authorization_code",
      code,
      redirect_uri: CLAUDE_CALLBACK,
      client_id: CLAUDE_CIMD,
      code_verifier: verifier,
      resource: `${base}/mcp`,
      ...extra,
    }).toString(),
  });
}

/** Full sign-up/sign-in for a user with itslearning credentials; returns tokens. */
export async function signIn(base: string, fields: Record<string, string>) {
  const p = newPkce();
  const r = await authorize(base, p, fields);
  const loc = new URL(r.location ?? "http://invalid/");
  const code = loc.searchParams.get("code");
  if (!code) throw new Error(`no code: ${r.html.match(/role="alert">([^<]+)/)?.[1] ?? loc}`);
  const tok = (await (await exchangeCode(base, code, p.verifier)).json()) as { access_token: string; refresh_token: string };
  return tok;
}
