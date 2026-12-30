import type { AdNetwork } from "@peal/shared/Ads";
import { AD_CHANGE_LABELS } from "@peal/shared/Ads";
import { sumKnown } from "@peal/shared/AnalyticsTimeSeries";
import type { SocialPlatform } from "@peal/shared/Platforms";
import type { PealBarItem } from "@peal/ui/app";
import {
  formatCompactCount,
  formatCurrencyMinorTotals,
  formatMinorCurrency,
  pealBars,
  pealButton,
  pealListRow,
  pealPlatformIcon,
  pealWidgetContainer,
  pealWidgetLink,
  pealWidgetRow,
  socialPlatformMeta,
} from "@peal/ui/app";
import * as Array from "effect/Array";
import type { Html } from "effect/ui/html";
import { formatAuditAction, formatAuditActor } from "../../app/AuditCopy.ts";
import { formatDateTimeInZone, scheduledEpochMsOf } from "../../app/ScheduleTime.ts";
import { notLoaded } from "../../app/views/NotLoaded.ts";
import type { PostStatus, SampleWorkspace } from "../../state/WorkspaceData.ts";
import type { SectionStatus } from "../../state/WorkspaceSections.ts";
import { restrictedSectionStatus, sectionStatus } from "../../state/WorkspaceSections.ts";

/** Whether each widget has the data it shows. */
interface OverviewStatuses {
  readonly activity: SectionStatus;
  readonly adSpend: SectionStatus;
  readonly approvals: SectionStatus;
  readonly connections: SectionStatus;
  readonly queue: SectionStatus;
  readonly reach: SectionStatus;
}

export const overviewStatusesOf = (
  workspace: SampleWorkspace,
  userId: string | undefined,
): OverviewStatuses => ({
  activity: restrictedSectionStatus(workspace, {
    capability: "workspace:manage",
    section: "enterprise",
    userId,
  }),
  adSpend: sectionStatus(workspace, "ads"),
  approvals: sectionStatus(workspace, "posts", "ads", "reviews"),
  connections: sectionStatus(workspace, "connections"),
  queue: sectionStatus(workspace, "posts"),
  reach: sectionStatus(workspace, "analytics"),
});

interface OverviewViewOptions<M> {
  /** Whether a toast already says that data didn't load, with the button to try again. */
  readonly loadFailureShown: boolean;
  readonly onCreatePost: M;
  readonly onOpenAds: M;
  readonly onOpenAnalytics: M;
  readonly onOpenConnections: M;
  readonly onOpenPost: (postId: string) => M;
  readonly onOpenPublish: M;
  readonly onOpenReviews: M;
  readonly onOpenSecurity: M;
  readonly onRetryLoad: M;
  readonly statuses: OverviewStatuses;
  readonly workspace: SampleWorkspace;
}

const queueStatusRank: Readonly<Record<PostStatus, number>> = {
  approved: 2,
  draft: 4,
  failed: 3,
  inReview: 1,
  published: 5,
  scheduled: 0,
};

const connectionHealthLabel = {
  expiringSoon: "Expiring",
  reconnectRequired: "Reconnect",
} as const;

const connectionHealthRank: Readonly<
  Record<SampleWorkspace["connections"][number]["health"], number>
> = {
  connected: 2,
  expiringSoon: 1,
  reconnectRequired: 0,
};

const overviewAdNetworkLabel: Readonly<Record<AdNetwork, string>> = {
  google: "Google",
  meta: "Meta",
  tiktok: "TikTok",
  x: "X",
};

interface QueueRowNote {
  readonly className?: string;
  readonly text: string;
}

/** Text at the end of a queue row: when the post goes out, or the state that stops it. */
const queueRowNote = (post: SampleWorkspace["posts"][number], timezone: string): QueueRowNote => {
  if (post.status === "failed") {
    return { className: "text-red-600 dark:text-red-400", text: "Failed" };
  }

  return {
    text: formatDateTimeInZone(post.scheduledAt, timezone, post.scheduledAtLabel),
  };
};

const renderEmptyWidget = <M>(
  h: Html.H<M>,
  config: {
    readonly action?: { readonly label: string; readonly onPress: M };
    readonly description: string;
    readonly title: string;
  },
) =>
  h.div.class("flex flex-1 flex-col items-start justify-end pb-3 text-sm").children(
    h.p.class("text-gray-950 dark:text-white").children(config.title),
    h.p.class("text-gray-500 dark:text-obsidian-400").children(config.description),
    config.action !== undefined &&
      pealButton(h, {
        children: [config.action.label],
        className: "mt-4",
        onPress: config.action.onPress,
        size: "sm",
        variant: "secondary",
      }),
  );

