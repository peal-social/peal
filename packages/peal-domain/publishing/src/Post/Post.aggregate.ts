import * as Domain from "@alchemy.run/domain";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Match from "effect/Match";
import { CurrentActor } from "peal-domain-shared/CurrentActor.context";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { memberWith, type Permission } from "peal-domain-shared/Permission";
import { PostId } from "peal-domain-shared/Post.id";
import { AllowanceClaim } from "../Allowance/Claim.context.ts";
import { isApplication, isImpersonated } from "../Approval/Admission.ts";
import { ApprovalChanged } from "../Approval/ApprovalChanged.rejection.ts";
import { ApprovePost, PostApproved } from "../Approval/ApprovePost.command.ts";
import { PostRejected, RejectPost } from "../Approval/RejectPost.command.ts";
import { hasChangeCallInFlight, type PartToChange } from "../Change/Change.ts";
import {
  endCall,
  partsToRemove,
  partToEdit,
  refusalOf,
  releaseHold,
  requested,
  startCall,
  takeHold,
} from "../Change/Changing.ts";
import { EndChangeCall } from "../Change/EndChangeCall.command.ts";
import { PinTarget } from "../Change/PinTarget.command.ts";
import { ReleaseHold } from "../Change/ReleaseHold.command.ts";
import { SetCommentsEnabled } from "../Change/SetCommentsEnabled.command.ts";
import { StartChangeCall } from "../Change/StartChangeCall.command.ts";
import { TakeHold } from "../Change/TakeHold.command.ts";
import { UnpinTarget } from "../Change/UnpinTarget.command.ts";
import {
  ChangeRequested,
  NotChangeable,
  UnpublishTarget,
} from "../Change/UnpublishTarget.command.ts";
import { UpdateTargetMetadata } from "../Change/UpdateTargetMetadata.command.ts";
import {
  approvePosts,
  createPosts,
  deletePosts,
  publishPosts,
  schedulePosts,
  updatePosts,
} from "../Permissions.ts";
import { draftViolations } from "../Rules/Check.ts";
import { ContentRejected } from "../Rules/ContentRejected.rejection.ts";
import { isPast, isTooLate } from "../Schedule/Schedule.ts";
import { CallDispatched, DispatchCall } from "../Send/DispatchCall.command.ts";
import { CallEnded, EndCall } from "../Send/EndCall.command.ts";
import { countsAsRateLimited, countsAsUnavailable, nextAfter } from "../Send/Retries.ts";
import { CallStarted, idempotencyKeyOf, StartCall } from "../Send/StartCall.command.ts";
import { CancelPost, PostCancelled } from "./CancelPost.command.ts";
import { ConfirmTarget } from "./ConfirmTarget.command.ts";
import { DuplicateSocialAccount, PostCreated, repeats } from "./CreatePost.command.ts";
import { CallInFlight, DeletePost, PostDeleted } from "./DeletePost.command.ts";
import { DropTarget, LastTargetLeft, TargetDropped } from "./DropTarget.command.ts";
import { EditPost, PostEdited } from "./EditPost.command.ts";
import { type Freed, nothingFreed } from "./Freed.ts";
import { InvalidTransition } from "./InvalidTransition.rejection.ts";
import {
  dispatchStays,
  mayCall,
  mayDispatch,
  quietWhileUnconfirmed,
  startsOnce,
  staysOn,
} from "./Journal.ts";
import { LeaveOutRest } from "./LeaveOutRest.command.ts";
import { PostChanged } from "./PostChanged.rejection.ts";
import { PostFinished } from "./PostFinished.event.ts";
import { PostNotFound } from "./PostNotFound.rejection.ts";
import {
  applyAll,
  assetsOf,
  fold,
  liveFold,
  PostState,
  stateDigestOf,
  type Written,
} from "./PostState.ts";
import { RetryPost } from "./RetryPost.command.ts";
import { RetryTarget, TargetNotFound, TargetRetried } from "./RetryTarget.command.ts";
import { ApprovalRequested, PlanLimitReached, PostScheduled } from "./SchedulePost.command.ts";
import { PostMissed, PublishingStarted, StartPublishing } from "./StartPublishing.command.ts";
import {
  type After,
  callOf,
  hasCallInFlight,
  isDropped,
  isRetryable,
  isSettled,
  resultOf,
  type Settlement,
  type Target,
  targetScheduleOf,
} from "./Target.ts";
import { TargetSettled } from "./TargetSettled.event.ts";
import { PostUnscheduled, UnschedulePost } from "./UnschedulePost.command.ts";

/** The post, or PostNotFound: deleted or never written. */
export const found = (s: PostState, postId: PostId): Written | PostNotFound =>
  s._tag === "Created" ? s : PostNotFound.make({ postId });

const invalid = (post: Written, action: string) =>
  InvalidTransition.make({ status: post.status._tag, action });

