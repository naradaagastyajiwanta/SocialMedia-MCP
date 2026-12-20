import { AppError } from "../core/errors.js";
import type { Account } from "../domain/types.js";
import type { AdapterMap } from "../platforms/registry.js";
import type { AccountsRepo } from "../store/accounts.repo.js";
import type { DraftsRepo } from "../store/drafts.repo.js";
import type { MetricSnapshot, SnapshotsRepo } from "../store/snapshots.repo.js";
import type { TokenService } from "./token.service.js";

export interface AnalyticsServiceDeps {
  accounts: AccountsRepo;
  drafts: DraftsRepo;
  snapshots: SnapshotsRepo;
  adapters: AdapterMap;
  tokens: TokenService;
}

const toMetricsMap = (insights: { name: string; value: number }[]): Record<string, number> =>
  Object.fromEntries(insights.map((i) => [i.name, i.value]));

const engagementRate = (m: Record<string, number>): number => {
  const views = Math.max(m["views"] ?? m["reach"] ?? m["post_media_view"] ?? 0, 1);
  const interactions =
    (m["likes"] ?? 0) + (m["comments"] ?? m["replies"] ?? 0) + (m["shares"] ?? m["reposts"] ?? 0) + (m["saved"] ?? 0);
  return Math.round((interactions / views) * 10_000) / 100;
};

const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"] as const;

