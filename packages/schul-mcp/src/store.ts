/**
 * SQLite storage (bun:sqlite). Secrets (refresh tokens, Untis app secrets, account details) are stored
 * encrypted (AES-256-GCM, see crypto.ts); OAuth tokens and invite codes only as SHA-256 hashes;
 * school accounts are found via a keyed identity hash. No passwords are ever stored.
 */
import { Database } from "bun:sqlite";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { type Keys, randomToken, sha256 } from "./crypto";

export type System = "untis" | "itslearning";
export const SYSTEMS: System[] = ["untis", "itslearning"];

export type AccountStatus = "ok" | "needs_relink";

export type User = { id: string; createdAt: number; lastSeenAt: number; consentVersion: string | null; isOwner: boolean };

/** Decrypted account details (never logged). */
export type UntisAccountData = { baseUrl: string; school: string; username: string; secret: string };
export type ItslAccountData = { baseUrl: string; username: string; personId: number; refreshToken: string };
export type AccountData = { untis: UntisAccountData; itslearning: ItslAccountData };

export type Account<S extends System = System> = {
  userId: string;
  system: S;
  status: AccountStatus;
  updatedAt: number;
  data: AccountData[S];
};

export type OAuthClient = { clientId: string; kind: "cimd" | "dcr"; redirectUris: string[]; clientName: string | null };

export type TokenRow = {
  userId: string;
  clientId: string;
  familyId: string;
  kind: "access" | "refresh";
  resource: string;
  scope: string;
  expiresAt: number;
  revoked: boolean;
  used: boolean;
  usedAt: number | null;
};

const MIGRATIONS = [
  `CREATE TABLE users (
     id TEXT PRIMARY KEY,
     created_at INTEGER NOT NULL,
     last_seen_at INTEGER NOT NULL,
     consent_version TEXT,
     is_owner INTEGER NOT NULL DEFAULT 0
   );
   CREATE TABLE accounts (
     user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
     system TEXT NOT NULL,
     identity TEXT NOT NULL UNIQUE,
     data_enc TEXT NOT NULL,
     status TEXT NOT NULL DEFAULT 'ok',
     updated_at INTEGER NOT NULL,
     PRIMARY KEY (user_id, system)
   );
   CREATE TABLE invites (
     code_hash TEXT PRIMARY KEY,
     created_at INTEGER NOT NULL,
     expires_at INTEGER NOT NULL,
     used_at INTEGER,
     used_by TEXT,
     note TEXT
   );
   CREATE TABLE oauth_clients (
     client_id TEXT PRIMARY KEY,
     kind TEXT NOT NULL,
     redirect_uris TEXT NOT NULL,
     client_name TEXT,
     created_at INTEGER NOT NULL,
     last_used_at INTEGER NOT NULL
   );
   CREATE TABLE oauth_tokens (
     token_hash TEXT PRIMARY KEY,
     kind TEXT NOT NULL,
     user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
     client_id TEXT NOT NULL,
     family_id TEXT NOT NULL,
     resource TEXT NOT NULL,
     scope TEXT NOT NULL,
     expires_at INTEGER NOT NULL,
     revoked INTEGER NOT NULL DEFAULT 0,
     used INTEGER NOT NULL DEFAULT 0,
     created_at INTEGER NOT NULL
   );
   CREATE INDEX oauth_tokens_family ON oauth_tokens(family_id);
   CREATE INDEX oauth_tokens_user ON oauth_tokens(user_id);`,
  `ALTER TABLE oauth_tokens ADD COLUMN used_at INTEGER;`,
];

export class Store {
  readonly db: Database;

  constructor(
    path: string,
    private keys: Keys,
    private now: () => number = Date.now,
  ) {
    if (path !== ":memory:") mkdirSync(dirname(path), { recursive: true });
    this.db = new Database(path, { create: true, strict: true });
    this.db.exec("PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;");
    this.migrate();
  }