/** What a widget says instead of being empty, or `null` when its data has loaded. */
const renderWidgetGap = <M>(
  h: Html.H<M>,
  options: OverviewViewOptions<M>,
  status: SectionStatus,
) => {
  if (status === "loaded") {
    return null;
  }

  // The headline is already a dash.
  if (status === "failed" && options.loadFailureShown) {
    return h.p.class("sr-only").children("Not available");
  }

  return h.div
    .class("mt-auto pb-3 text-sm text-gray-500 dark:text-obsidian-400")
    .children(
      status === "failed"
        ? notLoaded(h, { onRetry: options.onRetryLoad })
        : h.p.children(status === "loading" ? "Loading…" : "Only owners can see this"),
    );
};

const renderHeadline = <M>(
  h: Html.H<M>,
  {
    note,
    status,
    value,
  }: { readonly note: string; readonly status: SectionStatus; readonly value: string },
) =>
  h.div
    .class("flex items-baseline gap-3 whitespace-nowrap")
    .children(
      h.span
        .class(
          "truncate text-3xl leading-tight font-figure tabular-nums text-gray-950 md:text-4xl md:leading-tight dark:text-white",
        )
        .children(status === "loaded" ? value : "–"),
      status === "loaded" &&
        note.length > 0 &&
        h.span.class("text-sm text-gray-500 dark:text-obsidian-400").children(note),
    );

const renderRowTitle = <M>(h: Html.H<M>, title: string) =>
  h.span.attr("title", title).class("truncate").children(title);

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

const renderReachWidget = <M>(h: Html.H<M>, options: OverviewViewOptions<M>) => {
  const { organicMetrics } = options.workspace;
  const totalImpressions = sumKnown(organicMetrics.map((row) => row.impressions));
  const impressionsByPlatform = new Map<SocialPlatform, number>();
  for (const { impressions, platform } of organicMetrics) {
    // A network that doesn't report impressions gets no bar, because an empty one would say 0.
    if (impressions !== null) {
      impressionsByPlatform.set(platform, (impressionsByPlatform.get(platform) ?? 0) + impressions);
    }
  }

  const bars: readonly PealBarItem<M>[] = [...impressionsByPlatform.entries()]
    .toSorted((left, right) => right[1] - left[1])
    .slice(0, 5)
    .map(([platform, value], index) => ({
      formatted: formatCompactCount(value),
      highlighted: index === 0,
      key: `ov-plat-${platform}`,
      label: socialPlatformMeta[platform].label,
      onPress: options.onOpenAnalytics,
      value,
    }));

  return pealWidgetContainer(h, {
    action: [pealWidgetLink(h, { onPress: options.onOpenAnalytics, target: "Analytics" })],
    children: [
      Array.isReadonlyArrayNonEmpty(bars)
        ? pealBars(h, { bars })
        : (renderWidgetGap(h, options, options.statuses.reach) ??
          renderEmptyWidget(h, {
            description: options.workspace.posts.some((post) => post.status === "published")
              ? "Your posts have no views to show yet."
              : "Reach shows up after your first post.",
            title: "No metrics yet",
          })),
    ],
    headline: [
      renderHeadline(h, {
        note: "impressions",
        status: options.statuses.reach,
        value: totalImpressions === null ? "—" : formatCompactCount(totalImpressions),
      }),
    ],
    key: "widget-organic-reach",
    title: "Reach",
  });
};

