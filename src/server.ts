import { loadConfigFromProcess } from "./config.js";
import { createContext } from "./context.js";
import { createApp } from "./http/app.js";

const config = loadConfigFromProcess();
const ctx = createContext(config);
const server = createApp(ctx, config.pathToken).listen(config.port, config.host, () =>
  ctx.logger.info("social-mcp listening", { host: config.host, port: config.port }),
);

function shutdown(signal: string): void {
  ctx.logger.info("shutting down", { signal });
  server.close(() => {
    ctx.close();
    process.exit(0);
  });
  setTimeout(() => process.exit(1), 10_000).unref();
}
process.on("SIGTERM", () => shutdown("SIGTERM"));
process.on("SIGINT", () => shutdown("SIGINT"));
