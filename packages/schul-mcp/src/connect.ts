/**
 * Connecting school accounts (onboarding and account page): validates the input, logs in once at
 * itslearning/WebUntis, finds the user these school accounts belong to (or creates one with an invite)
 * and stores the encrypted credentials. Messages are German and safe to show (no raw upstream texts).
 */
import * as itsl from "itslearning-mcp";
import * as untis from "untis-mcp";
import { type Config, hostAllowed } from "./config";
import { log, logId } from "./log";
import type { AccountPool } from "./pool";
import type { RateLimiter } from "./ratelimit";
import type { ItslAccountData, Store, UntisAccountData } from "./store";
import { CONSENT_VERSION } from "./web/texts";

export type ConnectInput = {
  itslUrl?: string;
  itslUser?: string;
  itslPassword?: string;
  untisQr?: string;
  invite?: string;
  consent?: boolean;
};

export type ConnectDeps = {
  connectItsl?: typeof itsl.connectWithPassword;
  verifyUntis?: typeof untis.verifyQr;
};

export type Purpose = { kind: "authorize" } | { kind: "login" } | { kind: "attach"; userId: string };

/** Rate-limit key of a client address: IPv4 as is, IPv6 grouped by /64 (one subnet = one client). */
export function ipKey(ip: string): string {
  const v4 = ip.match(/^(?:::ffff:)?(\d{1,3}(?:\.\d{1,3}){3})$/i);
  if (v4) return v4[1]!;
  if (!ip.includes(":")) return ip;
  const [head = "", tail = ""] = ip.split("::");
  const h = head ? head.split(":") : [];
  const tl = tail ? tail.split(":") : [];
  const full = ip.includes("::") ? [...h, ...Array(Math.max(0, 8 - h.length - tl.length)).fill("0"), ...tl] : h;
  return `${full
    .slice(0, 4)
    .map((x) => x.toLowerCase().replace(/^0+(?=.)/, ""))
    .join(":")}::/64`;
}

export class ConnectError extends Error {
  constructor(
    message: string,
    /** Asks the form to show the invite/consent fields. */
    public needs?: "invite" | "consent",
  ) {
    super(message);
    this.name = "ConnectError";
  }
}

type Verified = {
  itsl?: { identity: string; data: ItslAccountData };
  untis?: { identity: string; data: UntisAccountData };
};

/**
 * Identities are computed before any upstream login (so unknown accounts are never tried without an invite).
 * School, host and user name are compared case-insensitively: spelling variants of one login map to one identity.
 */
export function untisIdentity(store: Store, a: { baseUrl: string; school: string; username: string }) {
  return store.identityOf("untis", `${a.baseUrl.toLowerCase()}|${a.school.toLowerCase()}`, a.username.trim().toLowerCase());
}

export function itslIdentity(store: Store, baseUrl: string, username: string) {
  return store.identityOf("itslearning", baseUrl.toLowerCase(), username.trim().toLowerCase());
}

const RATE_WINDOW_MS = 15 * 60_000;

export class Connector {
  constructor(
    private cfg: Config,
    private store: Store,
    private pool: AccountPool,
    private limiter: RateLimiter,
    private deps: ConnectDeps = {},
  ) {}

