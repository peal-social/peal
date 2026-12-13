import * as Domain from "@alchemy.run/domain";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Result from "effect/Result";
import { Allowance, claimIdOf } from "../Allowance/Allowance.external.ts";
import { AllowanceClaim } from "../Allowance/Claim.context.ts";
import { Post } from "../Post/Post.aggregate.ts";
import { heldMonthOf } from "../Post/PostState.ts";
import { type Month, monthOf } from "../Schedule/Schedule.ts";
import { MovePost } from "./MovePost.command.ts";
import { Moving } from "./Moving.decision.ts";
import { PuttingBack } from "./PuttingBack.decision.ts";
import { holderOf, type Kept, Queue } from "./Queue.aggregate.ts";
import { type Move, PutBack, QueueReshuffled } from "./ReshuffleQueue.command.ts";
import type { QueueId } from "./Slot.id.ts";

/** The command id a reshuffle moves one post under: one per reshuffle and post, so a run twice moves it once. */
export const moveCommandIdOf = (queueId: QueueId, reshuffle: string, move: Move): string =>
  `reshuffle:${queueId}:${reshuffle}:${move.postId}`;

/**
 * The moves of a reshuffle a delivery acts on: those whose new time the
 * queue still holds for their post. Delivered again, a post an earlier
 * delivery gave its old time back stays there.
 */
export const stillPlanned = (queue: Kept, moves: ReadonlyArray<Move>): ReadonlyArray<Move> =>
  moves.filter((move) => holderOf(queue, move.to) === move.postId);

/**
 * The moves of a plan that stay where they were when those from `stop` on
 * do: those, and every earlier one whose new time is the old time of one
 * that stays, as the post there keeps it.
 */
export const stayingFrom = (moves: ReadonlyArray<Move>, stop: number): ReadonlyArray<Move> => {
  const staying = new Set(moves.slice(stop));
  for (let grew = true; grew;) {
    grew = false;
    for (const move of moves) {
      if (staying.has(move)) continue;
      if ([...staying].some((kept) => DateTime.Equivalence(kept.from, move.to))) {
        staying.add(move);
        grew = true;
      }
    }
  }
  return moves.filter((move) => staying.has(move));
};

/**
 * Moves each post a reshuffle placed, in the plan's order. First, each
 * post going to another month claims it of billing (`Allowance`), as a
 * post given its time does. A month refused stops the reshuffle there:
 * that post and those after it keep their times, and so does any post
 * before it whose new time one of those keeps, so no time ends with two
 * posts; a fresh claim of a post that stays is given back. Then the others
 * move; one that changed since the plan (moved, sent back, cancelled)
 * stays, its fresh claim given back. Every post that stays gets its old
 * time back in one `PutBack`, whatever the order of their times.
 * Delivered again, it acts only on the moves whose new time the queue
 * still holds for their post, so a post given back its time stays there.
 */
export class Reshuffling extends Domain.Policy(
  "Reshuffling",
  { from: Queue, on: [QueueReshuffled] },
  {
    description:
      "Moves each post of a queue's reshuffle to its new time, claiming a new month first.",
  },
) {}

export const ReshufflingLive = Reshuffling.toLayer(
  Effect.gen(function* () {
    const queues = yield* Queue;
    const posts = yield* Post;
    const moving = yield* Moving;
    const puttingBack = yield* PuttingBack;
    const allowance = yield* Allowance;

    return Effect.fn(function* ({ source, event, envelope }) {
      const queue = yield* queues.get(source);
      if (queue._tag !== "Kept") return;
      const queueId = source.id;
      const reshuffle = `${envelope.stream}:${envelope.seq}`;
      const plan = stillPlanned(queue, event.moves);
      const claimOf = (move: Move) => {
        const month = monthOf(move.to);
        return month === monthOf(move.from)
          ? undefined
          : { claimId: claimIdOf(move.postId, month), workspaceId: queue.workspaceId, month };
      };

      // Each new month claimed, in order, until one is refused.
      const granted = new Map<Move, { readonly month: Month; readonly fresh: boolean }>();
      let stop = plan.length;
      for (const [index, move] of plan.entries()) {
        const claim = claimOf(move);
        const answer =
          claim === undefined
            ? { _tag: "Granted" as const, month: monthOf(move.to), fresh: false }
            : yield* allowance.claim(claim);
        if (answer._tag === "Refused") {
          stop = index;
          break;
        }
        granted.set(move, { month: answer.month, fresh: answer.fresh });
      }

      const staying = new Set(stayingFrom(plan, stop));
      const giveBack = Effect.fn(function* (move: Move) {
        const claim = claimOf(move);
        if (claim !== undefined && granted.get(move)?.fresh === true) {
          const post = yield* posts.get(Post.ref(move.postId));
          if (heldMonthOf(post) !== claim.month) yield* allowance.release(claim);
        }
      });
      for (const move of staying) yield* giveBack(move);

      for (const move of plan) {
        if (staying.has(move)) continue;
        const month = granted.get(move)?.month ?? monthOf(move.to);
        const moved = yield* moving
          .send(
            MovePost.make({
              postId: move.postId,
              workspaceId: queue.workspaceId,
              queueId,
              from: move.from,
              to: move.to,
              timeZone: queue.timeZone,
            }),
            { commandId: moveCommandIdOf(queueId, reshuffle, move) },
          )
          .pipe(Effect.provideService(AllowanceClaim, { _tag: "Granted", month }), Effect.result);
        if (Result.isSuccess(moved) && moved.success.reply.moved) continue;
        yield* giveBack(move);
        staying.add(move);
      }

      const back = plan.filter((move) => staying.has(move));
      if (back.length > 0) yield* puttingBack.send(PutBack.make({ queueId, moves: back }));
    });
  }),
);
