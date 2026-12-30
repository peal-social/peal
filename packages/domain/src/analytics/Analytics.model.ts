import * as Domain from "@alchemy.run/domain";
import { AdPerformanceRow } from "@peal/shared/Ads";
import { AdAccountId, AdCampaignId, PostId, SocialAccountId, WorkspaceId } from "@peal/shared/Ids";
import { SocialPlatform, maxPlatformPostIdLength } from "@peal/shared/Platforms";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Record from "effect/Record";
import * as Schema from "effect/Schema";
import { requireSystem, requireWorkspaceAccess } from "../shared/Authorization.ts";
import { Forbidden } from "../shared/Rejections.ts";
import { Session } from "../shared/Session.middleware.ts";

export const PostMetricKey = Schema.NonEmptyString.check(Schema.isMaxLength(200)).pipe(
  Schema.brand("PostMetricKey"),
);
export type PostMetricKey = typeof PostMetricKey.Type;

export const AdCampaignKey = Schema.NonEmptyString.check(Schema.isMaxLength(320)).pipe(
  Schema.brand("AdCampaignKey"),
);
export type AdCampaignKey = typeof AdCampaignKey.Type;

export const adCampaignSnapshotKey = (
  workspaceId: WorkspaceId,
  { adAccountId, campaignId }: { readonly adAccountId: string; readonly campaignId: string },
): AdCampaignKey => AdCampaignKey.make(`${workspaceId}:${adAccountId}:${campaignId}`);

export const workspacePaidCampaignKey = (adAccountId: string, campaignId: string): string =>
  `${adAccountId}:${campaignId}`;

export const maxPostMetricCaptionLength = 200;
export const maxPostMetricPermalinkLength = 2048;

export const OrganicPostSource = Schema.Literals(["peal", "native"]);
export type OrganicPostSource = typeof OrganicPostSource.Type;

const NullableNonNegativeInt = Schema.NullOr(Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)));

const NullableNonNegativeFinite = Schema.NullOr(
  Schema.Finite.check(Schema.isGreaterThanOrEqualTo(0)),
);

/** `null` when the network doesn't report the number. Rows stored before that hold `0` instead. */
const postCounts = {
  clicks: NullableNonNegativeInt,
  comments: NullableNonNegativeInt,
  impressions: NullableNonNegativeInt,
  likes: NullableNonNegativeInt,
  saves: NullableNonNegativeInt,
  shares: NullableNonNegativeInt,
  views: NullableNonNegativeInt,
};

/** Added after the first rows were stored, so a stored row may lack any of them. */
const addedPostFields = {
  avgWatchTimeMs: Schema.optionalKey(NullableNonNegativeInt),
  caption: Schema.optionalKey(
    Schema.NullOr(Schema.String.check(Schema.isMaxLength(maxPostMetricCaptionLength))),
  ),
  completionRate: Schema.optionalKey(NullableNonNegativeFinite),
  permalink: Schema.optionalKey(
    Schema.NullOr(Schema.String.check(Schema.isMaxLength(maxPostMetricPermalinkLength))),
  ),
  quotes: Schema.optionalKey(NullableNonNegativeInt),
  reach: Schema.optionalKey(NullableNonNegativeInt),
  watchTimeMs: Schema.optionalKey(NullableNonNegativeInt),
};

export class OrganicPostMetricsRecorded extends Domain.Event("OrganicPostMetricsRecorded", {
  ...addedPostFields,
  ...postCounts,
  externalPostId: Schema.NonEmptyString,
  metricKey: PostMetricKey,
  platform: SocialPlatform,
  postId: Schema.NullOr(PostId),
  publishedAt: Schema.DateTimeUtc,
  socialAccountId: SocialAccountId,
  source: OrganicPostSource,
  syncedAt: Schema.DateTimeUtc,
  workspaceId: WorkspaceId,
}) {}

export class RecordOrganicPostMetrics extends Domain.Command("RecordOrganicPostMetrics", {
  events: [OrganicPostMetricsRecorded],
  input: {
    ...addedPostFields,
    ...postCounts,
    externalPostId: Schema.NonEmptyString.check(Schema.isMaxLength(maxPlatformPostIdLength)),
    metricKey: PostMetricKey,
    platform: SocialPlatform,
    postId: Schema.NullOr(PostId),
    publishedAt: Schema.DateTimeUtc,
    socialAccountId: SocialAccountId,
    source: OrganicPostSource,
    syncedAt: Schema.DateTimeUtc,
    workspaceId: WorkspaceId,
  },
  middleware: [Session],
  rejects: [Forbidden],
}) {}

