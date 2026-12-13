import * as DateTime from "effect/DateTime";
import * as Predicate from "effect/Predicate";
import * as Record from "effect/Record";
import * as Schema from "effect/Schema";
import type { MediaAssetId } from "peal-domain-shared/MediaAsset.id";
import type { PostTargetId } from "peal-domain-shared/PostTarget.id";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { UserId } from "peal-domain-shared/User.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import type { PostApproved } from "../Approval/ApprovePost.command.ts";
import type { PostRejected } from "../Approval/RejectPost.command.ts";
import { RequestId } from "../Approval/Request.id.ts";
import type { Change } from "../Change/Change.ts";
import type {
  ChangeCallEnded,
  ChangeFailed,
  TargetCommentsUpdated,
  TargetEdited,
  TargetMetadataUpdated,
  TargetPinned,
  TargetRemoved,
  TargetUnpinned,
} from "../Change/EndChangeCall.command.ts";
import type { HoldReleased } from "../Change/ReleaseHold.command.ts";
import type { ChangeCallStarted } from "../Change/StartChangeCall.command.ts";
import type { HoldTaken } from "../Change/TakeHold.command.ts";
import type { ChangeRequested } from "../Change/UnpublishTarget.command.ts";
import { SlotId } from "../Queue/Slot.id.ts";
import { namedBy } from "../Rules/Check.ts";
import { Month, Schedule } from "../Schedule/Schedule.ts";
import type { CallDispatched } from "../Send/DispatchCall.command.ts";
import type { CallEnded } from "../Send/EndCall.command.ts";
import type { CallStarted } from "../Send/StartCall.command.ts";
import type { PostCancelled } from "./CancelPost.command.ts";
import { Content } from "./Content.ts";
import type { PostCreated } from "./CreatePost.command.ts";
import type { PostDeleted } from "./DeletePost.command.ts";
import type { TargetDropped } from "./DropTarget.command.ts";
import type { PostEdited } from "./EditPost.command.ts";
import { dispatched, ended, retried, started } from "./Journal.ts";
import { Origin } from "./Origin.ts";
import type { PostFinished } from "./PostFinished.event.ts";
import type { TargetRetried } from "./RetryTarget.command.ts";
import type { ApprovalRequested, PostScheduled } from "./SchedulePost.command.ts";
import { sha256 } from "./Sha256.ts";
import type { PostMissed, PublishingStarted } from "./StartPublishing.command.ts";
import {
  type Destination,
  isDropped,
  isSettled,
  resultOf,
  type Settlement,
  type Status as TargetStatus,
  Target,
  targetScheduleOf,
} from "./Target.ts";
import type { TargetSettled } from "./TargetSettled.event.ts";
import type { PostUnscheduled } from "./UnschedulePost.command.ts";

/** Where a post stands. What happened on each social account is its target's status. */
export const Status = Schema.Union([
  Schema.TaggedStruct("Draft", {}),
  // Waiting for an approval, for its time: no deadline is armed.
  Schema.TaggedStruct("PendingApproval", {
    schedule: Schedule,
    slot: Schema.NullOr(SlotId),
    month: Month,
    requestId: RequestId,
    subjectHash: Schema.String,
    requestedBy: UserId,
    asker: Schema.Literals(["person", "application"]),
  }),
  Schema.TaggedStruct("Scheduled", {
    schedule: Schedule,
    slot: Schema.NullOr(SlotId),
    month: Month,
  }),
  Schema.TaggedStruct("Publishing", {
    schedule: Schedule,
    startedAt: Schema.DateTimeUtc,
    month: Month,
  }),
  Schema.TaggedStruct("Finished", {
    schedule: Schedule,
    startedAt: Schema.DateTimeUtc,
    finishedAt: Schema.DateTimeUtc,
    month: Month,
    result: Schema.Literals([
      "published",
      "partiallyPublished",
      "unconfirmed",
      "failed",
      "cancelled",
    ]),
  }),
  Schema.TaggedStruct("Cancelled", {
    cancelledAt: Schema.DateTimeUtc,
    schedule: Schema.NullOr(Schedule),
  }),
]);
export type Status = typeof Status.Type;

