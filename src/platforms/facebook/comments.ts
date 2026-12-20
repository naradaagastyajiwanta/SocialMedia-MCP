import { AppError } from "../../core/errors.js";
import type { PlatformComments } from "../types.js";
import type { FacebookApi } from "./api.js";

export const MAX_COMMENT = 8000;
const FB_OBJECT_ID = /^[A-Za-z0-9_-]{1,128}$/;

function wrapNetwork(message: string, e: unknown): never {
  if (e instanceof AppError && e.code === "NETWORK") {
    throw new AppError("NETWORK", message, { cause: e });
  }
  throw e;
}

export function createFacebookComments(api: FacebookApi): PlatformComments {
  const validateObjectId =
    (kind: string) =>
    (id: string): string | undefined =>
      FB_OBJECT_ID.test(id) ? undefined : `Invalid Facebook ${kind} id: ${id}`;
  const validatePostId = validateObjectId("post");
  const validateCommentId = validateObjectId("comment");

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
        .postComment(accessToken, postId, text)
        .catch((e: unknown) =>
          wrapNetwork("Could not confirm whether Facebook posted the comment. Check the Page before retrying.", e),
        );
      return { id: res.id };
    },

    async replyComment({ commentId, text, accessToken }) {
      const idProblem = validateCommentId(commentId);
      if (idProblem) throw new AppError("INVALID_INPUT", idProblem);
      const res = await api
        .postComment(accessToken, commentId, text)
        .catch((e: unknown) =>
          wrapNetwork("Could not confirm whether Facebook posted the reply. Check the Page before retrying.", e),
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
      await api.deleteObject(accessToken, commentId);
    },
  };
}
