import type * as DateTime from "effect/DateTime";
import * as Match from "effect/Match";
import * as Schema from "effect/Schema";
import { MediaAssetId } from "peal-domain-shared/MediaAsset.id";
import { PostId } from "peal-domain-shared/Post.id";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import type { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { digestOf } from "../Duplicates/Digest.ts";
import { clashOf, type FingerprintsState } from "../Duplicates/Fingerprints.aggregate.ts";
import { holderOf, keptIn, nextSlotOf, type QueueState } from "../Queue/Queue.aggregate.ts";
import { type QueueId, SlotId, slotIdOf } from "../Queue/Slot.id.ts";
import { draftViolations, unknownIn, violationsOf } from "../Rules/Check.ts";
import type { Facts } from "../Rules/Known.context.ts";
import { Violation } from "../Rules/Violation.ts";
import { instantOf, isPast, type Schedule, scheduleOf, type When } from "../Schedule/Schedule.ts";
import { TimeZone } from "../Schedule/TimeZone.ts";
import { type Content, isEmpty } from "./Content.ts";
import { repeats } from "./CreatePost.command.ts";
import type { PostState } from "./PostState.ts";
import { type Destination, targetScheduleOf } from "./Target.ts";

/** Where the post's time stands: the time it would take, or one already past. */
export const TimeVerdict = Schema.Union([
  Schema.TaggedStruct("Kept", { at: Schema.DateTimeUtc, timeZone: TimeZone }),
  Schema.TaggedStruct("InPast", { at: Schema.DateTimeUtc }),
]);

/**
 * Where the post stands in the queue it names: the slot it would take, or
 * why none: the queue is not the workspace's (`NotFound`), it has no free
 * time (`NoRoom`), the post asks for now (`NeedsTime`), or another post
 * holds the time asked (`Taken`).
 */
export const QueueVerdict = Schema.Union([
  Schema.TaggedStruct("Slot", { at: Schema.DateTimeUtc }),
  Schema.TaggedStruct("NotFound", {}),
  Schema.TaggedStruct("NoRoom", { reason: Schema.Literals(["noSlots", "full"]) }),
  Schema.TaggedStruct("NeedsTime", {}),
  Schema.TaggedStruct("Taken", { slotId: SlotId }),
]);

/**
 * What saving a post would come to, every problem at once, by the rules a
 * save applies (`CreatePost` and `EditPost` for a draft; `SendPost`,
 * `SchedulePost` and `RevisePost` for a post with a time): nothing is
 * kept, claimed or held. `sendable` when nothing here would refuse it.
 * The month's room in the plan is not asked (asking claims it): a post
 * that passes may still be refused `PlanLimitReached`.
 */
export const Verdict = Schema.Struct({
  sendable: Schema.Boolean,
  /** The post's status, when it exists and no longer takes a change (`Publishing`, `Finished`, `Cancelled`). */
  status: Schema.NullOr(Schema.String),
  /** The post names a social account, or a target id, more than once. */
  repeats: Schema.Boolean,
  /** The parts that say nothing (no text, no file), by their place from 1. */
  emptyParts: Schema.Array(Schema.Int),
  unknownSocialAccounts: Schema.Array(SocialAccountId),
  unknownMedia: Schema.Array(MediaAssetId),
  /** What a draft must hold, and with a time, what each platform refuses. */
  violations: Schema.Array(Violation),
  /** With a time: the time it would take, or that it passed. Null for a draft. */
  time: Schema.NullOr(TimeVerdict),
  /** With a queue: the slot it would take, or why none. */
  queue: Schema.NullOr(QueueVerdict),
  /** With a time, unless duplicates are allowed: other posts sending the same content to a social account within 23 hours. */
  duplicates: Schema.Array(Schema.Struct({ socialAccountId: SocialAccountId, postId: PostId })),
  /** With a time: it would wait for an approval rather than be scheduled. */
  awaitsApproval: Schema.Boolean,
});
export type Verdict = typeof Verdict.Type;
export type TimeVerdict = typeof TimeVerdict.Type;
export type QueueVerdict = typeof QueueVerdict.Type;

/** What the verdict reads: the post asked for, and what the decision would read. */
export interface Weighed {
  readonly postId: PostId;
  readonly workspaceId: WorkspaceId;
  readonly content: Content;
  readonly targets: ReadonlyArray<Destination>;
  /** Null for a draft: no time, no queue, no duplicates. */
  readonly when: When | null;
  readonly queueId: QueueId | null;
  readonly allowDuplicate: boolean;
  /** The post as it stands, when it exists. */
  readonly post: PostState;
  readonly queue: QueueState | undefined;
  readonly fingerprints: ReadonlyArray<{
    readonly socialAccountId: SocialAccountId;
    readonly state: FingerprintsState;
  }>;
  readonly facts: Facts;
  readonly awaitsApproval: boolean;
  readonly now: DateTime.Utc;
}

// Where the queue puts the post, as `Placement.slotIn` decides it; a time
// asked of the queue is checked once the schedule is known.
const queueOf = (w: Weighed) => {
  if (w.queueId === null || w.when === null) return { _tag: "None" as const };
  const queue = w.queue === undefined ? undefined : keptIn(w.queue, w.workspaceId);
  if (queue === undefined)
    return { _tag: "Refused" as const, verdict: { _tag: "NotFound" as const } };
  if (w.when._tag === "Now")
    return { _tag: "Refused" as const, verdict: { _tag: "NeedsTime" as const } };
  if (w.when._tag !== "NextSlot") return { _tag: "At" as const, queue, queueId: w.queueId };
  const next = nextSlotOf(queue, w.postId, w.now);
  return next._tag === "None"
    ? { _tag: "Refused" as const, verdict: { _tag: "NoRoom" as const, reason: next.reason } }
    : { _tag: "Next" as const, next: { at: next.at, timeZone: queue.timeZone } satisfies Schedule };
};

/** Every problem saving the post would meet, at once. */
export const verdictOf = (w: Weighed): Verdict => {
  const existing =
    w.post._tag === "Created" && w.post.workspaceId === w.workspaceId ? w.post : undefined;
  const status =
    existing !== undefined &&
    !(
      existing.status._tag === "Draft" ||
      existing.status._tag === "Scheduled" ||
      existing.status._tag === "PendingApproval"
    )
      ? existing.status._tag
      : null;
  const timed = w.when !== null;
  const emptyParts = timed
    ? w.content.parts.flatMap((part, index) => (isEmpty(part) ? [index + 1] : []))
    : [];
  const unknown = timed
    ? unknownIn(w.content, w.targets, w.facts)
    : { socialAccountIds: [], assetIds: [] };
  const violations = [
    ...draftViolations(w.content, w.targets),
    ...(timed ? violationsOf(w.content, w.targets, w.facts) : []),
  ];
  const queued = queueOf(w);
  const schedule =
    w.when === null
      ? undefined
      : scheduleOf(w.when, w.now, queued._tag === "Next" ? queued.next : undefined);
  const queue: QueueVerdict | null = Match.value(queued).pipe(
    Match.withReturnType<QueueVerdict | null>(),
    Match.tagsExhaustive({
      None: () => null,
      Refused: (refused) => refused.verdict,
      Next: (next) => ({ _tag: "Slot", at: next.next.at }),
      At: (at) => {
        if (schedule === undefined) return null;
        const holder = holderOf(at.queue, schedule.at);
        return holder !== undefined && holder !== w.postId
          ? { _tag: "Taken", slotId: slotIdOf(at.queueId, schedule.at) }
          : { _tag: "Slot", at: schedule.at };
      },
    }),
  );
  const pastTarget = timed
    ? w.targets.find((target) => target.schedule !== undefined && isPast(target.schedule, w.now))
    : undefined;
  let time: TimeVerdict | null = null;
  if (w.when !== null) {
    if (pastTarget?.schedule !== undefined) {
      time = { _tag: "InPast", at: pastTarget.schedule.at };
    } else if (schedule !== undefined) {
      time = { _tag: "Kept", at: schedule.at, timeZone: schedule.timeZone };
    } else if (w.when._tag !== "NextSlot") {
      time = { _tag: "InPast", at: instantOf(w.when, w.now) };
    }
  }
  const digest = digestOf(w.content);
  const duplicates =
    schedule === undefined || w.allowDuplicate
      ? []
      : w.fingerprints.flatMap(({ socialAccountId, state }) => {
          const target = w.targets.find((each) => each.socialAccountId === socialAccountId);
          const at = target === undefined ? schedule.at : targetScheduleOf(target, schedule).at;
          const clash = clashOf(state, w.postId, digest, at);
          return clash === undefined ? [] : [{ socialAccountId, postId: clash.postId }];
        });
  const repeated = repeats(w.targets);
  const queueRefuses = queue !== null && queue._tag !== "Slot";
  return {
    sendable:
      status === null &&
      !repeated &&
      emptyParts.length === 0 &&
      unknown.socialAccountIds.length === 0 &&
      unknown.assetIds.length === 0 &&
      violations.length === 0 &&
      time?._tag !== "InPast" &&
      !queueRefuses &&
      duplicates.length === 0,
    status,
    repeats: repeated,
    emptyParts,
    unknownSocialAccounts: [...unknown.socialAccountIds],
    unknownMedia: [...unknown.assetIds],
    violations,
    time,
    queue,
    duplicates,
    awaitsApproval: timed && w.awaitsApproval,
  };
};
