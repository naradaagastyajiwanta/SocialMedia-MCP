import { loadConfigFromProcess } from "./config.js";
import { createContext } from "./context.js";

const config = loadConfigFromProcess();
const ctx = createContext(config);

const recovered = ctx.drafts.recoverStalePublishing();
if (recovered.length > 0) {
  ctx.logger.warn("worker recovered stale publishing drafts", { count: recovered.length });
}

const intervalMs = config.schedulerIntervalSeconds * 1000;
const tick = () =>
  ctx.schedulerService.tick().catch((e: unknown) => ctx.logger.error("scheduler tick failed", { error: e }));

ctx.logger.info("social-mcp worker started", { intervalSeconds: config.schedulerIntervalSeconds });
void tick();
const timer = setInterval(() => void tick(), intervalMs);

function shutdown(signal: string): void {
  ctx.logger.info("worker shutting down", { signal });
  clearInterval(timer);
  void ctx.publishService.waitAll().finally(() => {
    ctx.close();
    process.exit(0);
  });
  setTimeout(() => process.exit(1), 10_000).unref();
}
process.on("SIGTERM", () => shutdown("SIGTERM"));
process.on("SIGINT", () => shutdown("SIGINT"));
