/**
 * HTML pages: authorization (connect school accounts and grant claude.ai access), account management,
 * start page and privacy notice. Forms are protected by an Origin check plus a per-flow cookie
 * (authorization) or a per-session CSRF token (account page).
 */

import type { App } from "../app";
import { ConnectError, type ConnectInput } from "../connect";
import { randomToken, safeEqual } from "../crypto";
import { log, logId } from "../log";
import type { Flow } from "../oauth/server";
import type { System } from "../store";
import { accountFields, esc, hidden, messageBox, page } from "./html";
import { PRIVACY_POINTS, UNDER_16 } from "./texts";

const SESSION_TTL_MS = 15 * 60_000;

type Session = { userId: string; csrf: string; expiresAt: number };

export function cookie(req: Request, name: string): string | undefined {
  for (const part of (req.headers.get("cookie") ?? "").split(";")) {
    const [k, ...v] = part.trim().split("=");
    if (k === name) return v.join("=");
  }
  return undefined;
}

function setCookie(app: App, name: string, value: string, opts: { path: string; maxAgeS: number; sameSite: "Lax" | "Strict" }) {
  const secure = app.cfg.publicUrl.startsWith("https://") ? "; Secure" : "";
  return `${name}=${value}; Path=${opts.path}; Max-Age=${opts.maxAgeS}; HttpOnly; SameSite=${opts.sameSite}${secure}`;
}

/** Same-origin check for form posts (browsers send Origin on POST). */
export function originOk(app: App, req: Request): boolean {
  const o = req.headers.get("origin");
  return !o || o === app.cfg.publicUrl;
}

function str(form: FormData, key: string): string | undefined {
  const v = form.get(key);
  return typeof v === "string" && v.trim() ? v.trim().slice(0, 2000) : undefined;
}

function connectInput(form: FormData): ConnectInput {
  return {
    itslUrl: str(form, "itsl_url"),
    itslUser: str(form, "itsl_user"),
    itslPassword:
      typeof form.get("itsl_password") === "string" ? (form.get("itsl_password") as string).slice(0, 500) || undefined : undefined,
    untisQr: str(form, "untis_qr"),
    invite: str(form, "invite"),
    consent: form.get("consent") === "yes",
  };
}

function privacyList() {
  return `<ul>${PRIVACY_POINTS.map((p) => `<li>${esc(p)}</li>`).join("")}</ul>`;
}

function consentBox(checked = false) {
  return `<div class="card">
  <h2>Datenschutz</h2>${privacyList()}
  <p class="hint">${esc(UNDER_16)}</p>
  <label class="check"><input type="checkbox" name="consent" value="yes"${checked ? " checked" : ""}> Ich habe das gelesen und bin einverstanden.</label>
</div>`;
}

// ---------- authorization (OAuth) ----------

function flowCookieName(flow: Flow) {
  return `smf_${flow.id}`;
}

export function authorizePage(app: App, flow: Flow, opts: { error?: string; values?: ConnectInput; setCookie?: boolean } = {}): Response {
  const v = opts.values ?? {};
  const body = `
${opts.error ? messageBox("error", opts.error) : ""}
<div class="card">
  <p><span class="client">${esc(flow.clientHost)}</span> möchte <b>lesend</b> auf deine Schuldaten zugreifen (Stundenplan, Hausaufgaben, Aufgaben, Nachrichten). Ändern oder abschicken kann der Zugang nichts.</p>
  ${flow.loopback ? `<p class="hint">Achtung: Die Anfrage kommt von einem Programm auf einem Computer (${esc(new URL(flow.redirectUri).host)}), z. B. Claude Code. Erlaube das nur, wenn du die Verbindung gerade selbst gestartet hast.</p>` : ""}
</div>
<form method="post" action="/authorize">
  ${hidden("flow", flow.id)}
  <div class="card">
    <h2>Einladungscode</h2>
    <p class="hint">Nur beim ersten Mal nötig. Den Code bekommst du von der Person, die diesen Dienst betreibt.</p>
    <label for="invite">Code</label>
    <input id="invite" name="invite" type="text" autocomplete="off" autocapitalize="characters" placeholder="ABCD-EFGH-JKLM" value="${esc(v.invite)}">
  </div>
  <h2>Schulkonten verbinden</h2>
  <p class="hint">Mit diesen Angaben meldest du dich auch an, wenn du schon ein Konto hast.</p>
  ${accountFields({ itslUrl: v.itslUrl, itslUser: v.itslUser }, { required: true })}
  ${consentBox(v.consent)}
  <button type="submit" name="action" value="allow">Verbinden und Zugriff erlauben</button>
  <button type="submit" name="action" value="deny" class="secondary">Abbrechen</button>
</form>`;
  const headers: Record<string, string> = {};
  if (opts.setCookie) {
    headers["set-cookie"] = setCookie(app, flowCookieName(flow), flow.bind, { path: "/authorize", maxAgeS: 900, sameSite: "Lax" });
  }
  return page("Schule mit Claude verbinden", body, { formTargets: [new URL(flow.redirectUri).origin], headers });
}

