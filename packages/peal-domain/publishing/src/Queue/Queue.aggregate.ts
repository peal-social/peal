import * as Domain from "@alchemy.run/domain";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { memberWith } from "peal-domain-shared/Permission";
import { PostId } from "peal-domain-shared/Post.id";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { schedulePosts, updatePosts } from "../Permissions.ts";
import { nameKeyOf } from "../Saved/Name.id.ts";
import { TimeZone } from "../Schedule/TimeZone.ts";
import { type LocalDate, type LocalTime } from "../Schedule/WallClock.ts";
import { firstInstant, wallClockOf, type Weekday, WeeklyTime } from "../Schedule/Week.ts";
import { QueueChanged } from "./ChangeQueue.command.ts";
import { QueueCreated } from "./CreateQueue.command.ts";
import { FreeSlot, SlotFreed } from "./FreeSlot.command.ts";
import { QueueHasNoRoom } from "./QueueHasNoRoom.rejection.ts";
import { QueueNotFound } from "./QueueNotFound.rejection.ts";
import { QueueRemoved, RemoveQueue } from "./RemoveQueue.command.ts";
import { type Move, PutBack, QueueReshuffled, ReshuffleQueue } from "./ReshuffleQueue.command.ts";
import { instantOfSlot, QueueId, queueOfSlot } from "./Slot.id.ts";
import { SlotHeld } from "./SlotHeld.event.ts";

/** How far ahead a post added to a queue looks for a free time: a year and a day. */
export const horizonDays = 366;

/** A time of the queue a post holds. */
export const Held = Schema.Struct({ at: Schema.DateTimeUtc, postId: PostId });
export type Held = typeof Held.Type;

export const Kept = Schema.TaggedStruct("Kept", {
  workspaceId: WorkspaceId,
  name: Schema.String,
  week: Schema.Array(WeeklyTime),
  timeZone: TimeZone,
  socialAccountIds: Schema.Array(SocialAccountId),
  // The times posts hold from now on: one post a time.
  held: Schema.Array(Held),
});
export type Kept = typeof Kept.Type;

export const QueueState = Schema.Union([
  Schema.TaggedStruct("Absent", {}),
  Kept,
  // Removed: no post is added to it again; those it placed keep their times.
  Schema.TaggedStruct("Removed", { workspaceId: WorkspaceId }),
]);
export type QueueState = typeof QueueState.Type;

/** The post that holds the queue's time `at`, if one does. */
export const holderOf = (queue: Kept, at: DateTime.Utc): PostId | undefined =>
  queue.held.find((held) => DateTime.Equivalence(held.at, at))?.postId;

/**
 * The time a post added to the queue at `now` takes: the first of its week
 * strictly after now that no other post holds, within `horizonDays`.
 * `noSlots` for a week without times, `full` when every time within the
 * horizon is held. Pass `undefined` as `postId` to preview without
 * matching an existing holder.
 */
export const nextSlotOf = (
  queue: Kept,
  postId: PostId | undefined,
  now: DateTime.Utc,
):
  | { readonly _tag: "Free"; readonly at: DateTime.Utc }
  | { readonly _tag: "None"; readonly reason: "noSlots" | "full" } => {
  if (queue.week.length === 0) return { _tag: "None", reason: "noSlots" };
  const at = firstInstant(
    queue.week,
    queue.timeZone,
    now,
    DateTime.add(now, { days: horizonDays }),
    (candidate) => {
      const holder = holderOf(queue, candidate);
      return holder === undefined || (postId !== undefined && holder === postId);
    },
  );
  return at === undefined ? { _tag: "None", reason: "full" } : { _tag: "Free", at };
};

/** One upcoming slot of a queue, free or held by a post, with its wall-clock time in the queue's zone. */
export interface PreviewSlot {
  readonly at: DateTime.Utc;
  readonly date: LocalDate;
  readonly time: LocalTime;
  readonly day: Weekday;
  readonly status: "free" | "occupied";
  readonly postId: PostId | null;
}

const previewSlotOf = (
  at: DateTime.Utc,
  timeZone: TimeZone,
  postId: PostId | null,
): PreviewSlot => {
  const clock = wallClockOf(at, timeZone);
  return {
    at,
    date: clock.date,
    time: clock.time,
    day: clock.day,
    status: postId === null ? "free" : "occupied",
    postId,
  };
};

