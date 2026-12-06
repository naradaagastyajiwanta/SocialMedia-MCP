import { NotImplementedError, type PlatformAdapter } from "./types.js";

// TODO: YouTube adapter (OAuth + publish + insights). Built in a later phase.
export const youtube: PlatformAdapter = {
  platform: "youtube",
  validate: () => [],
  publish: async () => { throw new NotImplementedError("YouTube publishing"); },
};