export async function authorizePost(app: App, req: Request, ip: string): Promise<Response> {
  if (!originOk(app, req)) return page("Fehler", messageBox("error", "Ungültige Anfrage."), { status: 403 });
  const form = await req.formData();
  const flowId = str(form, "flow") ?? "";
  const flow = app.oauth.getFlow(flowId, cookie(req, `smf_${flowId}`));
  if (!flow) {
    return page(
      "Sitzung abgelaufen",
      messageBox(
        "error",
        "Diese Anmeldung ist abgelaufen oder wurde in einem anderen Browser gestartet. Starte die Verbindung in claude.ai bitte neu.",
      ),
      { status: 400 },
    );
  }
  const clear = setCookie(app, flowCookieName(flow), "", { path: "/authorize", maxAgeS: 0, sameSite: "Lax" });
  if (form.get("action") === "deny") return redirect(app.oauth.deny(flow), clear);

  const input = connectInput(form);
  try {
    const verified = await app.connector.verify(input, ip, { kind: "authorize" });
    const userId = app.connector.resolveUser(verified, input, { allowCreate: true });
    app.connector.save(userId, verified);
    return redirect(app.oauth.approve(flow, userId), clear);
  } catch (e) {
    if (!(e instanceof ConnectError)) {
      log.error("authorize: unexpected error", { error: e instanceof Error ? e.message : String(e) });
    }
    const msg = e instanceof ConnectError ? e.message : "Etwas ist schiefgelaufen. Bitte versuche es noch einmal.";
    return authorizePage(app, flow, { error: msg, values: { ...input, itslPassword: undefined, untisQr: undefined } });
  }
}

function redirect(location: string, cookieHeader?: string): Response {
  const headers: Record<string, string> = { location, "cache-control": "no-store", "referrer-policy": "no-referrer" };
  if (cookieHeader) headers["set-cookie"] = cookieHeader;
  return new Response(null, { status: 302, headers });
}

// ---------- account page ----------

export class Sessions {
  private map = new Map<string, Session>();
  constructor(private now: () => number = Date.now) {}

  create(userId: string): string {
    const id = randomToken("s_", 24);
    this.map.set(id, { userId, csrf: randomToken("", 24), expiresAt: this.now() + SESSION_TTL_MS });
    if (this.map.size > 5_000) for (const [k, s] of this.map) if (s.expiresAt < this.now()) this.map.delete(k);
    return id;
  }

  get(id: string | undefined): Session | undefined {
    const s = id ? this.map.get(id) : undefined;
    if (!s || s.expiresAt < this.now()) return undefined;
    return s;
  }

  delete(id: string | undefined) {
    if (id) this.map.delete(id);
  }

  deleteUser(userId: string) {
    for (const [k, s] of this.map) if (s.userId === userId) this.map.delete(k);
  }
}

const SYSTEM_NAMES: Record<System, string> = { untis: "Untis", itslearning: "itslearning" };

function loginPage(_app: App, opts: { error?: string; values?: ConnectInput } = {}): Response {
  const v = opts.values ?? {};
  return page(
    "Konto verwalten",
    `${opts.error ? messageBox("error", opts.error) : ""}
<p>Melde dich mit einem deiner verbundenen Schulkonten an. Dabei wird die Verbindung auch erneuert (z. B. nach einem Passwortwechsel).</p>
<form method="post" action="/account/login">
  ${accountFields({ itslUrl: v.itslUrl, itslUser: v.itslUser }, { required: true })}
  ${consentBox(v.consent)}
  <button type="submit">Anmelden</button>
</form>`,
  );
}