export function createAnalyticsService({ accounts, drafts, snapshots, adapters, tokens }: AnalyticsServiceDeps) {
  async function captureOne(account: Account, postId: string, draftId?: string): Promise<MetricSnapshot> {
    const reader = adapters[account.platform]?.read;
    if (!reader) {
      throw new AppError("NOT_IMPLEMENTED", `Reading insights from ${account.platform} is not available`);
    }
    const insights = await reader.getPostInsights(
      { account, accessToken: await tokens.freshAccessToken(account) },
      postId,
    );
    return snapshots.record({
      accountId: account.id,
      platform: account.platform,
      postId,
      draftId: draftId ?? null,
      metrics: toMetricsMap(insights),
    });
  }

  return {
    async captureSnapshot(input: { accountId?: string; postId?: string; draftId?: string }) {
      if (input.draftId) {
        const draft = drafts.get(input.draftId);
        if (!draft) throw new AppError("NOT_FOUND", `Draft ${input.draftId} not found`);
        const captured: MetricSnapshot[] = [];
        const skipped: { accountId: string; reason: string }[] = [];
        for (const [accountId, result] of Object.entries(draft.results)) {
          if (!result.ok || !result.postId || result.deletedAt) continue;
          const account = accounts.get(accountId);
          if (!account) {
            skipped.push({ accountId, reason: "account removed" });
            continue;
          }
          try {
            captured.push(await captureOne(account, result.postId, draft.id));
          } catch (e) {
            skipped.push({ accountId, reason: e instanceof Error ? e.message : "failed" });
          }
        }
        return { draftId: draft.id, captured, skipped };
      }

      if (!input.accountId || !input.postId) {
        throw new AppError("INVALID_INPUT", "Provide either draft_id or both account_id and post_id");
      }
      const account = accounts.get(input.accountId);
      if (!account) throw new AppError("NOT_FOUND", `Account ${input.accountId} not found`);
      return captureOne(account, input.postId);
    },

    async crossPlatformSummary(input: { draftId?: string; accountIds?: string[]; limit?: number }) {
      if (input.draftId) {
        const draft = drafts.get(input.draftId);
        if (!draft) throw new AppError("NOT_FOUND", `Draft ${input.draftId} not found`);
        const rows = [];
        for (const [accountId, result] of Object.entries(draft.results)) {
          if (!result.ok || !result.postId || result.deletedAt) continue;
          const account = accounts.get(accountId);
          if (!account) continue;
          const reader = adapters[account.platform]?.read;
          if (!reader) continue;
          try {
            const live = toMetricsMap(
              await reader.getPostInsights(
                { account, accessToken: await tokens.freshAccessToken(account) },
                result.postId,
              ),
            );
            const prev = snapshots.byPost(accountId, result.postId, 1)[0];
            const delta = prev
              ? Object.fromEntries(Object.entries(live).map(([k, v]) => [k, v - (prev.metrics[k] ?? 0)]))
              : undefined;
            rows.push({
              account: `${account.platform}/${account.handle}`,
              postId: result.postId,
              metrics: live,
              engagementRatePct: engagementRate(live),
              ...(delta && { deltaSinceLastSnapshot: delta }),
            });
          } catch {
            // Skip failing platforms so partial summary still returns.
          }
        }
        return { draftId: draft.id, posts: rows };
      }

      const targetAccounts = input.accountIds
        ? input.accountIds.map((id) => accounts.get(id)).filter((a): a is Account => Boolean(a))
        : accounts.list();
      const limit = Math.max(1, Math.min(input.limit ?? 10, 50));
      const perAccount = [];
      for (const account of targetAccounts) {
        const reader = adapters[account.platform]?.read;
        if (!reader) continue;
        try {
          const accessToken = await tokens.freshAccessToken(account);
          const posts = await reader.listPosts({ account, accessToken }, { limit });
          const totalLikes = posts.reduce((s, p) => s + (p.likes ?? 0), 0);
          const totalComments = posts.reduce((s, p) => s + (p.comments ?? 0), 0);
          perAccount.push({
            account: `${account.platform}/${account.handle}`,
            postCount: posts.length,
            totalLikes,
            totalComments,
            avgEngagementPerPost:
              posts.length > 0 ? Math.round(((totalLikes + totalComments) / posts.length) * 10) / 10 : 0,
          });
        } catch {
          // Skip unavailable accounts.
        }
      }
      return { accounts: perAccount };
    },

    async bestTimes(input: { accountId: string; timezone?: string; samplePosts?: number }) {
      const account = accounts.get(input.accountId);
      if (!account) throw new AppError("NOT_FOUND", `Account ${input.accountId} not found`);
      const reader = adapters[account.platform]?.read;
      if (!reader) {
        throw new AppError("NOT_IMPLEMENTED", `Reading posts from ${account.platform} is not available`);
      }
      const timezone = input.timezone?.trim() || account.preset?.timezone || "UTC";
      const fmt = new Intl.DateTimeFormat("en-US", {
        timeZone: timezone,
        weekday: "short",
        hour: "2-digit",
        hour12: false,
      });
      const posts = await reader.listPosts(
        { account, accessToken: await tokens.freshAccessToken(account) },
        { limit: Math.max(1, Math.min(input.samplePosts ?? 50, 50)) },
      );

      const buckets = new Map<string, { day: string; hour: number; count: number; totalEngagement: number }>();
      for (const p of posts) {
        if (!p.postedAt) continue;
        const d = new Date(p.postedAt);
        if (!Number.isFinite(d.getTime())) continue;
        const parts = fmt.formatToParts(d);
        const weekday = parts.find((x) => x.type === "weekday")?.value ?? DAYS[d.getUTCDay()]!;
        const hour = Number(parts.find((x) => x.type === "hour")?.value ?? d.getUTCHours()) % 24;
        const key = `${weekday}-${String(hour).padStart(2, "0")}`;
        const cur = buckets.get(key) ?? { day: weekday, hour, count: 0, totalEngagement: 0 };
        cur.count++;
        cur.totalEngagement += (p.likes ?? 0) + (p.comments ?? 0);
        buckets.set(key, cur);
      }

      const windows = [...buckets.values()]
        .map((b) => ({
          day: b.day,
          hour: b.hour,
          posts: b.count,
          avgEngagement: Math.round((b.totalEngagement / b.count) * 10) / 10,
        }))
        .sort((a, b) => b.avgEngagement - a.avgEngagement)
        .slice(0, 5);

      return {
        account: `${account.platform}/${account.handle}`,
        timezone,
        sampledPosts: posts.length,
        topWindows: windows,
      };
    },

    async unansweredComments(input: { accountIds?: string[]; postsPerAccount?: number; commentsPerPost?: number }) {
      const targetAccounts = input.accountIds
        ? input.accountIds.map((id) => accounts.get(id)).filter((a): a is Account => Boolean(a))
        : accounts.list();
      const postsLimit = Math.max(1, Math.min(input.postsPerAccount ?? 5, 20));
      const commentsLimit = Math.max(1, Math.min(input.commentsPerPost ?? 20, 50));
      const unanswered: {
        accountId: string;
        account: string;
        postId: string;
        commentId: string;
        username?: string;
        text: string;
        timestamp?: string;
      }[] = [];

      for (const account of targetAccounts) {
        const reader = adapters[account.platform]?.read;
        if (!reader) continue;
        const ownHandle = account.handle.replace(/^@/, "").toLowerCase();
        try {
          const accessToken = await tokens.freshAccessToken(account);
          const posts = await reader.listPosts({ account, accessToken }, { limit: postsLimit });
          for (const post of posts) {
            const comments = await reader.listComments({ account, accessToken }, post.id, { limit: commentsLimit });
            for (const c of comments) {
              const author = c.username?.replace(/^@/, "").toLowerCase();
              if (author && author === ownHandle) continue;
              const ownerReplied = (c.replies ?? []).some(
                (r) => r.username?.replace(/^@/, "").toLowerCase() === ownHandle,
              );
              if (ownerReplied) continue;
              unanswered.push({
                accountId: account.id,
                account: `${account.platform}/${account.handle}`,
                postId: post.id,
                commentId: c.id,
                text: c.text,
                ...(c.username && { username: c.username }),
                ...(c.timestamp && { timestamp: c.timestamp }),
              });
            }
          }
        } catch {
          // Platforms without comment reading (e.g. TikTok, LinkedIn) are skipped cleanly.
        }
      }
      return { count: unanswered.length, items: unanswered };
    },
  };
}
export type AnalyticsService = ReturnType<typeof createAnalyticsService>;
