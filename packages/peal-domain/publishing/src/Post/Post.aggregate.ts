import * as Domain from "@alchemy.run/domain";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import { CurrentActor } from "peal-domain-shared/CurrentActor.context";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { memberWith, type Permission } from "peal-domain-shared/Permission";
import { PostId } from "peal-domain-shared/Post.id";
import { isApplication, isImpersonated } from "../Approval/Admission.ts";
import { ApprovalChanged } from "../Approval/ApprovalChanged.rejection.ts";
import { ApprovePost, PostApproved } from "../Approval/ApprovePost.command.ts";
import { PostRejected, RejectPost } from "../Approval/RejectPost.command.ts";
import { approvePosts, createPosts, deletePosts, schedulePosts, updatePosts } from "../Permissions.ts";
import { isPast, isTooLate } from "../Schedule/Schedule.ts";
import { CallEnded, EndCall } from "../Send/EndCall.command.ts";
import { countsAsRateLimited, countsAsUnavailable, nextAfter } from "../Send/Retries.ts";
import { CallStarted, idempotencyKeyOf, StartCall } from "../Send/StartCall.command.ts";
import { CancelPost, PostCancelled } from "./CancelPost.command.ts";
import { ConfirmTarget } from "./ConfirmTarget.command.ts";
import { CreatePost, DuplicateAccount, PostCreated, PostExists, repeats } from "./CreatePost.command.ts";
import { CallInFlight, DeletePost, PostDeleted } from "./DeletePost.command.ts";
import { EditPost, PostEdited } from "./EditPost.command.ts";
import { type Freed, nothingFreed } from "./Freed.ts";
import { InvalidTransition } from "./InvalidTransition.rejection.ts";
import { PostFinished } from "./PostFinished.event.ts";
import { PostNotFound } from "./PostNotFound.rejection.ts";
import { applyAll, fold, PostState, type Written } from "./PostState.ts";
import { RetryTarget, TargetNotFound, TargetRetried } from "./RetryTarget.command.ts";
import { ApprovalRequested, PostScheduled } from "./SchedulePost.command.ts";
import { PostMissed, PublishingStarted, StartPublishing } from "./StartPublishing.command.ts";
import {
  type After,
  callOf,
  hasCallInFlight,
  isRetryable,
  isSettled,
  resultOf,
  type Settlement,
  type Target,
} from "./Target.ts";
import { TargetSettled } from "./TargetSettled.event.ts";
import { PostUnscheduled, UnschedulePost } from "./UnschedulePost.command.ts";

/** The post, or PostNotFound: deleted or never written. */
export const found = (s: PostState, postId: PostId): Written | PostNotFound =>
  s._tag === "Created" ? s : new PostNotFound({ postId });

const invalid = (post: Written, action: string) => new InvalidTransition({ status: post.status._tag, action });

/** What a post with a time held that it no longer holds once it has none. */
export const freedBy = (post: Written): Freed =>
  post.status._tag === "Scheduled" || post.status._tag === "PendingApproval"
    ? { slot: post.status.slot, month: post.status.month }
    : nothingFreed;

const targetIn = (post: Written, targetId: string): Target | undefined =>
  post.targets.find((target) => target.targetId === targetId);

// The member of the post's workspace with this permission.
const memberOf = (post: Written, permission: Permission) => memberWith(permission, post.workspaceId);

// Settling a target, and finishing the post when it was the last.
const settling = (
  s: Written,
  head: ReadonlyArray<CallEnded>,
  target: Target,
  settlement: Settlement,
  now: DateTime.Utc,
) => {
  const settled = new TargetSettled({ targetId: target.targetId, round: target.round, settlement });
  const after = applyAll(s, [...head, settled], now);
  const targets = after._tag === "Created" ? after.targets : [];
  const done =
    (s.status._tag === "Publishing" || s.status._tag === "Finished") && targets.every((each) => isSettled(each));
  return done ? [settled, new PostFinished({ result: resultOf(targets) })] : [settled];
};

const replyOf = (s: PostState) => ({
  status: s._tag === "Created" ? s.status._tag : s._tag === "Deleted" ? ("Deleted" as const) : ("Draft" as const),
  revision: s._tag === "Created" ? s.revision : 0,
});