function dashboard(app: App, session: Session, notice?: { kind: "error" | "ok"; text: string }, values: ConnectInput = {}): Response {
  const systems = app.store.systemsOf(session.userId);
  const rows = systems
    .map(
      (s) => `<li>${esc(SYSTEM_NAMES[s.system])} <span class="status">${s.status === "ok" ? "verbunden" : "neu verbinden nötig"}</span>
      ${
        systems.length > 1
          ? `<form method="post" action="/account/disconnect">${hidden("csrf", session.csrf)}${hidden("system", s.system)}<button type="submit" class="secondary">Trennen</button></form>`
          : ""
      }</li>`,
    )
    .join("");
  return page(
    "Dein Konto",
    `${notice ? messageBox(notice.kind, notice.text) : ""}
<div class="card"><h2>Verbundene Systeme</h2><ul>${rows || "<li>keine</li>"}</ul></div>
<h2>Verbinden oder erneuern</h2>
<form method="post" action="/account/connect">
  ${hidden("csrf", session.csrf)}
  ${accountFields({ itslUrl: values.itslUrl, itslUser: values.itslUser })}
  <button type="submit">Speichern</button>
</form>
<div class="card"><h2>Konto löschen</h2>
  <p>Löscht alle gespeicherten Zugänge, Zwischenspeicher und Anmeldungen. Entferne danach auch den Connector in claude.ai.</p>
  <form method="post" action="/account/delete">${hidden("csrf", session.csrf)}
    <label class="check"><input type="checkbox" name="confirm" value="yes"> Ja, mein Konto endgültig löschen.</label>
    <button type="submit" class="danger">Konto löschen</button>
  </form>
</div>
<form method="post" action="/account/logout">${hidden("csrf", session.csrf)}<button type="submit" class="secondary">Abmelden</button></form>`,
  );
}

export async function accountRoute(app: App, req: Request, path: string, ip: string): Promise<Response> {
  const sid = cookie(req, "sms");
  const session = app.sessions.get(sid);

  if (req.method === "GET" && path === "/account") return session ? dashboard(app, session) : loginPage(app);
  if (req.method !== "POST") return new Response("Method not allowed", { status: 405 });
  if (!originOk(app, req)) return page("Fehler", messageBox("error", "Ungültige Anfrage."), { status: 403 });
  const form = await req.formData();

  if (path === "/account/login") {
    const input = connectInput(form);
    try {
      const verified = await app.connector.verify(input, ip, { kind: "login" });
      const userId = app.connector.resolveUser(verified, input, { allowCreate: false });
      app.connector.save(userId, verified); // logging in also renews the stored connection
      const id = app.sessions.create(userId);
      return new Response(null, {
        status: 303,
        headers: {
          location: "/account",
          "set-cookie": setCookie(app, "sms", id, { path: "/account", maxAgeS: SESSION_TTL_MS / 1000, sameSite: "Strict" }),
          "cache-control": "no-store",
        },
      });
    } catch (e) {
      const msg = e instanceof ConnectError ? e.message : "Etwas ist schiefgelaufen. Bitte versuche es noch einmal.";
      return loginPage(app, { error: msg, values: { ...input, itslPassword: undefined, untisQr: undefined } });
    }
  }

  // All other actions need a session and its CSRF token
  if (!session) return loginPage(app, { error: "Bitte melde dich zuerst an." });
  const csrf = str(form, "csrf") ?? "";
  if (!safeEqual(csrf, session.csrf)) return page("Fehler", messageBox("error", "Ungültige Anfrage."), { status: 403 });

  if (path === "/account/logout") {
    app.sessions.delete(sid);
    return new Response(null, {
      status: 303,
      headers: { location: "/", "set-cookie": setCookie(app, "sms", "", { path: "/account", maxAgeS: 0, sameSite: "Strict" }) },
    });
  }

  if (path === "/account/connect") {
    const input = connectInput(form);
    try {
      const verified = await app.connector.verify(input, ip, { kind: "attach", userId: session.userId });
      for (const x of [verified.itsl, verified.untis]) {
        const owner = x && app.store.findUserByIdentity(x.identity);
        if (owner && owner !== session.userId)
          throw new ConnectError("Dieses Schulkonto ist schon mit einem anderen Konto hier verbunden.");
      }
      app.connector.save(session.userId, verified);
      return dashboard(app, session, { kind: "ok", text: "Gespeichert. Die Verbindung ist aktiv." });
    } catch (e) {
      const msg = e instanceof ConnectError ? e.message : "Etwas ist schiefgelaufen. Bitte versuche es noch einmal.";
      return dashboard(app, session, { kind: "error", text: msg }, { ...input, itslPassword: undefined, untisQr: undefined });
    }
  }

  if (path === "/account/disconnect") {
    const system = str(form, "system");
    if (system !== "untis" && system !== "itslearning") return dashboard(app, session);
    if (app.store.systemsOf(session.userId).length <= 1) {
      return dashboard(app, session, {
        kind: "error",
        text: "Das letzte verbundene System kann nicht getrennt werden. Lösche stattdessen das Konto.",
      });
    }
    app.store.deleteAccount(session.userId, system);
    app.pool.invalidate(session.userId);
    log.info("Account disconnected", { user: logId(session.userId), system });
    return dashboard(app, session, { kind: "ok", text: `${SYSTEM_NAMES[system]} wurde getrennt.` });
  }

  if (path === "/account/delete") {
    if (form.get("confirm") !== "yes")
      return dashboard(app, session, { kind: "error", text: "Bitte bestätige das Löschen mit dem Häkchen." });
    app.deleteUser(session.userId);
    return page(
      "Konto gelöscht",
      messageBox("ok", "Dein Konto und alle gespeicherten Daten wurden gelöscht. Entferne jetzt noch den Connector in claude.ai."),
      {
        headers: { "set-cookie": setCookie(app, "sms", "", { path: "/account", maxAgeS: 0, sameSite: "Strict" }) },
      },
    );
  }

  return new Response("Not Found", { status: 404 });
}

