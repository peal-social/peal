import type { AdNetwork } from "@peal/shared/Ads";
import type { SocialPlatform } from "@peal/shared/Platforms";
import type { PealBadgeTone, PealMonthlyBarItem } from "@peal/ui/app";
import {
  cx,
  formatCompactCount,
  formatCurrencyMinorTotals,
  formatMinorCurrency,
  PealBadge,
  PealButton,
  PealListRow,
  PealMonthlyBars,
  PealPlatformIcon,
  PealWidgetContainer,
  PealWidgetLink,
  PealWidgetRow,
  socialPlatformMeta,
} from "@peal/ui/app";
import type { Html } from "effect/ui/html";
import { formatDateTimeInZone } from "../../app/ScheduleTime.ts";
import type { PostStatus, SampleWorkspace } from "../../state/WorkspaceData.ts";

interface OverviewViewOptions<M> {
  readonly onApprovePost: (postId: string) => M;
  readonly onOpenAds: M;
  readonly onOpenAnalytics: M;
  readonly onOpenConnections: M;
  readonly onOpenPost: (postId: string) => M;
  readonly onOpenPublish: M;
  readonly onOpenPublishQueue: M;
  readonly onOpenSecurity: M;
  readonly onRevokeReviewBatch: (reviewBatchId: string) => M;
  readonly workspace: SampleWorkspace;
}

const postStatusTone: Readonly<Record<PostStatus, PealBadgeTone>> = {
  approved: "success",
  draft: "neutral",
  failed: "danger",
  inReview: "lavender",
  published: "success",
  scheduled: "blue",
};

const postStatusLabel: Readonly<Record<PostStatus, string>> = {
  approved: "Approved",
  draft: "Draft",
  failed: "Failed",
  inReview: "In review",
  published: "Published",
  scheduled: "Scheduled",
};

const connectionHealthLabel: Readonly<
  Record<SampleWorkspace["connections"][number]["health"], string>
> = {
  connected: "Healthy",
  expiringSoon: "Expiring",
  reconnectRequired: "Reconnect",
};

const connectionHealthRank: Readonly<
  Record<SampleWorkspace["connections"][number]["health"], number>
> = {
  connected: 2,
  expiringSoon: 1,
  reconnectRequired: 0,
};

const connectionHealthTone: Readonly<
  Record<SampleWorkspace["connections"][number]["health"], PealBadgeTone>
> = {
  connected: "success",
  expiringSoon: "yellow",
  reconnectRequired: "danger",
};

const actorKindLabel: Readonly<Record<SampleWorkspace["auditLogs"][number]["actorKind"], string>> =
  {
    agent: "Agent",
    human: "Person",
    system: "System",
  };

const actorKindTone: Readonly<
  Record<SampleWorkspace["auditLogs"][number]["actorKind"], PealBadgeTone>
> = {
  agent: "lavender",
  human: "neutral",
  system: "blue",
};

const AUDIT_ACTION_LABELS = new Map<string, string>([
  ["api_key.created", "API key created"],
  ["api_key.revoked", "API key revoked"],
  ["member.invited", "Member invited"],
  ["post.published", "Post published"],
  ["post.scheduled", "Post scheduled"],
  ["social_account.connected", "Channel connected"],
  ["social_account.disconnected", "Channel disconnected"],
  ["workspace.bootstrapped", "Workspace created"],
  ["workspace.updated", "Workspace updated"],
]);

const formatAuditAction = (action: string): string => {
  const mapped = AUDIT_ACTION_LABELS.get(action);
  if (mapped !== undefined) {
    return mapped;
  }

  const normalized = action.replaceAll(".", " ").replaceAll("_", " ").trim();

  return normalized.length > 0
    ? `${normalized.charAt(0).toUpperCase()}${normalized.slice(1)}`
    : action;
};

const formatAuditActor = (actor: string, members: SampleWorkspace["members"]): string => {
  const trimmed = actor.trim();
  const matched = members.find(
    (member) =>
      member.id === trimmed ||
      member.email.toLowerCase() === trimmed.toLowerCase() ||
      member.name.toLowerCase() === trimmed.toLowerCase(),
  );
  if (matched !== undefined) {
    return matched.name;
  }

  if (trimmed.length > 18 && !trimmed.includes(" ") && !trimmed.includes("@")) {
    return `${trimmed.slice(0, 6)}…${trimmed.slice(-4)}`;
  }

  return trimmed;
};

