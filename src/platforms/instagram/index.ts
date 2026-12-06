import { AppError } from "../../core/errors.js";
import type { PlatformAdapter } from "../types.js";

// Stub: the real adapter is built in a later roadmap task (see docs/SOP.md).
export const instagramAdapter: PlatformAdapter = {
  platform: "instagram",
  validate: () => [],
  publish: () => Promise.reject(new AppError("NOT_IMPLEMENTED", "Instagram publishing is not implemented yet")),
};
