import type * as DateTime from "effect/DateTime";
import * as Match from "effect/Match";
import * as Schema from "effect/Schema";
import { PostId } from "peal-domain-shared/Post.id";
import { PostTargetId } from "peal-domain-shared/PostTarget.id";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { RefusalKind, UnconfirmedReason } from "../Post/Target.ts";
import type { FollowUpArmed } from "./ArmFollowUp.command.ts";
import type { FollowUpCancelled } from "./CancelFollowUp.command.ts";
import type { FollowUpDue, FollowUpExpired } from "./CheckFollowUp.command.ts";
import type { FollowUpCallEnded } from "./EndFollowUpCall.command.ts";
import { FollowUpRuleId } from "./FollowUpRule.id.ts";
import type { FollowUpPutOff } from "./PutOffFollowUp.command.ts";
import type { FollowUpCallStarted, FollowUpDayTurned } from "./StartFollowUpCall.command.ts";
import { Kind } from "./Terms.ts";

/**
 * Why a follow-up waits, or why its window passed without it going out:
 * the post had not reached the threshold (`belowThreshold`), it had while
 * the rule was paused (`paused`) or waited for an approval
 * (`notApproved`), the social account's day was full (`dailyLimit`), or the
 * platform put it off (`windowEnded`). Stored: add a name, never rename
 * or remove one.
 */
export const Hold = Schema.Literals([
  "belowThreshold",
  "paused",
  "notApproved",
  "dailyLimit",
  "windowEnded",
]);
export type Hold = typeof Hold.Type;

/**
 * Why a follow-up was given up before it went out: its rule ended
 * (`ruleEnded`), or its social account's platform carries no such follow-up
 * (`unavailable`). Stored: add a name, never rename or remove one.
 */
export const CancelReason = Schema.Literals(["ruleEnded", "postGone", "unavailable", "notAsked"]);
export type CancelReason = typeof CancelReason.Type;

/** What a follow-up is about: the rule, the post on one social account, and when it went live there. */
export const Facts = {
  workspaceId: WorkspaceId,
  ruleId: FollowUpRuleId,
  postId: PostId,
  targetId: PostTargetId,
  socialAccountId: SocialAccountId,
  // The post on the platform, which the comment answers or the repost repeats.
  platformPostId: Schema.String,
  kind: Kind,
  liveAt: Schema.DateTimeUtc,
  // The end of its window: never sent after.
  until: Schema.DateTimeUtc,
};

/**
 * Where a follow-up is: `Armed`, waiting for `dueAt`, `attempt` times due
 * so far, `hold` what held it last; `Due`, its run under way; `Calling`,
 * its call recorded before it left; then `Sent`, `Failed` (the platform's
 * code, never words), `Unconfirmed` (it may be live: never sent again),
 * `Expired` when its window passed, `Cancelled` when it was given up.
 */
export const FollowUpStatus = Schema.Union([
  Schema.TaggedStruct("Armed", {
    dueAt: Schema.DateTimeUtc,
    attempt: Schema.Int,
    hold: Schema.NullOr(Hold),
  }),
  Schema.TaggedStruct("Due", {
    attempt: Schema.Int,
    day: Schema.String,
    hold: Schema.NullOr(Hold),
  }),
  Schema.TaggedStruct("Calling", {
    attempt: Schema.Int,
    startedAt: Schema.DateTimeUtc,
    idempotencyKey: Schema.String,
  }),
  Schema.TaggedStruct("Sent", {
    sentAt: Schema.DateTimeUtc,
    platformPostId: Schema.String,
    permalink: Schema.NullOr(Schema.String),
  }),
  Schema.TaggedStruct("Failed", {
    failedAt: Schema.DateTimeUtc,
    refusal: RefusalKind,
    code: Schema.NullOr(Schema.String),
  }),
  Schema.TaggedStruct("Unconfirmed", {
    attemptedAt: Schema.DateTimeUtc,
    reason: UnconfirmedReason,
  }),
  Schema.TaggedStruct("Expired", { expiredAt: Schema.DateTimeUtc, reason: Hold }),
  Schema.TaggedStruct("Cancelled", { cancelledAt: Schema.DateTimeUtc, reason: CancelReason }),
]);
export type FollowUpStatus = typeof FollowUpStatus.Type;

export const Kept = Schema.TaggedStruct("Kept", {
  ...Facts,
  // How many times it fell due, every arming together: each run is keyed by
  // its attempt, so a follow-up armed again after it was given up never
  // names a run that already ran.
  attempts: Schema.Int,
  status: FollowUpStatus,
});
export type Kept = typeof Kept.Type;

export const FollowUpState = Schema.Union([Schema.TaggedStruct("Absent", {}), Kept]);
export type FollowUpState = typeof FollowUpState.Type;

/** Whether a follow-up is over, one way or another. */
export const isOver = (status: FollowUpStatus): boolean =>
  status._tag !== "Armed" && status._tag !== "Due" && status._tag !== "Calling";