/** What a post with a time held that it no longer holds once it has none. */
export const freedBy = (post: Written): Freed =>
  post.status._tag === "Scheduled" || post.status._tag === "PendingApproval"
    ? { slot: post.status.slot, month: post.status.month }
    : nothingFreed;

const targetIn = (post: Written, targetId: string): Target | undefined =>
  post.targets.find((target) => target.targetId === targetId);

const rootPartOf = (target: Target): PartToChange | undefined => {
  const part = partToEdit(target, 0);
  if (part !== undefined) return part;
  if (target.status._tag === "Published" && target.status.platformPostId !== null) {
    return { index: 0, platformPostId: target.status.platformPostId };
  }
  return undefined;
};

// The member of the post's workspace with this permission.
const memberOf = (post: Written, permission: Permission) =>
  memberWith(permission, post.workspaceId);

// Settling a target, and finishing the post when it was the last.
const settling = (
  s: Written,
  head: ReadonlyArray<CallEnded>,
  target: Target,
  settlement: Settlement,
  now: DateTime.Utc,
) => {
  const settled = TargetSettled.make({
    targetId: target.targetId,
    round: target.round,
    settlement,
  });
  const after = applyAll(s, [...head, settled], now);
  const targets = after._tag === "Created" ? after.targets : [];
  const done =
    (s.status._tag === "Publishing" || s.status._tag === "Finished") &&
    targets.every((each) => isSettled(each));
  const released = s.status._tag === "Publishing" ? assetsOf(s) : [];
  return done
    ? [
        settled,
        PostFinished.make({
          result: resultOf(targets),
          ...(released.length > 0 ? { released } : {}),
        }),
      ]
    : [settled];
};

export { startsOnce } from "./Journal.ts";

/** Whether every call started before is still there after, with its time, for a target still in the same round. */
export const stays = (before: PostState, after: PostState): boolean =>
  before._tag !== "Created" ||
  after._tag !== "Created" ||
  before.targets.every((target) => {
    const later = after.targets.find((each) => each.targetId === target.targetId);
    return later === undefined || (staysOn(target, later) && dispatchStays(target, later));
  });

/** Whether no target that was unconfirmed started a call: only a member's retry, a new round, sends it again. */
export const quiet = (before: PostState, after: PostState): boolean =>
  before._tag !== "Created" ||
  after._tag !== "Created" ||
  before.targets.every((target) => {
    const later = after.targets.find((each) => each.targetId === target.targetId);
    return later === undefined || quietWhileUnconfirmed(target, later);
  });

const statusOf = (s: PostState) => {
  if (s._tag === "Created") return s.status._tag;
  if (s._tag === "Deleted") return "Deleted" as const;
  return "Draft" as const;
};

const replyOf = (s: PostState) => ({
  status: statusOf(s),
  revision: s._tag === "Created" ? s.revision : 0,
});

/**
 * A post and its targets, one on each connected social account it goes to. Every
 * rule that spans them holds here, one command at a time: a cancel against
 * a call in flight, a deletion refused while one is, the result the
 * targets add up to, a retry that reopens the post. Each call to a
 * platform is recorded before it leaves (`CallStarted`) and when it ends
 * (`CallEnded`), so a run that comes back finds the call and never sends
 * it again.
 */