// From packages/peal-server/src/publishing/domain/queue-reshuffle.ts on main.
// By time, then by id, so two posts on one instant keep one order.
const byTimeThenId = (one: Held, other: Held): number =>
  DateTime.toEpochMillis(one.at) - DateTime.toEpochMillis(other.at) ||
  (one.postId < other.postId ? -1 : one.postId > other.postId ? 1 : 0);

/**
 * The next `count` free slots of a queue strictly after `now` (within
 * `horizonDays`), its future occupied slots, and the chronological merged
 * timeline covering up through the last returned free slot (or all future
 * occupied slots when no free slots exist). Never mutates or locks anything.
 */
export const previewSlotsOf = (
  queue: Kept,
  now: DateTime.Utc,
  count: number,
): {
  readonly slots: ReadonlyArray<PreviewSlot>;
  readonly free: ReadonlyArray<PreviewSlot>;
  readonly occupied: ReadonlyArray<PreviewSlot>;
} => {
  const occupied = queue.held
    .filter((held) => DateTime.isGreaterThan(held.at, now))
    .toSorted(byTimeThenId)
    .map((held) => previewSlotOf(held.at, queue.timeZone, held.postId));

  const free: Array<PreviewSlot> = [];
  if (count > 0 && queue.week.length > 0) {
    const until = DateTime.add(now, { days: horizonDays });
    firstInstant(queue.week, queue.timeZone, now, until, (candidate) => {
      if (holderOf(queue, candidate) === undefined) {
        free.push(previewSlotOf(candidate, queue.timeZone, null));
      }
      return free.length >= count;
    });
  }

  const lastFree = free.at(-1)?.at;
  const occupiedInWindow =
    lastFree === undefined
      ? occupied
      : occupied.filter((slot) => !DateTime.isGreaterThan(slot.at, lastFree));
  const slots = [...free, ...occupiedInWindow].toSorted(
    (left, right) => DateTime.toEpochMillis(left.at) - DateTime.toEpochMillis(right.at),
  );

  return { slots, free, occupied };
};

/**
 * Where a reshuffle puts the queue's waiting posts (those holding a time
 * after `now`): in the order of their times, then ids, post n takes the
 * n-th time of the week after `now`, within `horizonDays`. Where they are
 * plays no part but their order, so the plan is the same however often
 * it is made; a post already on its time is not moved. `noSlots` for a
 * week without times.
 */
export const reshufflePlan = (queue: Kept, now: DateTime.Utc): ReadonlyArray<Move> | "noSlots" => {
  if (queue.week.length === 0) return "noSlots";
  const until = DateTime.add(now, { days: horizonDays });
  const waiting = queue.held
    .filter((held) => DateTime.isGreaterThan(held.at, now))
    .toSorted(byTimeThenId);
  const moves: Array<Move> = [];
  let after = now;
  for (const post of waiting) {
    const at = firstInstant(queue.week, queue.timeZone, after, until, () => true);
    if (at === undefined) break;
    if (!DateTime.Equivalence(at, post.at))
      moves.push({ postId: post.postId, from: post.at, to: at });
    after = at;
  }
  return moves;
};

// Folding the queue's events. The aggregate and its view share these.
export const queueFold = {
  QueueCreated: (_: QueueState, e: QueueCreated): QueueState => ({
    _tag: "Kept",
    workspaceId: e.workspaceId,
    name: e.name,
    week: e.week,
    timeZone: e.timeZone,
    socialAccountIds: e.socialAccountIds,
    held: [],
  }),
  QueueChanged: (s: QueueState, e: QueueChanged): QueueState =>
    s._tag === "Kept"
      ? {
          ...s,
          name: e.name,
          week: e.week,
          timeZone: e.timeZone,
          socialAccountIds: e.socialAccountIds,
        }
      : s,
  QueueRemoved: (s: QueueState, _: QueueRemoved): QueueState =>
    s._tag === "Kept" ? { _tag: "Removed", workspaceId: s.workspaceId } : s,
  // Times already past are let go as new ones are taken: no post takes them again.
  SlotHeld: (s: QueueState, e: SlotHeld, at: DateTime.Utc): QueueState =>
    s._tag === "Kept"
      ? {
          ...s,
          held: [
            ...s.held.filter(
              (held) => !DateTime.isLessThan(held.at, at) && !DateTime.Equivalence(held.at, e.at),
            ),
            { at: e.at, postId: e.postId },
          ],
        }
      : s,
  SlotFreed: (s: QueueState, e: SlotFreed): QueueState =>
    s._tag === "Kept"
      ? {
          ...s,
          held: s.held.filter(
            (held) => !(held.postId === e.postId && DateTime.Equivalence(held.at, e.at)),
          ),
        }
      : s,
  // The queue holds the plan's times at once: each post moved takes its new time in place of its old.
  QueueReshuffled: (s: QueueState, e: QueueReshuffled): QueueState =>
    s._tag === "Kept"
      ? {
          ...s,
          held: s.held.map((held) => {
            const move = e.moves.find(
              (each) => each.postId === held.postId && DateTime.Equivalence(each.from, held.at),
            );
            return move === undefined ? held : { at: move.to, postId: held.postId };
          }),
        }
      : s,
};