const Written = Schema.TaggedStruct("Created", {
  workspaceId: WorkspaceId,
  authorId: Schema.NullOr(UserId),
  content: Content,
  targets: Schema.Array(Target),
  // Raised each time the post gets a time or loses one.
  revision: Schema.Int,
  // How many approval requests it has had, for the next one's id.
  requests: Schema.Int,
  // The subject an approval covers, until the post says something else.
  approvedSubject: Schema.NullOr(Schema.String),
  status: Status,
  // What shows the post outside publishing (a boost), by the holder's id:
  // while one holds it, it is neither deleted nor edited on a platform.
  holds: Schema.String.pipe(Schema.Array, Schema.optionalKey),
  // Its links go out shortened, through the short links model.
  shortenLinks: Schema.optionalKey(Schema.Boolean),
  // How its author reached Peal, when known.
  createdVia: Schema.optionalKey(Origin),
  // Who last gave it its time, or asked for one, and how: none while it is a draft.
  scheduledBy: Schema.optionalKey(UserId),
  scheduledVia: Schema.optionalKey(Origin),
});
export type Written = typeof Written.Type;

// A post back to draft keeps no one who scheduled it.
const unscheduled = ({ scheduledBy: _by, scheduledVia: _via, ...post }: Written): Written => post;

// Who gave the post its time, and how, as an event says it.
const scheduledFrom = (
  post: Written,
  by: UserId | undefined,
  via: Origin | undefined,
): Written => ({
  ...unscheduled(post),
  ...(by === undefined ? {} : { scheduledBy: by }),
  ...(via === undefined ? {} : { scheduledVia: via }),
});

export const PostState = Schema.Union([
  Schema.TaggedStruct("Absent", {}),
  Written,
  // Deleted from Peal: a late deadline or step finds nothing to act on.
  // When deleted from Draft or Cancelled (never went out), keeps the social
  // accounts so a delayed `Release` run can still drop its fingerprints.
  Schema.TaggedStruct("Deleted", {
    workspaceId: WorkspaceId,
    dropFingerprints: Schema.Array(SocialAccountId).pipe(Schema.optionalKey),
  }),
]);
export type PostState = typeof PostState.Type;

/** The month a post currently holds an allowance claim for, or null if none. */
export const heldMonthOf = (post: PostState): Month | null =>
  post._tag === "Created" &&
  (post.status._tag === "Scheduled" ||
    post.status._tag === "PendingApproval" ||
    post.status._tag === "Publishing" ||
    post.status._tag === "Finished")
    ? post.status.month
    : null;

/** The queue slot a post currently holds, or null if none. */
export const heldSlotOf = (post: PostState): SlotId | null =>
  post._tag === "Created" &&
  (post.status._tag === "Scheduled" || post.status._tag === "PendingApproval")
    ? post.status.slot
    : null;

/** Whether a post currently needs its files held: scheduled, waiting for approval, or publishing. */
export const holdsFiles = (post: PostState): boolean =>
  post._tag === "Created" &&
  (post.status._tag === "Scheduled" ||
    post.status._tag === "PendingApproval" ||
    post.status._tag === "Publishing");

/** The files a post currently shows on its non-dropped targets (and their options). */
export const assetsOf = (post: Written): ReadonlyArray<MediaAssetId> =>
  namedBy(
    post.content,
    post.targets.filter((target) => !isDropped(target)),
  ).assetIds;

/** The files a post currently holds, empty when it is not holding files. */
export const heldAssetsOf = (post: PostState): ReadonlySet<MediaAssetId> =>
  post._tag === "Created" && holdsFiles(post) ? new Set(assetsOf(post)) : new Set();

// Folding the post's events. The aggregate and its views share these, so
// what members read is what the post decides on. Each covers every state
// and keeps one its event cannot follow.

const written = (s: PostState, f: (post: Written) => PostState): PostState =>
  s._tag === "Created" ? f(s) : s;

const pendingTarget = (destination: Destination): Target => ({
  targetId: destination.targetId,
  socialAccountId: destination.socialAccountId,
  ...(destination.options === undefined ? {} : { options: destination.options }),
  ...(destination.schedule === undefined ? {} : { schedule: destination.schedule }),
  round: 1,
  liveParts: [],
  calls: [],
  dueAt: null,
  status: { _tag: "Pending" },
});

const withTarget = (
  post: Written,
  targetId: PostTargetId,
  f: (target: Target) => Target,
): Written => ({
  ...post,
  targets: post.targets.map((target) => (target.targetId === targetId ? f(target) : target)),
});

const scheduleOfStatus = (status: Status) =>
  status._tag === "Draft" || status._tag === "Cancelled" ? null : status.schedule;