export class Post extends Domain.Aggregate(
  "Post",
  {
    id: PostId,
    state: PostState,
    initial: { _tag: "Absent" },
    events: [PostCreated, PostScheduled, ApprovalRequested, ChangeRequested],
    commands: [
      EditPost,
      UnschedulePost,
      CancelPost,
      DeletePost,
      StartPublishing,
      StartCall,
      DispatchCall,
      EndCall,
      RetryPost,
      RetryTarget,
      ConfirmTarget,
      ApprovePost,
      RejectPost,
      UnpublishTarget,
      PinTarget,
      UnpinTarget,
      SetCommentsEnabled,
      UpdateTargetMetadata,
      DropTarget,
      LeaveOutRest,
      StartChangeCall,
      EndChangeCall,
      TakeHold,
      ReleaseHold,
    ],
    keyOf: (command) => command.postId,
    invariants: {
      /** A call that started is never started again: no target holds two calls of one round, part and attempt. */
      ACallStartsOnce: (s) =>
        s._tag !== "Created" || s.targets.every((target) => startsOnce(target.calls)),
    },
    transitions: {
      /**
       * A call that started stays started, with its time, and one
       * dispatched stays dispatched (once its request may have left, it
       * never reads as unsent): only a new round (a retry) clears a
       * target's calls, and nothing starts a call already recorded.
       */
      AStartedCallStays: ({ before, after }) => stays(before, after),
      /** An unconfirmed target is never sent again by Peal: a member checks the platform, then confirms or retries. */
      AnUnconfirmedTargetStaysQuiet: ({ before, after }) => quiet(before, after),
    },
    decide: {
      EditPost: Effect.fn(function* (s, cmd) {
        const post = found(s, cmd.postId);
        if (post._tag !== "Created") return yield* post;
        yield* memberOf(post, updatePosts);
        if (post.status._tag !== "Draft") return yield* invalid(post, "edit");
        if (repeats(cmd.targets)) return yield* DuplicateSocialAccount.make();
        const violations = draftViolations(cmd.content, cmd.targets);
        if (violations.length > 0) return yield* ContentRejected.make({ violations });

        return [
          PostEdited.make({
            content: cmd.content,
            targets: cmd.targets,
            ...(cmd.shortenLinks === undefined ? {} : { shortenLinks: cmd.shortenLinks }),
          }),
        ];
      }),
      UnschedulePost: Effect.fn(function* (s, cmd) {
        const post = found(s, cmd.postId);
        if (post._tag !== "Created") return yield* post;
        if (cmd.expectedRevision !== undefined || cmd.expectedDigest !== undefined) {
          const actor = yield* CurrentActor;
          if (actor._tag !== "Member" || actor.workspaceId !== post.workspaceId) {
            return yield* MissingPermission.make({ permission: schedulePosts });
          }
          if (
            (cmd.expectedRevision !== undefined && post.revision !== cmd.expectedRevision) ||
            (cmd.expectedDigest !== undefined && stateDigestOf(post) !== cmd.expectedDigest)
          ) {
            return yield* PostChanged.make();
          }
        }
        if (post.status._tag === "Draft") {
          yield* memberOf(post, updatePosts);
          return [];
        }
        if (post.status._tag !== "Scheduled" && post.status._tag !== "PendingApproval") {
          return yield* invalid(post, "unschedule");
        }
        // Whoever may ask for a post to go out may take one that waits back.
        if (post.status._tag === "PendingApproval") {
          const actor = yield* CurrentActor;
          if (actor._tag !== "Member" || !actor.permissions.includes(createPosts))
            yield* memberOf(post, schedulePosts);
          else yield* memberOf(post, createPosts);
        } else {
          yield* memberOf(post, schedulePosts);
        }

        const released = assetsOf(post);
        return [
          PostUnscheduled.make({
            revision: post.revision + 1,
            freed: freedBy(post),
            ...(released.length > 0 ? { released } : {}),
          }),
        ];
      }),
      CancelPost: Effect.fn(function* (s, cmd, { now }) {
        const post = found(s, cmd.postId);
        if (post._tag !== "Created") return yield* post;
        yield* memberOf(post, post.status._tag === "Draft" ? updatePosts : schedulePosts);
        return yield* Match.value(post.status).pipe(
          Match.tag("Draft", () => Effect.succeed([PostCancelled.make({ freed: freedBy(post) })])),
          Match.tag("Scheduled", "PendingApproval", () => {
            const released = assetsOf(post);
            return Effect.succeed([
              PostCancelled.make({
                freed: freedBy(post),
                ...(released.length > 0 ? { released } : {}),
              }),
            ]);
          }),
          Match.tag("Publishing", () => {
            const pending = post.targets.filter((target) => target.status._tag === "Pending");
            const sending = post.targets.some(
              (target) => target.status._tag === "Publishing" && !target.status.cancelRequested,
            );
            if (pending.length === 0 && !sending) return Effect.succeed([]);
            const cancelled = PostCancelled.make({ freed: nothingFreed });
            const settled = pending.map((target) =>
              TargetSettled.make({
                targetId: target.targetId,
                round: target.round,
                settlement: { _tag: "Cancelled" },
              }),
            );
            const events = [cancelled, ...settled] as const;
            const after = applyAll(post, events, now);
            const targets = after._tag === "Created" ? after.targets : [];
            const released = assetsOf(post);
            return Effect.succeed(
              pending.length > 0 && targets.every(isSettled)
                ? [
                    ...events,
                    PostFinished.make({
                      result: resultOf(targets),
                      ...(released.length > 0 ? { released } : {}),
                    }),
                  ]
                : [...events],
            );
          }),
          Match.orElse(() => Effect.fail(invalid(post, "cancel"))),
        );
      }),
      DeletePost: Effect.fn(function* (s, cmd) {
        const post = found(s, cmd.postId);
        if (post._tag !== "Created") return yield* post;
        const actor = yield* CurrentActor;
        const ownDraft =
          post.status._tag === "Draft" &&
          actor._tag === "Member" &&
          post.authorId !== null &&
          actor.userId === post.authorId;
        yield* memberOf(
          post,
          ownDraft && !actor.permissions.includes(deletePosts) ? updatePosts : deletePosts,
        );
        return yield* Match.value(post.status).pipe(
          Match.tag("Draft", "Cancelled", () => Effect.succeed([PostDeleted.make()])),
          Match.tag("Publishing", () => {
            // Only waiting (between parts, before another try): it goes, and
            // its sending finds it gone at its next step.
            if (post.targets.some(hasCallInFlight)) return Effect.fail(CallInFlight.make());
            const released = assetsOf(post);
            return Effect.succeed([PostDeleted.make(released.length > 0 ? { released } : {})]);
          }),
          Match.tag("Finished", () =>
            // A change of a live post with a call in flight may have reached the platform.
            post.targets.some((target) => hasChangeCallInFlight(target.change))
              ? Effect.fail(CallInFlight.make())
              : Effect.succeed([PostDeleted.make()]),
          ),
          Match.orElse(() => Effect.fail(invalid(post, "delete"))),
        );
      }),
      StartPublishing: (s, cmd, { now }) => {
        if (
          s._tag !== "Created" ||
          (s.status._tag !== "Scheduled" && s.status._tag !== "Publishing") ||
          s.revision !== cmd.revision
        )
          return [];
        const postSchedule = s.status.schedule;
        const pending = s.targets.filter((target) => target.status._tag === "Pending");
        const due = pending.filter(
          (target) => !DateTime.isLessThan(now, targetScheduleOf(target, postSchedule).at),
        );
        if (due.length === 0) return [];
        const missed = due.filter((target) =>
          isTooLate(targetScheduleOf(target, postSchedule).at, now),
        );
        const ready = due.filter(
          (target) => !isTooLate(targetScheduleOf(target, postSchedule).at, now),
        );
        // Non-staggered full transition: preserve exact single-event emission.
        if (s.status._tag === "Scheduled" && due.length === pending.length) {
          if (missed.length === pending.length) {
            const released = assetsOf(s);
            return [
              PostMissed.make({
                revision: cmd.revision,
                ...(released.length > 0 ? { released } : {}),
              }),
            ];
          }
          if (ready.length === pending.length)
            return [PublishingStarted.make({ revision: cmd.revision })];
        }
        const events: Array<PublishingStarted | PostMissed | PostFinished> = [];
        if (missed.length > 0) {
          events.push(
            PostMissed.make({
              revision: cmd.revision,
              targetIds: missed.map((target) => target.targetId),
            }),
          );
        }
        if (ready.length > 0) {
          events.push(
            PublishingStarted.make({
              revision: cmd.revision,
              targetIds: ready.map((target) => target.targetId),
            }),
          );
        }
        if (missed.length > 0 && ready.length === 0) {
          const after = applyAll(s, events, now);
          const targets = after._tag === "Created" ? after.targets : [];
          if (targets.every(isSettled)) {
            const released = assetsOf(s);
            events.push(
              PostFinished.make({
                result: resultOf(targets),
                ...(released.length > 0 ? { released } : {}),
              }),
            );
          }
        }
        return events;
      },
      StartCall: (s, cmd, { now }) => {
        if (s._tag !== "Created") return [];
        const target = targetIn(s, cmd.targetId);
        if (target === undefined || !mayCall(target, cmd) || target.status._tag !== "Publishing")
          return [];
        if (target.status.cancelRequested)
          return settling(s, [], target, { _tag: "Cancelled" }, now);
        return [
          CallStarted.make({
            targetId: cmd.targetId,
            round: cmd.round,
            part: cmd.part,
            attempt: cmd.attempt,
            idempotencyKey: idempotencyKeyOf(cmd.targetId, cmd.round, cmd.part, cmd.attempt),
          }),
        ];
      },
      DispatchCall: (s, cmd) => {
        if (s._tag !== "Created") return [];
        const target = targetIn(s, cmd.targetId);
        if (target === undefined || !mayDispatch(target, cmd)) return [];
        return [
          CallDispatched.make({
            targetId: cmd.targetId,
            round: cmd.round,
            part: cmd.part,
            attempt: cmd.attempt,
          }),
        ];
      },
      EndCall: (s, cmd, { now }) => {
        if (s._tag !== "Created") return [];
        const target = targetIn(s, cmd.targetId);
        if (target === undefined || target.status._tag !== "Publishing") return [];
        const call = callOf(target, cmd.round, cmd.part, cmd.attempt);
        if (call === undefined || call.outcome !== null) return [];
        const earlier = target.calls.filter(
          (each) =>
            each.round === cmd.round && each.part === cmd.part && each.attempt !== cmd.attempt,
        );
        const next = nextAfter(cmd.outcome, {
          rateLimited: earlier.filter((each) => countsAsRateLimited(each.outcome)).length,
          unavailable: earlier.filter((each) => countsAsUnavailable(each.outcome)).length,
          sinceDue: target.dueAt === null ? Duration.zero : DateTime.distance(target.dueAt, now),
        });
        const ended = (after: After) =>
          CallEnded.make({
            targetId: cmd.targetId,
            round: cmd.round,
            part: cmd.part,
            attempt: cmd.attempt,
            outcome: cmd.outcome,
            after,
          });
        const stopping = (settlement: Settlement) => {
          const head = ended({ _tag: "Stop" });
          return [head, ...settling(s, [head], target, settlement, now)];
        };
        const cancelled = target.status.cancelRequested;
        return Match.valueTags(next, {
          Retry: (retry) =>
            cancelled
              ? stopping({ _tag: "Cancelled" })
              : [ended({ _tag: "Retry", delayMillis: Duration.toMillis(retry.delay) })],
          Failed: (failed) =>
            stopping({ _tag: "Failed", reason: failed.reason, code: failed.code }),
          Unconfirmed: (unconfirmed) =>
            stopping({
              _tag: "Unconfirmed",
              reason: unconfirmed.reason,
              attemptedAt: call.startedAt,
            }),
          Live: () => {
            const following = s.content.parts[cmd.part + 1];
            if (following !== undefined && !cancelled) {
              return [
                ended({ _tag: "Next", part: cmd.part + 1, delaySeconds: following.delaySeconds }),
              ];
            }
            if (following !== undefined) return stopping({ _tag: "Cancelled" });
            const live = cmd.outcome._tag === "Live" ? cmd.outcome : undefined;
            const first = target.liveParts[0];
            return stopping({
              _tag: "Published",
              platformPostId: first?.platformPostId ?? live?.platformPostId ?? null,
              permalink: first === undefined ? (live?.permalink ?? null) : first.permalink,
              keptPrivate: live?.keptPrivate ?? false,
              thumbnailNotSet: live?.thumbnailNotSet ?? false,
              publishedAt: now,
            });
          },
        });
      },
      RetryPost: Effect.fn(function* (s, cmd) {
        const post = found(s, cmd.postId);
        if (post._tag !== "Created") return yield* post;
        yield* memberOf(post, schedulePosts);
        if (post.status._tag !== "Finished" && post.status._tag !== "Publishing") {
          return yield* invalid(post, "retry");
        }
        // Only failed retryable targets: unconfirmed targets are never retried blindly.
        const retryable = post.targets.filter(
          (target) => target.status._tag === "Failed" && isRetryable(target),
        );
        if (retryable.length === 0) return yield* invalid(post, "retry");

        return retryable.map((target) =>
          TargetRetried.make({ targetId: target.targetId, round: target.round + 1 }),
        );
      }),
      RetryTarget: Effect.fn(function* (s, cmd) {
        const post = found(s, cmd.postId);
        if (post._tag !== "Created") return yield* post;
        yield* memberOf(post, schedulePosts);
        const target = targetIn(post, cmd.targetId);
        if (target === undefined) return yield* TargetNotFound.make({ targetId: cmd.targetId });
        if (
          (post.status._tag !== "Finished" && post.status._tag !== "Publishing") ||
          !isRetryable(target)
        ) {
          return yield* InvalidTransition.make({ status: target.status._tag, action: "retry" });
        }

        return [TargetRetried.make({ targetId: target.targetId, round: target.round + 1 })];
      }),
      ConfirmTarget: Effect.fn(function* (s, cmd, { now }) {
        const post = found(s, cmd.postId);
        if (post._tag !== "Created") return yield* post;
        yield* memberOf(post, schedulePosts);
        const target = targetIn(post, cmd.targetId);
        if (target === undefined) return yield* TargetNotFound.make({ targetId: cmd.targetId });
        if (target.status._tag !== "Unconfirmed") {
          return yield* InvalidTransition.make({ status: target.status._tag, action: "confirm" });
        }

        const { attemptedAt } = target.status;
        const first = target.liveParts[0];
        let settlement: Settlement;
        if (!cmd.found) {
          settlement = { _tag: "Failed", reason: "notPublished", code: null };
        } else if (target.liveParts.length + 1 < post.content.parts.length) {
          settlement = { _tag: "Failed", reason: "partsNotSent", code: null };
        } else {
          settlement = {
            _tag: "Published",
            platformPostId: first === undefined ? cmd.platformPostId : first.platformPostId,
            permalink: first === undefined ? cmd.permalink : first.permalink,
            keptPrivate: false,
            thumbnailNotSet: false,
            publishedAt: attemptedAt,
          };
        }
        return settling(post, [], target, settlement, now);
      }),
      ApprovePost: Effect.fn(function* (s, cmd, { now }) {
        const post = found(s, cmd.postId);
        if (post._tag !== "Created") return yield* post;
        const actor = yield* memberOf(post, approvePosts);
        if (isImpersonated(actor.via))
          return yield* MissingPermission.make({ permission: approvePosts });
        const pending = post.status;
        if (
          pending._tag !== "PendingApproval" ||
          pending.requestId !== cmd.requestId ||
          pending.subjectHash !== cmd.subjectHash
        ) {
          return yield* ApprovalChanged.make();
        }
        // An application approves only what a member asked for in person:
        // otherwise the application that asked would approve its own post.
        if (isApplication(actor.via) && pending.asker === "application") {
          return yield* MissingPermission.make({ permission: approvePosts });
        }
        const late =
          isPast(pending.schedule, now) ||
          post.targets.some(
            (target) =>
              !isDropped(target) && target.schedule !== undefined && isPast(target.schedule, now),
          );
        // The post holds its month's unit since it asked, and billing asks
        // again whether the workspace is within its plan: one now over it
        // approves nothing that would go out. A late approval sends nothing.
        const claim = yield* AllowanceClaim;
        if (!late && claim._tag === "Refused") {
          return yield* PlanLimitReached.make({ month: claim.month, reason: claim.reason });
        }
        if (!late && claim.month !== pending.month) {
          return yield* PlanLimitReached.make({ month: pending.month, reason: "monthFull" });
        }

        const released = late ? assetsOf(post) : [];
        return [
          PostApproved.make({
            requestId: pending.requestId,
            subjectHash: pending.subjectHash,
            by: actor.userId,
            late,
            revision: post.revision + 1,
            freed: late ? freedBy(post) : nothingFreed,
            ...(released.length > 0 ? { released } : {}),
          }),
        ];
      }),
      UnpublishTarget: Effect.fn(function* (s, cmd) {
        const post = found(s, cmd.postId);
        if (post._tag !== "Created") return yield* post;
        const actor = yield* memberOf(post, publishPosts);
        if (isImpersonated(actor.via))
          return yield* MissingPermission.make({ permission: publishPosts });
        const target = targetIn(post, cmd.targetId);
        if (target === undefined) return yield* TargetNotFound.make({ targetId: cmd.targetId });
        const refusal = refusalOf(post, target);
        if (refusal !== undefined) return yield* NotChangeable.make({ reason: refusal });
        const parts = partsToRemove(target);
        if (parts === undefined) return yield* NotChangeable.make({ reason: "noPlatformId" });

        return [
          requested(target, { kind: "unpublish", part: null, text: null }, parts, actor.userId),
        ];
      }),
      PinTarget: Effect.fn(function* (s, cmd) {
        const post = found(s, cmd.postId);
        if (post._tag !== "Created") return yield* post;
        const actor = yield* memberOf(post, publishPosts);
        if (isImpersonated(actor.via))
          return yield* MissingPermission.make({ permission: publishPosts });
        const target = targetIn(post, cmd.targetId);
        if (target === undefined) return yield* TargetNotFound.make({ targetId: cmd.targetId });
        const refusal = refusalOf(post, target);
        if (refusal !== undefined) return yield* NotChangeable.make({ reason: refusal });
        if (target.options?.platform === "youtube" && isApplication(actor.via)) {
          return yield* NotChangeable.make({ reason: "approvalRequired" });
        }
        const part = rootPartOf(target);
        if (part === undefined) return yield* NotChangeable.make({ reason: "noPlatformId" });

        return [requested(target, { kind: "pin", part: 0, text: null }, [part], actor.userId)];
      }),
      UnpinTarget: Effect.fn(function* (s, cmd) {
        const post = found(s, cmd.postId);
        if (post._tag !== "Created") return yield* post;
        const actor = yield* memberOf(post, publishPosts);
        if (isImpersonated(actor.via))
          return yield* MissingPermission.make({ permission: publishPosts });
        const target = targetIn(post, cmd.targetId);
        if (target === undefined) return yield* TargetNotFound.make({ targetId: cmd.targetId });
        const refusal = refusalOf(post, target);
        if (refusal !== undefined) return yield* NotChangeable.make({ reason: refusal });
        if (target.options?.platform === "youtube" && isApplication(actor.via)) {
          return yield* NotChangeable.make({ reason: "approvalRequired" });
        }
        const part = rootPartOf(target);
        if (part === undefined) return yield* NotChangeable.make({ reason: "noPlatformId" });

        return [requested(target, { kind: "unpin", part: 0, text: null }, [part], actor.userId)];
      }),
      SetCommentsEnabled: Effect.fn(function* (s, cmd) {
        const post = found(s, cmd.postId);
        if (post._tag !== "Created") return yield* post;
        const actor = yield* memberOf(post, publishPosts);
        if (isImpersonated(actor.via))
          return yield* MissingPermission.make({ permission: publishPosts });
        const target = targetIn(post, cmd.targetId);
        if (target === undefined) return yield* TargetNotFound.make({ targetId: cmd.targetId });
        const refusal = refusalOf(post, target);
        if (refusal !== undefined) return yield* NotChangeable.make({ reason: refusal });
        if (target.options?.platform === "youtube" && isApplication(actor.via)) {
          return yield* NotChangeable.make({ reason: "approvalRequired" });
        }
        const part = rootPartOf(target);
        if (part === undefined) return yield* NotChangeable.make({ reason: "noPlatformId" });

        return [
          requested(
            target,
            { kind: "commentsEnabled", part: 0, text: null, commentsEnabled: cmd.enabled },
            [part],
            actor.userId,
          ),
        ];
      }),
      UpdateTargetMetadata: Effect.fn(function* (s, cmd) {
        const post = found(s, cmd.postId);
        if (post._tag !== "Created") return yield* post;
        const actor = yield* memberOf(post, publishPosts);
        if (isImpersonated(actor.via))
          return yield* MissingPermission.make({ permission: publishPosts });
        const target = targetIn(post, cmd.targetId);
        if (target === undefined) return yield* TargetNotFound.make({ targetId: cmd.targetId });
        const refusal = refusalOf(post, target);
        if (refusal !== undefined) return yield* NotChangeable.make({ reason: refusal });
        if (target.options?.platform === "youtube" && isApplication(actor.via)) {
          return yield* NotChangeable.make({ reason: "approvalRequired" });
        }
        const part = rootPartOf(target);
        if (part === undefined) return yield* NotChangeable.make({ reason: "noPlatformId" });

        return [
          requested(
            target,
            { kind: "metadata", part: 0, text: null, metadata: cmd.metadata },
            [part],
            actor.userId,
          ),
        ];
      }),
      DropTarget: Effect.fn(function* (s, cmd, { now }) {
        const post = found(s, cmd.postId);
        if (post._tag !== "Created") return yield* post;
        yield* memberOf(post, schedulePosts);
        const target = targetIn(post, cmd.targetId);
        if (target === undefined) return yield* TargetNotFound.make({ targetId: cmd.targetId });
        if (post.status._tag !== "Scheduled" && post.status._tag !== "PendingApproval")
          return yield* invalid(post, "drop");
        if (target.status._tag !== "Pending") {
          return yield* InvalidTransition.make({ status: target.status._tag, action: "drop" });
        }
        const others = post.targets.filter(
          (each) => each.targetId !== target.targetId && each.status._tag === "Pending",
        );
        if (others.length === 0) return yield* LastTargetLeft.make();

        const dropped = TargetDropped.make({ targetId: target.targetId });
        const after = applyAll(post, [dropped], now);
        const kept = after._tag === "Created" ? new Set(assetsOf(after)) : new Set<string>();
        const released = assetsOf(post).filter((id) => !kept.has(id));
        return [
          TargetDropped.make({
            targetId: target.targetId,
            ...(released.length > 0 ? { released } : {}),
          }),
        ];
      }),
      LeaveOutRest: Effect.fn(function* (s, cmd, { now }) {
        const post = found(s, cmd.postId);
        if (post._tag !== "Created") return yield* post;
        yield* memberOf(post, schedulePosts);
        const target = targetIn(post, cmd.targetId);
        if (target === undefined) return yield* TargetNotFound.make({ targetId: cmd.targetId });
        const first = target.liveParts[0];
        if (
          first === undefined ||
          (target.status._tag !== "Failed" && target.status._tag !== "Unconfirmed")
        ) {
          return yield* InvalidTransition.make({
            status: target.status._tag,
            action: "leaveOutRest",
          });
        }

        return settling(
          post,
          [],
          target,
          {
            _tag: "Published",
            platformPostId: first.platformPostId,
            permalink: first.permalink,
            keptPrivate: false,
            thumbnailNotSet: false,
            publishedAt: first.publishedAt,
            partsLeftOut: true,
          },
          now,
        );
      }),
      StartChangeCall: (s, cmd) =>
        s._tag === "Created" ? startCall(targetIn(s, cmd.targetId), cmd) : [],
      EndChangeCall: (s, cmd) =>
        s._tag === "Created" ? endCall(targetIn(s, cmd.targetId), cmd) : [],
      TakeHold: Effect.fn(function* (s, cmd) {
        const post = found(s, cmd.postId);
        if (post._tag !== "Created") return yield* post;
        return yield* takeHold(post, cmd.holdId);
      }),
      ReleaseHold: (s, cmd) => (s._tag === "Created" ? releaseHold(s, cmd.holdId) : []),
      RejectPost: Effect.fn(function* (s, cmd) {
        const post = found(s, cmd.postId);
        if (post._tag !== "Created") return yield* post;
        const actor = yield* memberOf(post, approvePosts);
        if (isImpersonated(actor.via))
          return yield* MissingPermission.make({ permission: approvePosts });
        const pending = post.status;
        if (
          pending._tag !== "PendingApproval" ||
          pending.requestId !== cmd.requestId ||
          pending.subjectHash !== cmd.subjectHash
        ) {
          return yield* ApprovalChanged.make();
        }

        const released = assetsOf(post);
        return [
          PostRejected.make({
            requestId: pending.requestId,
            by: actor.userId,
            revision: post.revision + 1,
            freed: freedBy(post),
            ...(released.length > 0 ? { released } : {}),
            ...(cmd.comment === undefined ? {} : { comment: cmd.comment.trim() }),
          }),
        ];
      }),
    },
    evolve: {
      PostCreated: (s, e) => fold.PostCreated(s, e),
      PostEdited: (s, e) => fold.PostEdited(s, e),
      PostScheduled: (s, e) => fold.PostScheduled(s, e),
      ApprovalRequested: (s, e) => fold.ApprovalRequested(s, e),
      PostApproved: (s, e) => fold.PostApproved(s, e),
      PostRejected: (s, e) => fold.PostRejected(s, e),
      PostUnscheduled: (s, e) => fold.PostUnscheduled(s, e),
      PostCancelled: (s, e, { at }) => fold.PostCancelled(s, e, at),
      PostDeleted: (s, e) => fold.PostDeleted(s, e),
      PublishingStarted: (s, e, { at }) => fold.PublishingStarted(s, e, at),
      PostMissed: (s, e, { at }) => fold.PostMissed(s, e, at),
      CallStarted: (s, e, { at }) => fold.CallStarted(s, e, at),
      CallDispatched: (s, e) => fold.CallDispatched(s, e),
      CallEnded: (s, e, { at }) => fold.CallEnded(s, e, at),
      TargetSettled: (s, e, { at }) => fold.TargetSettled(s, e, at),
      PostFinished: (s, e, { at }) => fold.PostFinished(s, e, at),
      TargetRetried: (s, e, { at }) => fold.TargetRetried(s, e, at),
      ChangeRequested: (s, e) => liveFold.ChangeRequested(s, e),
      ChangeCallStarted: (s, e, { at }) => liveFold.ChangeCallStarted(s, e, at),
      ChangeCallEnded: (s, e) => liveFold.ChangeCallEnded(s, e),
      TargetRemoved: (s, e, { at }) => liveFold.TargetRemoved(s, e, at),
      TargetEdited: (s, e, { at }) => liveFold.TargetEdited(s, e, at),
      TargetPinned: (s, e) => liveFold.TargetPinned(s, e),
      TargetUnpinned: (s, e) => liveFold.TargetUnpinned(s, e),
      TargetCommentsUpdated: (s, e) => liveFold.TargetCommentsUpdated(s, e),
      TargetMetadataUpdated: (s, e, { at }) => liveFold.TargetMetadataUpdated(s, e, at),
      ChangeFailed: (s, e) => liveFold.ChangeFailed(s, e),
      HoldTaken: (s, e) => liveFold.HoldTaken(s, e),
      HoldReleased: (s, e) => liveFold.HoldReleased(s, e),
      TargetDropped: (s, e, { at }) => liveFold.TargetDropped(s, e, at),
    },
    reply: {
      EditPost: replyOf,
      UnschedulePost: replyOf,
      CancelPost: replyOf,
      DeletePost: replyOf,
      RetryPost: replyOf,
      RetryTarget: replyOf,
      ConfirmTarget: replyOf,
      ApprovePost: replyOf,
      RejectPost: replyOf,
      UnpublishTarget: replyOf,
      PinTarget: replyOf,
      UnpinTarget: replyOf,
      SetCommentsEnabled: replyOf,
      UpdateTargetMetadata: replyOf,
      DropTarget: replyOf,
      LeaveOutRest: replyOf,
      StartChangeCall: (s, events) => {
        const started = events.find((event) => event._tag === "ChangeCallStarted");
        if (started === undefined || started._tag !== "ChangeCallStarted" || s._tag !== "Created") {
          return { call: { _tag: "Stop" as const } };
        }
        const part = targetIn(s, started.targetId)?.change?.partsLeft.find(
          (each) => each.index === started.part,
        );
        return part === undefined
          ? { call: { _tag: "Stop" as const } }
          : { call: { _tag: "Go" as const, platformPostId: part.platformPostId } };
      },
      EndChangeCall: (_, events) => {
        const ended = events.find((event) => event._tag === "ChangeCallEnded");
        return {
          after:
            ended !== undefined && ended._tag === "ChangeCallEnded"
              ? ended.after
              : { _tag: "Stop" as const },
        };
      },
      StartCall: (s, events) => {
        const started = events.find((event) => event._tag === "CallStarted");
        const stop = { call: { _tag: "Stop" as const } };
        if (started === undefined || started._tag !== "CallStarted" || s._tag !== "Created")
          return stop;
        const target = targetIn(s, started.targetId);
        const call = target && callOf(target, started.round, started.part, started.attempt);
        return call === undefined
          ? stop
          : {
              call: {
                _tag: "Go" as const,
                startedAt: call.startedAt,
                idempotencyKey: started.idempotencyKey,
              },
            };
      },
      DispatchCall: (_, events) => ({
        go: events.some((event) => event._tag === "CallDispatched"),
      }),
      EndCall: (_, events) => {
        const ended = events.find((event) => event._tag === "CallEnded");
        return {
          after:
            ended !== undefined && ended._tag === "CallEnded"
              ? ended.after
              : { _tag: "Stop" as const },
        };
      },
    },
  },
  {
    description:
      "A post and its targets on each connected account: its content, its time, its approval, and every call made to a platform for it.",
  },
) {}
