import type { Account, DraftContent, PlatformOverride } from "./types.js";

/**
 * Merges base draft caption/options with per-platform (`overrides[platform]`)
 * and per-account (`overrides[accountId]`) overrides. Account-level wins over platform-level.
 */
export function resolveDraftForAccount(
  draft: DraftContent & { overrides?: Record<string, PlatformOverride> },
  account: Pick<Account, "id" | "platform">,
): DraftContent {
  const byPlatform = draft.overrides?.[account.platform];
  const byAccount = draft.overrides?.[account.id];
  if (!byPlatform && !byAccount) {
    return { caption: draft.caption, media: draft.media, options: draft.options };
  }
  return {
    caption: byAccount?.caption ?? byPlatform?.caption ?? draft.caption,
    media: draft.media,
    options: {
      ...draft.options,
      ...(byPlatform?.options ?? {}),
      ...(byAccount?.options ?? {}),
    },
  };
}
