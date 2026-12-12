import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import {
  ADMIN_KEY,
  authorize,
  authorizeUrl,
  CLAUDE_CALLBACK,
  CLAUDE_CIMD,
  cookiesFrom,
  exchangeCode,
  ITSL_URL,
  mcpClient,
  newPkce,
  postForm,
  signIn,
  startTestApp,
  type TestEnv,
} from "./helpers";

let env: TestEnv;
let invite: string;
const ANNA = { itsl_url: ITSL_URL, itsl_user: "anna", itsl_password: "pw-anna", consent: "yes" };

beforeEach(() => {
  env = startTestApp();
  invite = "TEST-CODE-0001";
  env.app.store.createInvite(invite, 7);
});
afterEach(() => env.stop());

describe("discovery", () => {
  test("protected resource metadata (root and /mcp) and authorization server metadata", async () => {
    for (const p of ["/.well-known/oauth-protected-resource", "/.well-known/oauth-protected-resource/mcp"]) {
      const prm = (await (await fetch(env.base + p)).json()) as Record<string, unknown>;
      expect(prm.resource).toBe(`${env.base}/mcp`);
      expect(prm.authorization_servers).toEqual([env.base]);
    }
    const as = (await (await fetch(`${env.base}/.well-known/oauth-authorization-server`)).json()) as Record<string, unknown>;
    expect(as).toMatchObject({
      issuer: env.base,
      code_challenge_methods_supported: ["S256"],
      token_endpoint_auth_methods_supported: ["none"],
      client_id_metadata_document_supported: true,
      authorization_response_iss_parameter_supported: true,
    });
  });

  test("/mcp without token → 401 with resource_metadata challenge", async () => {
    const res = await fetch(`${env.base}/mcp`, { method: "POST", body: "{}" });
    expect(res.status).toBe(401);
    expect(res.headers.get("www-authenticate")).toContain(`resource_metadata="${env.base}/.well-known/oauth-protected-resource/mcp"`);
    const bad = await fetch(`${env.base}/mcp`, { method: "POST", body: "{}", headers: { Authorization: "Bearer nope" } });
    expect(bad.headers.get("www-authenticate")).toContain('error="invalid_token"');
  });

  test("claude.ai origin is accepted, other origins are rejected", async () => {
    const ok = await fetch(`${env.base}/mcp`, { method: "POST", body: "{}", headers: { Origin: "https://claude.ai" } });
    expect(ok.status).toBe(401); // passes the origin check, then needs a token
    const evil = await fetch(`${env.base}/mcp`, { method: "POST", body: "{}", headers: { Origin: "https://evil.example" } });
    expect(evil.status).toBe(403);
  });
});