export class OrganicPostMetricsForgotten extends Domain.Event("OrganicPostMetricsForgotten", {
  metricKey: PostMetricKey,
  workspaceId: WorkspaceId,
}) {}

export class ForgetOrganicPostMetrics extends Domain.Command("ForgetOrganicPostMetrics", {
  events: [OrganicPostMetricsForgotten],
  input: {
    metricKey: PostMetricKey,
    workspaceId: WorkspaceId,
  },
  middleware: [Session],
  rejects: [Forbidden],
}) {}

/**
 * Takes a post out of the lists once `PurgePostMetricSnapshot` removed its history. The purge alone
 * leaves it there: the lists keep no log of what they were told, so they cannot be told less.
 */
export class UnlistPurgedPostMetrics extends Domain.Command("UnlistPurgedPostMetrics", {
  events: [OrganicPostMetricsForgotten],
  input: {
    metricKey: PostMetricKey,
    workspaceId: WorkspaceId,
  },
  middleware: [Session],
  rejects: [Forbidden],
}) {}

const RecordedPostMetrics = Schema.TaggedStruct("Recorded", {
  ...addedPostFields,
  ...postCounts,
  externalPostId: Schema.NonEmptyString,
  platform: SocialPlatform,
  postId: Schema.NullOr(PostId),
  publishedAt: Schema.DateTimeUtc,
  socialAccountId: SocialAccountId,
  source: OrganicPostSource,
  syncedAt: Schema.DateTimeUtc,
  workspaceId: WorkspaceId,
});

export const PostMetricSnapshotState = Schema.Union([
  Schema.TaggedStruct("Absent", {}),
  RecordedPostMetrics,
]);

const recordedEventOf = (
  { _tag: _stateTag, ...results }: typeof RecordedPostMetrics.Type,
  metricKey: PostMetricKey,
): OrganicPostMetricsRecorded => new OrganicPostMetricsRecorded({ ...results, metricKey });

/**
 * Whether a sync found nothing new. `0` and `null` differ, so a stored `0` for a number the network
 * doesn't report is replaced by the next sync.
 */
export const hasSamePostMetrics = (
  stored: OrganicPostMetricsRecorded,
  incoming: OrganicPostMetricsRecorded,
): boolean =>
  stored.avgWatchTimeMs === incoming.avgWatchTimeMs &&
  stored.caption === incoming.caption &&
  stored.clicks === incoming.clicks &&
  stored.comments === incoming.comments &&
  stored.completionRate === incoming.completionRate &&
  stored.externalPostId === incoming.externalPostId &&
  stored.impressions === incoming.impressions &&
  stored.likes === incoming.likes &&
  stored.permalink === incoming.permalink &&
  stored.platform === incoming.platform &&
  stored.postId === incoming.postId &&
  DateTime.toEpochMillis(stored.publishedAt) === DateTime.toEpochMillis(incoming.publishedAt) &&
  stored.quotes === incoming.quotes &&
  stored.reach === incoming.reach &&
  stored.saves === incoming.saves &&
  stored.shares === incoming.shares &&
  stored.socialAccountId === incoming.socialAccountId &&
  stored.source === incoming.source &&
  stored.views === incoming.views &&
  stored.watchTimeMs === incoming.watchTimeMs;

/**
 * Synced organic metrics for BOTH Peal-published posts (`source: "peal"`) and
 * recent native posts on connected accounts (`source: "native"`), giving Day-1 analytics.
 */