  /**
   * Validates the input and logs in once at each given system (nothing is stored yet).
   * Before anything is sent to itslearning/WebUntis, the school accounts must be allowed for the purpose:
   * - "authorize": known accounts, or a valid invite for new ones (no password tests without invite)
   * - "login": at least one account must already belong to a user here
   * - "attach": no account may belong to another user
   */
  async verify(input: ConnectInput, ip: string, purpose: Purpose = { kind: "authorize" }): Promise<Verified> {
    const wantsItsl = !!(input.itslUrl || input.itslUser || input.itslPassword);
    const wantsUntis = !!input.untisQr;
    if (!wantsItsl && !wantsUntis) throw new ConnectError("Bitte verbinde itslearning und/oder Untis.");

    // 1. Validate locally (no network)
    let itslReq: { baseUrl: string; username: string; password: string; identity: string } | undefined;
    if (wantsItsl) {
      if (!input.itslUrl || !input.itslUser || !input.itslPassword) {
        throw new ConnectError("Für itslearning brauche ich Adresse der Schule, Benutzername und Passwort.");
      }
      let baseUrl: string;
      try {
        baseUrl = itsl.normalizeBaseUrl(input.itslUrl);
      } catch {
        throw new ConnectError("Die itslearning-Adresse ist ungültig. Beispiel: https://deineschule.itslearning.com");
      }
      if (!baseUrl.startsWith("https://") || !hostAllowed(new URL(baseUrl).hostname, this.cfg.itslAllowedHosts)) {
        throw new ConnectError("Diese itslearning-Adresse wird nicht unterstützt. Sie muss auf itslearning.com enden.");
      }
      const username = input.itslUser.trim();
      itslReq = { baseUrl, username, password: input.itslPassword, identity: itslIdentity(this.store, baseUrl, username) };
    }
    let untisReq: { qr: untis.QrAccount; identity: string } | undefined;
    if (wantsUntis) {
      let qr: untis.QrAccount;
      try {
        qr = untis.parseQr(input.untisQr!);
      } catch {
        throw new ConnectError("Der Untis-Link ist ungültig. Er muss mit untis://setschool? beginnen und vollständig sein.");
      }
      if (!qr.baseUrl.startsWith("https://") || !hostAllowed(new URL(qr.baseUrl).hostname, this.cfg.untisAllowedHosts)) {
        throw new ConnectError("Dieser Untis-Server wird nicht unterstützt. Er muss auf webuntis.com enden.");
      }
      untisReq = { qr, identity: untisIdentity(this.store, qr) };
    }

    // 2. Is this request allowed to contact the school systems at all?
    const identities = [itslReq?.identity, untisReq?.identity].filter((x): x is string => !!x);
    const owners = new Set(identities.map((i) => this.store.findUserByIdentity(i)).filter((u): u is string => !!u));
    if (owners.size > 1) {
      throw new ConnectError("Diese beiden Schulkonten gehören zu verschiedenen Nutzern hier. Bitte verbinde sie einzeln.");
    }
    if (purpose.kind === "authorize" && owners.size === 0) {
      if (!input.invite?.trim()) throw new ConnectError("Für ein neues Konto brauchst du einen Einladungscode.", "invite");
      if (!this.store.inviteValid(input.invite)) {
        throw new ConnectError("Der Einladungscode ist ungültig, abgelaufen oder schon benutzt.", "invite");
      }
      if (!input.consent) throw new ConnectError("Bitte lies den Datenschutz-Hinweis und stimme zu.", "consent");
    }
    if (purpose.kind === "login" && owners.size === 0) {
      throw new ConnectError(
        "Zu diesen Schulkonten gibt es hier noch kein Konto. Verbinde den Connector in claude.ai mit einem Einladungscode.",
      );
    }
    if (purpose.kind === "attach" && [...owners].some((u) => u !== purpose.userId)) {
      throw new ConnectError("Dieses Schulkonto ist schon mit einem anderen Konto hier verbunden.");
    }

    // 3. Rate limits (per IP, per school account, overall) – protects the accounts from lockout
    if (!this.limiter.hit(`ip|${ipKey(ip)}`, 10, RATE_WINDOW_MS)) {
      throw new ConnectError("Zu viele Anmeldeversuche. Bitte warte 15 Minuten und versuche es dann noch einmal.");
    }
    for (const identity of identities) {
      if (!this.limiter.hit(`acct|${identity}`, 5, RATE_WINDOW_MS)) {
        throw new ConnectError("Zu viele Anmeldeversuche für dieses Konto. Bitte warte 15 Minuten, damit das Konto nicht gesperrt wird.");
      }
    }
    if (!this.limiter.hit("global|upstream", 120, RATE_WINDOW_MS)) {
      log.warn("Global limit for school logins reached");
      throw new ConnectError("Gerade versuchen sich sehr viele anzumelden. Bitte versuche es in 15 Minuten noch einmal.");
    }

    // 4. Log in once
    const out: Verified = {};
    if (itslReq) {
      try {
        const r = await (this.deps.connectItsl ?? itsl.connectWithPassword)({
          baseUrl: itslReq.baseUrl,
          username: itslReq.username,
          password: itslReq.password,
          clientId: this.cfg.itslClientId,
        });
        out.itsl = {
          identity: itslReq.identity,
          data: { baseUrl: itslReq.baseUrl, username: itslReq.username, personId: r.personId, refreshToken: r.refreshToken },
        };
      } catch (e) {
        throw new ConnectError(itslMessage(e));
      }
    }
    if (untisReq) {
      try {
        const verified = await (this.deps.verifyUntis ?? untis.verifyQr)(input.untisQr!);
        out.untis = { identity: untisReq.identity, data: verified };
      } catch (e) {
        throw new ConnectError(untisMessage(e));
      }
    }
    return out;
  }

