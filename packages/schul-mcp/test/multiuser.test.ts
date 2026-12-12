import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { runAdmin } from "../src/admin";
import { scrub } from "../src/log";
import { ADMIN_KEY, cookiesFrom, ITSL_URL, ITSL_URL_B, mcpClient, postForm, signIn, startTestApp, type TestEnv, UNTIS_QR } from "./helpers";

let env: TestEnv;
const ANNA = { itsl_url: ITSL_URL, itsl_user: "anna", itsl_password: "pw-anna", consent: "yes" };
const BEN = { itsl_url: ITSL_URL_B, itsl_user: "ben", itsl_password: "pw-ben", consent: "yes" };

beforeEach(() => {
  env = startTestApp();
  env.app.store.createInvite("INVITE-AAAA-0001", 7);
  env.app.store.createInvite("INVITE-BBBB-0002", 7);
});
afterEach(() => env.stop());

async function twoUsers() {
  const a = await signIn(env.base, { ...ANNA, invite: "INVITE-AAAA-0001" });
  const b = await signIn(env.base, { ...BEN, invite: "INVITE-BBBB-0002" });
  return { a, b, ua: env.app.oauth.verifyAccessToken(a.access_token)!, ub: env.app.oauth.verifyAccessToken(b.access_token)! };
}

describe("isolation between users", () => {
  test("each user only sees their own school data, in parallel", async () => {
    const { a, b } = await twoUsers();
    const [ca, cb] = await Promise.all([mcpClient(env.base, a.access_token), mcpClient(env.base, b.access_token)]);
    const [ra, rb] = await Promise.all([
      ca.callTool({ name: "itslearning_list_courses", arguments: {} }),
      cb.callTool({ name: "itslearning_list_courses", arguments: {} }),
    ]);
    expect(JSON.stringify(ra.structuredContent)).toContain('"courseId":1010');
    expect(JSON.stringify(ra.structuredContent)).not.toContain("2020");
    expect(JSON.stringify(rb.structuredContent)).toContain('"courseId":2020');
    expect(JSON.stringify(rb.structuredContent)).not.toContain("1010");
    await Promise.all([ca.close(), cb.close()]);
  });

  test("separate pseudonym secrets, data directories and contexts", async () => {
    const { ua, ub } = await twoUsers();
    expect(env.app.keys.redactionSecret(ua, "itslearning")).not.toBe(env.app.keys.redactionSecret(ub, "itslearning"));
    expect(env.app.keys.redactionSecret(ua, "untis")).not.toBe(env.app.keys.redactionSecret(ua, "itslearning"));
    const ca = env.app.pool.get(ua);
    const cb = env.app.pool.get(ub);
    expect(ca.itslearning).not.toBe(cb.itslearning);
    expect(ca.itslearning.files).not.toBe(cb.itslearning.files);
  });

  test("a file reference of another user is resolved with the caller's own login only", async () => {
    const { b } = await twoUsers();
    const cb = await mcpClient(env.base, b.access_token);
    // e_<id> of an element that only exists for Anna – Ben's login cannot read it
    const res = await cb.callTool({ name: "itslearning_download_file", arguments: { fileRef: "e_101" } });
    expect(res.isError).toBe(true);
    await cb.close();
  });
});