const statusOf = (settlement: Settlement, target: Target, at: DateTime.Utc): TargetStatus => {
  switch (settlement._tag) {
    case "Published":
      return {
        _tag: "Published",
        publishedAt: settlement.publishedAt,
        platformPostId: settlement.platformPostId,
        permalink: settlement.permalink,
        keptPrivate: settlement.keptPrivate,
        thumbnailNotSet: settlement.thumbnailNotSet,
        ...(settlement.partsLeftOut === true ? { partsLeftOut: true } : {}),
      };
    case "Failed":
      return { _tag: "Failed", failedAt: at, reason: settlement.reason, code: settlement.code };
    case "Unconfirmed":
      return {
        _tag: "Unconfirmed",
        attemptedAt: settlement.attemptedAt,
        reason: settlement.reason,
      };
    case "Cancelled":
      return target.status._tag === "Cancelled"
        ? target.status
        : { _tag: "Cancelled", cancelledAt: at };
  }
};

export const fold = {
  PostCreated: (_: PostState, e: PostCreated): PostState => ({
    _tag: "Created",
    workspaceId: e.workspaceId,
    authorId: e.authorId,
    content: e.content,
    targets: e.targets.map(pendingTarget),
    revision: 0,
    requests: 0,
    approvedSubject: null,
    status: { _tag: "Draft" },
    ...(e.via === undefined ? {} : { createdVia: e.via }),
    ...(e.shortenLinks === true ? { shortenLinks: true } : {}),
  }),
  PostEdited: (s: PostState, e: PostEdited): PostState =>
    written(s, (post) => ({
      ...post,
      content: e.content,
      targets: e.targets.map(pendingTarget),
      ...(e.shortenLinks === undefined ? {} : { shortenLinks: e.shortenLinks }),
    })),
  PostScheduled: (s: PostState, e: PostScheduled): PostState =>
    written(s, (post) => ({
      ...scheduledFrom(post, e.scheduledBy, e.via),
      revision: e.revision,
      status: { _tag: "Scheduled", schedule: e.schedule, slot: e.slot, month: e.month },
    })),
  ApprovalRequested: (s: PostState, e: ApprovalRequested): PostState =>
    written(s, (post) => ({
      ...scheduledFrom(post, e.requestedBy, e.via),
      revision: e.revision,
      requests: post.requests + 1,
      status: {
        _tag: "PendingApproval",
        schedule: e.schedule,
        slot: e.slot,
        month: e.month,
        requestId: e.requestId,
        subjectHash: e.subjectHash,
        requestedBy: e.requestedBy,
        asker: e.asker,
      },
    })),
  PostApproved: (s: PostState, e: PostApproved): PostState =>
    written(s, (post) => ({
      ...post,
      revision: e.revision,
      approvedSubject: e.subjectHash,
      status:
        post.status._tag !== "PendingApproval" || e.late
          ? { _tag: "Draft" }
          : {
              _tag: "Scheduled",
              schedule: post.status.schedule,
              slot: post.status.slot,
              month: post.status.month,
            },
    })),
  PostRejected: (s: PostState, e: PostRejected): PostState =>
    written(s, (post) => ({
      ...unscheduled(post),
      revision: e.revision,
      status: { _tag: "Draft" },
    })),
  PostUnscheduled: (s: PostState, e: PostUnscheduled): PostState =>
    written(s, (post) => ({
      ...unscheduled(post),
      revision: e.revision,
      status: { _tag: "Draft" },
    })),
  PostCancelled: (s: PostState, _: PostCancelled, at: DateTime.Utc): PostState =>
    written(s, (post) =>
      post.status._tag === "Publishing"
        ? {
            ...post,
            // Every target still publishing is marked, and settles
            // cancelled later, from its own run: one waiting when its run
            // next asks to call (`StartCall`) or ends a retried call
            // (`EndCall`); one sending lets its call end and starts no other.
            targets: post.targets.map((target) =>
              target.status._tag === "Publishing"
                ? { ...target, status: { ...target.status, cancelRequested: true } }
                : target,
            ),
          }
        : {
            ...post,
            targets: post.targets.map((target) => ({
              ...target,
              status: { _tag: "Cancelled" as const, cancelledAt: at },
            })),
            status: { _tag: "Cancelled", cancelledAt: at, schedule: scheduleOfStatus(post.status) },
          },
    ),
  PostDeleted: (s: PostState, _: PostDeleted): PostState =>
    s._tag === "Created"
      ? {
          _tag: "Deleted",
          workspaceId: s.workspaceId,
          ...(s.status._tag === "Draft" || s.status._tag === "Cancelled"
            ? { dropFingerprints: s.targets.map((target) => target.socialAccountId) }
            : {}),
        }
      : s,
  PublishingStarted: (s: PostState, e: PublishingStarted, at: DateTime.Utc): PostState =>
    written(s, (post) => {
      if (post.status._tag !== "Scheduled" && post.status._tag !== "Publishing") return post;
      const postSchedule = post.status.schedule;
      const startedAt = post.status._tag === "Publishing" ? post.status.startedAt : at;
      return {
        ...post,
        targets: post.targets.map((target) =>
          target.status._tag === "Pending" &&
          (e.targetIds === undefined || e.targetIds.includes(target.targetId))
            ? {
                ...target,
                dueAt: targetScheduleOf(target, postSchedule).at,
                status: { _tag: "Publishing" as const, startedAt: at, cancelRequested: false },
              }
            : target,
        ),
        status: {
          _tag: "Publishing",
          schedule: postSchedule,
          startedAt,
          month: post.status.month,
        },
      };
    }),
  PostMissed: (s: PostState, e: PostMissed, at: DateTime.Utc): PostState =>
    written(s, (post) => {
      if (post.status._tag !== "Scheduled" && post.status._tag !== "Publishing") return post;
      const postSchedule = post.status.schedule;
      const startedAt = post.status._tag === "Publishing" ? post.status.startedAt : at;
      const targets = post.targets.map((target) =>
        target.status._tag === "Pending" &&
        (e.targetIds === undefined || e.targetIds.includes(target.targetId))
          ? {
              ...target,
              status: {
                _tag: "Failed" as const,
                failedAt: at,
                reason: "missed" as const,
                code: null,
              },
            }
          : target,
      );
      return {
        ...post,
        targets,
        status: targets.every(isSettled)
          ? {
              _tag: "Finished",
              schedule: postSchedule,
              startedAt,
              finishedAt: at,
              month: post.status.month,
              result: resultOf(targets),
            }
          : {
              _tag: "Publishing",
              schedule: postSchedule,
              startedAt,
              month: post.status.month,
            },
      };
    }),
  CallStarted: (s: PostState, e: CallStarted, at: DateTime.Utc): PostState =>
    written(s, (post) => withTarget(post, e.targetId, (target) => started(target, e, at))),
  CallDispatched: (s: PostState, e: CallDispatched): PostState =>
    written(s, (post) =>
      withTarget(post, e.targetId, (target) => ({ ...target, calls: dispatched(target.calls, e) })),
    ),
  CallEnded: (s: PostState, e: CallEnded, at: DateTime.Utc): PostState =>
    written(s, (post) =>
      withTarget(post, e.targetId, (target) => {
        const calls = ended(target.calls, e);
        if (e.outcome._tag !== "Live") return { ...target, calls };
        const next = post.content.parts[e.part + 1];
        return {
          ...target,
          calls,
          liveParts: [
            ...target.liveParts,
            {
              index: e.part,
              round: e.round,
              platformPostId: e.outcome.platformPostId,
              permalink: e.outcome.permalink,
              publishedAt: at,
            },
          ],
          dueAt:
            next === undefined ? target.dueAt : DateTime.add(at, { seconds: next.delaySeconds }),
        };
      }),
    ),
  TargetSettled: (s: PostState, e: TargetSettled, at: DateTime.Utc): PostState =>
    written(s, (post) =>
      withTarget(post, e.targetId, (target) => ({
        ...target,
        status: statusOf(e.settlement, target, at),
      })),
    ),
  PostFinished: (s: PostState, e: PostFinished, at: DateTime.Utc): PostState =>
    written(s, (post) =>
      post.status._tag === "Publishing" || post.status._tag === "Finished"
        ? {
            ...post,
            status: {
              _tag: "Finished",
              schedule: post.status.schedule,
              startedAt: post.status.startedAt,
              finishedAt: post.status._tag === "Finished" ? post.status.finishedAt : at,
              month: post.status.month,
              result: e.result,
            },
          }
        : post,
    ),
  TargetRetried: (s: PostState, e: TargetRetried, at: DateTime.Utc): PostState =>
    written(s, (post) => {
      const reopened = withTarget(post, e.targetId, (target) => retried(target, e, at));
      return post.status._tag === "Finished"
        ? {
            ...reopened,
            status: {
              _tag: "Publishing",
              schedule: post.status.schedule,
              startedAt: at,
              month: post.status.month,
            },
          }
        : reopened;
    }),
};

