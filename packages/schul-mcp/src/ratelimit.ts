/** In-memory sliding-window limiter (per process; good enough for one container). */
export class RateLimiter {
  /** key → window length and hit timestamps (each key keeps its own window, also when pruning). */
  private hits = new Map<string, { windowMs: number; at: number[] }>();

  constructor(
    private now: () => number = Date.now,
    private maxKeys = 50_000,
  ) {}

  /** Records a hit and returns false if `key` exceeded `limit` hits within `windowMs`. */
  hit(key: string, limit: number, windowMs: number): boolean {
    const t = this.now();
    const entry = this.hits.get(key) ?? { windowMs, at: [] };
    entry.windowMs = Math.max(entry.windowMs, windowMs);
    entry.at = entry.at.filter((x) => x > t - entry.windowMs);
    entry.at.push(t);
    this.hits.delete(key);
    this.hits.set(key, entry); // Map order = least recently hit first
    if (this.hits.size > this.maxKeys) this.prune();
    return entry.at.length <= limit;
  }

  /** Drops expired keys (each by its own window); if still too many, the least recently hit ones. */
  private prune() {
    const t = this.now();
    for (const [k, e] of this.hits) if (!e.at.some((x) => x > t - e.windowMs)) this.hits.delete(k);
    for (const k of this.hits.keys()) {
      if (this.hits.size <= this.maxKeys * 0.9) break;
      if (k.startsWith("acct|") || k.startsWith("global|")) continue; // never forget per-account and global limits
      this.hits.delete(k);
    }
  }
}
