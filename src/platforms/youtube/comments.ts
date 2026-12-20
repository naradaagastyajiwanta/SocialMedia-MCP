import { AppError } from "../../core/errors.js";
import type { PlatformComments } from "../types.js";
import type { YoutubeApi } from "./api.js";

export const MAX_COMMENT = 10000;
const VIDEO_ID = /^[A-Za-z0-9_-]{6,20}$/;
const COMMENT_ID = /^[A-Za-z0-9_.-]{6,128}$/;

function wrapNetwork(message: string, e: unknown): never {
  if (e instanceof AppError && e.code === "NETWORK") {
    throw new AppError("NETWORK", message, { cause: e });
  }
  throw e;
}

export function createYoutubeComments(api: YoutubeApi): PlatformComments {
  const validatePostId = (postId: string): string | undefined =>
    VIDEO_ID.test(postId) ? undefined : `Invalid YouTube video id: ${postId}`;
  const validateCommentId = (commentId: string): string | undefined =>
    COMMENT_ID.test(commentId) && !commentId.includes("..") ? undefined : `Invalid YouTube comment id: ${commentId}`;

  return {
    validate(text: string): string[] {
      const problems: string[] = [];
      if (!text.trim()) problems.push("Comment text cannot be empty");
      if (text.length > MAX_COMMENT) problems.push(`Comment is ${text.length} characters, the limit is ${MAX_COMMENT}`);
      return problems;
    },

    validatePostId,
    validateCommentId,

    async createComment({ postId, text, accessToken }) {
      const idProblem = validatePostId(postId);
      if (idProblem) throw new AppError("INVALID_INPUT", idProblem);
      const res = await api
        .insertCommentThread(accessToken, postId, text)
        .catch((e: unknown) =>
          wrapNetwork("Could not confirm whether YouTube posted the comment. Check the video before retrying.", e),
        );
      return { id: res.snippet?.topLevelComment?.id ?? res.id };
    },

    async replyComment({ commentId, text, accessToken }) {
      const idProblem = validateCommentId(commentId);
      if (idProblem) throw new AppError("INVALID_INPUT", idProblem);
      const res = await api
        .insertCommentReply(accessToken, commentId, text)
        .catch((e: unknown) =>
          wrapNetwork("Could not confirm whether YouTube posted the reply. Check the video before retrying.", e),
        );
      return { id: res.id };
    },

    async deleteComment({ commentId, accessToken }) {
      const idProblem = validateCommentId(commentId);
      if (idProblem) throw new AppError("INVALID_INPUT", idProblem);
      await api.deleteComment(accessToken, commentId);
    },
  };
}
