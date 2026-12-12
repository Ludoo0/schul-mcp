import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { ipKey } from "../src/connect";
import { Keys } from "../src/crypto";
import { clientIp } from "../src/http";
import { registerSecret, scrub } from "../src/log";
import { RateLimiter } from "../src/ratelimit";
import { authorize, CLAUDE_CALLBACK, ITSL_URL, newPkce, postForm, signIn, startTestApp, type TestEnv } from "./helpers";

let env: TestEnv;
const ANNA = { itsl_url: ITSL_URL, itsl_user: "anna", itsl_password: "pw-anna", consent: "yes" };

beforeEach(() => {
  env = startTestApp();
});
afterEach(() => env.stop());

describe("no school logins without permission", () => {
  test("unknown school account without valid invite: itslearning is never contacted", async () => {
    let r = await authorize(env.base, newPkce(), ANNA);
    expect(r.html).toContain("Einladungscode");
    r = await authorize(env.base, newPkce(), { ...ANNA, invite: "NOPE-NOPE-NOPE" });
    expect(r.html).toContain("ungültig");
    r = await authorize(env.base, newPkce(), { ...ANNA, itsl_password: "guess" });
    expect(env.itsl.passwordLogins).toBe(0);
  });

  test("account page login for an unknown school account does not contact itslearning", async () => {
    const res = await postForm(env.base, "/account/login", ANNA);
    expect(await res.text()).toContain("noch kein Konto");
    expect(env.itsl.passwordLogins).toBe(0);
  });

  test("known school account signs in without invite (one upstream login)", async () => {
    env.app.store.createInvite("FIRST-CODE-0001", 7);
    await signIn(env.base, { ...ANNA, invite: "FIRST-CODE-0001" });
    const before = env.itsl.passwordLogins;
    await signIn(env.base, ANNA);
    expect(env.itsl.passwordLogins).toBe(before + 1);
  });
});

test("user name spelling variants map to one identity", async () => {
  const { itslIdentity } = await import("../src/connect");
  expect(itslIdentity(env.app.store, ITSL_URL, " Anna ")).toBe(itslIdentity(env.app.store, ITSL_URL, "anna"));
});

test("pages keep the Origin header of own form posts (referrer policy same-origin)", async () => {
  const res = await fetch(`${env.base}/`);
  expect(res.headers.get("referrer-policy")).toBe("same-origin");
});

describe("rate limiter", () => {
  test("each key keeps its own window, also when pruning", () => {
    let now = 0;
    const rl = new RateLimiter(() => now, 10);
    for (let i = 0; i < 5; i++) expect(rl.hit("acct|x", 5, 15 * 60_000)).toBe(true);
    now = 2 * 60_000;
    for (let i = 0; i < 50; i++) rl.hit(`token|${i}`, 60, 60_000); // short-window keys force pruning
    expect(rl.hit("acct|x", 5, 15 * 60_000)).toBe(false); // still limited
  });

  test("IPv6 clients are grouped by /64, IPv4-mapped addresses as IPv4", () => {
    expect(ipKey("2001:db8:1:2:aaaa::1")).toBe(ipKey("2001:db8:1:2:ffff:1:2:3"));
    expect(ipKey("2001:db8:1:2::1")).not.toBe(ipKey("2001:db8:1:3::1"));
    expect(ipKey("::ffff:203.0.113.9")).toBe("203.0.113.9");
    expect(ipKey("203.0.113.9")).toBe("203.0.113.9");
  });

  test("X-Forwarded-For: only the trusted hop counts", () => {
    const req = new Request("http://x/", { headers: { "x-forwarded-for": "1.1.1.1, 2.2.2.2, 3.3.3.3" } });
    expect(clientIp(req, "9.9.9.9", false)).toBe("9.9.9.9");
    expect(clientIp(req, "9.9.9.9", true)).toBe("3.3.3.3");
    expect(clientIp(req, "9.9.9.9", true, 2)).toBe("2.2.2.2");
  });
});

describe("OAuth clients", () => {
  test("DCR: at most 10 redirect URIs; clients with live tokens survive pruning", async () => {
    const reg = (body: unknown) =>
      fetch(`${env.base}/register`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
    expect((await reg({ redirect_uris: Array(11).fill(CLAUDE_CALLBACK) })).status).toBe(400);

    env.app.store.createInvite("DCR-CODE-0001", 7);
    const c = (await (await reg({ redirect_uris: [CLAUDE_CALLBACK] })).json()) as { client_id: string };
    const p = newPkce();
    const r = await authorize(env.base, p, { ...ANNA, invite: "DCR-CODE-0001" }, { client_id: c.client_id });
    const { exchangeCode } = await import("./helpers");
    expect(
      (await exchangeCode(env.base, new URL(r.location!).searchParams.get("code")!, p.verifier, { client_id: c.client_id })).status,
    ).toBe(200);
    env.app.store.db.query("UPDATE oauth_clients SET last_used_at = 0").run();
    for (let i = 0; i < 5; i++) await reg({ redirect_uris: [CLAUDE_CALLBACK] });
    env.app.store.pruneDcrClients(2);
    expect(env.app.store.getClient(c.client_id)).toBeDefined();
  });
});

describe("crypto and logs", () => {
  test("ciphertexts with a short auth tag or tampered data are rejected", () => {
    const k = new Keys("k".repeat(40));
    const sealed = k.encrypt("secret", "aad");
    expect(k.decrypt(sealed, "aad")).toBe("secret");
    expect(() => k.decrypt(sealed, "other")).toThrow();
    const [v, n, b] = sealed.split(".");
    const short = Buffer.from(b!, "base64url").subarray(0, 10).toString("base64url");
    expect(() => k.decrypt(`${v}.${n}.${short}`, "aad")).toThrow();
  });

  test("permanent secrets stay scrubbed even after many rotating tokens", () => {
    const key = "permanent-admin-key-0123456789abcdef";
    registerSecret(key, true);
    for (let i = 0; i < 6000; i++) registerSecret(`rotating-token-${i}`);
    expect(scrub(`x ${key} y`)).not.toContain(key);
  });
});
