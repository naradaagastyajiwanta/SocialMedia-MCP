import { AppError } from "../../core/errors.js";
import type { PlatformAdapter } from "../types.js";

// Stub: the real adapter is built in a later roadmap task (see docs/SOP.md).
export const linkedinAdapter: PlatformAdapter = {
  platform: "linkedin",
  validate: () => [],
  publish: () => Promise.reject(new AppError("NOT_IMPLEMENTED", "LinkedIn publishing is not implemented yet")),
};
