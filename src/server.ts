import { loadConfigFromProcess } from "./config.js";
import { createContext } from "./context.js";
import { createApp } from "./http/app.js";

const config = loadConfigFromProcess();
const ctx = createContext(config);

const recovered = ctx.drafts.recoverStalePublishing();
if (recovered.length > 0) {
  ctx.logger.warn("recovered stale publishing drafts", { count: recovered.length, ids: recovered.map((d) => d.id) });
}

const server = createApp(ctx, config.pathToken).listen(config.port, config.host, () =>
  ctx.logger.info("social-mcp listening", { host: config.host, port: config.port }),
);
// Allow large video uploads (up to 300 MB) on slow connections without hitting Node's 5-minute default timeout.
server.requestTimeout = 15 * 60 * 1000;
server.headersTimeout = 60_000;

// Long-lived tokens expire after ~60 days; refresh the ones nearing expiry a few times a day.
const REFRESH_EVERY_MS = 6 * 3600 * 1000;
const refreshTimer = setInterval(() => {
  ctx.oauthService.refreshExpiring().catch((e: unknown) => ctx.logger.error("token refresh run failed", { error: e }));
}, REFRESH_EVERY_MS);
refreshTimer.unref();

// Remove expired uploaded media (also once at startup, so files left by a crash are cleaned).
const purge = () =>
  ctx.mediaService.purge().catch((e: unknown) => ctx.logger.error("media purge failed", { error: e }));
void purge();
const purgeTimer = setInterval(() => void purge(), 10 * 60 * 1000);
purgeTimer.unref();

const schedulerTimer = setInterval(() => {
  ctx.schedulerService.tick().catch((e: unknown) => ctx.logger.error("scheduler tick failed", { error: e }));
}, config.schedulerIntervalSeconds * 1000);
schedulerTimer.unref();

function shutdown(signal: string): void {
  ctx.logger.info("shutting down", { signal });
  clearInterval(refreshTimer);
  clearInterval(purgeTimer);
  clearInterval(schedulerTimer);
  server.close(() => {
    void ctx.publishService.waitAll().finally(() => {
      ctx.close();
      process.exit(0);
    });
  });
  setTimeout(() => process.exit(1), 10_000).unref();
}
process.on("SIGTERM", () => shutdown("SIGTERM"));
process.on("SIGINT", () => shutdown("SIGINT"));
