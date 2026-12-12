/**
 * Cryptography helpers: AES-256-GCM for secrets at rest, HKDF for derived keys,
 * HMAC for identities (no dictionary lookups on the database), SHA-256 for token hashes.
 */
import { createCipheriv, createDecipheriv, createHash, createHmac, hkdfSync, randomBytes, timingSafeEqual } from "node:crypto";

const VERSION = "v1";

export class Keys {
  private readonly enc: Buffer;
  private readonly id: Buffer;
  private readonly master: Buffer;

  constructor(masterKey: string) {
    if (masterKey.length < 32) throw new Error("master key must be at least 32 characters");
    this.master = Buffer.from(masterKey, "utf8");
    this.enc = this.derive("schul-mcp/encryption", 32);
    this.id = this.derive("schul-mcp/identity", 32);
  }

  private derive(info: string, length: number): Buffer {
    return Buffer.from(hkdfSync("sha256", this.master, Buffer.alloc(0), info, length));
  }

  /** Encrypts a string (random nonce, authenticated). Format: v1.<nonce>.<ciphertext+tag> (base64url). */
  encrypt(plain: string, aad = ""): string {
    const nonce = randomBytes(12);
    const c = createCipheriv("aes-256-gcm", this.enc, nonce);
    c.setAAD(Buffer.from(aad));
    const body = Buffer.concat([c.update(plain, "utf8"), c.final(), c.getAuthTag()]);
    return `${VERSION}.${nonce.toString("base64url")}.${body.toString("base64url")}`;
  }

  decrypt(sealed: string, aad = ""): string {
    const [v, n, b] = sealed.split(".");
    if (v !== VERSION || !n || !b) throw new Error("unknown ciphertext format");
    const nonce = Buffer.from(n, "base64url");
    const body = Buffer.from(b, "base64url");
    if (nonce.length !== 12 || body.length < 17) throw new Error("invalid ciphertext");
    const d = createDecipheriv("aes-256-gcm", this.enc, nonce, { authTagLength: 16 });
    d.setAAD(Buffer.from(aad));
    d.setAuthTag(body.subarray(body.length - 16));
    return Buffer.concat([d.update(body.subarray(0, body.length - 16)), d.final()]).toString("utf8");
  }

  /** Stable, keyed identity hash (e.g. of "itslearning|<instance>|<personId>"). */
  identity(value: string): string {
    return createHmac("sha256", this.id).update(value).digest("hex");
  }

  /** Per-user secret for pseudonyms (stable across restarts, different for every user and system). */
  redactionSecret(userId: string, system: string): string {
    return this.derive(`schul-mcp/redaction/${system}/${userId}`, 32).toString("hex");
  }
}

export function sha256(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}

/** Random token with ≥ 256 bits (base64url), optionally with a readable prefix. */
export function randomToken(prefix = "", bytes = 32): string {
  return `${prefix}${randomBytes(bytes).toString("base64url")}`;
}

export function safeEqual(a: string, b: string): boolean {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

/** PKCE S256: BASE64URL(SHA256(verifier)) == challenge */
export function pkceS256(verifier: string): string {
  return createHash("sha256").update(verifier).digest("base64url");
}

/** Invite codes: short, readable, unambiguous (no 0/O/1/I). */
export function inviteCode(): string {
  const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  const bytes = randomBytes(12);
  let s = "";
  for (let i = 0; i < 12; i++) s += alphabet[bytes[i]! % alphabet.length];
  return `${s.slice(0, 4)}-${s.slice(4, 8)}-${s.slice(8, 12)}`;
}
