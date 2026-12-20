import { AppError } from "../../core/errors.js";
import type { PlatformComments } from "../types.js";
import type { ThreadsApi } from "./api.js";

const MAX_REPLY = 500;
const THREADS_ID = /^\d+$/;

export function createThreadsComments(api: ThreadsApi): PlatformComments {
  const checkId = (label: string) => (id: string) =>
    THREADS_ID.test(id) ? undefined : `Invalid Threads ${label} id (expected digits)`;
  const validatePostId = checkId("post");
  const validateCommentId = checkId("reply");

  async function publishReply(userId: string, accessToken: string, replyToId: string, text: string) {
    const container = await api.createContainer(accessToken, userId, {
      media_type: "TEXT",
      text,
      reply_to_id: replyToId,
    });
    const published = await api.publishContainer(accessToken, userId, container.id);
    return { id: published.id };
  }

  return {
    validate(text: string): string[] {
      const problems: string[] = [];
      if (!text.trim()) problems.push("Reply text cannot be empty");
      if (text.length > MAX_REPLY) problems.push(`Reply is ${text.length} characters, the limit is ${MAX_REPLY}`);
      return problems;
    },
    validatePostId,
    validateCommentId,

    async createComment({ account, postId, text, accessToken }) {
      if (!account.externalId) throw new AppError("INVALID_INPUT", "Threads account has no id; reconnect it");
      const problem = validatePostId(postId);
      if (problem) throw new AppError("INVALID_INPUT", problem);
      return publishReply(account.externalId, accessToken, postId, text);
    },

    async replyComment({ account, commentId, text, accessToken }) {
      if (!account.externalId) throw new AppError("INVALID_INPUT", "Threads account has no id; reconnect it");
      const problem = validateCommentId(commentId);
      if (problem) throw new AppError("INVALID_INPUT", problem);
      return publishReply(account.externalId, accessToken, commentId, text);
    },

    async hideComment({ commentId, hide, accessToken }) {
      const problem = validateCommentId(commentId);
      if (problem) throw new AppError("INVALID_INPUT", problem);
      await api.manageReply(accessToken, commentId, hide);
    },

    async deleteComment({ commentId, accessToken }) {
      const problem = validateCommentId(commentId);
      if (problem) throw new AppError("INVALID_INPUT", problem);
      await api.deleteMedia(accessToken, commentId);
    },
  };
}