describe("itslearning refresh tokens", () => {
  test("rotated tokens are persisted encrypted; no password login after sign-up", async () => {
    const { a, ua } = await twoUsers();
    const before = env.app.store.getAccount(ua, "itslearning")!.data.refreshToken;
    const logins = env.itsl.passwordLogins;
    const c = await mcpClient(env.base, a.access_token);
    await c.callTool({ name: "itslearning_list_courses", arguments: {} });
    await c.close();
    const after = env.app.store.getAccount(ua, "itslearning")!.data.refreshToken;
    expect(after).not.toBe(before);
    expect(env.itsl.refresh.has(after)).toBe(true);
    expect(env.itsl.passwordLogins).toBe(logins);
  });

  test("a rebuilt context (after eviction) continues with the newest token", async () => {
    const { a, ua } = await twoUsers();
    let c = await mcpClient(env.base, a.access_token);
    await c.callTool({ name: "itslearning_list_courses", arguments: {} });
    await c.close();
    env.app.pool.invalidate(ua);
    c = await mcpClient(env.base, a.access_token);
    const r = await c.callTool({ name: "itslearning_list_courses", arguments: {} });
    expect(r.isError).toBeFalsy();
    await c.close();
  });

  test("invalid refresh token → RELINK_REQUIRED, account marked, then reconnect fixes it", async () => {
    const { a, ua } = await twoUsers();
    env.itsl.revokeAll();
    env.app.pool.invalidate(ua);
    let c = await mcpClient(env.base, a.access_token);
    let r = await c.callTool({ name: "itslearning_list_courses", arguments: {} });
    expect(JSON.stringify(r.structuredContent)).toContain("RELINK_REQUIRED");
    expect(env.app.store.systemsOf(ua)).toEqual([{ system: "itslearning", status: "needs_relink" }]);
    await c.close();

    // reconnect via the account page (login renews the connection)
    const login = await postForm(env.base, "/account/login", ANNA);
    expect(login.status).toBe(303);
    expect(env.app.store.systemsOf(ua)).toEqual([{ system: "itslearning", status: "ok" }]);
    c = await mcpClient(env.base, a.access_token);
    r = await c.callTool({ name: "itslearning_list_courses", arguments: {} });
    expect(r.isError).toBeFalsy();
    await c.close();
  });
});

describe("account page", () => {
  async function login(fields = ANNA) {
    const res = await postForm(env.base, "/account/login", fields);
    const cookie = cookiesFrom(res);
    const page = await (await fetch(`${env.base}/account`, { headers: { cookie } })).text();
    const csrf = page.match(/name="csrf" value="([^"]+)"/)?.[1] ?? "";
    return { res, cookie, page, csrf };
  }

  test("unknown school account cannot create an account here (invite only via claude.ai)", async () => {
    const r = await postForm(env.base, "/account/login", ANNA);
    expect(r.status).toBe(200);
    expect(await r.text()).toContain("noch kein Konto");
  });

  test("connect Untis, disconnect, the last system cannot be disconnected, CSRF is required", async () => {
    await twoUsers();
    const { cookie, csrf, page } = await login();
    expect(page).toContain("itslearning");
    const noCsrf = await postForm(env.base, "/account/connect", { untis_qr: UNTIS_QR }, cookie);
    expect(noCsrf.status).toBe(403);
    const add = await postForm(env.base, "/account/connect", { csrf, untis_qr: UNTIS_QR }, cookie);
    expect(await add.text()).toContain("Gespeichert");
    const ua = env.app.store.findUserByIdentity(env.app.store.identityOf("itslearning", ITSL_URL, "anna"))!;
    expect(env.app.store.systemsOf(ua).map((s) => s.system)).toEqual(["itslearning", "untis"]);

    await postForm(env.base, "/account/disconnect", { csrf, system: "untis" }, cookie);
    expect(env.app.store.systemsOf(ua).map((s) => s.system)).toEqual(["itslearning"]);
    const last = await postForm(env.base, "/account/disconnect", { csrf, system: "itslearning" }, cookie);
    expect(await last.text()).toContain("nicht getrennt");
  });

  test("a school account of another user cannot be attached", async () => {
    await twoUsers();
    const { cookie, csrf } = await login();
    const r = await postForm(
      env.base,
      "/account/connect",
      { csrf, itsl_url: ITSL_URL_B, itsl_user: "ben", itsl_password: "pw-ben" },
      cookie,
    );
    expect(await r.text()).toContain("anderen Konto");
  });

  test("delete removes user, accounts, tokens, sessions and the data directory", async () => {
    const { a, ua } = await twoUsers();
    const dir = join(env.app.cfg.dataDir, "users", ua);
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "x"), "cache");
    const { cookie, csrf } = await login();
    const del = await postForm(env.base, "/account/delete", { csrf, confirm: "yes" }, cookie);
    expect(await del.text()).toContain("gelöscht");
    expect(env.app.store.getUser(ua)).toBeUndefined();
    expect(env.app.oauth.verifyAccessToken(a.access_token)).toBeUndefined();
    expect(existsSync(dir)).toBe(false);
    expect((await fetch(`${env.base}/account`, { headers: { cookie } })).status).toBe(200); // back to login form
    expect(await (await fetch(`${env.base}/account`, { headers: { cookie } })).text()).toContain("Anmelden");
  });

  test("pages send a strict CSP and no-store", async () => {
    const r = await fetch(`${env.base}/account`);
    expect(r.headers.get("content-security-policy")).toContain("default-src 'none'");
    expect(r.headers.get("content-security-policy")).toContain("frame-ancestors 'none'");
    expect(r.headers.get("cache-control")).toBe("no-store");
    expect((await fetch(`${env.base}/datenschutz`)).status).toBe(200);
    expect(await (await fetch(`${env.base}/`)).text()).toContain(`${env.base}/mcp`);
  });
});