const renderQueueWidget = <M>(h: Html.H<M>, options: OverviewViewOptions<M>) => {
  const { workspace } = options;
  // Posts in review are listed once, under Approvals.
  const upcoming = workspace.posts
    .filter((post) => post.status !== "published" && post.status !== "inReview")
    .toSorted(compareQueuePosts);
  const scheduledCount = upcoming.filter((post) => post.status === "scheduled").length;

  return pealWidgetContainer(h, {
    action: [pealWidgetLink(h, { onPress: options.onOpenPublish, target: "Publish" })],
    children: [
      ...upcoming.slice(0, 5).map((post) => {
        const note = queueRowNote(post, workspace.timezone);

        return pealListRow(h, {
          children: [renderRowTitle(h, post.title)],
          key: `ov-post-${post.id}`,
          onPress: options.onOpenPost(post.id),
          trailing: [h.span.class(note.className ?? "").children(note.text)],
        });
      }),
      Array.isReadonlyArrayEmpty(upcoming) &&
        (renderWidgetGap(h, options, options.statuses.queue) ??
          renderEmptyWidget(h, {
            action: { label: "New post", onPress: options.onCreatePost },
            description: "Write a post and pick when it goes out.",
            title: "Nothing scheduled",
          })),
    ],
    headline: [
      renderHeadline(h, {
        note: "scheduled",
        status: options.statuses.queue,
        value: String(scheduledCount),
      }),
    ],
    key: "widget-publishing-queue",
    title: "Queue",
  });
};

const renderConnectionsWidget = <M>(h: Html.H<M>, options: OverviewViewOptions<M>) => {
  const { workspace } = options;
  const attentionCount = workspace.connections.filter(
    (connection) => connection.health !== "connected",
  ).length;
  const byUrgency = workspace.connections.toSorted(
    (left, right) => connectionHealthRank[left.health] - connectionHealthRank[right.health],
  );

  return pealWidgetContainer(h, {
    action: [pealWidgetLink(h, { onPress: options.onOpenConnections, target: "Connections" })],
    children: [
      ...byUrgency.slice(0, 5).map((connection) =>
        pealListRow(h, {
          children: [pealPlatformIcon(h, connection.platform), renderRowTitle(h, connection.name)],
          key: `ov-conn-${connection.id}`,
          onPress: options.onOpenConnections,
          ...(connection.health !== "connected"
            ? {
                trailing: [
                  h.span
                    .class("text-amber-700 dark:text-amber-400")
                    .children(connectionHealthLabel[connection.health]),
                ],
              }
            : {}),
        }),
      ),
      workspace.connections.length === 0 &&
        (renderWidgetGap(h, options, options.statuses.connections) ??
          renderEmptyWidget(h, {
            action: { label: "Add connection", onPress: options.onOpenConnections },
            description: "Connect an account to publish to it.",
            title: "No accounts connected",
          })),
    ],
    headline: [
      renderHeadline(h, {
        note:
          attentionCount > 0
            ? `${String(attentionCount)} ${attentionCount === 1 ? "needs" : "need"} attention`
            : "",
        status: options.statuses.connections,
        value: String(workspace.connections.length),
      }),
    ],
    key: "widget-connections",
    title: "Connections",
  });
};

const renderAdSpendWidget = <M>(h: Html.H<M>, options: OverviewViewOptions<M>) => {
  const { workspace } = options;
  const knownCurrencyAccounts = workspace.adAccounts.filter(
    (account): account is typeof account & { readonly currency: string } =>
      account.currency !== null,
  );
  const formattedTotalAdSpend =
    Array.isReadonlyArrayEmpty(knownCurrencyAccounts) && workspace.adAccounts.length > 0
      ? "–"
      : formatCurrencyMinorTotals(
          knownCurrencyAccounts.map((account) => ({
            amount: account.currentMonthSpendCents,
            currency: account.currency,
          })),
        );
  const adNetworkCounts = new Map<AdNetwork, number>();
  for (const account of workspace.adAccounts) {
    adNetworkCounts.set(account.network, (adNetworkCounts.get(account.network) ?? 0) + 1);
  }
  const bars: readonly PealBarItem<M>[] = workspace.adAccounts.map((account, index) => ({
    formatted:
      account.currency !== null
        ? formatMinorCurrency(account.currentMonthSpendCents, account.currency)
        : "Currency unknown",
    highlighted: index === 0,
    key: `ov-ad-${account.id}`,
    label:
      (adNetworkCounts.get(account.network) ?? 0) > 1
        ? account.name
        : overviewAdNetworkLabel[account.network],
    onPress: options.onOpenAds,
    value: account.currentMonthSpendCents,
  }));

  return pealWidgetContainer(h, {
    action: [pealWidgetLink(h, { onPress: options.onOpenAds, target: "Ads" })],
    children: [
      Array.isReadonlyArrayNonEmpty(bars)
        ? pealBars(h, { bars })
        : (renderWidgetGap(h, options, options.statuses.adSpend) ??
          renderEmptyWidget(h, {
            action: { label: "Connect ad account", onPress: options.onOpenAds },
            description: "New ad accounts start read-only.",
            title: "No ad accounts",
          })),
    ],
    headline: [
      renderHeadline(h, {
        note: "this month",
        status: options.statuses.adSpend,
        value: formattedTotalAdSpend,
      }),
    ],
    key: "widget-ads-spend",
    title: "Ad spend",
  });
};