// A change of one target, from what its events say.
const withChange = (
  post: Written,
  targetId: PostTargetId,
  f: (change: Change, target: Target) => Partial<Target>,
): Written =>
  withTarget(post, targetId, (target) =>
    target.change === undefined ? target : { ...target, ...f(target.change, target) },
  );

// The part's own text on the social account, as an edit leaves it.
export const editedContent = (
  content: Content,
  socialAccountId: SocialAccountId,
  part: number,
  text: string,
): Content => ({
  ...content,
  parts: content.parts.map((each, index) => {
    if (index !== part) return each;
    const overrides = each.overrides ?? [];
    const kept = overrides.find((override) => override.socialAccountId === socialAccountId);
    return {
      ...each,
      overrides:
        kept === undefined
          ? [...overrides, { socialAccountId, text }]
          : overrides.map((override) =>
              override.socialAccountId === socialAccountId ? { ...override, text } : override,
            ),
    };
  }),
});

/** Folding what happens to a post once it is live: its changes and its holds. */
export const liveFold = {
  ChangeRequested: (s: PostState, e: ChangeRequested): PostState =>
    written(s, (post) =>
      withTarget(post, e.targetId, (target) => ({
        ...target,
        changes: (target.changes ?? 0) + 1,
        change: {
          changeId: e.changeId,
          kind: e.kind,
          part: e.part,
          text: e.text,
          ...(e.commentsEnabled === undefined ? {} : { commentsEnabled: e.commentsEnabled }),
          ...(e.metadata === undefined ? {} : { metadata: e.metadata }),
          partsLeft: e.parts,
          calls: [],
          status: "pending",
          failureCode: null,
          alreadyGone: false,
          requestedBy: e.requestedBy,
        },
      })),
    ),
  ChangeCallStarted: (s: PostState, e: ChangeCallStarted, at: DateTime.Utc): PostState =>
    written(s, (post) =>
      withChange(post, e.targetId, (change) => ({
        change: {
          ...change,
          calls: [
            ...change.calls,
            { part: e.part, attempt: e.attempt, startedAt: at, outcome: null, after: null },
          ],
        },
      })),
    ),
  ChangeCallEnded: (s: PostState, e: ChangeCallEnded): PostState =>
    written(s, (post) =>
      withChange(post, e.targetId, (change) => ({
        change: {
          ...change,
          calls: change.calls.map((call) =>
            call.part === e.part && call.attempt === e.attempt
              ? { ...call, outcome: e.outcome, after: e.after }
              : call,
          ),
          // A part off the platform leaves the parts to change.
          partsLeft:
            e.outcome._tag === "Removed"
              ? change.partsLeft.filter((part) => part.index !== e.part)
              : change.partsLeft,
          alreadyGone:
            change.alreadyGone || (e.outcome._tag === "Removed" && e.outcome.alreadyGone),
        },
      })),
    ),
  TargetRemoved: (s: PostState, _: TargetRemoved, at: DateTime.Utc): PostState =>
    written(s, (post) =>
      withChange(post, _.targetId, (change) => ({
        change: { ...change, status: "done", partsLeft: [] },
        removedAt: at,
      })),
    ),
  TargetEdited: (s: PostState, e: TargetEdited, at: DateTime.Utc): PostState =>
    written(s, (post) => {
      const target = post.targets.find((each) => each.targetId === e.targetId);
      const changed = withChange(post, e.targetId, (change) => ({
        change: { ...change, status: "done", text: null, partsLeft: [] },
        editedAt: at,
      }));
      return target === undefined
        ? changed
        : {
            ...changed,
            content: editedContent(post.content, target.socialAccountId, e.part, e.text),
          };
    }),
  TargetPinned: (s: PostState, e: TargetPinned): PostState =>
    written(s, (post) =>
      withChange(post, e.targetId, (change) => ({
        change: { ...change, status: "done", partsLeft: [] },
        pinned: true,
      })),
    ),
  TargetUnpinned: (s: PostState, e: TargetUnpinned): PostState =>
    written(s, (post) =>
      withChange(post, e.targetId, (change) => ({
        change: { ...change, status: "done", partsLeft: [] },
        pinned: false,
      })),
    ),
  TargetCommentsUpdated: (s: PostState, e: TargetCommentsUpdated): PostState =>
    written(s, (post) =>
      withChange(post, e.targetId, (change) => ({
        change: { ...change, status: "done", partsLeft: [] },
        commentsEnabled: e.enabled,
      })),
    ),
  TargetMetadataUpdated: (s: PostState, e: TargetMetadataUpdated, at: DateTime.Utc): PostState =>
    written(s, (post) =>
      withChange(post, e.targetId, (change) => ({
        change: { ...change, status: "done", partsLeft: [] },
        editedAt: at,
      })),
    ),
  ChangeFailed: (s: PostState, e: ChangeFailed): PostState =>
    written(s, (post) =>
      withChange(post, e.targetId, (change) => ({
        change: { ...change, status: "failed", text: null, failureCode: e.code },
      })),
    ),
  HoldTaken: (s: PostState, e: HoldTaken): PostState =>
    written(s, (post) => ({
      ...post,
      holds: [...(post.holds ?? []).filter((id) => id !== e.holdId), e.holdId],
    })),
  HoldReleased: (s: PostState, e: HoldReleased): PostState =>
    written(s, (post) => ({ ...post, holds: (post.holds ?? []).filter((id) => id !== e.holdId) })),
  TargetDropped: (s: PostState, e: TargetDropped, at: DateTime.Utc): PostState =>
    written(s, (post) => {
      const dropped = withTarget(post, e.targetId, (target) => ({
        ...target,
        status: { _tag: "Cancelled" as const, cancelledAt: at, dropped: true },
      }));
      const target = post.targets.find((each) => each.targetId === e.targetId);
      // What the parts had of their own there goes with the social account.
      return target === undefined
        ? dropped
        : {
            ...dropped,
            content: {
              ...post.content,
              parts: post.content.parts.map((part) =>
                part.overrides === undefined
                  ? part
                  : {
                      ...part,
                      overrides: part.overrides.filter(
                        (override) => override.socialAccountId !== target.socialAccountId,
                      ),
                    },
              ),
            },
          };
    }),
};