// ---------- static pages ----------

export function startPage(app: App): Response {
  return page(
    "Schule für Claude",
    `<p>Dieser Dienst verbindet <b>Untis</b> und <b>itslearning</b> mit <b>Claude</b> (claude.ai im Browser, Desktop- und Handy-App). Nur lesend, Namen anderer Personen werden geschwärzt. Nutzung nur mit Einladung.</p>
<div class="card"><h2>So fügst du ihn hinzu</h2><ol>
<li>claude.ai → <b>Customize</b> → <b>Connectors</b> → <b>Add custom connector</b></li>
<li>Name <code>Schule</code>, URL <code>${esc(app.cfg.publicUrl)}/mcp</code></li>
<li><b>Connect</b> → Einladungscode, Untis und/oder itslearning eingeben → Zugriff erlauben</li>
<li>Im Chat den Connector einschalten und fragen: „Was steht morgen an?“</li>
</ol></div>`,
  );
}

export function privacyPage(app: App): Response {
  return page(
    "Datenschutz",
    `<p>Kurz und ehrlich, was dieser Dienst mit deinen Daten macht. Das ist keine geprüfte Rechtsberatung, sondern eine Beschreibung des Betriebs.</p>
<div class="card">${privacyList()}</div>
<div class="card"><h2>Zweck</h2><p>Deine eigenen Schuldaten (Stundenplan, Vertretungen, Hausaufgaben, Aufgaben, Nachrichten, Dateien) in Claude abfragbar machen, nur für dich.</p></div>
<div class="card"><h2>Speicherdauer</h2><p>Bis du dein Konto löschst oder die Verbindung trennst. Zwischengespeicherte Dateien werden automatisch erneuert. Anmeldungen (Tokens) laufen ab, wenn sie lange nicht benutzt werden.</p></div>
<div class="card"><h2>Kinder und Jugendliche</h2><p>${esc(UNDER_16)}</p></div>
${app.cfg.operatorContact ? `<div class="card"><h2>Betreiber und Kontakt</h2><p>${esc(app.cfg.operatorContact)}</p></div>` : ""}`,
  );
}
