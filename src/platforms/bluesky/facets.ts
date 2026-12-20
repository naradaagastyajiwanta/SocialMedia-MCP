export interface BlueskyFacet {
  index: { byteStart: number; byteEnd: number };
  features: (
    { $type: "app.bsky.richtext.facet#link"; uri: string } | { $type: "app.bsky.richtext.facet#tag"; tag: string }
  )[];
}

const encoder = new TextEncoder();
const TOKEN_REGEX = /(https?:\/\/[^\s)>"']+)|(?<=^|\s)#([\p{L}\p{N}_]{1,64})/gu;

/** Detects URLs and #hashtags using exact UTF-8 byte offsets required by AT Protocol richtext facets. */
export function detectFacets(text: string): BlueskyFacet[] {
  const facets: BlueskyFacet[] = [];
  for (const match of text.matchAll(TOKEN_REGEX)) {
    const raw = match[0];
    const startChar = match.index ?? 0;
    const clean = raw.replace(/[.,!?;:]+$/, "");
    const byteStart = encoder.encode(text.slice(0, startChar)).byteLength;
    const byteEnd = byteStart + encoder.encode(clean).byteLength;

    if (match[1]) {
      facets.push({
        index: { byteStart, byteEnd },
        features: [{ $type: "app.bsky.richtext.facet#link", uri: clean }],
      });
    } else if (match[2]) {
      facets.push({
        index: { byteStart, byteEnd },
        features: [{ $type: "app.bsky.richtext.facet#tag", tag: match[2].replace(/[.,!?;:]+$/, "") }],
      });
    }
  }
  return facets;
}
