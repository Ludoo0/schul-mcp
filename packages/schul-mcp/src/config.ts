import { readFileSync } from "node:fs";
import { DEFAULT_CLIENT_ID } from "itslearning-mcp";
import { z } from "zod";

export type Config = {
  /** Public base URL (https://host, no path). Issuer of the OAuth server; the MCP endpoint is <publicUrl>/mcp. */
  publicUrl: string;
  host: string;
  port: number;
  /** Allowed browser origins; requests without Origin are always fine. */
  allowedOrigins: string[];
  /** Static admin key: maps to the owner user (Claude Code, briefing automation). Optional. */
  apiKey?: string;
  masterKey: string;
  oauthEnabled: boolean;
  trustProxy: boolean;
  /** Number of trusted proxies appending to X-Forwarded-For (TRUST_PROXY=true). */
  trustProxyHops: number;
  dataDir: string;
  /** Host suffixes users may connect (protection against SSRF / sending passwords elsewhere). */
  itslAllowedHosts: string[];
  untisAllowedHosts: string[];
  itslClientId: string;
  accessTokenTtlS: number;
  refreshTokenTtlDays: number;
  maxActiveUsers: number;
  idleMinutes: number;
  operatorContact?: string;
  /** Owner accounts from the environment (optional; the owner can also connect via OAuth). */
  owner: {
    untisQrUrl?: string;
    itsl?: { baseUrl: string; username: string; password: string };
  };
  /** Settings shared by all accounts (same meaning as in the single servers). */
  shared: {
    redactionLanguage: "de" | "en";
    redactionKeepWords: string[];
    redactTeachers: boolean;
    keepTeacherAbbreviations: boolean;
    teacherRoleTitles: string[];
    absenceTexts: "redact" | "drop";
    timezone: string;
    maxRangeDays: number;
    maxFileMb: number;
    cacheTtlS: number;
    maxConcurrency: number;
    minRequestIntervalMs: number;
  };
  logLevel: "debug" | "info" | "warn" | "error";
};

export class ConfigError extends Error {
  constructor(public issues: string[]) {
    super(`Invalid configuration:\n  - ${issues.join("\n  - ")}`);
    this.name = "ConfigError";
  }
}

type Env = Record<string, string | undefined>;
type ReadFile = (path: string) => string;

function envValue(env: Env, name: string, readFile: ReadFile): string | undefined {
  const file = env[`${name}_FILE`];
  if (file) {
    try {
      return readFile(file).trim() || undefined;
    } catch {
      throw new ConfigError([`${name}_FILE: file not readable (${file})`]);
    }
  }
  const v = env[name]?.trim();
  return v ? v : undefined;
}

const boolish = z.enum(["true", "false", "1", "0", "yes", "no"]).transform((v) => v === "true" || v === "1" || v === "yes");
const intIn = (min: number, max: number) => z.coerce.number().int().min(min).max(max);
const list = (s: string) =>
  s
    .split(",")
    .map((x) => x.trim())
    .filter(Boolean);

const schema = z.object({
  PUBLIC_URL: z.string({ error: "PUBLIC_URL is missing (e.g. https://schule.example.org)" }),
  MCP_HOST: z.string().default("0.0.0.0"),
  MCP_PORT: intIn(1, 65535).default(3000),
  MCP_ALLOWED_ORIGINS: z.string().default("https://claude.ai,https://claude.com"),
  MCP_API_KEY: z.string().min(32, "MCP_API_KEY must be at least 32 characters long").optional(),
  SCHUL_MASTER_KEY: z
    .string({ error: "SCHUL_MASTER_KEY is missing (≥ 32 random characters, e.g. openssl rand -hex 32)" })
    .min(32, "SCHUL_MASTER_KEY must be at least 32 characters long"),
  OAUTH_ENABLED: boolish.default(true),
  TRUST_PROXY: boolish.default(false),
  TRUST_PROXY_HOPS: intIn(1, 5).default(1),
  DATA_DIR: z.string().default("/data"),
  ITSL_ALLOWED_HOSTS: z.string().default(".itslearning.com"),
  UNTIS_ALLOWED_HOSTS: z.string().default(".webuntis.com"),
  ITSL_CLIENT_ID: z.string().default(DEFAULT_CLIENT_ID),
  ACCESS_TOKEN_TTL_S: intIn(300, 86_400).default(3600),
  REFRESH_TOKEN_TTL_DAYS: intIn(1, 365).default(60),
  MAX_ACTIVE_USERS: intIn(1, 500).default(20),
  IDLE_MINUTES: intIn(1, 1440).default(30),
  OPERATOR_CONTACT: z.string().optional(),
  UNTIS_QR_URL: z.string().optional(),
  ITSL_BASE_URL: z.string().optional(),
  ITSL_USERNAME: z.string().optional(),
  ITSL_PASSWORD: z.string().optional(),
  REDACTION_LANGUAGE: z.enum(["de", "en"]).default("de"),
  REDACTION_KEEP_WORDS: z.string().default(""),
  REDACT_TEACHERS: boolish.default(false),
  KEEP_TEACHER_ABBREVIATIONS: boolish.default(true),
  TEACHER_ROLE_TITLES: z.string().default("Teacher,Staff,Lehrer,Lehrerin,Lehrkraft,Mitarbeiter"),
  ABSENCE_TEXTS: z.enum(["redact", "drop"]).default("redact"),
  TIMEZONE: z.string().default("Europe/Berlin"),
  MAX_RANGE_DAYS: intIn(1, 366).default(31),
  MAX_FILE_MB: intIn(1, 500).default(25),
  CACHE_TTL_S: intIn(0, 3600).default(60),
  MAX_CONCURRENCY: intIn(1, 8).default(2),
  MIN_REQUEST_INTERVAL_MS: intIn(0, 10_000).default(200),
  LOG_LEVEL: z.enum(["debug", "info", "warn", "error"]).default("info"),
});