/** The queue's name, as a decision's reply says it. */
export const nameOfQueue = (queue: QueueState | ReadonlyArray<QueueState>): string => {
  const s = "_tag" in queue ? queue : queue[0];
  return s?._tag === "Kept" ? s.name : "";
};

/** The queue, if the workspace has it. */
export const keptIn = (s: QueueState, workspaceId: WorkspaceId): Kept | undefined =>
  s._tag === "Kept" && s.workspaceId === workspaceId ? s : undefined;

/**
 * A workspace's queue: a weekly timetable in a zone, for some social accounts, and
 * the times its posts hold. Every decision that places a post in it reads
 * it, so two posts asking for one time cannot both get it, and a post added
 * to it takes its next free time.
 */
export class Queue extends Domain.Aggregate(
  "Queue",
  {
    id: QueueId,
    state: QueueState,
    initial: { _tag: "Absent" },
    events: [QueueCreated, QueueChanged, SlotHeld],
    commands: [RemoveQueue, FreeSlot, ReshuffleQueue, PutBack],
    keyOf: (command) => ("queueId" in command ? command.queueId : queueOfSlot(command.slotId)),
    decide: {
      RemoveQueue: Effect.fn(function* (s, cmd) {
        if (s._tag !== "Kept") return yield* QueueNotFound.make({ queueId: cmd.queueId });
        yield* memberWith(updatePosts, s.workspaceId);
        return [QueueRemoved.make({ freedName: nameKeyOf(s.workspaceId, "queue", s.name) })];
      }),
      FreeSlot: (s, cmd) => {
        if (s._tag !== "Kept") return [];
        const at = instantOfSlot(cmd.slotId);
        return holderOf(s, at) === cmd.postId ? [SlotFreed.make({ postId: cmd.postId, at })] : [];
      },
      ReshuffleQueue: Effect.fn(function* (s, cmd, { now }) {
        if (s._tag !== "Kept") return yield* QueueNotFound.make({ queueId: cmd.queueId });
        const actor = yield* memberWith(schedulePosts, s.workspaceId);
        const moves = reshufflePlan(s, now);
        if (moves === "noSlots")
          return yield* QueueHasNoRoom.make({ queueId: cmd.queueId, reason: "noSlots" });
        if (moves.length === 0) return [];
        return [
          QueueReshuffled.make({
            moves,
            by: { userId: actor.userId, ...(actor.via === undefined ? {} : { via: actor.via }) },
          }),
        ];
      }),
      PutBack: (s, cmd) => {
        if (s._tag !== "Kept") return [];
        // Every new time first, so an old time another of these posts was given is free again.
        const freed = cmd.moves.filter((move) => holderOf(s, move.to) === move.postId);
        const isFreed = (at: DateTime.Utc) =>
          freed.some((move) => DateTime.Equivalence(move.to, at));
        const held = cmd.moves.filter(
          (move) => holderOf(s, move.from) === undefined || isFreed(move.from),
        );
        return [
          ...freed.map((move) => SlotFreed.make({ postId: move.postId, at: move.to })),
          ...held.map((move) => SlotHeld.make({ postId: move.postId, at: move.from })),
        ];
      },
    },
    evolve: {
      QueueCreated: (s, e) => queueFold.QueueCreated(s, e),
      QueueChanged: (s, e) => queueFold.QueueChanged(s, e),
      QueueRemoved: (s, e) => queueFold.QueueRemoved(s, e),
      SlotHeld: (s, e, { at }) => queueFold.SlotHeld(s, e, at),
      SlotFreed: (s, e) => queueFold.SlotFreed(s, e),
      QueueReshuffled: (s, e) => queueFold.QueueReshuffled(s, e),
    },
    reply: {
      ReshuffleQueue: (_s, events) => ({
        moved: events.reduce(
          (count, event) => count + (event._tag === "QueueReshuffled" ? event.moves.length : 0),
          0,
        ),
      }),
    },
  },
  {
    description:
      "A workspace's queue: the times of the week its posts go out at, in a zone, and the times posts hold.",
  },
) {}
