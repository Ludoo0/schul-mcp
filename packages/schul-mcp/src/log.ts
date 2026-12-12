/**
 * Structured logging to stderr. Secrets registered here are also registered with both packages,
 * and every line runs through the scrubbers of both packages (tokens, session cookies, URLs).
 * Content (texts, names, school accounts) is never logged; users appear as short ids only.
 */
import * as itsl from "itslearning-mcp";
import * as untis from "untis-mcp";

const LEVELS = { debug: 10, info: 20, warn: 30, error: 40 } as const;
export type LogLevel = keyof typeof LEVELS;

let minLevel: number = LEVELS.info;

export function setLogLevel(level: LogLevel) {
  minLevel = LEVELS[level];
  itsl.setLogLevel(level);
  untis.setLogLevel(level);
}

/** Registers a value that must never appear in any log line. */
export function registerSecret(value: string | undefined, permanent = false) {
  itsl.registerSecret(value, permanent);
  untis.registerSecret(value, permanent);
}

export function scrub(s: string): string {
  return untis.scrub(itsl.scrub(s));
}

function write(level: LogLevel, msg: string, fields?: Record<string, unknown>) {
  if (LEVELS[level] < minLevel) return;
  const line = JSON.stringify({ t: new Date().toISOString(), level, msg, ...fields });
  process.stderr.write(`${scrub(line)}\n`);
}

export const log = {
  debug: (msg: string, fields?: Record<string, unknown>) => write("debug", msg, fields),
  info: (msg: string, fields?: Record<string, unknown>) => write("info", msg, fields),
  warn: (msg: string, fields?: Record<string, unknown>) => write("warn", msg, fields),
  error: (msg: string, fields?: Record<string, unknown>) => write("error", msg, fields),
};

/** Short, non-reversible id for logs (never the real user id). */
export function logId(id: string): string {
  return new Bun.CryptoHasher("sha256").update(`log|${id}`).digest("hex").slice(0, 8);
}