export class PostMetricSnapshot extends Domain.Aggregate("PostMetricSnapshot", {
  commands: [RecordOrganicPostMetrics, ForgetOrganicPostMetrics, UnlistPurgedPostMetrics],
  decide: {
    ForgetOrganicPostMetrics: Effect.fn(function* (state, command) {
      yield* requireSystem("forget expired or revoked organic post metrics");

      if (state._tag === "Absent") {
        return [];
      }

      if (state.workspaceId !== command.workspaceId) {
        return yield* new Forbidden({
          reason: "Metric snapshot belongs to a different workspace.",
        });
      }

      return [
        new OrganicPostMetricsForgotten({
          metricKey: command.metricKey,
          workspaceId: command.workspaceId,
        }),
      ];
    }),
    RecordOrganicPostMetrics: Effect.fn(function* (state, command) {
      yield* requireSystem("record synced organic post metrics");

      if (state._tag === "Recorded" && state.workspaceId !== command.workspaceId) {
        return yield* new Forbidden({
          reason: "Metric snapshot belongs to a different workspace.",
        });
      }

      const { _tag: _commandTag, ...results } = command;
      const incoming = new OrganicPostMetricsRecorded(results);

      if (
        state._tag === "Recorded" &&
        hasSamePostMetrics(recordedEventOf(state, command.metricKey), incoming)
      ) {
        return [];
      }

      return [incoming];
    }),
    UnlistPurgedPostMetrics: Effect.fn(function* (state, command) {
      yield* requireSystem("take a purged post out of the lists");

      // Recorded again since the purge: it stays listed, so that the next sweep finds it.
      return state._tag === "Recorded"
        ? []
        : [
            new OrganicPostMetricsForgotten({
              metricKey: command.metricKey,
              workspaceId: command.workspaceId,
            }),
          ];
    }),
  },
  evolve: {
    OrganicPostMetricsForgotten: () => ({ _tag: "Absent" as const }),
    OrganicPostMetricsRecorded: (_, { _tag: _eventTag, metricKey: _metricKey, ...recorded }) => ({
      _tag: "Recorded" as const,
      ...recorded,
    }),
  },
  id: PostMetricKey,
  initial: { _tag: "Absent" },
  keyOf: (command) => command.metricKey,
  state: PostMetricSnapshotState,
}) {}

/**
 * Losslessly compacts `PostMetricSnapshot` history: when forgotten (`Absent`),
 * rolls up to zero events so prior `OrganicPostMetricsRecorded` rows are dropped
 * from the aggregate log while preserving the stream's monotonic version counter.
 */
export class CompactPostMetricSnapshot extends Domain.Compaction("CompactPostMetricSnapshot", {
  of: PostMetricSnapshot,
  rollup: (state, { id }) => (state._tag === "Recorded" ? [recordedEventOf(state, id)] : []),
}) {}

export const CompactPostMetricSnapshotLive = CompactPostMetricSnapshot.toLayer(
  Effect.succeed(
    Effect.fn(function* (_batch: Domain.Compaction.Batch<typeof PostMetricSnapshot>) {}),
  ),
);

/**
 * Permanently removes a `PostMetricSnapshot` instance's event log without resetting its stream
 * version. `UnlistPurgedPostMetrics` then takes the post out of the views.
 *
 * The PostgreSQL runtime keeps no log of what the analytics views and `WorkspaceAds` were told, so
 * no rewrite of what they list reaches them: an event has to say what it left.
 */
export class PurgePostMetricSnapshot extends Domain.Rewrite("PurgePostMetricSnapshot", {
  delete: true,
  of: PostMetricSnapshot,
}) {}

/**
 * Drops historical `OrganicPostMetricsRecorded` events older than `cutoff` on active
 * `PostMetricSnapshot` instances while preserving newer events and current counts.
 */
export class PruneExpiredOrganicPostMetrics extends Domain.Rewrite(
  "PruneExpiredOrganicPostMetrics",
  {
    events: {
      OrganicPostMetricsRecorded: (event, { cutoff }) =>
        DateTime.toEpochMillis(event.syncedAt) < DateTime.toEpochMillis(cutoff) ? null : event,
    },
    input: {
      cutoff: Schema.DateTimeUtc,
    },
    of: PostMetricSnapshot,
  },
) {}

export class PaidCampaignSnapshotRecorded extends Domain.Event("PaidCampaignSnapshotRecorded", {
  row: AdPerformanceRow,
  syncedAt: Schema.DateTimeUtc,
  workspaceId: WorkspaceId,
}) {}

export class RecordPaidCampaignSnapshot extends Domain.Command("RecordPaidCampaignSnapshot", {
  events: [PaidCampaignSnapshotRecorded],
  input: {
    row: AdPerformanceRow,
    syncedAt: Schema.DateTimeUtc,
    workspaceId: WorkspaceId,
  },
  middleware: [Session],
  rejects: [Forbidden],
}) {}

export class PaidCampaignSnapshotForgotten extends Domain.Event("PaidCampaignSnapshotForgotten", {
  adAccountId: AdAccountId,
  campaignId: AdCampaignId,
  workspaceId: WorkspaceId,
}) {}

