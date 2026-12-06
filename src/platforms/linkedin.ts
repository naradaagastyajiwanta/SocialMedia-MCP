import { NotImplementedError, type PlatformAdapter } from "./types.js";

// TODO: LinkedIn adapter (OAuth + publish + insights). Built in a later phase.
export const linkedin: PlatformAdapter = {
  platform: "linkedin",
  validate: () => [],
  publish: async () => { throw new NotImplementedError("LinkedIn publishing"); },
};
