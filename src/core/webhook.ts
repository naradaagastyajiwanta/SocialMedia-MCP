import { request as httpsRequest } from "node:https";
import { isIP } from "node:net";
import type { Logger } from "./logger.js";
import { createSafeLookup, isPublicIp } from "./media-download.js";

const safeLookup = createSafeLookup() as NonNullable<Parameters<typeof httpsRequest>[1]>["lookup"];
const TIMEOUT_MS = 5_000;

export interface WebhookNotifier {
  send(event: string, payload: Record<string, unknown>): Promise<void>;
}

function validateWebhookUrl(raw: string): URL | undefined {
  try {
    const url = new URL(raw);
    if (url.protocol !== "https:" || url.username || url.password) return undefined;
    const host = url.hostname.replace(/^\[|\]$/g, "");
    if (isIP(host) && !isPublicIp(host)) return undefined;
    return url;
  } catch {
    return undefined;
  }
}

/**
 * Optional HTTPS-only, SSRF-guarded webhook notifier.
 * Errors are logged as warnings and never break publishing or scheduler ticks.
 */
export function createWebhookNotifier(webhookUrl: string | undefined, logger: Logger): WebhookNotifier {
  const target = webhookUrl ? validateWebhookUrl(webhookUrl) : undefined;
  if (webhookUrl && !target) {
    logger.warn("webhook url rejected (must be a public https URL)");
  }

  return {
    async send(event, payload) {
      if (!target) return;
      const body = JSON.stringify({ event, at: new Date().toISOString(), ...payload });
      try {
        await new Promise<void>((resolve, reject) => {
          const req = httpsRequest(
            target,
            {
              method: "POST",
              lookup: safeLookup,
              timeout: TIMEOUT_MS,
              headers: {
                "content-type": "application/json",
                "content-length": String(Buffer.byteLength(body)),
                "user-agent": "social-mcp/0.1",
              },
            },
            (res) => {
              res.resume();
              if ((res.statusCode ?? 0) >= 400) {
                reject(new Error(`webhook answered HTTP ${res.statusCode}`));
              } else {
                resolve();
              }
            },
          );
          req.on("timeout", () => req.destroy(new Error("webhook timed out")));
          req.on("error", reject);
          req.end(body);
        });
      } catch (e) {
        logger.warn("webhook delivery failed", { event, error: e });
      }
    },
  };
}
