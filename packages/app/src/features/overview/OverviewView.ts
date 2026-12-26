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
import { formatDateTimeInZone, scheduledEpochMsOf } from "../../app/ScheduleTime.ts";
import type { PostStatus, SampleWorkspace } from "../../state/WorkspaceData.ts";

interface OverviewViewOptions<M> {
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

const queueStatusRank: Readonly<Record<PostStatus, number>> = {
  approved: 2,
  draft: 4,
  failed: 3,
  inReview: 1,
  published: 5,
  scheduled: 0,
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

const renderOverviewEmptyWidget = <M>(
  h: Html.H<M>,
  config: {
    readonly actionLabel: string;
    readonly description: string;
    readonly onPress: M;
    readonly title: string;
  },
) =>
  h.div.class("flex flex-1 flex-col items-start justify-end gap-2 pb-2").children(
    h.div
      .class("space-y-1")
      .children(
        h.p.class("text-sm text-gray-900 dark:text-white").children(config.title),
        h.p.class("text-xs text-gray-500 dark:text-obsidian-400").children(config.description),
      ),
    PealButton(h, {
      children: [config.actionLabel],
      onPress: config.onPress,
      size: "sm",
      variant: "secondary",
    }),
  );

const renderOverviewStatHeading = <M>(
  h: Html.H<M>,
  value: string,
  sublabel: string,
  sublabelClassName = "text-sm text-gray-500 dark:text-obsidian-400",
) =>
  h.div
    .class("flex flex-wrap items-baseline gap-x-2.5 gap-y-0.5")
    .children(
      h.span
        .class("text-3xl font-normal tracking-[-0.02em] tabular-nums text-gray-950 dark:text-white")
        .children(value),
      h.span.class(sublabelClassName).children(sublabel),
    );

const renderReachWidget = <M>(h: Html.H<M>, options: OverviewViewOptions<M>) => {
  const impressionsByPlatform = new Map<SocialPlatform, number>();
  let totalImpressions = 0;
  for (const row of options.workspace.organicMetrics) {
    totalImpressions += row.impressions;
    impressionsByPlatform.set(
      row.platform,
      (impressionsByPlatform.get(row.platform) ?? 0) + row.impressions,
    );
  }

  const platformBars: readonly PealMonthlyBarItem<M>[] = [...impressionsByPlatform.entries()]
    .toSorted((a, b) => b[1] - a[1])
    .slice(0, 5)
    .map(([platform, value], idx) => ({
      formatted: formatCompactCount(value),
      highlighted: idx === 0,
      icon: PealPlatformIcon(h, platform, "h-3 w-3 shrink-0"),
      key: `ov-plat-${platform}`,
      label: socialPlatformMeta[platform].label,
      onPress: options.onOpenAnalytics,
      tone: idx === 0 ? "brand" : "neutral",
      value,
    }));

  return PealWidgetContainer(h, {
    action: [PealWidgetLink(h, { ariaLabel: "Open Analytics", onPress: options.onOpenAnalytics })],
    children: [
      platformBars.length > 0
        ? PealMonthlyBars(h, { bars: platformBars })
        : renderOverviewEmptyWidget(h, {
            actionLabel: "Connect channel",
            description: "Connect a channel to see how its posts perform.",
            onPress: options.onOpenConnections,
            title: "No metrics yet",
          }),
    ],
    headline: [renderOverviewStatHeading(h, formatCompactCount(totalImpressions), "impressions")],
    key: "widget-organic-reach",
    title: "Organic reach",
  });
};

const compareQueuePosts = (
  left: OverviewViewOptions<unknown>["workspace"]["posts"][number],
  right: OverviewViewOptions<unknown>["workspace"]["posts"][number],
): number => {
  const rankDiff = queueStatusRank[left.status] - queueStatusRank[right.status];
  if (rankDiff !== 0) {
    return rankDiff;
  }

  const leftMs = scheduledEpochMsOf(left.scheduledAt);
  const rightMs = scheduledEpochMsOf(right.scheduledAt);
  if (leftMs !== null && rightMs !== null) {
    return leftMs - rightMs;
  }
  if (leftMs !== null) {
    return -1;
  }
  if (rightMs !== null) {
    return 1;
  }

  return left.sortOrder - right.sortOrder;
};

const renderQueueWidget = <M>(h: Html.H<M>, options: OverviewViewOptions<M>) => {
  const { workspace } = options;
  const queuePosts = workspace.posts.toSorted(compareQueuePosts);
  const scheduledCount = workspace.posts.filter((p) => p.status === "scheduled").length;

  return PealWidgetContainer(h, {
    action: [PealWidgetLink(h, { ariaLabel: "Open Publish", onPress: options.onOpenPublish })],
    children: [
      workspace.posts.length > 0
        ? h.div.class("flex flex-col").children(
            queuePosts.slice(0, 5).map((post) =>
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
        : renderOverviewEmptyWidget(h, {
            actionLabel: "New post",
            description: "Draft or schedule your first post.",
            onPress: options.onOpenPublish,
            title: "Queue is clear",
          }),
    ],
    headline: [
      renderOverviewStatHeading(
        h,
        String(scheduledCount),
        formatQueueSublabel(workspace.posts.length),
      ),
    ],
    key: "widget-publishing-queue",
    title: "Publishing queue",
  });
};

const renderChannelsWidget = <M>(h: Html.H<M>, options: OverviewViewOptions<M>) => {
  const { workspace } = options;
  const expiringCount = workspace.connections.filter((c) => c.health !== "connected").length;
  const channelsByUrgency = workspace.connections.toSorted(
    (left, right) => connectionHealthRank[left.health] - connectionHealthRank[right.health],
  );

  return PealWidgetContainer(h, {
    action: [
      PealWidgetLink(h, { ariaLabel: "Open Connections", onPress: options.onOpenConnections }),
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
        : renderOverviewEmptyWidget(h, {
            actionLabel: "Connect channel",
            description:
              "Connect LinkedIn, X, Instagram, Facebook, TikTok, YouTube, Threads, or Bluesky.",
            onPress: options.onOpenConnections,
            title: "No channels connected",
          }),
    ],
    headline: [
      renderOverviewStatHeading(
        h,
        String(workspace.connections.length),
        formatChannelsSublabel(workspace.connections.length, expiringCount),
        cx(
          "text-sm",
          expiringCount > 0
            ? "text-amber-700 dark:text-amber-400"
            : "text-gray-500 dark:text-obsidian-400",
        ),
      ),
    ],
    key: "widget-connections",
    title: "Channels",
  });
};

const renderAdSpendWidget = <M>(h: Html.H<M>, options: OverviewViewOptions<M>) => {
  const { workspace } = options;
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
  const pendingCount = workspace.changeProposals.filter(
    (prop) => prop.status === "pendingApproval",
  ).length;
  const adNetworkCounts = new Map<AdNetwork, number>();
  for (const acct of workspace.adAccounts) {
    adNetworkCounts.set(acct.network, (adNetworkCounts.get(acct.network) ?? 0) + 1);
  }
  const adBars: readonly PealMonthlyBarItem<M>[] = workspace.adAccounts.map((acct, idx) => {
    const networkLabel = overviewAdNetworkLabel[acct.network];
    const hasDuplicateNetwork = (adNetworkCounts.get(acct.network) ?? 0) > 1;

    return {
      formatted:
        acct.currency !== null
          ? formatMinorCurrency(acct.currentMonthSpendCents, acct.currency)
          : "Currency unknown",
      highlighted: idx === 0,
      key: `ov-ad-${acct.id}`,
      label: hasDuplicateNetwork ? `${networkLabel} · ${acct.name}` : networkLabel,
      onPress: options.onOpenAds,
      tone: overviewAdNetworkTone[acct.network],
      value: acct.currentMonthSpendCents,
    };
  });

  return PealWidgetContainer(h, {
    action: [PealWidgetLink(h, { ariaLabel: "Open Ads", onPress: options.onOpenAds })],
    children: [
      adBars.length > 0
        ? PealMonthlyBars(h, { bars: adBars })
        : renderOverviewEmptyWidget(h, {
            actionLabel: "Connect ad account",
            description: "Connect an ad account. It starts read-only.",
            onPress: options.onOpenAds,
            title: "No ad accounts linked",
          }),
    ],
    headline: [
      renderOverviewStatHeading(
        h,
        formattedTotalAdSpend,
        pendingCount > 0 ? `this month · ${String(pendingCount)} to approve` : "this month",
      ),
    ],
    key: "widget-ads-spend",
    title: "Ad spend",
  });
};

const renderApprovalsWidget = <M>(h: Html.H<M>, options: OverviewViewOptions<M>) => {
  const { workspace } = options;
  const inReviewPosts = workspace.posts.filter((p) => p.status === "inReview");
  const reviewBatches = workspace.reviewBatches ?? [];

  return PealWidgetContainer(h, {
    action: [
      PealWidgetLink(h, {
        ariaLabel: "Open Publish queue",
        onPress: options.onOpenPublishQueue,
      }),
    ],
    children: [
      inReviewPosts.length === 0 && reviewBatches.length === 0
        ? renderOverviewEmptyWidget(h, {
            actionLabel: "Open queue",
            description: "Send a post for review or share a link with a client.",
            onPress: options.onOpenPublishQueue,
            title: "No pending reviews",
          })
        : h.div.class("flex flex-col").children(
            ...inReviewPosts.slice(0, 3).map((post) =>
              PealListRow(h, {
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
                    children: ["Review"],
                    onPress: options.onOpenPost(post.id),
                    size: "sm",
                    variant: "secondary",
                  }),
                ],
              }),
            ),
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
                  h.div.class("flex items-center gap-2").children(
                    batch.status !== "open" &&
                      PealBadge(h, {
                        label: batch.status === "completed" ? "Completed" : "Revoked",
                        tone: batch.status === "completed" ? "success" : "neutral",
                      }),
                    // A completed batch's link still opens until it expires.
                    batch.status !== "revoked" &&
                      PealButton(h, {
                        children: ["Revoke"],
                        onPress: options.onRevokeReviewBatch(batch.id),
                        size: "sm",
                        variant: "ghost",
                      }),
                  ),
                ],
              }),
            ),
          ),
    ],
    headline: [
      renderOverviewStatHeading(
        h,
        String(inReviewPosts.length),
        formatReviewsSublabel(inReviewPosts.length, reviewBatches.length),
      ),
    ],
    key: "widget-reviews",
    title: "Approvals and reviews",
  });
};

