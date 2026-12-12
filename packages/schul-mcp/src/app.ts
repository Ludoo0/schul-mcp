/** Wires configuration, storage, account pool, OAuth server and connector together. */
import { join } from "node:path";
import type { Config } from "./config";
import { type ConnectDeps, Connector } from "./connect";
import { Keys } from "./crypto";
import { log, logId, registerSecret } from "./log";
import { ClientRegistry } from "./oauth/clients";
import { OAuthServer } from "./oauth/server";
import { bootstrapOwner } from "./owner";
import { AccountPool, type PoolDeps } from "./pool";
import { RateLimiter } from "./ratelimit";
import { Store } from "./store";
import { Sessions } from "./web/pages";

export type AppDeps = PoolDeps &
  ConnectDeps & {
    /** ":memory:" in tests. */
    dbPath?: string;
    cimdFetch?: typeof fetch;
    cimdAllowlist?: string[];
  };

export type App = {
  cfg: Config;
  keys: Keys;
  store: Store;
  pool: AccountPool;
  oauth: OAuthServer;
  connector: Connector;
  limiter: RateLimiter;
  sessions: Sessions;
  ownerId: string;
  deleteUser(userId: string): void;
  now(): number;
};

export function createApp(cfg: Config, deps: AppDeps = {}): App {
  registerSecret(cfg.masterKey, true);
  registerSecret(cfg.apiKey, true);
  const now = deps.now ?? Date.now;
  const keys = new Keys(cfg.masterKey);
  const store = new Store(deps.dbPath ?? join(cfg.dataDir, "schul-mcp.db"), keys, now);
  const pool = new AccountPool(cfg, store, keys, deps);
  const limiter = new RateLimiter(now);
  const clients = new ClientRegistry(store, { fetchImpl: deps.cimdFetch, cimdAllowlist: deps.cimdAllowlist, now });
  const oauth = new OAuthServer(store, clients, {
    publicUrl: cfg.publicUrl,
    accessTokenTtlS: cfg.accessTokenTtlS,
    refreshTokenTtlDays: cfg.refreshTokenTtlDays,
    now,
  });
  const connector = new Connector(cfg, store, pool, limiter, deps);
  const sessions = new Sessions(now);
  const ownerId = bootstrapOwner(cfg, store, pool);

  return {
    cfg,
    keys,
    store,
    pool,
    oauth,
    connector,
    limiter,
    sessions,
    ownerId,
    now,
    deleteUser(userId: string) {
      store.deleteUser(userId);
      sessions.deleteUser(userId);
      pool.purge(userId);
      log.info("User deleted", { user: logId(userId) });
    },
  };
}