describe("owner and admin", () => {
  test("owner accounts from the environment; static key reaches them", async () => {
    env.stop();
    env = startTestApp({ env: { ITSL_BASE_URL: ITSL_URL, ITSL_USERNAME: "anna", ITSL_PASSWORD: "pw-anna", UNTIS_QR_URL: UNTIS_QR } });
    const owner = env.app.ownerId;
    expect(env.app.store.systemsOf(owner).map((s) => s.system)).toEqual(["itslearning", "untis"]);
    const c = await mcpClient(env.base, ADMIN_KEY);
    const r = await c.callTool({ name: "itslearning_list_courses", arguments: {} });
    expect(JSON.stringify(r.structuredContent)).toContain('"courseId":1010');
    await c.close();
    // the owner's itslearning login is the same school account → OAuth sign-in lands on the owner
    const t = await signIn(env.base, ANNA);
    expect(env.app.oauth.verifyAccessToken(t.access_token)).toBe(owner);
  });

  test("admin: invites, user list, delete", async () => {
    const out: string[] = [];
    expect(runAdmin(["invite", "create", "--days", "3", "--note", "Test"], env.app.store, env.app.cfg.dataDir, (s) => out.push(s))).toBe(0);
    const code = out[0]!.match(/[A-Z0-9]{4}-[A-Z0-9]{4}-[A-Z0-9]{4}/)![0];
    expect(env.app.store.inviteValid(code)).toBe(true);
    expect(env.app.store.inviteValid(code.toLowerCase().replace(/-/g, " "))).toBe(true);
    const t = await signIn(env.base, { ...ANNA, invite: code });
    const uid = env.app.oauth.verifyAccessToken(t.access_token)!;
    out.length = 0;
    runAdmin(["user", "list"], env.app.store, env.app.cfg.dataDir, (s) => out.push(s));
    expect(out.join("\n")).toContain(uid);
    expect(out.join("\n")).not.toContain("anna");
    expect(runAdmin(["user", "delete", uid], env.app.store, env.app.cfg.dataDir, () => {})).toBe(0);
    expect(env.app.oauth.verifyAccessToken(t.access_token)).toBeUndefined();
    expect(runAdmin(["user", "delete", "../../etc"], env.app.store, env.app.cfg.dataDir, () => {})).toBe(1);
  });

  test("invites expire and are single-use", () => {
    env.app.store.createInvite("SHORT-LIVE-0003", 1);
    env.app.store.db.query("UPDATE invites SET expires_at = 1").run();
    expect(env.app.store.inviteValid("SHORT-LIVE-0003")).toBe(false);
    env.app.store.createInvite("ONCE-ONLY-0004", 1);
    const u = env.app.store.createUser();
    expect(env.app.store.consumeInvite("ONCE-ONLY-0004", u.id)).toBe(true);
    expect(env.app.store.consumeInvite("ONCE-ONLY-0004", u.id)).toBe(false);
  });
});

describe("secrets never reach the logs", () => {
  test("master key, admin key and itslearning tokens are scrubbed", async () => {
    const { ua } = await twoUsers();
    const rt = env.app.store.getAccount(ua, "itslearning")!.data.refreshToken;
    const line = scrub(`x ${env.app.cfg.masterKey} ${ADMIN_KEY} ${rt}`);
    expect(line).not.toContain(env.app.cfg.masterKey);
    expect(line).not.toContain(ADMIN_KEY);
    expect(line).not.toContain(rt);
  });
});
