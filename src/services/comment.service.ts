import { AppError } from "../core/errors.js";
import type { Account } from "../domain/types.js";
import type { AdapterMap } from "../platforms/registry.js";
import type { PlatformComments } from "../platforms/types.js";
import type { AccountsRepo } from "../store/accounts.repo.js";
import type { AuditRepo } from "../store/audit.repo.js";
import type { ConfirmationsRepo } from "../store/confirmations.repo.js";
import type { TokenService } from "./token.service.js";

export interface CommentServiceDeps {
  accounts: AccountsRepo;
  adapters: AdapterMap;
  audit: AuditRepo;
  tokens: TokenService;
  confirmations: ConfirmationsRepo;
}

export interface CreateCommentPreview {
  preview: true;
  confirmationToken: string;
  note: string;
  willComment: { account: string; postId: string; text: string };
}

export interface ReplyCommentPreview {
  preview: true;
  confirmationToken: string;
  note: string;
  willReply: { account: string; commentId: string; text: string };
}

export interface PostedComment {
  ok: true;
  id: string;
  account: string;
  postId?: string;
  parentCommentId?: string;
}

const PREVIEW_NOTE = "Nothing was posted. Re-run with confirm=true and confirmation_token after the user approves.";

function validateTextAndTarget(
  comments: PlatformComments,
  text: string,
  kind: "post" | "comment",
  targetId: string,
): string {
  const clean = text.trim();
  const problems = comments.validate(clean);
  const idProblem = kind === "post" ? comments.validatePostId?.(targetId) : comments.validateCommentId?.(targetId);
  if (idProblem) problems.unshift(idProblem);
  if (problems.length > 0) throw new AppError("INVALID_INPUT", `Comment not allowed:\n- ${problems.join("\n- ")}`);
  return clean;
}