const overviewAdNetworkLabel: Readonly<Record<AdNetwork, string>> = {
  google: "Google",
  meta: "Meta",
  tiktok: "TikTok",
  x: "X",
};

const overviewAdNetworkTone: Readonly<Record<AdNetwork, "brand" | "lavender" | "neutral">> = {
  google: "lavender",
  meta: "brand",
  tiktok: "neutral",
  x: "neutral",
};

const formatChannelsSublabel = (total: number, expiringCount: number): string => {
  if (total === 0) {
    return "none connected yet";
  }

  if (expiringCount > 0) {
    return expiringCount === 1 ? "1 needs attention" : `${String(expiringCount)} need attention`;
  }

  return "all healthy";
};

const formatQueueSublabel = (postCount: number): string =>
  postCount === 0 ? "nothing scheduled yet" : `scheduled of ${String(postCount)} posts`;

const formatReviewsSublabel = (postCount: number, batchCount: number): string => {
  const posts = postCount === 1 ? "post" : "posts";
  const batches = batchCount === 1 ? "client batch" : "client batches";

  return `${posts} to review · ${String(batchCount)} ${batches}`;
};

/** A badge only for a channel that needs someone. A healthy one stays quiet. */
const renderChannelHealth = <M>(
  h: Html.H<M>,
  health: SampleWorkspace["connections"][number]["health"],
) =>
  health === "connected"
    ? h.span
        .class("text-xs text-gray-500 dark:text-obsidian-400")
        .children(connectionHealthLabel[health])
    : PealBadge(h, { label: connectionHealthLabel[health], tone: connectionHealthTone[health] });

/**
 * Overview home dashboard (`/:workspace` & `/demo`):
 * two hairline-divided 3-column `PealWidgetRow` strips covering Organic Reach,
 * Publishing Queue, Connections Health, Paid Ads Spend, Review Batches, and Recent Activity.
 */
