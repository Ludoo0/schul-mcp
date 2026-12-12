/**
 * Account pool: builds the per-user contexts of both systems lazily from the store and keeps a bounded
 * number of active users in memory (LRU + idle timeout). Every user gets their own data directory
 * (file cache, teacher directory), their own pseudonym secret and their own login state.
 * Rate limiters are shared per school instance so several users of one school stay gentle.
 */
import { rmSync } from "node:fs";
import { join } from "node:path";
import * as itsl from "itslearning-mcp";
import * as untis from "untis-mcp";
import type { Config } from "./config";
import { itslIdentity } from "./connect";
import type { Keys } from "./crypto";
import { log, logId } from "./log";
import type { Store, System } from "./store";

export type UntisContext = untis.AppContext;
export type ItslContext = itsl.AppContext;
export type UserContexts = { untis: UntisContext; itslearning: ItslContext };

export type PoolDeps = {
  createUntis?: (cfg: untis.AccountConfig, deps: untis.AccountDeps) => { ctx: UntisContext };
  createItsl?: (cfg: itsl.AccountConfig, deps: itsl.AccountDeps) => ItslContext;
  fetchImpl?: typeof fetch;
  now?: () => number;
};

type Entry = { contexts: UserContexts; lastUsed: number };

const FATAL_CODES = new Set(["RELINK_REQUIRED", "AUTH_FAILED", "SSO_NOT_SUPPORTED", "SSO_ACCOUNT_NEEDS_SECRET"]);

export class AccountPool {
  private entries = new Map<string, Entry>();
  private untisLimiters = new Map<string, untis.Limiter>();
  private itslLimiters = new Map<string, itsl.Limiter>();
  private readonly now: () => number;
  /** Password of the owner's itslearning account from the environment (never stored). */
  private ownerItsl?: { identity: string; password: string };

  constructor(
    private cfg: Config,
    private store: Store,
    private keys: Keys,
    private deps: PoolDeps = {},
  ) {
    this.now = deps.now ?? Date.now;
  }

  setOwnerItslPassword(identity: string, password: string) {
    this.ownerItsl = { identity, password };
  }

  /** Contexts of a user (built on first use). Systems that are not connected get a stub that explains how to connect. */
  get(userId: string): UserContexts {
    const hit = this.entries.get(userId);
    if (hit) {
      hit.lastUsed = this.now();
      // Map order = LRU order
      this.entries.delete(userId);
      this.entries.set(userId, hit);
      return hit.contexts;
    }
    const contexts: UserContexts = { untis: this.buildUntis(userId), itslearning: this.buildItsl(userId) };
    this.entries.set(userId, { contexts, lastUsed: this.now() });
    this.evict();
    return contexts;
  }

  /** Drops the cached contexts (after connecting, relinking or deleting an account). */
  invalidate(userId: string) {
    this.entries.delete(userId);
  }

  /** Removes a user's cached contexts and data directory (file cache, teacher directory). */
  purge(userId: string) {
    this.invalidate(userId);
    try {
      rmSync(this.userDir(userId), { recursive: true, force: true });
    } catch (e) {
      log.error("Could not remove user data directory", { user: logId(userId), error: e instanceof Error ? e.message : String(e) });
    }
  }

  /** Evicts users idle for longer than IDLE_MINUTES (call periodically). */
  sweep() {
    const limit = this.now() - this.cfg.idleMinutes * 60_000;
    for (const [id, e] of this.entries) if (e.lastUsed < limit) this.entries.delete(id);
  }

  get size() {
    return this.entries.size;
  }

  private evict() {
    while (this.entries.size > this.cfg.maxActiveUsers) {
      const oldest = this.entries.keys().next().value as string;
      this.entries.delete(oldest);
    }
  }

  private userDir(userId: string) {
    if (!/^u_[A-Za-z0-9_-]+$/.test(userId)) throw new Error("invalid user id");
    return join(this.cfg.dataDir, "users", userId);
  }

  private stub<T>(system: System, code: "NOT_CONNECTED" | "RELINK_REQUIRED", cfg: unknown): T {
    const name = system === "untis" ? "WebUntis" : "itslearning";
    const msg =
      code === "NOT_CONNECTED"
        ? `No ${name} account is connected. The user can connect one at ${this.cfg.publicUrl}/account.`
        : `The connection to ${name} has expired. The user can reconnect it at ${this.cfg.publicUrl}/account.`;
    const err = system === "untis" ? new untis.ToolError(code, msg, undefined, true) : new itsl.ToolError(code, msg, undefined, true);
    return { cfg, ensureReady: () => Promise.reject(err) } as T;
  }