describe("authorization code flow (claude.ai via CIMD)", () => {
  test("new user: invite + consent + itslearning → code → tokens → MCP with both tool sets", async () => {
    const p = newPkce();
    const r = await authorize(env.base, p, { ...ANNA, invite });
    expect(r.start.headers.get("content-security-policy")).toContain("form-action 'self' https://claude.ai");
    const loc = new URL(r.location!);
    expect(`${loc.origin}${loc.pathname}`).toBe(CLAUDE_CALLBACK);
    expect(loc.searchParams.get("state")).toBe(p.state);
    expect(loc.searchParams.get("iss")).toBe(env.base);

    const res = await exchangeCode(env.base, loc.searchParams.get("code")!, p.verifier);
    expect(res.status).toBe(200);
    const tok = (await res.json()) as Record<string, unknown>;
    expect(tok).toMatchObject({ token_type: "Bearer", expires_in: 3600, scope: "schule" });

    const c = await mcpClient(env.base, String(tok.access_token));
    const { tools } = await c.listTools();
    expect(tools.some((t) => t.name === "untis_overview")).toBe(true);
    expect(tools.some((t) => t.name === "itslearning_overview")).toBe(true);
    const courses = await c.callTool({ name: "itslearning_list_courses", arguments: {} });
    // Anna's own course (id 1010); her own name is redacted to "Ich" like everywhere else
    expect(JSON.stringify(courses.structuredContent)).toContain('"courseId":1010');
    expect(JSON.stringify(courses.structuredContent)).toContain("Chemie Ich");
    const untis = await c.callTool({ name: "untis_overview", arguments: {} });
    expect(untis.isError).toBe(true);
    expect(JSON.stringify(untis.structuredContent)).toContain("NOT_CONNECTED");
    expect(JSON.stringify(untis.structuredContent)).toContain(`${env.base}/account`);
    await c.close();
    expect(env.app.store.inviteValid(invite)).toBe(false);
  });

  test("the itslearning password is not stored, only an encrypted refresh token", async () => {
    await signIn(env.base, { ...ANNA, invite });
    const dump = env.app.store.db
      .query("SELECT data_enc FROM accounts")
      .all()
      .map((r) => JSON.stringify(r))
      .join();
    expect(dump).not.toContain("pw-anna");
    expect(dump).not.toContain("anna");
    expect(dump).not.toContain("rt-");
    const user = env.app.store.findUserByIdentity(env.app.store.identityOf("itslearning", ITSL_URL, "anna"))!;
    const acc = env.app.store.getAccount(user, "itslearning")!;
    expect(JSON.stringify(acc.data)).not.toContain("pw-anna");
    expect(acc.data.refreshToken).toStartWith("rt-");
  });

  test("returning user signs in without invite; second invite stays unused", async () => {
    await signIn(env.base, { ...ANNA, invite });
    env.app.store.createInvite("SECOND-CODE-02", 7);
    const tok = await signIn(env.base, ANNA);
    expect(tok.access_token).toStartWith("sma_");
    expect(env.app.store.listUsers().filter((u) => !u.isOwner)).toHaveLength(1);
    expect(env.app.store.inviteValid("SECOND-CODE-02")).toBe(true);
  });

  test("new user without (valid) invite or consent is rejected with a readable message", async () => {
    let r = await authorize(env.base, newPkce(), ANNA);
    expect(r.html).toContain("Einladungscode");
    expect(r.location).toBeNull();
    r = await authorize(env.base, newPkce(), { ...ANNA, invite: "WRONG-CODE-99" });
    expect(r.html).toContain("ungültig");
    r = await authorize(env.base, newPkce(), { ...ANNA, invite, consent: "" });
    expect(r.html).toContain("Datenschutz");
    expect(env.app.store.inviteValid(invite)).toBe(true);
  });

  test("wrong itslearning password → message, form keeps no secrets", async () => {
    const r = await authorize(env.base, newPkce(), { ...ANNA, invite, itsl_password: "wrong" });
    expect(r.html).toContain("abgelehnt");
    expect(r.html).not.toContain("wrong");
  });

  test("itslearning host outside the allowlist is never contacted", async () => {
    const before = env.itsl.passwordLogins;
    const r = await authorize(env.base, newPkce(), { ...ANNA, invite, itsl_url: "https://evil.example.com" });
    expect(r.html).toContain("nicht unterstützt");
    expect(env.itsl.passwordLogins).toBe(before);
  });

  test("login attempts per school account are limited (protects the account from lockout)", async () => {
    for (let i = 0; i < 5; i++) await authorize(env.base, newPkce(), { ...ANNA, invite, itsl_password: `bad${i}` });
    const before = env.itsl.passwordLogins;
    const r = await authorize(env.base, newPkce(), { ...ANNA, invite });
    expect(r.html).toContain("Zu viele");
    expect(env.itsl.passwordLogins).toBe(before);
  });

  test("Untis via QR link only", async () => {
    const tok = await signIn(env.base, {
      invite,
      consent: "yes",
      untis_qr: "untis://setschool?url=gamma.webuntis.com&school=testschule&user=schueler1&key=ABCDEFGHIJKLMNOP",
    });
    const user = env.app.oauth.verifyAccessToken(tok.access_token)!;
    expect(env.app.store.systemsOf(user)).toEqual([{ system: "untis", status: "ok" }]);
    const bad = await authorize(env.base, newPkce(), {
      invite: "X",
      consent: "yes",
      untis_qr: "untis://setschool?url=evil.example&school=a&user=b&key=ABCDEFGHIJKLMNOP",
    });
    expect(bad.html).toContain("nicht unterstützt");
  });

  test("deny → access_denied redirect", async () => {
    const p = newPkce();
    const start = await fetch(authorizeUrl(env.base, p), { redirect: "manual" });
    const flow = (await start.text()).match(/name="flow" value="([^"]+)"/)![1]!;
    const res = await postForm(env.base, "/authorize", { flow, action: "deny" }, cookiesFrom(start));
    const loc = new URL(res.headers.get("location")!);
    expect(loc.searchParams.get("error")).toBe("access_denied");
    expect(loc.searchParams.get("state")).toBe(p.state);
  });

  test("flow without its browser cookie (login CSRF) or from another origin is refused", async () => {
    const start = await fetch(authorizeUrl(env.base, newPkce()), { redirect: "manual" });
    const flow = (await start.text()).match(/name="flow" value="([^"]+)"/)![1]!;
    const noCookie = await postForm(env.base, "/authorize", { flow, action: "allow", ...ANNA, invite });
    expect(noCookie.status).toBe(400);
    const res = await fetch(`${env.base}/authorize`, {
      method: "POST",
      redirect: "manual",
      headers: { "content-type": "application/x-www-form-urlencoded", origin: "https://evil.example", cookie: cookiesFrom(start) },
      body: new URLSearchParams({ flow, action: "allow", ...ANNA, invite }).toString(),
    });
    expect(res.status).toBe(403);
  });

  test("invalid requests: unknown client, foreign redirect, missing PKCE, wrong resource", async () => {
    const p = newPkce();
    expect((await fetch(authorizeUrl(env.base, p, { client_id: "https://evil.example/cimd" }))).status).toBe(400);
    expect((await fetch(authorizeUrl(env.base, p, { redirect_uri: "https://evil.example/cb" }))).status).toBe(400);
    const noPkce = await fetch(authorizeUrl(env.base, p, { code_challenge_method: "plain" }), { redirect: "manual" });
    expect(new URL(noPkce.headers.get("location")!).searchParams.get("error")).toBe("invalid_request");
    const wrongRes = await fetch(authorizeUrl(env.base, p, { resource: "https://other.example/mcp" }), { redirect: "manual" });
    expect(new URL(wrongRes.headers.get("location")!).searchParams.get("error")).toBe("invalid_target");
  });

  test("CIMD document that does not match its URL is rejected", async () => {
    env.stop();
    const { cimdFetch } = await import("./helpers");
    env = startTestApp({ deps: { cimdFetch: cimdFetch({ client_id: "https://other", redirect_uris: [CLAUDE_CALLBACK] }) } });
    expect((await fetch(authorizeUrl(env.base, newPkce()))).status).toBe(400);
  });
});