  private migrate() {
    const version = (this.db.query("PRAGMA user_version").get() as { user_version: number }).user_version;
    for (let v = version; v < MIGRATIONS.length; v++) {
      this.db.transaction(() => {
        this.db.exec(MIGRATIONS[v]!);
        this.db.exec(`PRAGMA user_version = ${v + 1}`);
      })();
    }
  }

  close() {
    this.db.close();
  }

  // ---------- users ----------

  createUser(opts: { consentVersion?: string; isOwner?: boolean } = {}): User {
    const id = randomToken("u_", 12);
    const t = this.now();
    this.db
      .query("INSERT INTO users (id, created_at, last_seen_at, consent_version, is_owner) VALUES (?, ?, ?, ?, ?)")
      .run(id, t, t, opts.consentVersion ?? null, opts.isOwner ? 1 : 0);
    return { id, createdAt: t, lastSeenAt: t, consentVersion: opts.consentVersion ?? null, isOwner: !!opts.isOwner };
  }

  getUser(id: string): User | undefined {
    const r = this.db.query("SELECT * FROM users WHERE id = ?").get(id) as Record<string, unknown> | null;
    return r ? toUser(r) : undefined;
  }

  ownerUser(): User | undefined {
    const r = this.db.query("SELECT * FROM users WHERE is_owner = 1 ORDER BY created_at LIMIT 1").get() as Record<string, unknown> | null;
    return r ? toUser(r) : undefined;
  }

  listUsers(): (User & { systems: { system: System; status: AccountStatus }[] })[] {
    const users = (this.db.query("SELECT * FROM users ORDER BY created_at").all() as Record<string, unknown>[]).map(toUser);
    const accounts = this.db.query("SELECT user_id, system, status FROM accounts").all() as {
      user_id: string;
      system: System;
      status: AccountStatus;
    }[];
    return users.map((u) => ({
      ...u,
      systems: accounts.filter((a) => a.user_id === u.id).map((a) => ({ system: a.system, status: a.status })),
    }));
  }

  setConsent(userId: string, version: string) {
    this.db.query("UPDATE users SET consent_version = ? WHERE id = ?").run(version, userId);
  }

  touchUser(userId: string) {
    this.db.query("UPDATE users SET last_seen_at = ? WHERE id = ?").run(this.now(), userId);
  }

  /** Deletes the user with all accounts and tokens (ON DELETE CASCADE). */
  deleteUser(userId: string): boolean {
    return this.db.query("DELETE FROM users WHERE id = ?").run(userId).changes > 0;
  }

  // ---------- school accounts ----------

  identityOf(system: System, instance: string, accountKey: string): string {
    return this.keys.identity(`${system}|${instance.toLowerCase()}|${accountKey.toLowerCase()}`);
  }

  /** User id that owns the school account with this identity, if any. */
  findUserByIdentity(identity: string): string | undefined {
    const r = this.db.query("SELECT user_id FROM accounts WHERE identity = ?").get(identity) as { user_id: string } | null;
    return r?.user_id;
  }

  /** Creates or replaces the account of `system` for the user (status ok). Returns the previous owner of the school account. */
  saveAccount<S extends System>(userId: string, system: S, identity: string, data: AccountData[S]): string | undefined {
    const enc = this.keys.encrypt(JSON.stringify(data), `${userId}|${system}`);
    const previous = this.findUserByIdentity(identity);
    this.db.transaction(() => {
      // A school account belongs to exactly one user
      this.db.query("DELETE FROM accounts WHERE identity = ? AND NOT (user_id = ? AND system = ?)").run(identity, userId, system);
      this.db
        .query(
          `INSERT INTO accounts (user_id, system, identity, data_enc, status, updated_at) VALUES (?, ?, ?, ?, 'ok', ?)
           ON CONFLICT (user_id, system) DO UPDATE SET identity = excluded.identity, data_enc = excluded.data_enc, status = 'ok', updated_at = excluded.updated_at`,
        )
        .run(userId, system, identity, enc, this.now());
    })();
    return previous;
  }

