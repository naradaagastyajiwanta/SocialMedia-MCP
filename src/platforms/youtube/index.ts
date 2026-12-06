import { AppError } from "../../core/errors.js";
import type { PlatformAdapter } from "../types.js";

// Stub: the real adapter is built in a later roadmap task (see docs/SOP.md).
export const youtubeAdapter: PlatformAdapter = {
  platform: "youtube",
  validate: () => [],
  publish: () => Promise.reject(new AppError("NOT_IMPLEMENTED", "YouTube publishing is not implemented yet")),
};
