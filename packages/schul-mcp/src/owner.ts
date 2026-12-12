/**
 * Owner bootstrap: the owner user (static admin key) and the owner's school accounts from the environment.
 * Lets the existing automation (briefing, Claude Code with MCP_API_KEY) keep working without OAuth.
 */

import { normalizeBaseUrl } from "itslearning-mcp";
import { parseQr } from "untis-mcp";
import type { Config } from "./config";
import { itslIdentity, untisIdentity } from "./connect";
import { log } from "./log";
import type { AccountPool } from "./pool";
import type { Store } from "./store";
import { CONSENT_VERSION } from "./web/texts";

export function bootstrapOwner(cfg: Config, store: Store, pool: AccountPool): string {
  let owner = store.ownerUser();
  if (!owner) {
    owner = store.createUser({ isOwner: true, consentVersion: CONSENT_VERSION });
    log.info("Owner user created");
  }

  if (cfg.owner.untisQrUrl) {
    const qr = parseQr(cfg.owner.untisQrUrl);
    const identity = untisIdentity(store, qr);
    store.saveAccount(owner.id, "untis", identity, qr);
  }

  if (cfg.owner.itsl) {
    const baseUrl = normalizeBaseUrl(cfg.owner.itsl.baseUrl);
    const username = cfg.owner.itsl.username;
    const identity = itslIdentity(store, baseUrl, username);
    const existing = store.getAccount(owner.id, "itslearning");
    const sameAccount = existing && itslIdentity(store, existing.data.baseUrl, existing.data.username) === identity;
    if (!sameAccount) {
      // No refresh token yet: the first tool call logs in with the password from the environment
      store.saveAccount(owner.id, "itslearning", identity, { baseUrl, username, personId: 0, refreshToken: "" });
    } else if (existing.status !== "ok") {
      store.setAccountStatus(owner.id, "itslearning", "ok"); // the password allows a fresh login
    }
    pool.setOwnerItslPassword(identity, cfg.owner.itsl.password);
  }
  pool.invalidate(owner.id);
  return owner.id;
}
