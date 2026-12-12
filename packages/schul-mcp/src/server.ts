#!/usr/bin/env bun
/** Entry point of the combined schul-mcp server (Streamable HTTP). */
import { createApp } from "./app";
import { type Config, ConfigError, loadConfig } from "./config";
import { startHttpServer } from "./http";
import { log, setLogLevel } from "./log";

function main() {
  let cfg: Config;
  try {
    cfg = loadConfig();
  } catch (e) {
    process.stderr.write(`${e instanceof ConfigError ? e.message : "Could not load the configuration."}\n`);
    process.exit(2);
  }
  setLogLevel(cfg.logLevel);
  const app = createApp(cfg);
  const http = startHttpServer(app);

  const timer = setInterval(() => {
    app.pool.sweep();
    app.store.pruneTokens();
  }, 60_000);

  const shutdown = async () => {
    clearInterval(timer);
    await http.stop();
    app.store.close();
    process.exit(0);
  };
  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);
}

try {
  main();
} catch (e) {
  log.error("Server start failed", { error: e instanceof Error ? e.message : String(e) });
  process.exit(1);
}