describe("token endpoint", () => {
  async function code(p = newPkce()) {
    const r = await authorize(env.base, p, { ...ANNA, invite });
    return { p, code: new URL(r.location!).searchParams.get("code")! };
  }

  test("wrong verifier, wrong redirect_uri, reused code → invalid_grant", async () => {
    let c = await code();
    expect((await (await exchangeCode(env.base, c.code, newPkce().verifier)).json()) as object).toMatchObject({ error: "invalid_grant" });
    // the code is single-use, also after a failed attempt
    expect((await exchangeCode(env.base, c.code, c.p.verifier)).status).toBe(400);

    env.app.store.createInvite("AGAIN-CODE-03", 7);
    c = await code();
    expect((await exchangeCode(env.base, c.code, c.p.verifier, { redirect_uri: "http://localhost:1/callback" })).status).toBe(400);
  });

  test("refresh rotation; reuse of an old refresh token revokes the family", async () => {
    const t1 = await signIn(env.base, { ...ANNA, invite });
    const refresh = (rt: string) =>
      fetch(`${env.base}/token`, {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({ grant_type: "refresh_token", refresh_token: rt, client_id: CLAUDE_CIMD }).toString(),
      });
    const r2 = await refresh(t1.refresh_token);
    expect(r2.status).toBe(200);
    const t2 = (await r2.json()) as { access_token: string; refresh_token: string };
    expect(t2.refresh_token).not.toBe(t1.refresh_token);

    // immediate retry (lost response) is tolerated within the grace period …
    const retry = await refresh(t1.refresh_token);
    expect(retry.status).toBe(200);
    // … later reuse is treated as theft
    env.app.store.db.query("UPDATE oauth_tokens SET used_at = used_at - 60000 WHERE used_at IS NOT NULL").run();
    const reuse = await refresh(t1.refresh_token);
    expect(((await reuse.json()) as { error: string }).error).toBe("invalid_grant");
    // the whole family is revoked now, including the newest tokens
    expect(env.app.oauth.verifyAccessToken(t2.access_token)).toBeUndefined();
    expect((await refresh(t2.refresh_token)).status).toBe(400);
  });

  test("token for another resource is not accepted; revocation works", async () => {
    const t = await signIn(env.base, { ...ANNA, invite });
    expect(env.app.oauth.verifyAccessToken(t.access_token)).toBeDefined();
    env.app.store.db.query("UPDATE oauth_tokens SET resource = 'https://other.example/mcp'").run();
    expect(env.app.oauth.verifyAccessToken(t.access_token)).toBeUndefined();
    env.app.store.db.query(`UPDATE oauth_tokens SET resource = '${env.base}/mcp'`).run();
    await fetch(`${env.base}/revoke`, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ token: t.refresh_token, client_id: CLAUDE_CIMD }).toString(),
    });
    expect(env.app.oauth.verifyAccessToken(t.access_token)).toBeUndefined();
  });

  test("expired access token → 401", async () => {
    const t = await signIn(env.base, { ...ANNA, invite });
    env.app.store.db.query("UPDATE oauth_tokens SET expires_at = 1 WHERE kind = 'access'").run();
    const res = await fetch(`${env.base}/mcp`, { method: "POST", body: "{}", headers: { Authorization: `Bearer ${t.access_token}` } });
    expect(res.status).toBe(401);
  });
});

