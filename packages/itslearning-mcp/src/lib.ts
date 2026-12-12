/**
 * Library entry point: lets other servers (the combined schul-mcp server) host itslearning accounts
 * and register the itslearning tools without the standalone HTTP/stdio entry point.
 */
import { ApiClient } from "./api/client";
import { Itslearning } from "./api/endpoints";
import { Limiter } from "./api/limiter";
import { detectLoginMode } from "./auth/loginMode";
import { TokenStore } from "./auth/tokenStore";
import { DEFAULT_CLIENT_ID, normalizeBaseUrl } from "./config";
import { ToolError } from "./errors";
import { forgetSecret } from "./log";

export { Limiter } from "./api/limiter";
export { type AccountConfig, type AccountDeps, createAccount, INSTRUCTIONS, registerItslearningTools } from "./app";
export type { TokenPersistence } from "./auth/tokenStore";
export { type Config, DEFAULT_CLIENT_ID, normalizeBaseUrl } from "./config";
export type { AppContext } from "./context";
export { type ErrorCode, ToolError } from "./errors";
export { forgetSecret, registerSecret, scrub, setLogLevel } from "./log";
export { LANGUAGES, type Language } from "./redaction/labels";

export type ConnectResult = {
  /** Rotating refresh token – store it encrypted, never log it. */
  refreshToken: string;
  /** itslearning person id of the account (identifies the account within the instance). */
  personId: number;
};

/**
 * Logs in once with user name and password and returns the refresh token. The password is not kept.
 * Errors are ToolErrors: AUTH_FAILED (wrong credentials, fatal), SSO_NOT_SUPPORTED, UPSTREAM_ERROR.
 */
export async function connectWithPassword(
  input: { baseUrl: string; username: string; password: string; clientId?: string },
  fetchImpl: typeof fetch = fetch,
): Promise<ConnectResult> {
  const baseUrl = normalizeBaseUrl(input.baseUrl);
  let refreshToken: string | undefined;
  const store = new TokenStore(
    {
      baseUrl,
      username: input.username,
      password: input.password,
      clientId: input.clientId ?? DEFAULT_CLIENT_ID,
      dataDir: "",
      persistence: {
        load: async () => undefined,
        save: async (t) => {
          refreshToken = t;
        },
      },
    },
    fetchImpl,
  );
  const limiter = new Limiter(1, 0);
  const it = new Itslearning(
    new ApiClient({ baseUrl, cacheTtlS: 0, maxConcurrency: 1, minRequestIntervalMs: 0 }, store, fetchImpl, undefined, limiter),
  );
  let person: { PersonId: number };
  try {
    person = await it.person();
  } catch (e) {
    forgetSecret(input.password); // attempted passwords must not pile up in the scrubber (nor blank out log text)
    if (e instanceof ToolError && e.code === "AUTH_FAILED" && (await detectLoginMode(baseUrl, fetchImpl)) === "federated-only") {
      throw new ToolError(
        "SSO_NOT_SUPPORTED",
        "This itslearning instance only offers login via an external identity provider (single sign-on), which is not supported.",
        undefined,
        true,
      );
    }
    throw e;
  }
  forgetSecret(input.password); // used once, never stored
  if (!refreshToken) throw new ToolError("UPSTREAM_ERROR", "itslearning did not return a refresh token.");
  return { refreshToken, personId: person.PersonId };
}
