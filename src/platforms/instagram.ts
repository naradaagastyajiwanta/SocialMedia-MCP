import { NotImplementedError, type PlatformAdapter } from "./types.js";

// TODO: Instagram adapter (OAuth + publish + insights). Built in a later phase.
export const instagram: PlatformAdapter = {
  platform: "instagram",
  validate: () => [],
  publish: async () => { throw new NotImplementedError("Instagram publishing"); },
};