describe("dynamic client registration (fallback) and Claude Code", () => {
  test("only allowlisted redirect URIs and public clients", async () => {
    const reg = (body: unknown) =>
      fetch(`${env.base}/register`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
    expect((await reg({ redirect_uris: ["https://evil.example/cb"] })).status).toBe(400);
    expect((await reg({ redirect_uris: [CLAUDE_CALLBACK], token_endpoint_auth_method: "client_secret_post" })).status).toBe(400);
    const ok = await reg({ redirect_uris: [CLAUDE_CALLBACK], client_name: "Claude" });
    expect(ok.status).toBe(201);
    const c = (await ok.json()) as { client_id: string };
    expect(c.client_id).toStartWith("dcr_");

    const p = newPkce();
    const r = await authorize(env.base, p, { ...ANNA, invite }, { client_id: c.client_id });
    const tok = await exchangeCode(env.base, new URL(r.location!).searchParams.get("code")!, p.verifier, { client_id: c.client_id });
    expect(tok.status).toBe(200);
  });

  test("Claude Code CIMD with a loopback redirect on any port", async () => {
    const p = newPkce();
    const extra = { client_id: "https://claude.ai/oauth/claude-code-client-metadata", redirect_uri: "http://localhost:53682/callback" };
    const r = await authorize(env.base, p, { ...ANNA, invite }, extra);
    expect(r.start.status).toBe(200);
    const loc = new URL(r.location!);
    expect(loc.host).toBe("localhost:53682");
    const tok = await exchangeCode(env.base, loc.searchParams.get("code")!, p.verifier, extra);
    expect(tok.status).toBe(200);
  });
});

describe("static admin key", () => {
  test("maps to the owner user; works without OAuth", async () => {
    const c = await mcpClient(env.base, ADMIN_KEY);
    const res = await c.callTool({ name: "itslearning_list_courses", arguments: {} });
    expect(JSON.stringify(res.structuredContent)).toContain("NOT_CONNECTED");
    await c.close();
  });
});