  getAccount<S extends System>(userId: string, system: S): Account<S> | undefined {
    const r = this.db.query("SELECT * FROM accounts WHERE user_id = ? AND system = ?").get(userId, system) as Record<
      string,
      unknown
    > | null;
    if (!r) return undefined;
    const data = JSON.parse(this.keys.decrypt(String(r.data_enc), `${userId}|${system}`)) as AccountData[S];
    return { userId, system, status: r.status as AccountStatus, updatedAt: Number(r.updated_at), data };
  }

  /** Updates only the itslearning refresh token (rotation), keeps everything else. */
  updateItslRefreshToken(userId: string, refreshToken: string) {
    this.db.transaction(() => {
      const acc = this.getAccount(userId, "itslearning");
      if (!acc) return;
      const enc = this.keys.encrypt(JSON.stringify({ ...acc.data, refreshToken }), `${userId}|itslearning`);
      this.db
        .query("UPDATE accounts SET data_enc = ?, updated_at = ? WHERE user_id = ? AND system = 'itslearning'")
        .run(enc, this.now(), userId);
    })();
  }

  setAccountStatus(userId: string, system: System, status: AccountStatus) {
    this.db
      .query("UPDATE accounts SET status = ?, updated_at = ? WHERE user_id = ? AND system = ?")
      .run(status, this.now(), userId, system);
  }

  deleteAccount(userId: string, system: System): boolean {
    return this.db.query("DELETE FROM accounts WHERE user_id = ? AND system = ?").run(userId, system).changes > 0;
  }

  systemsOf(userId: string): { system: System; status: AccountStatus }[] {
    return this.db.query("SELECT system, status FROM accounts WHERE user_id = ? ORDER BY system").all(userId) as {
      system: System;
      status: AccountStatus;
    }[];
  }

  // ---------- invites ----------

  createInvite(code: string, days: number, note?: string) {
    const t = this.now();
    this.db
      .query("INSERT INTO invites (code_hash, created_at, expires_at, note) VALUES (?, ?, ?, ?)")
      .run(sha256(normalizeInvite(code)), t, t + days * 86_400_000, note ?? null);
  }

  /** true if the code exists, is unused and not expired (does not consume it). */
  inviteValid(code: string): boolean {
    const r = this.db.query("SELECT expires_at, used_at FROM invites WHERE code_hash = ?").get(sha256(normalizeInvite(code))) as {
      expires_at: number;
      used_at: number | null;
    } | null;
    return !!r && r.used_at === null && r.expires_at > this.now();
  }

  /** Consumes an invite atomically; false if it was invalid or already used. */
  consumeInvite(code: string, userId: string): boolean {
    const res = this.db
      .query("UPDATE invites SET used_at = ?, used_by = ? WHERE code_hash = ? AND used_at IS NULL AND expires_at > ?")
      .run(this.now(), userId, sha256(normalizeInvite(code)), this.now());
    return res.changes === 1;
  }

  listInvites(): { createdAt: number; expiresAt: number; usedAt: number | null; usedBy: string | null; note: string | null }[] {
    return (this.db.query("SELECT * FROM invites ORDER BY created_at DESC").all() as Record<string, unknown>[]).map((r) => ({
      createdAt: Number(r.created_at),
      expiresAt: Number(r.expires_at),
      usedAt: r.used_at === null ? null : Number(r.used_at),
      usedBy: (r.used_by as string | null) ?? null,
      note: (r.note as string | null) ?? null,
    }));
  }

  // ---------- OAuth clients ----------

  saveClient(c: OAuthClient) {
    const t = this.now();
    this.db
      .query(
        `INSERT INTO oauth_clients (client_id, kind, redirect_uris, client_name, created_at, last_used_at) VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT (client_id) DO UPDATE SET redirect_uris = excluded.redirect_uris, client_name = excluded.client_name, last_used_at = excluded.last_used_at`,
      )
      .run(c.clientId, c.kind, JSON.stringify(c.redirectUris), c.clientName, t, t);
  }