  /** Finds the user of the verified school accounts; creates one (invite + consent) if they are new. */
  resolveUser(v: Verified, input: ConnectInput, opts: { allowCreate: boolean }): string {
    const owners = new Set<string>();
    for (const x of [v.itsl, v.untis]) {
      const u = x && this.store.findUserByIdentity(x.identity);
      if (u) owners.add(u);
    }
    if (owners.size > 1) {
      throw new ConnectError("Diese beiden Schulkonten gehören zu verschiedenen Nutzern hier. Bitte verbinde sie einzeln.");
    }
    const existing = [...owners][0];
    if (existing) {
      const user = this.store.getUser(existing)!;
      if (user.consentVersion !== CONSENT_VERSION) {
        if (!input.consent) throw new ConnectError("Bitte lies den Datenschutz-Hinweis und stimme zu.", "consent");
        this.store.setConsent(user.id, CONSENT_VERSION);
      }
      return user.id;
    }
    if (!opts.allowCreate) {
      throw new ConnectError(
        "Zu diesen Schulkonten gibt es hier noch kein Konto. Verbinde den Connector in claude.ai mit einem Einladungscode.",
      );
    }
    if (!input.invite?.trim()) throw new ConnectError("Für ein neues Konto brauchst du einen Einladungscode.", "invite");
    if (!this.store.inviteValid(input.invite))
      throw new ConnectError("Der Einladungscode ist ungültig, abgelaufen oder schon benutzt.", "invite");
    if (!input.consent) throw new ConnectError("Bitte lies den Datenschutz-Hinweis und stimme zu.", "consent");
    let userId = "";
    this.store.db.transaction(() => {
      const user = this.store.createUser({ consentVersion: CONSENT_VERSION });
      if (!this.store.consumeInvite(input.invite!, user.id))
        throw new ConnectError("Der Einladungscode wurde gerade schon benutzt.", "invite");
      userId = user.id;
    })();
    log.info("User created", { user: logId(userId) });
    return userId;
  }

  /** Stores the verified accounts for the user and refreshes their cached contexts. */
  save(userId: string, v: Verified) {
    const previous = [
      v.itsl && this.store.saveAccount(userId, "itslearning", v.itsl.identity, v.itsl.data),
      v.untis && this.store.saveAccount(userId, "untis", v.untis.identity, v.untis.data),
    ];
    this.pool.invalidate(userId);
    // A school account moved from another user: drop that user's cached login as well
    for (const p of previous) if (p && p !== userId) this.pool.invalidate(p);
    log.info("Accounts connected", { user: logId(userId), itslearning: !!v.itsl, untis: !!v.untis });
  }
}

function itslMessage(e: unknown): string {
  const code = (e as { code?: string }).code;
  if (code === "SSO_NOT_SUPPORTED") {
    return "Deine Schule meldet sich bei itslearning über Microsoft/Google an (Single Sign-on). Das wird leider nicht unterstützt.";
  }
  if (code === "AUTH_FAILED") return "itslearning hat die Anmeldung abgelehnt. Prüfe Adresse, Benutzername und Passwort.";
  if (code === "UPSTREAM_ERROR") return "itslearning ist gerade nicht erreichbar. Bitte versuche es später noch einmal.";
  log.warn("itslearning connect failed", { code: code ?? "unknown" });
  return "Die Anmeldung bei itslearning hat nicht geklappt. Bitte versuche es später noch einmal.";
}

function untisMessage(e: unknown): string {
  const code = (e as { code?: string }).code;
  if (code === "INVALID_INPUT") return "Der Untis-Link ist ungültig. Kopiere ihn bitte noch einmal vollständig.";
  if (code === "AUTH_FAILED") return "Untis hat den QR-Code abgelehnt. Erzeuge in WebUntis einen neuen QR-Code und kopiere den neuen Link.";
  if (code === "UPSTREAM_ERROR" || code === "RATE_LIMITED")
    return "Untis ist gerade nicht erreichbar. Bitte versuche es später noch einmal.";
  log.warn("Untis connect failed", { code: code ?? "unknown" });
  return "Die Anmeldung bei Untis hat nicht geklappt. Bitte versuche es später noch einmal.";
}