const renderActivityWidget = <M>(h: Html.H<M>, options: OverviewViewOptions<M>) => {
  const { workspace } = options;

  return PealWidgetContainer(h, {
    action: [PealWidgetLink(h, { ariaLabel: "Open Audit logs", onPress: options.onOpenSecurity })],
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
        : renderOverviewEmptyWidget(h, {
            actionLabel: "View audit log",
            description: "Publishing, API key, and ad events appear here.",
            onPress: options.onOpenSecurity,
            title: "No activity yet",
          }),
    ],
    headline: [renderOverviewStatHeading(h, String(workspace.auditLogs.length), "recorded events")],
    key: "widget-activity",
    title: "Activity",
  });
};

/**
 * Overview home dashboard (`/:workspace` & `/demo`):
 * two hairline-divided 3-column `PealWidgetRow` strips covering Organic Reach,
 * Publishing Queue, Connections Health, Paid Ads Spend, Review Batches, and Recent Activity.
 */
export const OverviewView = <M>(h: Html.H<M>, options: OverviewViewOptions<M>) =>
  h.div.class("flex flex-col gap-8").children(
    PealWidgetRow(h, {
      children: [
        renderReachWidget(h, options),
        renderQueueWidget(h, options),
        renderChannelsWidget(h, options),
      ],
      key: "overview-row-1",
    }),
    PealWidgetRow(h, {
      children: [
        renderAdSpendWidget(h, options),
        renderApprovalsWidget(h, options),
        renderActivityWidget(h, options),
      ],
      key: "overview-row-2",
    }),
  );
