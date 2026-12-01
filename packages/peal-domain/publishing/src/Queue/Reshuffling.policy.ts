import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import * as Result from "effect/Result";
import { Allowance, claimIdOf } from "../Allowance/Allowance.external.ts";
import { AllowanceClaim } from "../Allowance/Claim.context.ts";
import { monthOf } from "../Schedule/Schedule.ts";
import { MovePost } from "./MovePost.command.ts";
import { Moving } from "./Moving.decision.ts";
import { Queue } from "./Queue.aggregate.ts";
import { type Move, PutBack, QueueReshuffled } from "./ReshuffleQueue.command.ts";
import type { QueueId } from "./Slot.id.ts";

/** The command id a reshuffle moves one post under: one per reshuffle and post, so a run twice moves it once. */
export const moveCommandIdOf = (queueId: QueueId, reshuffle: string, move: Move): string =>
  `reshuffle:${queueId}:${reshuffle}:${move.postId}`;

/**
 * Moves each post a reshuffle placed, in the plan's order: a post going to
 * another month claims it of billing first (`Allowance`), as a post given
 * its time does. A month refused stops the reshuffle there: that post and
 * those after it get their old times back (`PutBack`), as does a post that
 * changed since the plan (moved, sent back, cancelled), whose new claim, if
 * fresh, is given back. Moves already made stay.
 */
export class Reshuffling extends Domain.Policy(
  "Reshuffling",
  { from: Queue, on: [QueueReshuffled] },
  { description: "Moves each post of a queue's reshuffle to its new time, claiming a new month first." },
) {}

export const ReshufflingLive = Reshuffling.toLayer(
  Effect.gen(function* () {
    const queues = yield* Queue;
    const moving = yield* Moving;
    const allowance = yield* Allowance;
    return Effect.fn(function* ({ source, event, envelope }) {
      const queue = yield* queues.get(source);
      if (queue._tag !== "Kept") return;
      const queueId = source.id;
      const reshuffle = `${envelope.stream}:${envelope.seq}`;
      const putBack = (move: Move) => queues.send(new PutBack({ queueId, postId: move.postId, from: move.from, to: move.to }));
      let stopped = false;
      for (const move of event.moves) {
        if (stopped) {
          yield* putBack(move);
          continue;
        }
        const month = monthOf(move.to);
        const claim =
          month === monthOf(move.from)
            ? undefined
            : { claimId: claimIdOf(move.postId, month), workspaceId: queue.workspaceId, month };
        const answer = claim === undefined ? { _tag: "Granted" as const, month, fresh: false } : yield* allowance.claim(claim);
        if (answer._tag === "Refused") {
          stopped = true;
          yield* putBack(move);
          continue;
        }
        const moved = yield* moving
          .send(
            new MovePost({
              postId: move.postId,
              workspaceId: queue.workspaceId,
              queueId,
              from: move.from,
              to: move.to,
              timeZone: queue.timeZone,
            }),
            { commandId: moveCommandIdOf(queueId, reshuffle, move) },
          )
          .pipe(Effect.provideService(AllowanceClaim, { _tag: "Granted", month: answer.month }), Effect.result);
        if (Result.isSuccess(moved) && moved.success.reply.moved) continue;
        if (Result.isFailure(moved)) stopped = true;
        if (claim !== undefined && answer.fresh) yield* allowance.release(claim);
        yield* putBack(move);
      }
    });
  }),
);