const KEYS = Object.keys(schema.shape) as (keyof typeof schema.shape)[];

export function normalizePublicUrl(raw: string): string {
  const u = new URL(raw.trim());
  if (u.protocol !== "https:" && !(u.protocol === "http:" && ["localhost", "127.0.0.1"].includes(u.hostname))) {
    throw new Error("must use https (http only for localhost)");
  }
  if (u.pathname !== "/" && u.pathname !== "") throw new Error("must not contain a path");
  if (u.search || u.hash) throw new Error("must not contain a query or fragment");
  return `${u.protocol}//${u.host}`.toLowerCase();
}

export function loadConfig(env: Env = process.env, readFile: ReadFile = (p) => readFileSync(p, "utf8")): Config {
  const raw: Record<string, string | undefined> = {};
  for (const k of KEYS) raw[k] = envValue(env, k, readFile);
  const parsed = schema.safeParse(raw);
  if (!parsed.success) {
    throw new ConfigError(
      parsed.error.issues.map((i) => (i.message.includes(String(i.path[0])) ? i.message : `${String(i.path[0])}: ${i.message}`)),
    );
  }
  const c = parsed.data;
  const issues: string[] = [];

  let publicUrl = "";
  try {
    publicUrl = normalizePublicUrl(c.PUBLIC_URL);
  } catch (e) {
    issues.push(`PUBLIC_URL is invalid: ${e instanceof Error ? e.message : e}`);
  }
  try {
    new Intl.DateTimeFormat("en", { timeZone: c.TIMEZONE });
  } catch {
    issues.push("TIMEZONE is not a valid IANA time zone (e.g. Europe/Berlin)");
  }
  const itslGiven = [c.ITSL_BASE_URL, c.ITSL_USERNAME, c.ITSL_PASSWORD].filter(Boolean).length;
  if (itslGiven !== 0 && itslGiven !== 3) issues.push("ITSL_BASE_URL, ITSL_USERNAME and ITSL_PASSWORD must be set together");
  if (!c.OAUTH_ENABLED && !c.MCP_API_KEY) issues.push("Without OAuth (OAUTH_ENABLED=false) MCP_API_KEY is required");
  if (issues.length) throw new ConfigError(issues);

  return {
    publicUrl,
    host: c.MCP_HOST,
    port: c.MCP_PORT,
    allowedOrigins: list(c.MCP_ALLOWED_ORIGINS),
    apiKey: c.MCP_API_KEY,
    masterKey: c.SCHUL_MASTER_KEY,
    oauthEnabled: c.OAUTH_ENABLED,
    trustProxy: c.TRUST_PROXY,
    trustProxyHops: c.TRUST_PROXY_HOPS,
    dataDir: c.DATA_DIR,
    itslAllowedHosts: list(c.ITSL_ALLOWED_HOSTS).map((h) => h.toLowerCase()),
    untisAllowedHosts: list(c.UNTIS_ALLOWED_HOSTS).map((h) => h.toLowerCase()),
    itslClientId: c.ITSL_CLIENT_ID,
    accessTokenTtlS: c.ACCESS_TOKEN_TTL_S,
    refreshTokenTtlDays: c.REFRESH_TOKEN_TTL_DAYS,
    maxActiveUsers: c.MAX_ACTIVE_USERS,
    idleMinutes: c.IDLE_MINUTES,
    operatorContact: c.OPERATOR_CONTACT,
    owner: {
      untisQrUrl: c.UNTIS_QR_URL,
      itsl:
        c.ITSL_BASE_URL && c.ITSL_USERNAME && c.ITSL_PASSWORD
          ? { baseUrl: c.ITSL_BASE_URL, username: c.ITSL_USERNAME, password: c.ITSL_PASSWORD }
          : undefined,
    },
    shared: {
      redactionLanguage: c.REDACTION_LANGUAGE,
      redactionKeepWords: list(c.REDACTION_KEEP_WORDS).map((w) => w.toLowerCase()),
      redactTeachers: c.REDACT_TEACHERS,
      keepTeacherAbbreviations: c.KEEP_TEACHER_ABBREVIATIONS,
      teacherRoleTitles: list(c.TEACHER_ROLE_TITLES),
      absenceTexts: c.ABSENCE_TEXTS,
      timezone: c.TIMEZONE,
      maxRangeDays: c.MAX_RANGE_DAYS,
      maxFileMb: c.MAX_FILE_MB,
      cacheTtlS: c.CACHE_TTL_S,
      maxConcurrency: c.MAX_CONCURRENCY,
      minRequestIntervalMs: c.MIN_REQUEST_INTERVAL_MS,
    },
    logLevel: c.LOG_LEVEL,
  };
}

/** true if `host` equals a suffix entry without its leading dot or ends with it (".itslearning.com"). */
export function hostAllowed(host: string, suffixes: string[]): boolean {
  const h = host.toLowerCase();
  return suffixes.some((s) => (s.startsWith(".") ? h.endsWith(s) && h.length > s.length : h === s));
}