export function createCommentService({ accounts, adapters, audit, tokens, confirmations }: CommentServiceDeps) {
  function resolve(accountId: string): { account: Account; comments: PlatformComments } {
    const account = accounts.get(accountId);
    if (!account) throw new AppError("NOT_FOUND", `Account ${accountId} not found`);
    const comments = adapters[account.platform]?.comments;
    if (!comments) throw new AppError("NOT_IMPLEMENTED", `Commenting on ${account.platform} is not supported`);
    return { account, comments };
  }

  function requireToken(action: string, payload: unknown, token?: string): void {
    if (!token || !confirmations.consume(token, action, payload)) {
      throw new AppError(
        "INVALID_INPUT",
        `Invalid, missing, or expired confirmation_token. Call ${action} with confirm=false first to get a preview.`,
      );
    }
  }

  return {
    previewCreate(input: { accountId: string; postId: string; text: string }): CreateCommentPreview {
      const { account, comments } = resolve(input.accountId);
      const clean = validateTextAndTarget(comments, input.text, "post", input.postId);
      const confirmationToken = confirmations.issue("create_comment", {
        accountId: account.id,
        postId: input.postId,
        text: clean,
      });
      return {
        preview: true,
        confirmationToken,
        note: PREVIEW_NOTE,
        willComment: { account: `${account.platform}/${account.handle}`, postId: input.postId, text: clean },
      };
    },

    async create(input: {
      accountId: string;
      postId: string;
      text: string;
      confirmationToken: string;
    }): Promise<PostedComment> {
      const { account, comments } = resolve(input.accountId);
      const clean = validateTextAndTarget(comments, input.text, "post", input.postId);
      requireToken(
        "create_comment",
        { accountId: account.id, postId: input.postId, text: clean },
        input.confirmationToken,
      );
      const res = await comments.createComment({
        account,
        postId: input.postId,
        text: clean,
        accessToken: await tokens.freshAccessToken(account),
      });
      audit.record("create_comment", {
        accountId: account.id,
        platform: account.platform,
        postId: input.postId,
        commentId: res.id,
      });
      return { ok: true, id: res.id, account: `${account.platform}/${account.handle}`, postId: input.postId };
    },

    previewReply(input: { accountId: string; commentId: string; text: string }): ReplyCommentPreview {
      const { account, comments } = resolve(input.accountId);
      const clean = validateTextAndTarget(comments, input.text, "comment", input.commentId);
      const confirmationToken = confirmations.issue("reply_comment", {
        accountId: account.id,
        commentId: input.commentId,
        text: clean,
      });
      return {
        preview: true,
        confirmationToken,
        note: PREVIEW_NOTE,
        willReply: { account: `${account.platform}/${account.handle}`, commentId: input.commentId, text: clean },
      };
    },

    async reply(input: {
      accountId: string;
      commentId: string;
      text: string;
      confirmationToken: string;
    }): Promise<PostedComment> {
      const { account, comments } = resolve(input.accountId);
      const clean = validateTextAndTarget(comments, input.text, "comment", input.commentId);
      requireToken(
        "reply_comment",
        { accountId: account.id, commentId: input.commentId, text: clean },
        input.confirmationToken,
      );
      const res = await comments.replyComment({
        account,
        commentId: input.commentId,
        text: clean,
        accessToken: await tokens.freshAccessToken(account),
      });
      audit.record("reply_comment", {
        accountId: account.id,
        platform: account.platform,
        commentId: input.commentId,
        replyId: res.id,
      });
      return {
        ok: true,
        id: res.id,
        account: `${account.platform}/${account.handle}`,
        parentCommentId: input.commentId,
      };
    },

    previewModerate(input: { accountId: string; commentId: string; action: "hide" | "unhide" | "delete" }) {
      const { account, comments } = resolve(input.accountId);
      const idProblem = comments.validateCommentId?.(input.commentId);
      if (idProblem) throw new AppError("INVALID_INPUT", idProblem);
      if (input.action === "delete" && !comments.deleteComment) {
        throw new AppError("NOT_IMPLEMENTED", `Deleting comments on ${account.platform} is not supported`);
      }
      if ((input.action === "hide" || input.action === "unhide") && !comments.hideComment) {
        throw new AppError("NOT_IMPLEMENTED", `Hiding comments on ${account.platform} is not supported`);
      }
      const confirmationToken = confirmations.issue("moderate_comment", {
        accountId: account.id,
        commentId: input.commentId,
        action: input.action,
      });
      return {
        preview: true as const,
        confirmationToken,
        note: "Nothing was changed. Re-run moderate_comment with confirm=true and confirmation_token after user approval.",
        willModerate: {
          account: `${account.platform}/${account.handle}`,
          commentId: input.commentId,
          action: input.action,
        },
      };
    },

    async moderate(input: {
      accountId: string;
      commentId: string;
      action: "hide" | "unhide" | "delete";
      confirmationToken: string;
    }): Promise<{ ok: true; account: string; commentId: string; action: "hide" | "unhide" | "delete" }> {
      const { account, comments } = resolve(input.accountId);
      const idProblem = comments.validateCommentId?.(input.commentId);
      if (idProblem) throw new AppError("INVALID_INPUT", idProblem);
      requireToken(
        "moderate_comment",
        { accountId: account.id, commentId: input.commentId, action: input.action },
        input.confirmationToken,
      );
      const accessToken = await tokens.freshAccessToken(account);
      if (input.action === "delete") {
        if (!comments.deleteComment) {
          throw new AppError("NOT_IMPLEMENTED", `Deleting comments on ${account.platform} is not supported`);
        }
        await comments.deleteComment({ account, commentId: input.commentId, accessToken });
      } else {
        if (!comments.hideComment) {
          throw new AppError("NOT_IMPLEMENTED", `Hiding comments on ${account.platform} is not supported`);
        }
        await comments.hideComment({
          account,
          commentId: input.commentId,
          hide: input.action === "hide",
          accessToken,
        });
      }
      audit.record("moderate_comment", {
        accountId: account.id,
        platform: account.platform,
        commentId: input.commentId,
        action: input.action,
      });
      return {
        ok: true,
        account: `${account.platform}/${account.handle}`,
        commentId: input.commentId,
        action: input.action,
      };
    },
  };
}
export type CommentService = ReturnType<typeof createCommentService>;