type Folded =
  | { readonly [K in keyof typeof fold]: Parameters<(typeof fold)[K]>[1] }[keyof typeof fold]
  | {
      readonly [K in keyof typeof liveFold]: Parameters<(typeof liveFold)[K]>[1];
    }[keyof typeof liveFold];

type FoldHandler = (state: PostState, event: Folded, at: DateTime.Utc) => PostState;

const foldHandlers = { ...fold, ...liveFold } as Readonly<
  globalThis.Record<Folded["_tag"], FoldHandler>
>;

/** The state after `events`, committed at `at`: what `decide` reads to see where a step leaves the post. */
export const applyAll = (
  s: PostState,
  events: ReadonlyArray<Folded>,
  at: DateTime.Utc,
): PostState =>
  events.reduce<PostState>((state, event) => foldHandlers[event._tag](state, event, at), s);

/** The post's targets, if it exists. */
export const targetsOf = (s: PostState): ReadonlyArray<Target> =>
  s._tag === "Created" ? s.targets : [];

interface DigestPayload {
  readonly content: Written["content"];
  readonly targets: Written["targets"];
  readonly status: Written["status"];
  readonly revision: Written["revision"];
  readonly shortenLinks?: Written["shortenLinks"];
}

const canonicalJson = (value: DigestPayload): string =>
  JSON.stringify(value, (_, inner) => {
    if (DateTime.isDateTime(inner)) return DateTime.formatIso(inner);
    if (Predicate.isObject(inner)) {
      const entries = Record.toEntries(inner)
        .filter(([, v]) => v !== undefined)
        .toSorted(([a], [b]) => {
          if (a < b) return -1;
          if (a > b) return 1;
          return 0;
        });
      return Record.fromEntries(entries);
    }
    return inner;
  });

/**
 * Canonical SHA-256 digest of a post's content, targets, status, revision, and
 * link-shortening setting. Changes whenever anything shown to an approver or
 * acted on by scheduling/unscheduling changes, so `SchedulePost` and
 * `UnschedulePost` can enforce optimistic concurrency atomically at commit time.
 */
export const stateDigestOf = (post: Written): string =>
  sha256(
    canonicalJson({
      content: post.content,
      targets: post.targets,
      status: post.status,
      revision: post.revision,
      ...(post.shortenLinks === undefined ? {} : { shortenLinks: post.shortenLinks }),
    }),
  );