/** Takes a campaign out of `WorkspaceAnalytics` once `PurgeAdCampaignSnapshot` removed its history. */
export class UnlistPurgedAdCampaign extends Domain.Command("UnlistPurgedAdCampaign", {
  events: [PaidCampaignSnapshotForgotten],
  input: {
    adAccountId: AdAccountId,
    campaignId: AdCampaignId,
    workspaceId: WorkspaceId,
  },
  middleware: [Session],
  rejects: [Forbidden],
}) {}

export const AdCampaignSnapshotState = Schema.Union([
  Schema.TaggedStruct("Absent", {}),
  Schema.TaggedStruct("Recorded", {
    row: AdPerformanceRow,
    syncedAt: Schema.DateTimeUtc,
    workspaceId: WorkspaceId,
  }),
]);

/** Synced paid Meta & Google Ads metrics kept strictly separate from organic metrics. */
export class AdCampaignSnapshot extends Domain.Aggregate("AdCampaignSnapshot", {
  commands: [RecordPaidCampaignSnapshot, UnlistPurgedAdCampaign],
  decide: {
    RecordPaidCampaignSnapshot: Effect.fn(function* (state, command) {
      yield* requireSystem("record synced paid campaign metrics");

      if (state._tag === "Recorded" && state.workspaceId !== command.workspaceId) {
        return yield* new Forbidden({
          reason: "Campaign snapshot belongs to a different workspace.",
        });
      }

      if (
        state._tag === "Recorded" &&
        state.row.adAccountId === command.row.adAccountId &&
        state.row.attributionWindow === command.row.attributionWindow &&
        state.row.campaignId === command.row.campaignId &&
        state.row.clicks === command.row.clicks &&
        state.row.conversionAction === command.row.conversionAction &&
        state.row.conversions === command.row.conversions &&
        state.row.currency === command.row.currency &&
        state.row.impressions === command.row.impressions &&
        state.row.linkedPostId === command.row.linkedPostId &&
        state.row.network === command.row.network &&
        state.row.spendCents === command.row.spendCents
      ) {
        return [];
      }

      return [
        new PaidCampaignSnapshotRecorded({
          row: command.row,
          syncedAt: command.syncedAt,
          workspaceId: command.workspaceId,
        }),
      ];
    }),
    UnlistPurgedAdCampaign: Effect.fn(function* (state, command) {
      yield* requireSystem("take a purged ad campaign out of the lists");

      // Recorded again since the purge: it stays listed, so that the next sweep finds it.
      return state._tag === "Recorded"
        ? []
        : [
            new PaidCampaignSnapshotForgotten({
              adAccountId: command.adAccountId,
              campaignId: command.campaignId,
              workspaceId: command.workspaceId,
            }),
          ];
    }),
  },
  evolve: {
    PaidCampaignSnapshotForgotten: () => ({ _tag: "Absent" as const }),
    PaidCampaignSnapshotRecorded: (_, event) => ({
      _tag: "Recorded" as const,
      row: event.row,
      syncedAt: event.syncedAt,
      workspaceId: event.workspaceId,
    }),
  },
  id: AdCampaignKey,
  initial: { _tag: "Absent" },
  keyOf: (command) => {
    const { adAccountId, campaignId } =
      command._tag === "UnlistPurgedAdCampaign" ? command : command.row;

    return adCampaignSnapshotKey(command.workspaceId, { adAccountId, campaignId });
  },
  state: AdCampaignSnapshotState,
}) {}

/** Removes one ad campaign's stored results. `UnlistPurgedAdCampaign` then removes its row. */
export class PurgeAdCampaignSnapshot extends Domain.Rewrite("PurgeAdCampaignSnapshot", {
  delete: true,
  of: AdCampaignSnapshot,
}) {}

const OrganicSummaryRow = Schema.Struct({
  ...addedPostFields,
  ...postCounts,
  clicks: Schema.optionalKey(NullableNonNegativeInt),
  externalPostId: Schema.optionalKey(Schema.NonEmptyString),
  platform: SocialPlatform,
  postId: Schema.NullOr(PostId),
  publishedAt: Schema.optionalKey(Schema.DateTimeUtc),
  socialAccountId: Schema.optionalKey(SocialAccountId),
  source: OrganicPostSource,
  syncedAt: Schema.optionalKey(Schema.DateTimeUtc),
});

const toOrganicSummaryRow = ({
  _tag: _eventTag,
  metricKey: _metricKey,
  workspaceId: _workspaceId,
  ...row
}: OrganicPostMetricsRecorded): typeof OrganicSummaryRow.Type => row;

