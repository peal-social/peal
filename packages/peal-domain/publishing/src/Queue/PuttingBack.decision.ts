import * as Domain from "@alchemy.run/domain";
import * as DateTime from "effect/DateTime";
import { Post } from "../Post/Post.aggregate.ts";
import { heldSlotOf } from "../Post/PostState.ts";
import { SlotFreed } from "./FreeSlot.command.ts";
import { holderOf, Queue } from "./Queue.aggregate.ts";
import { PutBack } from "./ReshuffleQueue.command.ts";
import { slotIdOf } from "./Slot.id.ts";
import { SlotHeld } from "./SlotHeld.event.ts";

/**
 * Give back to the posts of a reshuffle that could not move them the times
 * they still hold, decided across the queue and those posts at once. Every
 * new time the queue holds for a post that did not move onto it is freed
 * first; an old time is held again only when its post still holds that old
 * slot (not unscheduled, cancelled, deleted, or moved elsewhere) and nothing
 * else holds it. Deciding across both prevents a concurrent unschedule and
 * `FreeSlot` from racing `PutBack` into re-occupying a slot for a draft post.
 */
export class PuttingBack extends Domain.Decision(PutBack, {
  reads: { queue: Queue, posts: Post },
  keyOf: (cmd) => ({
    queue: cmd.queueId,
    posts: [...new Set(cmd.moves.map((move) => move.postId))],
  }),
  decide: ({ queue, posts }, cmd) => {
    const s = queue.state;
    if (s._tag !== "Kept") return [];
    const postById = new Map(posts.map((each) => [each.id, each.state]));
    const slotOf = (postId: (typeof cmd.moves)[number]["postId"]) => {
      const state = postById.get(postId);
      return state === undefined ? null : heldSlotOf(state);
    };
    // Every new time first, unless the post already holds that new slot itself.
    const freed = cmd.moves.filter(
      (move) =>
        holderOf(s, move.to) === move.postId &&
        slotOf(move.postId) !== slotIdOf(cmd.queueId, move.to),
    );
    const isFreed = (at: DateTime.Utc) => freed.some((move) => DateTime.Equivalence(move.to, at));
    // Re-hold the old time only if the post still holds it and nothing else does.
    const held = cmd.moves.filter(
      (move) =>
        slotOf(move.postId) === slotIdOf(cmd.queueId, move.from) &&
        (holderOf(s, move.from) === undefined || isFreed(move.from)),
    );
    return [
      ...freed.map((move) => queue.record(SlotFreed.make({ postId: move.postId, at: move.to }))),
      ...held.map((move) => queue.record(SlotHeld.make({ postId: move.postId, at: move.from }))),
    ];
  },
}) {}