/**
 * A post and its targets, one on each connected account it goes to. Every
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
    events: [PostScheduled, ApprovalRequested],
    commands: [
      CreatePost,
      EditPost,
      UnschedulePost,
      CancelPost,
      DeletePost,
      StartPublishing,
      StartCall,
      EndCall,
      RetryTarget,
      ConfirmTarget,
      ApprovePost,
      RejectPost,
    ],
    keyOf: (command) => command.postId,
    decide: {
      CreatePost: Effect.fn(function* (s, cmd) {
        const actor = yield* memberWith(createPosts, cmd.workspaceId);
        if (s._tag !== "Absent") return yield* new PostExists({ postId: cmd.postId });
        if (repeats(cmd.targets)) return yield* new DuplicateAccount();
        return [
          new PostCreated({
            workspaceId: cmd.workspaceId,
            authorId: actor.userId,
            content: cmd.content,
            targets: cmd.targets,
          }),
        ];
      }),
      EditPost: Effect.fn(function* (s, cmd) {
        const post = found(s, cmd.postId);
        if (post._tag !== "Created") return yield* post;
        yield* memberOf(post, updatePosts);
        if (post.status._tag !== "Draft") return yield* invalid(post, "edit");
        if (repeats(cmd.targets)) return yield* new DuplicateAccount();
        return [new PostEdited({ content: cmd.content, targets: cmd.targets })];
      }),
      UnschedulePost: Effect.fn(function* (s, cmd) {
        const post = found(s, cmd.postId);
        if (post._tag !== "Created") return yield* post;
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
          if (actor._tag !== "Member" || !actor.permissions.includes(createPosts)) yield* memberOf(post, schedulePosts);
          else yield* memberOf(post, createPosts);
        } else {
          yield* memberOf(post, schedulePosts);
        }
        return [new PostUnscheduled({ revision: post.revision + 1, freed: freedBy(post) })];
      }),
      CancelPost: Effect.fn(function* (s, cmd) {
        const post = found(s, cmd.postId);
        if (post._tag !== "Created") return yield* post;
        yield* memberOf(post, post.status._tag === "Draft" ? updatePosts : schedulePosts);
        switch (post.status._tag) {
          case "Draft":
          case "Scheduled":
          case "PendingApproval":
            return [new PostCancelled({ freed: freedBy(post) })];
          case "Publishing":
            return post.targets.some((target) => target.status._tag === "Publishing" && !target.status.cancelRequested)
              ? [new PostCancelled({ freed: nothingFreed })]
              : [];
          default:
            return yield* invalid(post, "cancel");
        }
      }),
      DeletePost: Effect.fn(function* (s, cmd) {
        const post = found(s, cmd.postId);
        if (post._tag !== "Created") return yield* post;
        const actor = yield* CurrentActor;
        const ownDraft =
          post.status._tag === "Draft" && actor._tag === "Member" && post.authorId !== null && actor.userId === post.authorId;
        yield* memberOf(post, ownDraft && !actor.permissions.includes(deletePosts) ? updatePosts : deletePosts);
        switch (post.status._tag) {
          case "Draft":
          case "Cancelled":
          case "Finished":
            return [new PostDeleted()];
          case "Publishing":
            // Only waiting (between parts, before another try): it goes, and
            // its sending finds it gone at its next step.
            return post.targets.some(hasCallInFlight) ? yield* new CallInFlight() : [new PostDeleted()];
          default:
            return yield* invalid(post, "delete");
        }
      }),
      StartPublishing: (s, cmd, { now }) => {
        if (s._tag !== "Created" || s.status._tag !== "Scheduled" || s.revision !== cmd.revision) return [];
        if (DateTime.isLessThan(now, s.status.schedule.at)) return [];
        return isTooLate(s.status.schedule.at, now)
          ? [new PostMissed({ revision: cmd.revision })]
          : [new PublishingStarted({ revision: cmd.revision })];
      },
      StartCall: (s, cmd, { now }) => {
        if (s._tag !== "Created") return [];
        const target = targetIn(s, cmd.targetId);
        if (target === undefined || target.round !== cmd.round || target.status._tag !== "Publishing") return [];
        if (callOf(target, cmd.round, cmd.part, cmd.attempt) !== undefined || target.calls.some((call) => call.outcome === null)) {
          return [];
        }
        if (target.status.cancelRequested) return settling(s, [], target, { _tag: "Cancelled" }, now);
        return [
          new CallStarted({
            targetId: cmd.targetId,
            round: cmd.round,
            part: cmd.part,
            attempt: cmd.attempt,
            idempotencyKey: idempotencyKeyOf(cmd.targetId, cmd.round, cmd.part, cmd.attempt),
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
          (each) => each.round === cmd.round && each.part === cmd.part && each.attempt !== cmd.attempt,
        );
        const next = nextAfter(cmd.outcome, {
          rateLimited: earlier.filter((each) => countsAsRateLimited(each.outcome)).length,
          unavailable: earlier.filter((each) => countsAsUnavailable(each.outcome)).length,
          sinceDue: target.dueAt === null ? Duration.zero : DateTime.distance(target.dueAt, now),
        });
        const ended = (after: After) =>
          new CallEnded({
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
        switch (next._tag) {
          case "Retry":
            return cancelled
              ? stopping({ _tag: "Cancelled" })
              : [ended({ _tag: "Retry", delayMillis: Duration.toMillis(next.delay) })];
          case "Failed":
            return stopping({ _tag: "Failed", reason: next.reason, code: next.code });
          case "Unconfirmed":
            return stopping({ _tag: "Unconfirmed", reason: next.reason, attemptedAt: call.startedAt });
          case "Live": {
            const following = s.content.parts[cmd.part + 1];
            if (following !== undefined && !cancelled) {
              return [ended({ _tag: "Next", part: cmd.part + 1, delaySeconds: following.delaySeconds })];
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
          }
        }
      },
      RetryTarget: Effect.fn(function* (s, cmd) {
        const post = found(s, cmd.postId);
        if (post._tag !== "Created") return yield* post;
        yield* memberOf(post, schedulePosts);
        const target = targetIn(post, cmd.targetId);
        if (target === undefined) return yield* new TargetNotFound({ targetId: cmd.targetId });
        if ((post.status._tag !== "Finished" && post.status._tag !== "Publishing") || !isRetryable(target)) {
          return yield* new InvalidTransition({ status: target.status._tag, action: "retry" });
        }
        return [new TargetRetried({ targetId: target.targetId, round: target.round + 1 })];
      }),
      ConfirmTarget: Effect.fn(function* (s, cmd, { now }) {
        const post = found(s, cmd.postId);
        if (post._tag !== "Created") return yield* post;
        yield* memberOf(post, schedulePosts);
        const target = targetIn(post, cmd.targetId);
        if (target === undefined) return yield* new TargetNotFound({ targetId: cmd.targetId });
        if (target.status._tag !== "Unconfirmed") {
          return yield* new InvalidTransition({ status: target.status._tag, action: "confirm" });
        }
        const { attemptedAt } = target.status;
        const first = target.liveParts[0];
        const settlement: Settlement = !cmd.found
          ? { _tag: "Failed", reason: "notPublished", code: null }
          : target.liveParts.length + 1 < post.content.parts.length
            ? { _tag: "Failed", reason: "partsNotSent", code: null }
            : {
                _tag: "Published",
                platformPostId: first === undefined ? cmd.platformPostId : first.platformPostId,
                permalink: first === undefined ? cmd.permalink : first.permalink,
                keptPrivate: false,
                thumbnailNotSet: false,
                publishedAt: attemptedAt,
              };
        return settling(post, [], target, settlement, now);
      }),
      ApprovePost: Effect.fn(function* (s, cmd, { now }) {
        const post = found(s, cmd.postId);
        if (post._tag !== "Created") return yield* post;
        const actor = yield* memberOf(post, approvePosts);
        if (isImpersonated(actor.via)) return yield* new MissingPermission({ permission: approvePosts });
        const pending = post.status;
        if (pending._tag !== "PendingApproval" || pending.requestId !== cmd.requestId || pending.subjectHash !== cmd.subjectHash) {
          return yield* new ApprovalChanged();
        }
        // An application approves only what a member asked for in person:
        // otherwise the application that asked would approve its own post.
        if (isApplication(actor.via) && pending.asker === "application") {
          return yield* new MissingPermission({ permission: approvePosts });
        }
        const late = isPast(pending.schedule, now);
        return [
          new PostApproved({
            requestId: pending.requestId,
            subjectHash: pending.subjectHash,
            by: actor.userId,
            late,
            revision: post.revision + 1,
            freed: late ? freedBy(post) : nothingFreed,
          }),
        ];
      }),
      RejectPost: Effect.fn(function* (s, cmd) {
        const post = found(s, cmd.postId);
        if (post._tag !== "Created") return yield* post;
        const actor = yield* memberOf(post, approvePosts);
        if (isImpersonated(actor.via)) return yield* new MissingPermission({ permission: approvePosts });
        const pending = post.status;
        if (pending._tag !== "PendingApproval" || pending.requestId !== cmd.requestId || pending.subjectHash !== cmd.subjectHash) {
          return yield* new ApprovalChanged();
        }
        return [
          new PostRejected({ requestId: pending.requestId, by: actor.userId, revision: post.revision + 1, freed: freedBy(post) }),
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
      CallEnded: (s, e, { at }) => fold.CallEnded(s, e, at),
      TargetSettled: (s, e, { at }) => fold.TargetSettled(s, e, at),
      PostFinished: (s, e, { at }) => fold.PostFinished(s, e, at),
      TargetRetried: (s, e, { at }) => fold.TargetRetried(s, e, at),
    },
    reply: {
      CreatePost: replyOf,
      EditPost: replyOf,
      UnschedulePost: replyOf,
      CancelPost: replyOf,
      DeletePost: replyOf,
      RetryTarget: replyOf,
      ConfirmTarget: replyOf,
      ApprovePost: replyOf,
      RejectPost: replyOf,
      StartCall: (s, events) => {
        const started = events.find((event) => event._tag === "CallStarted");
        const stop = { call: { _tag: "Stop" as const } };
        if (started === undefined || started._tag !== "CallStarted" || s._tag !== "Created") return stop;
        const target = targetIn(s, started.targetId);
        const call = target && callOf(target, started.round, started.part, started.attempt);
        return call === undefined
          ? stop
          : { call: { _tag: "Go" as const, startedAt: call.startedAt, idempotencyKey: started.idempotencyKey } };
      },
      EndCall: (_, events) => {
        const ended = events.find((event) => event._tag === "CallEnded");
        return { after: ended !== undefined && ended._tag === "CallEnded" ? ended.after : { _tag: "Stop" as const } };
      },
    },
  },
  {
    description:
      "A post and its targets on each connected account: its content, its time, its approval, and every call made to a platform for it.",
  },
) {}
