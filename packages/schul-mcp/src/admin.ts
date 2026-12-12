#!/usr/bin/env bun
/**
 * Admin commands (run inside the container, same environment as the server):
 *   bun run admin invite create [--days 7] [--note "text"]
 *   bun run admin invite list
 *   bun run admin user list
 *   bun run admin user delete <userId>
 * Output never contains school accounts or names; users are shown by id only.
 */
import { rmSync } from "node:fs";
import { join } from "node:path";
import { ConfigError, loadConfig } from "./config";
import { inviteCode, Keys } from "./crypto";
import { Store } from "./store";

function arg(args: string[], name: string): string | undefined {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
}

const fmt = (t: number | null) => (t ? new Date(t).toISOString().slice(0, 16).replace("T", " ") : "–");

export function runAdmin(argv: string[], store: Store, dataDir: string, out: (s: string) => void = console.log): number {
  const [group, cmd, ...rest] = argv;
  if (group === "invite" && cmd === "create") {
    const days = Number(arg(rest, "--days") ?? 7);
    if (!Number.isInteger(days) || days < 1 || days > 90) {
      out("--days must be 1–90");
      return 2;
    }
    const code = inviteCode();
    store.createInvite(code, days, arg(rest, "--note"));
    out(`Einladungscode: ${code}  (gültig ${days} Tage, einmal verwendbar)`);
    return 0;
  }
  if (group === "invite" && cmd === "list") {
    for (const i of store.listInvites()) {
      out(
        `${fmt(i.createdAt)}  bis ${fmt(i.expiresAt)}  ${i.usedAt ? `benutzt ${fmt(i.usedAt)} von ${i.usedBy}` : "offen"}  ${i.note ?? ""}`,
      );
    }
    return 0;
  }
  if (group === "user" && cmd === "list") {
    for (const u of store.listUsers()) {
      const systems = u.systems.map((s) => `${s.system}${s.status === "ok" ? "" : "(!)"}`).join(",") || "–";
      out(`${u.id}  ${u.isOwner ? "owner " : ""}seit ${fmt(u.createdAt)}  zuletzt ${fmt(u.lastSeenAt)}  ${systems}`);
    }
    return 0;
  }
  if (group === "user" && cmd === "delete" && rest[0]) {
    const id = rest[0];
    if (!/^u_[A-Za-z0-9_-]+$/.test(id) || !store.deleteUser(id)) {
      out("Unbekannter Nutzer.");
      return 1;
    }
    rmSync(join(dataDir, "users", id), { recursive: true, force: true });
    out(`Nutzer ${id} gelöscht (läuft der Server, verliert er den Zugang sofort; Zwischenspeicher im Speicher verfallen nach Leerlauf).`);
    return 0;
  }
  out("Befehle: invite create [--days N] [--note TEXT] | invite list | user list | user delete <id>");
  return 2;
}

if (import.meta.main) {
  try {
    const cfg = loadConfig();
    const store = new Store(join(cfg.dataDir, "schul-mcp.db"), new Keys(cfg.masterKey));
    const code = runAdmin(process.argv.slice(2), store, cfg.dataDir);
    store.close();
    process.exit(code);
  } catch (e) {
    process.stderr.write(`${e instanceof ConfigError ? e.message : e instanceof Error ? e.message : String(e)}\n`);
    process.exit(2);
  }
}
