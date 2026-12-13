import type * as DateTime from "effect/DateTime";
import * as Schema from "effect/Schema";
import { MediaAssetId } from "peal-domain-shared/MediaAsset.id";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { UserId } from "peal-domain-shared/User.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import type {
  ArticleUnpublished,
  ArticleUpdated,
  ChangeFailed,
} from "../Change/EndChange.command.ts";
import type { UnpublishRequested } from "../Change/UnpublishArticle.command.ts";
import type { UpdateRequested } from "../Change/UpdateArticle.command.ts";
import { Schedule } from "../Schedule/Schedule.ts";
import { Call, FailureReason, UnconfirmedReason } from "../Send/Call.ts";
import type { ArticleSettled, CallEnded } from "../Send/EndCall.command.ts";
import type { CallStarted } from "../Send/StartCall.command.ts";
import { Content, contentWithout } from "./Content.ts";
import type { ArticleCreated } from "./CreateArticle.command.ts";
import type { ArticleDeleted } from "./DeleteArticle.command.ts";
import type { ArticleEdited } from "./EditArticle.command.ts";
import type { AssetForgotten } from "./ForgetAsset.command.ts";
import type { ArticleScheduled } from "./ScheduleArticle.command.ts";
import { SitePlatform } from "./SiteRules.ts";
import type { ArticleMissed, PublishingStarted } from "./StartPublishing.command.ts";
import type { ArticleUnscheduled } from "./UnscheduleArticle.command.ts";

/**
 * Where an article stands. The old server's six states, with its stored
 * names in PascalCase:
 *
 * - `Draft`: in Peal only.
 * - `Scheduled`: Peal sends it at `sendAt`.
 * - `Publishing`: its round is under way, counted from `dueAt`.
 * - `Published`: the site has it, under its id there; `updatedAt` once
 *   Peal updated it there, `unpublishedAt` once Peal took it off.
 * - `Failed`: the site refused it, or could not be reached; nothing is there.
 * - `Unconfirmed`: it may be on the site; Peal never sends it again on its
 *   own, and a member's retry searches for it first.
 */
export const Status = Schema.Union([
  Schema.TaggedStruct("Draft", {}),
  Schema.TaggedStruct("Scheduled", { schedule: Schedule, sendAt: Schema.DateTimeUtc }),
  Schema.TaggedStruct("Publishing", {
    schedule: Schedule,
    dueAt: Schema.DateTimeUtc,
    since: Schema.DateTimeUtc,
  }),
  Schema.TaggedStruct("Published", {
    schedule: Schedule,
    platformPostId: Schema.String,
    permalink: Schema.NullOr(Schema.String),
    publishedAt: Schema.DateTimeUtc,
    updatedAt: Schema.NullOr(Schema.DateTimeUtc),
    unpublishedAt: Schema.NullOr(Schema.DateTimeUtc),
  }),
  Schema.TaggedStruct("Failed", {
    schedule: Schedule,
    failedAt: Schema.DateTimeUtc,
    reason: FailureReason,
    code: Schema.NullOr(Schema.String),
  }),
  Schema.TaggedStruct("Unconfirmed", {
    schedule: Schedule,
    attemptedAt: Schema.DateTimeUtc,
    reason: UnconfirmedReason,
  }),
]);
export type Status = typeof Status.Type;

/** A change of the post on the site, under way. */
export const Change = Schema.Union([
  Schema.TaggedStruct("Unpublish", { change: Schema.Int }),
  Schema.TaggedStruct("Update", {
    change: Schema.Int,
    content: Content,
    held: Schema.Array(MediaAssetId),
  }),
]);
export type Change = typeof Change.Type;

/**
 * An article, for one website of a workspace. `revision` changes with every
 * schedule, `round` with every new try after a failure or a check; `calls`
 * are the round's journal; `held` the files it holds of the library;
 * `toCheck` since when a post of it may be on the site unfound.
 */
export const Written = Schema.TaggedStruct("Created", {
  workspaceId: WorkspaceId,
  socialAccountId: SocialAccountId,
  platform: SitePlatform,
  authorId: Schema.NullOr(UserId),
  content: Content,
  revision: Schema.Int,
  round: Schema.Int,
  status: Status,
  held: Schema.Array(MediaAssetId),
  calls: Schema.Array(Call),
  toCheck: Schema.NullOr(Schema.DateTimeUtc),
  change: Schema.NullOr(Change),
  changes: Schema.Int,
});
export type Written = typeof Written.Type;

