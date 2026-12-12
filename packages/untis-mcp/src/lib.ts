/**
 * Library entry point: lets other servers (the combined schul-mcp server) host WebUntis accounts
 * and register the WebUntis tools without the standalone HTTP/stdio entry point.
 */
import { Limiter } from "./api/limiter";
import { UntisSession } from "./auth/session";
import { ConfigError, parseQrUrl } from "./config";
import { ToolError } from "./errors";

export { Limiter } from "./api/limiter";
export { type AccountConfig, type AccountDeps, createAccount, INSTRUCTIONS, registerUntisTools } from "./app";
export { type Config, type Login, normalizeBaseUrl, parseQrUrl } from "./config";
export type { AppContext } from "./context";
export { type ErrorCode, ToolError } from "./errors";
export { forgetSecret, registerSecret, scrub, setLogLevel } from "./log";
export { LANGUAGES, type Language } from "./redaction/labels";

export type QrAccount = { baseUrl: string; school: string; username: string; secret: string };

/** Parses an Untis Mobile QR link; invalid input → ToolError INVALID_INPUT (message safe to show). */
export function parseQr(qr: string): QrAccount {
  try {
    return parseQrUrl(qr);
  } catch (e) {
    throw new ToolError("INVALID_INPUT", e instanceof ConfigError ? e.issues.join("; ") : "Invalid QR code link.");
  }
}

/**
 * Verifies an Untis Mobile QR link by logging in once (app secret / TOTP).
 * Errors are ToolErrors: INVALID_INPUT, AUTH_FAILED (fatal), UPSTREAM_ERROR.
 */
export async function verifyQr(qr: string, fetchImpl: typeof fetch = fetch): Promise<QrAccount> {
  const account = parseQr(qr);
  const session = new UntisSession({
    baseUrl: account.baseUrl,
    school: account.school,
    username: account.username,
    login: { kind: "secret", secret: account.secret },
    limiter: new Limiter(1, 0),
    fetchImpl,
  });
  await session.login();
  return account;
}