/**
 * What a follow-up does after its call ended: sent, failed, unconfirmed,
 * put off by the platform until `dueAt`, or expired as that would pass its
 * window.
 */
export const AfterCall = Schema.Union([
  Schema.TaggedStruct("Sent", {
    platformPostId: Schema.String,
    permalink: Schema.NullOr(Schema.String),
  }),
  Schema.TaggedStruct("Failed", { refusal: RefusalKind, code: Schema.NullOr(Schema.String) }),
  Schema.TaggedStruct("Unconfirmed", { reason: UnconfirmedReason }),
  Schema.TaggedStruct("PutOff", { dueAt: Schema.DateTimeUtc }),
  Schema.TaggedStruct("Expired", {}),
]);
export type AfterCall = typeof AfterCall.Type;

const kept = (s: FollowUpState, f: (followUp: Kept) => FollowUpState): FollowUpState =>
  s._tag === "Kept" ? f(s) : s;

// Folding a follow-up's events. The aggregate and its view share these.
export const followUpFold = {
  FollowUpArmed: (s: FollowUpState, e: FollowUpArmed): FollowUpState => ({
    _tag: "Kept",
    workspaceId: e.workspaceId,
    ruleId: e.ruleId,
    postId: e.postId,
    targetId: e.targetId,
    socialAccountId: e.socialAccountId,
    platformPostId: e.platformPostId,
    kind: e.kind,
    liveAt: e.liveAt,
    until: e.until,
    // Armed again after it was given up, it counts on from every time it fell due.
    attempts: s._tag === "Kept" ? s.attempts : 0,
    status: {
      _tag: "Armed",
      dueAt: e.dueAt,
      attempt: s._tag === "Kept" ? s.attempts : 0,
      hold: null,
    },
  }),
  FollowUpDue: (s: FollowUpState, e: FollowUpDue): FollowUpState =>
    kept(s, (followUp) => ({
      ...followUp,
      attempts: Math.max(followUp.attempts, e.attempt),
      status: {
        _tag: "Due",
        attempt: e.attempt,
        day: e.day,
        hold: followUp.status._tag === "Armed" ? followUp.status.hold : null,
      },
    })),
  FollowUpPutOff: (s: FollowUpState, e: FollowUpPutOff): FollowUpState =>
    kept(s, (followUp) => ({
      ...followUp,
      status: { _tag: "Armed", dueAt: e.dueAt, attempt: e.attempt, hold: e.hold },
    })),
  FollowUpExpired: (s: FollowUpState, e: FollowUpExpired, at: DateTime.Utc): FollowUpState =>
    kept(s, (followUp) => ({
      ...followUp,
      status: { _tag: "Expired", expiredAt: at, reason: e.reason },
    })),
  FollowUpCancelled: (s: FollowUpState, e: FollowUpCancelled, at: DateTime.Utc): FollowUpState =>
    kept(s, (followUp) => ({
      ...followUp,
      status: { _tag: "Cancelled", cancelledAt: at, reason: e.reason },
    })),
  FollowUpDayTurned: (s: FollowUpState, e: FollowUpDayTurned): FollowUpState =>
    kept(s, (followUp) =>
      followUp.status._tag === "Due" && followUp.status.attempt === e.attempt
        ? { ...followUp, status: { ...followUp.status, day: e.day } }
        : followUp,
    ),
  FollowUpCallStarted: (
    s: FollowUpState,
    e: FollowUpCallStarted,
    at: DateTime.Utc,
  ): FollowUpState =>
    kept(s, (followUp) => ({
      ...followUp,
      status: {
        _tag: "Calling",
        attempt: e.attempt,
        startedAt: at,
        idempotencyKey: e.idempotencyKey,
      },
    })),
  FollowUpCallEnded: (s: FollowUpState, e: FollowUpCallEnded, at: DateTime.Utc): FollowUpState =>
    kept(s, (followUp) => {
      const startedAt = followUp.status._tag === "Calling" ? followUp.status.startedAt : at;
      return Match.value(e.after).pipe(
        Match.withReturnType<FollowUpState>(),
        Match.tagsExhaustive({
          Sent: (sent) => ({
            ...followUp,
            status: {
              _tag: "Sent",
              sentAt: at,
              platformPostId: sent.platformPostId,
              permalink: sent.permalink,
            },
          }),
          Failed: (failed) => ({
            ...followUp,
            status: { _tag: "Failed", failedAt: at, refusal: failed.refusal, code: failed.code },
          }),
          Unconfirmed: (unconfirmed) => ({
            ...followUp,
            status: { _tag: "Unconfirmed", attemptedAt: startedAt, reason: unconfirmed.reason },
          }),
          PutOff: (putOff) => ({
            ...followUp,
            status: {
              _tag: "Armed",
              dueAt: putOff.dueAt,
              attempt: e.attempt,
              hold: "windowEnded",
            },
          }),
          Expired: () => ({
            ...followUp,
            status: { _tag: "Expired", expiredAt: at, reason: "windowEnded" },
          }),
        }),
      );
    }),
};