export const ArticleState = Schema.Union([
  Schema.TaggedStruct("Absent", {}),
  Written,
  Schema.TaggedStruct("Deleted", {}),
]);
export type ArticleState = typeof ArticleState.Type;

const on =
  <E>(apply: (s: Written, e: E, at: DateTime.Utc) => ArticleState) =>
  (s: ArticleState, e: E, at: DateTime.Utc): ArticleState =>
    s._tag === "Created" ? apply(s, e, at) : s;

const withCall = (
  s: Written,
  round: number,
  attempt: number,
  change: (call: Call) => Call,
): Written => ({
  ...s,
  calls: s.calls.map((call) =>
    call.round === round && call.attempt === attempt ? change(call) : call,
  ),
});

/**
 * How each event changes an article: shared by the aggregate and its views,
 * so a view says what the article decides on.
 */
export const fold = {
  ArticleCreated: (s: ArticleState, e: ArticleCreated): ArticleState =>
    s._tag !== "Absent"
      ? s
      : {
          _tag: "Created",
          workspaceId: e.workspaceId,
          socialAccountId: e.socialAccountId,
          platform: e.platform,
          authorId: e.authorId,
          content: e.content,
          revision: 0,
          round: 0,
          status: { _tag: "Draft" },
          held: [],
          calls: [],
          toCheck: null,
          change: null,
          changes: 0,
        },
  ArticleEdited: on<ArticleEdited>((s, e) => ({ ...s, content: e.content })),
  AssetForgotten: on<AssetForgotten>((s, e) => ({
    ...s,
    content: contentWithout(s.content, e.assetId),
  })),
  ArticleScheduled: on<ArticleScheduled>((s, e) => ({
    ...s,
    status: { _tag: "Scheduled", schedule: e.schedule, sendAt: e.sendAt },
    revision: e.revision,
    round: e.round,
    held: e.held,
    calls: e.round === s.round ? s.calls : [],
  })),
  ArticleUnscheduled: on<ArticleUnscheduled>((s, e) => ({
    ...s,
    status: { _tag: "Draft" },
    revision: e.revision,
    held: [],
  })),
  ArticleDeleted: (s: ArticleState, _: ArticleDeleted): ArticleState =>
    s._tag === "Created" ? { _tag: "Deleted" } : s,
  PublishingStarted: on<PublishingStarted>((s, e, at) =>
    s.status._tag !== "Scheduled"
      ? s
      : {
          ...s,
          status: { _tag: "Publishing", schedule: s.status.schedule, dueAt: e.dueAt, since: at },
        },
  ),
  ArticleMissed: on<ArticleMissed>((s, _, at) =>
    s.status._tag !== "Scheduled"
      ? s
      : {
          ...s,
          status: {
            _tag: "Failed",
            schedule: s.status.schedule,
            failedAt: at,
            reason: "missed",
            code: null,
          },
          held: [],
        },
  ),
  CallStarted: on<CallStarted>((s, e, at) => ({
    ...s,
    calls: [
      ...s.calls,
      {
        round: e.round,
        attempt: e.attempt,
        kind: e.kind,
        startedAt: at,
        since: e.since,
        outcome: null,
        after: null,
      },
    ],
  })),
  CallEnded: on<CallEnded>((s, e) => ({
    ...withCall(s, e.round, e.attempt, (call) => ({ ...call, outcome: e.outcome, after: e.after })),
    toCheck: e.outcome._tag === "Absent" ? null : s.toCheck,
  })),
  ArticleSettled: on<ArticleSettled>((s, e, at) => {
    if (s.status._tag !== "Publishing") return s;
    const { schedule } = s.status;
    const settled = { ...s, held: [], toCheck: e.toCheck };
    switch (e.settlement._tag) {
      case "Published":
        return {
          ...settled,
          status: {
            _tag: "Published",
            schedule,
            platformPostId: e.settlement.platformPostId,
            permalink: e.settlement.permalink,
            publishedAt: e.settlement.publishedAt,
            updatedAt: null,
            unpublishedAt: null,
          },
        };
      case "Failed":
        return {
          ...settled,
          status: {
            _tag: "Failed",
            schedule,
            failedAt: at,
            reason: e.settlement.reason,
            code: e.settlement.code,
          },
        };
      case "Unconfirmed":
        return {
          ...settled,
          status: {
            _tag: "Unconfirmed",
            schedule,
            attemptedAt: e.settlement.attemptedAt,
            reason: e.settlement.reason,
          },
        };
    }
  }),
  UnpublishRequested: on<UnpublishRequested>((s, e) => ({
    ...s,
    change: { _tag: "Unpublish", change: e.change },
    changes: e.change,
  })),
  UpdateRequested: on<UpdateRequested>((s, e) => ({
    ...s,
    change: { _tag: "Update", change: e.change, content: e.content, held: e.held },
    changes: e.change,
  })),
  ArticleUnpublished: on<ArticleUnpublished>((s, _, at) => ({
    ...s,
    change: null,
    status: s.status._tag === "Published" ? { ...s.status, unpublishedAt: at } : s.status,
  })),
  ArticleUpdated: on<ArticleUpdated>((s, _, at) => ({
    ...s,
    content: s.change?._tag === "Update" ? s.change.content : s.content,
    change: null,
    status: s.status._tag === "Published" ? { ...s.status, updatedAt: at } : s.status,
  })),
  ChangeFailed: on<ChangeFailed>((s) => ({ ...s, change: null })),
};