/** Everything that waits for a person: posts in review, ad changes, and links sent to clients. */
const renderApprovalsWidget = <M>(h: Html.H<M>, options: OverviewViewOptions<M>) => {
  const { workspace } = options;
  const inReview = workspace.posts.filter((post) => post.status === "inReview");
  const adChanges = workspace.changeProposals.filter((prop) => prop.status === "pendingApproval");
  const openBatches = (workspace.reviewBatches ?? []).filter((batch) => batch.status === "open");
  const waiting = inReview.length + adChanges.length;

  return pealWidgetContainer(h, {
    action: [pealWidgetLink(h, { onPress: options.onOpenReviews, target: "Reviews" })],
    children: [
      ...inReview.slice(0, 5).map((post) =>
        pealListRow(h, {
          children: [renderRowTitle(h, post.title)],
          key: `ov-rev-post-${post.id}`,
          onPress: options.onOpenPost(post.id),
          trailing: ["Post"],
        }),
      ),
      ...adChanges.slice(0, 5).map((proposal) =>
        pealListRow(h, {
          children: [renderRowTitle(h, AD_CHANGE_LABELS[proposal.kind])],
          key: `ov-rev-ad-${proposal.id}`,
          onPress: options.onOpenAds,
          trailing: [overviewAdNetworkLabel[proposal.network]],
        }),
      ),
      ...openBatches.slice(0, 5).map((batch) =>
        pealListRow(h, {
          children: [renderRowTitle(h, batch.title)],
          key: `ov-batch-${batch.id}`,
          onPress: options.onOpenReviews,
          trailing: [`${String(batch.decidedCount)}/${String(batch.postCount)}`],
        }),
      ),
      waiting + openBatches.length === 0 &&
        (renderWidgetGap(h, options, options.statuses.approvals) ??
          renderEmptyWidget(h, {
            description: "Posts and ad changes that need a decision show up here.",
            title: "Nothing to approve",
          })),
    ],
    headline: [
      renderHeadline(h, {
        note: "to approve",
        status: options.statuses.approvals,
        value: String(waiting),
      }),
    ],
    key: "widget-reviews",
    title: "Approvals",
  });
};

const renderActivityWidget = <M>(h: Html.H<M>, options: OverviewViewOptions<M>) => {
  const { workspace } = options;

  return pealWidgetContainer(h, {
    action: [pealWidgetLink(h, { onPress: options.onOpenSecurity, target: "Audit log" })],
    children: [
      ...workspace.auditLogs.slice(0, 5).map((entry) =>
        pealListRow(h, {
          children: [renderRowTitle(h, formatAuditAction(entry.action))],
          key: `ov-audit-${entry.id}`,
          onPress: options.onOpenSecurity,
          trailing: [formatAuditActor(entry.actor, workspace.members)],
        }),
      ),
      workspace.auditLogs.length === 0 &&
        (renderWidgetGap(h, options, options.statuses.activity) ??
          renderEmptyWidget(h, {
            description: "What people and agents do shows up here.",
            title: "No activity yet",
          })),
    ],
    headline: [
      renderHeadline(h, {
        note: workspace.auditLogs.length === 1 ? "event" : "events",
        status: options.statuses.activity,
        value: String(workspace.auditLogs.length),
      }),
    ],
    key: "widget-activity",
    title: "Activity",
  });
};

/** Workspace home: two strips of three widgets, each a figure, up to five rows, and one link. */
export const overviewView = <M>(h: Html.H<M>, options: OverviewViewOptions<M>) =>
  h.div.class("flex flex-col gap-10").children(
    pealWidgetRow(h, {
      children: [
        renderReachWidget(h, options),
        renderQueueWidget(h, options),
        renderConnectionsWidget(h, options),
      ],
      key: "overview-row-1",
    }),
    pealWidgetRow(h, {
      children: [
        renderAdSpendWidget(h, options),
        renderApprovalsWidget(h, options),
        renderActivityWidget(h, options),
      ],
      key: "overview-row-2",
    }),
  );