  /** Marks the account for relinking when its login fails permanently. */
  private watch<T extends { ensureReady(): Promise<void> }>(userId: string, system: System, ctx: T): T {
    const ensureReady = ctx.ensureReady;
    return {
      ...ctx,
      ensureReady: async () => {
        try {
          await ensureReady();
        } catch (e) {
          const code = (e as { code?: string }).code;
          if ((e as { fatal?: boolean }).fatal && code && FATAL_CODES.has(code)) {
            log.warn("Account needs relinking", { user: logId(userId), system, code });
            this.store.setAccountStatus(userId, system, "needs_relink");
          }
          throw e;
        }
      },
    };
  }

  private untisCfgStub() {
    const s = this.cfg.shared;
    return {
      timezone: s.timezone,
      maxRangeDays: s.maxRangeDays,
      absenceTexts: s.absenceTexts,
      maxFileMb: s.maxFileMb,
      downloadDir: undefined,
    };
  }

  private buildUntis(userId: string): UntisContext {
    const acc = this.store.getAccount(userId, "untis");
    if (!acc) return this.stub("untis", "NOT_CONNECTED", this.untisCfgStub());
    if (acc.status !== "ok") return this.stub("untis", "RELINK_REQUIRED", this.untisCfgStub());
    const s = this.cfg.shared;
    const key = acc.data.baseUrl.toLowerCase();
    let limiter = this.untisLimiters.get(key);
    if (!limiter) {
      limiter = new untis.Limiter(s.maxConcurrency, s.minRequestIntervalMs);
      this.untisLimiters.set(key, limiter);
    }
    const create = this.deps.createUntis ?? untis.createAccount;
    const { ctx } = create(
      {
        baseUrl: acc.data.baseUrl,
        school: acc.data.school,
        username: acc.data.username,
        login: { kind: "secret", secret: acc.data.secret },
        redactionLanguage: s.redactionLanguage,
        redactionSecret: this.keys.redactionSecret(userId, "untis"),
        redactionKeepWords: s.redactionKeepWords,
        redactTeachers: s.redactTeachers,
        keepTeacherAbbreviations: s.keepTeacherAbbreviations,
        absenceTexts: s.absenceTexts,
        timezone: s.timezone,
        maxRangeDays: s.maxRangeDays,
        maxFileMb: s.maxFileMb,
        cacheTtlS: s.cacheTtlS,
        maxConcurrency: s.maxConcurrency,
        minRequestIntervalMs: s.minRequestIntervalMs,
        dataDir: join(this.userDir(userId), "untis"),
        downloadDir: undefined,
      },
      { limiter, fetchImpl: this.deps.fetchImpl },
    );
    return this.watch(userId, "untis", ctx);
  }

  private buildItsl(userId: string): ItslContext {
    const stubCfg = { baseUrl: "", redactTeachers: this.cfg.shared.redactTeachers, downloadDir: undefined };
    const acc = this.store.getAccount(userId, "itslearning");
    if (!acc) return this.stub("itslearning", "NOT_CONNECTED", stubCfg);
    if (acc.status !== "ok") return this.stub("itslearning", "RELINK_REQUIRED", stubCfg);
    const s = this.cfg.shared;
    const key = acc.data.baseUrl.toLowerCase();
    let limiter = this.itslLimiters.get(key);
    if (!limiter) {
      limiter = new itsl.Limiter(s.maxConcurrency, s.minRequestIntervalMs);
      this.itslLimiters.set(key, limiter);
    }
    const identity = itslIdentity(this.store, acc.data.baseUrl, acc.data.username);
    const password = this.ownerItsl && this.ownerItsl.identity === identity ? this.ownerItsl.password : "";
    const create = this.deps.createItsl ?? itsl.createAccount;
    const ctx = create(
      {
        baseUrl: acc.data.baseUrl,
        username: acc.data.username,
        password,
        clientId: this.cfg.itslClientId,
        redactionSecret: this.keys.redactionSecret(userId, "itslearning"),
        redactTeachers: s.redactTeachers,
        redactionLanguage: s.redactionLanguage,
        redactionKeepWords: s.redactionKeepWords,
        teacherRoleTitles: s.teacherRoleTitles,
        maxFileMb: s.maxFileMb,
        cacheTtlS: s.cacheTtlS,
        maxConcurrency: s.maxConcurrency,
        minRequestIntervalMs: s.minRequestIntervalMs,
        dataDir: join(this.userDir(userId), "itslearning"),
        downloadDir: undefined,
      },
      {
        limiter,
        fetchImpl: this.deps.fetchImpl,
        persistence: {
          load: async () => this.store.getAccount(userId, "itslearning")?.data.refreshToken || undefined,
          save: async (token) => this.store.updateItslRefreshToken(userId, token),
        },
      },
    );
    return this.watch(userId, "itslearning", ctx);
  }
}