export const OverviewView = <M>(h: Html.H<M>, options: OverviewViewOptions<M>) => {
  const { workspace } = options;

  // Aggregate organic impressions by platform for horizontal breakdown bars
  const impressionsByPlatform = new Map<SocialPlatform, number>();
  let totalImpressions = 0;
  for (const row of workspace.organicMetrics) {
    totalImpressions += row.impressions;
    impressionsByPlatform.set(
      row.platform,
      (impressionsByPlatform.get(row.platform) ?? 0) + row.impressions,
    );
  }

  const platformBars: readonly PealMonthlyBarItem<M>[] = [...impressionsByPlatform.entries()]
    .toSorted((a, b) => b[1] - a[1])
    .slice(0, 5)
    .map(([platform, value], idx) => {
      const meta = socialPlatformMeta[platform];

      return {
        formatted: formatCompactCount(value),
        highlighted: idx === 0,
        icon: PealPlatformIcon(h, platform, "h-3 w-3 shrink-0"),
        key: `ov-plat-${platform}`,
        label: meta.label,
        onPress: options.onOpenAnalytics,
        tone: idx === 0 ? "brand" : "neutral",
        value,
      };
    });

  // Paid ads spend bars by ad account (grouped strictly by native ISO-4217 currency)
  const knownCurrencyAccounts = workspace.adAccounts.filter(
    (acct): acct is typeof acct & { readonly currency: string } => acct.currency !== null,
  );
  const formattedTotalAdSpend =
    knownCurrencyAccounts.length === 0 && workspace.adAccounts.length > 0
      ? "Currency unknown"
      : formatCurrencyMinorTotals(
          knownCurrencyAccounts.map((acct) => ({
            amount: acct.currentMonthSpendCents,
            currency: acct.currency,
          })),
        );
  const pendingProposals = workspace.changeProposals.filter(
    (prop) => prop.status === "pendingApproval",
  );
  const adBars: readonly PealMonthlyBarItem<M>[] = workspace.adAccounts.map((acct, idx) => ({
    formatted:
      acct.currency !== null
        ? formatMinorCurrency(acct.currentMonthSpendCents, acct.currency)
        : "Currency unknown",
    highlighted: idx === 0,
    key: `ov-ad-${acct.id}`,
    label: overviewAdNetworkLabel[acct.network],
    onPress: options.onOpenAds,
    tone: overviewAdNetworkTone[acct.network],
    value: acct.currentMonthSpendCents,
  }));

  const scheduledCount = workspace.posts.filter((p) => p.status === "scheduled").length;
  const inReviewPosts = workspace.posts.filter((p) => p.status === "inReview");
  const expiringConnections = workspace.connections.filter((c) => c.health !== "connected");
  const channelsByUrgency = workspace.connections.toSorted(
    (left, right) => connectionHealthRank[left.health] - connectionHealthRank[right.health],
  );
  const reviewBatches = workspace.reviewBatches ?? [];

  return h.div.class("flex flex-col gap-8").children(
    // Row 1: Organic Reach · Publishing Queue · Connections Health
    PealWidgetRow(h, {
      children: [
        PealWidgetContainer(h, {
          action: [
            PealWidgetLink(h, {
              ariaLabel: "Open Analytics",
              onPress: options.onOpenAnalytics,
            }),
          ],
          children: [
            platformBars.length > 0
              ? PealMonthlyBars(h, { bars: platformBars })
              : h.div
                  .class("flex flex-1 flex-col justify-end gap-1 pb-2")
                  .children(
                    h.p.class("text-sm text-gray-900 dark:text-white").children("No metrics yet"),
                    h.p
                      .class("text-xs text-gray-500 dark:text-obsidian-400")
                      .children("Connect a channel to see how its posts perform."),
                  ),
          ],
          headline: [
            h.div
              .class("flex items-baseline gap-2.5")
              .children(
                h.span
                  .class(
                    "text-3xl font-normal tracking-[-0.02em] tabular-nums text-gray-950 dark:text-white",
                  )
                  .children(formatCompactCount(totalImpressions)),
                h.span
                  .class("text-sm text-gray-500 dark:text-obsidian-400")
                  .children("impressions"),
              ),
          ],
          key: "widget-organic-reach",
          title: "Organic reach",
        }),

        PealWidgetContainer(h, {
          action: [
            PealWidgetLink(h, {
              ariaLabel: "Open Publish",
              onPress: options.onOpenPublish,
            }),
          ],
          children: [
            workspace.posts.length > 0
              ? h.div.class("flex flex-col").children(
                  workspace.posts.slice(0, 5).map((post) =>
                    PealListRow(h, {
                      children: [
                        h.span
                          .class("truncate text-sm text-gray-900 dark:text-white")
                          .children(post.title),
                      ],
                      key: `ov-post-${post.id}`,
                      onPress: options.onOpenPost(post.id),
                      secondary: formatDateTimeInZone(
                        post.scheduledAt,
                        workspace.timezone,
                        post.scheduledAtLabel,
                      ),
                      trailing: [
                        PealBadge(h, {
                          label: postStatusLabel[post.status],
                          tone: postStatusTone[post.status],
                        }),
                      ],
                    }),
                  ),
                )
              : h.div
                  .class("flex flex-1 flex-col justify-end gap-1 pb-2")
                  .children(
                    h.p.class("text-sm text-gray-900 dark:text-white").children("Queue is clear"),
                    h.p
                      .class("text-xs text-gray-500 dark:text-obsidian-400")
                      .children("Draft or schedule your first post."),
                  ),
          ],
          headline: [
            h.div
              .class("flex items-baseline gap-2.5")
              .children(
                h.span
                  .class(
                    "text-3xl font-normal tracking-[-0.02em] tabular-nums text-gray-950 dark:text-white",
                  )
                  .children(String(scheduledCount)),
                h.span
                  .class("text-sm text-gray-500 dark:text-obsidian-400")
                  .children(formatQueueSublabel(workspace.posts.length)),
              ),
          ],
          key: "widget-publishing-queue",
          title: "Publishing queue",
        }),

        PealWidgetContainer(h, {
          action: [
            PealWidgetLink(h, {
              ariaLabel: "Open Connections",
              onPress: options.onOpenConnections,
            }),
          ],
          children: [
            workspace.connections.length > 0
              ? h.div.class("flex flex-col").children(
                  channelsByUrgency.slice(0, 5).map((conn) =>
                    PealListRow(h, {
                      children: [
                        PealPlatformIcon(
                          h,
                          conn.platform,
                          "h-3.5 w-3.5 shrink-0 text-gray-700 dark:text-obsidian-100",
                        ),
                        h.span
                          .class("truncate text-sm text-gray-900 dark:text-white")
                          .children(conn.name),
                      ],
                      key: `ov-conn-${conn.id}`,
                      onPress: options.onOpenConnections,
                      secondary: conn.handle,
                      trailing: [renderChannelHealth(h, conn.health)],
                    }),
                  ),
                )
              : h.div
                  .class("flex flex-1 flex-col justify-end gap-1 pb-2")
                  .children(
                    h.p
                      .class("text-sm text-gray-900 dark:text-white")
                      .children("No channels connected"),
                    h.p
                      .class("text-xs text-gray-500 dark:text-obsidian-400")
                      .children(
                        "Connect LinkedIn, X, Instagram, Facebook, TikTok, YouTube, Threads, or Bluesky.",
                      ),
                  ),
          ],
          headline: [
            h.div
              .class("flex items-baseline gap-2.5")
              .children(
                h.span
                  .class(
                    "text-3xl font-normal tracking-[-0.02em] tabular-nums text-gray-950 dark:text-white",
                  )
                  .children(String(workspace.connections.length)),
                h.span
                  .class(
                    cx(
                      "text-sm",
                      expiringConnections.length > 0
                        ? "text-amber-700 dark:text-amber-400"
                        : "text-gray-500 dark:text-obsidian-400",
                    ),
                  )
                  .children(
                    formatChannelsSublabel(
                      workspace.connections.length,
                      expiringConnections.length,
                    ),
                  ),
              ),
          ],
          key: "widget-connections",
          title: "Channels",
        }),
      ],
      key: "overview-row-1",
    }),

    // Row 2: Paid Ads Spend · Review Batches & Approvals · Activity Feed
    PealWidgetRow(h, {
      children: [
        PealWidgetContainer(h, {
          action: [
            PealWidgetLink(h, {
              ariaLabel: "Open Ads",
              onPress: options.onOpenAds,
            }),
          ],
          children: [
            adBars.length > 0
              ? PealMonthlyBars(h, { bars: adBars })
              : h.div
                  .class("flex flex-1 flex-col justify-end gap-1 pb-2")
                  .children(
                    h.p
                      .class("text-sm text-gray-900 dark:text-white")
                      .children("No ad accounts linked"),
                    h.p
                      .class("text-xs text-gray-500 dark:text-obsidian-400")
                      .children("Connect an ad account. It starts read-only."),
                  ),
          ],
          headline: [
            h.div
              .class("flex items-baseline gap-2.5")
              .children(
                h.span
                  .class(
                    "text-3xl font-normal tracking-[-0.02em] tabular-nums text-gray-950 dark:text-white",
                  )
                  .children(formattedTotalAdSpend),
                h.span
                  .class("text-sm text-gray-500 dark:text-obsidian-400")
                  .children(
                    pendingProposals.length > 0
                      ? `this month · ${String(pendingProposals.length)} to approve`
                      : "this month",
                  ),
              ),
          ],
          key: "widget-ads-spend",
          title: "Ad spend",
        }),

        PealWidgetContainer(h, {
          action: [
            PealWidgetLink(h, {
              ariaLabel: "Open Publish queue",
              onPress: options.onOpenPublishQueue,
            }),
          ],
          children: [
            inReviewPosts.length === 0 && reviewBatches.length === 0
              ? h.div
                  .class("flex flex-1 flex-col justify-end gap-1 pb-2")
                  .children(
                    h.p
                      .class("text-sm text-gray-900 dark:text-white")
                      .children("No pending reviews"),
                    h.p
                      .class("text-xs text-gray-500 dark:text-obsidian-400")
                      .children("Send a post for review or share a link with a client."),
                  )
              : h.div.class("flex flex-col").children(
                  ...inReviewPosts.slice(0, 3).map((post) => {
                    const requiresFullReview = post.platforms.includes("youtube");

                    return PealListRow(h, {
                      children: [
                        h.span
                          .class("truncate text-sm text-gray-900 dark:text-white")
                          .children(post.title),
                      ],
                      key: `ov-rev-post-${post.id}`,
                      onPress: options.onOpenPost(post.id),
                      secondary: formatDateTimeInZone(
                        post.scheduledAt,
                        workspace.timezone,
                        post.scheduledAtLabel,
                      ),
                      trailing: [
                        PealButton(h, {
                          children: [requiresFullReview ? "Review" : "Approve"],
                          onPress: requiresFullReview
                            ? options.onOpenPost(post.id)
                            : options.onApprovePost(post.id),
                          size: "sm",
                          variant: "secondary",
                        }),
                      ],
                    });
                  }),
                  ...reviewBatches.slice(0, 2).map((batch) =>
                    PealListRow(h, {
                      children: [
                        h.span
                          .class("truncate text-sm text-gray-900 dark:text-white")
                          .children(batch.title),
                      ],
                      key: `ov-batch-${batch.id}`,
                      secondary: `${String(batch.decidedCount)} of ${String(batch.postCount)} decided`,
                      trailing: [
                        batch.status === "open"
                          ? PealButton(h, {
                              children: ["Revoke"],
                              onPress: options.onRevokeReviewBatch(batch.id),
                              size: "sm",
                              variant: "ghost",
                            })
                          : PealBadge(h, {
                              label: batch.status === "completed" ? "Completed" : "Revoked",
                              tone: batch.status === "completed" ? "success" : "neutral",
                            }),
                      ],
                    }),
                  ),
                ),
          ],
          headline: [
            h.div
              .class("flex items-baseline gap-2.5")
              .children(
                h.span
                  .class(
                    "text-3xl font-normal tracking-[-0.02em] tabular-nums text-gray-950 dark:text-white",
                  )
                  .children(String(inReviewPosts.length)),
                h.span
                  .class("text-sm text-gray-500 dark:text-obsidian-400")
                  .children(formatReviewsSublabel(inReviewPosts.length, reviewBatches.length)),
              ),
          ],
          key: "widget-reviews",
          title: "Approvals and reviews",
        }),

        PealWidgetContainer(h, {
          action: [
            PealWidgetLink(h, {
              ariaLabel: "Open Audit logs",
              onPress: options.onOpenSecurity,
            }),
          ],
          children: [
            workspace.auditLogs.length > 0
              ? h.div.class("flex flex-col").children(
                  workspace.auditLogs.slice(0, 5).map((entry) =>
                    PealListRow(h, {
                      children: [
                        h.span
                          .class("truncate text-sm text-gray-900 dark:text-white")
                          .children(formatAuditAction(entry.action)),
                      ],
                      key: `ov-audit-${entry.id}`,
                      onPress: options.onOpenSecurity,
                      secondary: formatAuditActor(entry.actor, workspace.members),
                      trailing: [
                        PealBadge(h, {
                          label: actorKindLabel[entry.actorKind],
                          tone: actorKindTone[entry.actorKind],
                        }),
                      ],
                    }),
                  ),
                )
              : h.div
                  .class("flex flex-1 flex-col justify-end gap-1 pb-2")
                  .children(
                    h.p.class("text-sm text-gray-900 dark:text-white").children("No activity yet"),
                    h.p
                      .class("text-xs text-gray-500 dark:text-obsidian-400")
                      .children("Publishing, API key, and ad events appear here."),
                  ),
          ],
          headline: [
            h.div
              .class("flex items-baseline gap-2.5")
              .children(
                h.span
                  .class(
                    "text-3xl font-normal tracking-[-0.02em] tabular-nums text-gray-950 dark:text-white",
                  )
                  .children(String(workspace.auditLogs.length)),
                h.span
                  .class("text-sm text-gray-500 dark:text-obsidian-400")
                  .children("recorded events"),
              ),
          ],
          key: "widget-activity",
          title: "Activity",
        }),
      ],
      key: "overview-row-2",
    }),
  );
};