/** The evolve handlers of every event, for the aggregate and its views alike. */
export const evolveAll = {
  ArticleCreated: (s: ArticleState, e: ArticleCreated) => fold.ArticleCreated(s, e),
  ArticleEdited: (s: ArticleState, e: ArticleEdited, { at }: { at: DateTime.Utc }) =>
    fold.ArticleEdited(s, e, at),
  AssetForgotten: (s: ArticleState, e: AssetForgotten, { at }: { at: DateTime.Utc }) =>
    fold.AssetForgotten(s, e, at),
  ArticleScheduled: (s: ArticleState, e: ArticleScheduled, { at }: { at: DateTime.Utc }) =>
    fold.ArticleScheduled(s, e, at),
  ArticleUnscheduled: (s: ArticleState, e: ArticleUnscheduled, { at }: { at: DateTime.Utc }) =>
    fold.ArticleUnscheduled(s, e, at),
  ArticleDeleted: (s: ArticleState, e: ArticleDeleted) => fold.ArticleDeleted(s, e),
  PublishingStarted: (s: ArticleState, e: PublishingStarted, { at }: { at: DateTime.Utc }) =>
    fold.PublishingStarted(s, e, at),
  ArticleMissed: (s: ArticleState, e: ArticleMissed, { at }: { at: DateTime.Utc }) =>
    fold.ArticleMissed(s, e, at),
  CallStarted: (s: ArticleState, e: CallStarted, { at }: { at: DateTime.Utc }) =>
    fold.CallStarted(s, e, at),
  CallEnded: (s: ArticleState, e: CallEnded, { at }: { at: DateTime.Utc }) =>
    fold.CallEnded(s, e, at),
  ArticleSettled: (s: ArticleState, e: ArticleSettled, { at }: { at: DateTime.Utc }) =>
    fold.ArticleSettled(s, e, at),
  UnpublishRequested: (s: ArticleState, e: UnpublishRequested, { at }: { at: DateTime.Utc }) =>
    fold.UnpublishRequested(s, e, at),
  UpdateRequested: (s: ArticleState, e: UpdateRequested, { at }: { at: DateTime.Utc }) =>
    fold.UpdateRequested(s, e, at),
  ArticleUnpublished: (s: ArticleState, e: ArticleUnpublished, { at }: { at: DateTime.Utc }) =>
    fold.ArticleUnpublished(s, e, at),
  ArticleUpdated: (s: ArticleState, e: ArticleUpdated, { at }: { at: DateTime.Utc }) =>
    fold.ArticleUpdated(s, e, at),
  ChangeFailed: (s: ArticleState, e: ChangeFailed, { at }: { at: DateTime.Utc }) =>
    fold.ChangeFailed(s, e, at),
};

const statusOf = (s: ArticleState) => {
  if (s._tag === "Created") return s.status._tag;
  if (s._tag === "Deleted") return "Deleted" as const;
  return "Draft" as const;
};

/** A member command's reply, from the article after its events. */
export const standingOf = (s: ArticleState) => ({
  status: statusOf(s),
  revision: s._tag === "Created" ? s.revision : 0,
  round: s._tag === "Created" ? s.round : 0,
});

/** The call of this round and attempt, if one was started. */
export const callOf = (s: Written, round: number, attempt: number): Call | undefined =>
  s.calls.find((call) => call.round === round && call.attempt === attempt);

/** Whether a call to the site was started and has not ended. */
export const hasCallInFlight = (s: Written): boolean =>
  s.calls.some((call) => call.outcome === null);
