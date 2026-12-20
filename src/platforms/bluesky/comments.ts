import { AppError } from "../../core/errors.js";
import type { PlatformComments } from "../types.js";
import type { BlueskyApi } from "./api.js";
import { detectFacets } from "./facets.js";
import { serviceUrlOf } from "./publish.js";
import { countGraphemes, MAX_GRAPHEMES } from "./validate.js";

const AT_URI = /^at:\/\/[^\s]+$/;

export function createBlueskyComments(api: BlueskyApi): PlatformComments {
  const checkUri = (uri: string) => (AT_URI.test(uri) ? undefined : `Invalid Bluesky AT-URI: ${uri}`);

  async function replyToUri(
    account: Parameters<PlatformComments["createComment"]>[0]["account"],
    targetUri: string,
    text: string,
    token: string,
  ) {
    if (!account.externalId) throw new AppError("INVALID_INPUT", "Bluesky account has no DID; reconnect it");
    const target = (await api.getPosts([targetUri])).posts[0];
    if (!target) throw new AppError("NOT_FOUND", `Bluesky post ${targetUri} not found`);
    const rootRef = target.record?.reply?.root ?? { uri: target.uri, cid: target.cid };
    const facets = detectFacets(text);
    const created = await api.createRecord(
      token,
      account.externalId,
      {
        $type: "app.bsky.feed.post",
        text,
        createdAt: new Date().toISOString(),
        reply: { root: rootRef, parent: { uri: target.uri, cid: target.cid } },
        ...(facets.length > 0 && { facets }),
      },
      serviceUrlOf(account),
    );
    return { id: created.uri };
  }

  return {
    validate(text: string): string[] {
      const problems: string[] = [];
      if (!text.trim()) problems.push("Reply text cannot be empty");
      const len = countGraphemes(text);
      if (len > MAX_GRAPHEMES) problems.push(`Reply is ${len} graphemes, the limit is ${MAX_GRAPHEMES}`);
      return problems;
    },
    validatePostId: checkUri,
    validateCommentId: checkUri,

    createComment: ({ account, postId, text, accessToken }) => replyToUri(account, postId, text, accessToken),
    replyComment: ({ account, commentId, text, accessToken }) => replyToUri(account, commentId, text, accessToken),
  };
}
