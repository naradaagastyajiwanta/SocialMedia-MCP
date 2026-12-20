import { AppError } from "../../core/errors.js";
import type { PlatformComments } from "../types.js";
import type { InstagramApi } from "./api.js";

export const MAX_COMMENT = 2200;
const IG_ID = /^\d+$/;

function wrapNetwork(message: string, e: unknown): never {
  if (e instanceof AppError && e.code === "NETWORK") {
    throw new AppError("NETWORK", message, { cause: e });
  }
  throw e;
}

export function createInstagramComments(api: InstagramApi): PlatformComments {
  const validatePostId = (postId: string): string | undefined =>
    IG_ID.test(postId) ? undefined : "Invalid Instagram media id (expected digits from list_posts)";
  const validateCommentId = (commentId: string): string | undefined =>
    IG_ID.test(commentId) ? undefined : "Invalid Instagram comment id (expected digits from list_comments)";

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
        .createComment(accessToken, postId, text)
        .catch((e: unknown) =>
          wrapNetwork("Could not confirm whether Instagram posted the comment. Check the post before retrying.", e),
        );
      return { id: res.id };
    },

    async replyComment({ commentId, text, accessToken }) {
      const idProblem = validateCommentId(commentId);
      if (idProblem) throw new AppError("INVALID_INPUT", idProblem);
      const res = await api
        .replyComment(accessToken, commentId, text)
        .catch((e: unknown) =>
          wrapNetwork("Could not confirm whether Instagram posted the reply. Check the post before retrying.", e),
        );
      return { id: res.id };
    },

    async hideComment({ commentId, hide, accessToken }) {
      const idProblem = validateCommentId(commentId);
      if (idProblem) throw new AppError("INVALID_INPUT", idProblem);
      await api.hideComment(accessToken, commentId, hide);
    },

    async deleteComment({ commentId, accessToken }) {
      const idProblem = validateCommentId(commentId);
      if (idProblem) throw new AppError("INVALID_INPUT", idProblem);
      await api.deleteComment(accessToken, commentId);
    },
  };
}
