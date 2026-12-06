import type { PlatformAdapter } from "./types.js";
import { instagram } from "./instagram.js";
import { youtube } from "./youtube.js";
import { linkedin } from "./linkedin.js";

export const adapters: Record<string, PlatformAdapter> = Object.fromEntries(
  [instagram, youtube, linkedin].map((a) => [a.platform, a]),
);