  getClient(clientId: string): OAuthClient | undefined {
    const r = this.db.query("SELECT * FROM oauth_clients WHERE client_id = ?").get(clientId) as Record<string, unknown> | null;
    if (!r) return undefined;
    return {
      clientId: String(r.client_id),
      kind: r.kind as OAuthClient["kind"],
      redirectUris: JSON.parse(String(r.redirect_uris)),
      clientName: (r.client_name as string | null) ?? null,
    };
  }

  touchClient(clientId: string) {
    this.db.query("UPDATE oauth_clients SET last_used_at = ? WHERE client_id = ?").run(this.now(), clientId);
  }

  /** Keeps at most `max` DCR clients (claude.ai registers a new client per connection); drops the least recently used. */
  pruneDcrClients(max: number) {
    // Clients that still have live tokens are never removed (their users would lose access)
    this.db
      .query(
        `DELETE FROM oauth_clients WHERE kind = 'dcr'
           AND client_id NOT IN (SELECT DISTINCT client_id FROM oauth_tokens WHERE revoked = 0 AND expires_at > ?)
           AND client_id NOT IN (SELECT client_id FROM oauth_clients WHERE kind = 'dcr' ORDER BY last_used_at DESC LIMIT ?)`,
      )
      .run(this.now(), max);
  }

  // ---------- OAuth tokens ----------

  saveToken(token: string, row: Omit<TokenRow, "revoked" | "used" | "usedAt">) {
    this.db
      .query(
        `INSERT INTO oauth_tokens (token_hash, kind, user_id, client_id, family_id, resource, scope, expires_at, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(sha256(token), row.kind, row.userId, row.clientId, row.familyId, row.resource, row.scope, row.expiresAt, this.now());
  }

  getToken(token: string): TokenRow | undefined {
    const r = this.db.query("SELECT * FROM oauth_tokens WHERE token_hash = ?").get(sha256(token)) as Record<string, unknown> | null;
    if (!r) return undefined;
    return {
      userId: String(r.user_id),
      clientId: String(r.client_id),
      familyId: String(r.family_id),
      kind: r.kind as TokenRow["kind"],
      resource: String(r.resource),
      scope: String(r.scope),
      expiresAt: Number(r.expires_at),
      revoked: r.revoked === 1,
      used: r.used === 1,
      usedAt: r.used_at === null || r.used_at === undefined ? null : Number(r.used_at),
    };
  }

  /** Marks a refresh token as used; false if it was already used (→ reuse detection). */
  markRefreshUsed(token: string, at: number = this.now()): boolean {
    return (
      this.db.query("UPDATE oauth_tokens SET used = 1, used_at = ? WHERE token_hash = ? AND used = 0").run(at, sha256(token)).changes === 1
    );
  }

  revokeFamily(familyId: string) {
    this.db.query("UPDATE oauth_tokens SET revoked = 1 WHERE family_id = ?").run(familyId);
  }

  revokeUserTokens(userId: string) {
    this.db.query("UPDATE oauth_tokens SET revoked = 1 WHERE user_id = ?").run(userId);
  }

  pruneTokens() {
    this.db.query("DELETE FROM oauth_tokens WHERE expires_at < ?").run(this.now() - 86_400_000);
  }
}

function toUser(r: Record<string, unknown>): User {
  return {
    id: String(r.id),
    createdAt: Number(r.created_at),
    lastSeenAt: Number(r.last_seen_at),
    consentVersion: (r.consent_version as string | null) ?? null,
    isOwner: r.is_owner === 1,
  };
}

export function normalizeInvite(code: string): string {
  return code.toUpperCase().replace(/[^A-Z0-9]/g, "");
}
