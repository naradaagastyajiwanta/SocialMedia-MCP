import { AppError } from "../core/errors.js";
import type { Account } from "../domain/types.js";
import type { AdapterMap } from "../platforms/registry.js";
import type { PlatformComments } from "../platforms/types.js";
import type { AccountsRepo } from "../store/accounts.repo.js";
import type { AuditRepo } from "../store/audit.repo.js";
import type { TokenService } from "./token.service.js";

export interface CommentServiceDeps {
  accounts: AccountsRepo;
  adapters: AdapterMap;
  audit: AuditRepo;
  tokens: TokenService;
}

export interface CreateCommentPreview {
  preview: true;
  note: string;
  willComment: { account: string; postId: string; text: string };
}

export interface ReplyCommentPreview {
  preview: true;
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

const PREVIEW_NOTE = "Nothing was posted. Re-run with confirm=true after the user approves.";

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

export function createCommentService({ accounts, adapters, audit, tokens }: CommentServiceDeps) {
  function resolve(accountId: string): { account: Account; comments: PlatformComments } {
    const account = accounts.get(accountId);
    if (!account) throw new AppError("NOT_FOUND", `Account ${accountId} not found`);
    const comments = adapters[account.platform]?.comments;
    if (!comments) throw new AppError("NOT_IMPLEMENTED", `Commenting on ${account.platform} is not supported`);
    return { account, comments };
  }

  return {
    previewCreate(input: { accountId: string; postId: string; text: string }): CreateCommentPreview {
      const { account, comments } = resolve(input.accountId);
      const clean = validateTextAndTarget(comments, input.text, "post", input.postId);
      return {
        preview: true,
        note: PREVIEW_NOTE,
        willComment: { account: `${account.platform}/${account.handle}`, postId: input.postId, text: clean },
      };
    },

    async create(input: { accountId: string; postId: string; text: string }): Promise<PostedComment> {
      const { account, comments } = resolve(input.accountId);
      const clean = validateTextAndTarget(comments, input.text, "post", input.postId);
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
      return {
        preview: true,
        note: PREVIEW_NOTE,
        willReply: { account: `${account.platform}/${account.handle}`, commentId: input.commentId, text: clean },
      };
    },

    async reply(input: { accountId: string; commentId: string; text: string }): Promise<PostedComment> {
      const { account, comments } = resolve(input.accountId);
      const clean = validateTextAndTarget(comments, input.text, "comment", input.commentId);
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
  };
}
export type CommentService = ReturnType<typeof createCommentService>;