/**
 * Post results alone, for callers that may not see ad spend. `WorkspaceAnalytics` holds ad results
 * too and asks for `ads:read`.
 */
export class WorkspaceOrganicAnalytics extends Domain.View("WorkspaceOrganicAnalytics", {
  events: [],
  evolve: {
    OrganicPostMetricsForgotten: (view, event) => ({
      organicPosts: Record.remove(view.organicPosts, event.metricKey),
    }),
    OrganicPostMetricsRecorded: (view, event) => ({
      organicPosts: { ...view.organicPosts, [event.metricKey]: toOrganicSummaryRow(event) },
    }),
  },
  from: [PostMetricSnapshot],
  initial: { organicPosts: {} },
  key: WorkspaceId,
  keyOf: {
    OrganicPostMetricsForgotten: ({ event }) => event.workspaceId,
    OrganicPostMetricsRecorded: ({ event }) => event.workspaceId,
  },
  middleware: [Session],
  rejects: [Forbidden],
  state: Schema.Struct({
    organicPosts: Schema.Record(Schema.String, OrganicSummaryRow),
  }),
}) {}

export const WorkspaceOrganicAnalyticsLive = WorkspaceOrganicAnalytics.toLayer(
  Effect.succeed(
    Effect.fn(function* (request) {
      yield* requireWorkspaceAccess(request.key, "analytics:read", "workspace:read");
    }),
  ),
);

export class WorkspaceAnalytics extends Domain.View("WorkspaceAnalytics", {
  events: [],
  evolve: {
    OrganicPostMetricsForgotten: (view, event) => ({
      ...view,
      organicPosts: Record.remove(view.organicPosts, event.metricKey),
    }),
    OrganicPostMetricsRecorded: (view, event) => ({
      ...view,
      organicPosts: {
        ...view.organicPosts,
        [event.metricKey]: toOrganicSummaryRow(event),
      },
    }),
    PaidCampaignSnapshotForgotten: (view, event) => ({
      ...view,
      paidCampaigns: Record.remove(
        view.paidCampaigns,
        workspacePaidCampaignKey(event.adAccountId, event.campaignId),
      ),
    }),
    PaidCampaignSnapshotRecorded: (view, event) => ({
      ...view,
      paidCampaigns: {
        ...view.paidCampaigns,
        [workspacePaidCampaignKey(event.row.adAccountId, event.row.campaignId)]: event.row,
      },
    }),
  },
  from: [PostMetricSnapshot, AdCampaignSnapshot],
  initial: { organicPosts: {}, paidCampaigns: {} },
  key: WorkspaceId,
  keyOf: {
    OrganicPostMetricsForgotten: ({ event }) => event.workspaceId,
    OrganicPostMetricsRecorded: ({ event }) => event.workspaceId,
    PaidCampaignSnapshotForgotten: ({ event }) => event.workspaceId,
    PaidCampaignSnapshotRecorded: ({ event }) => event.workspaceId,
  },
  middleware: [Session],
  rejects: [Forbidden],
  state: Schema.Struct({
    // Strictly separate maps: organic and paid metrics are NEVER summed!
    organicPosts: Schema.Record(Schema.String, OrganicSummaryRow),
    paidCampaigns: Schema.Record(Schema.String, AdPerformanceRow),
  }),
  version: 1,
}) {}

export const WorkspaceAnalyticsLive = WorkspaceAnalytics.toLayer(
  Effect.succeed(
    Effect.fn(function* (request) {
      yield* requireWorkspaceAccess(request.key, "analytics:read", "workspace:read");
      // Every read returns ad spend next to post results, so it needs both scopes.
      yield* requireWorkspaceAccess(request.key, "ads:read", "ads:read");
    }),
  ),
);

/** Day-1 organic analytics (Peal + native posts) kept strictly separate from paid Meta/Google Ads rows. */
export class Analytics extends Domain.Model("Analytics", {
  aggregates: [PostMetricSnapshot, AdCampaignSnapshot],
  compactions: [CompactPostMetricSnapshot],
  rewrites: [PurgePostMetricSnapshot, PruneExpiredOrganicPostMetrics, PurgeAdCampaignSnapshot],
  views: [WorkspaceAnalytics, WorkspaceOrganicAnalytics],
}) {}

export const AnalyticsHandlers = Layer.mergeAll(
  WorkspaceAnalyticsLive,
  WorkspaceOrganicAnalyticsLive,
  CompactPostMetricSnapshotLive,
);
