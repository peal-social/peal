import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { Audited } from "peal-domain-shared/Audit.middleware";
import { Credential } from "peal-domain-shared/Credential";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { PostId } from "peal-domain-shared/Post.id";
import { Session } from "peal-domain-shared/Session.middleware";
import { UserId } from "peal-domain-shared/User.id";
import { SlotFreed } from "./FreeSlot.command.ts";
import { QueueHasNoRoom } from "./QueueHasNoRoom.rejection.ts";
import { QueueNotFound } from "./QueueNotFound.rejection.ts";
import { QueueId } from "./Slot.id.ts";
import { SlotHeld } from "./SlotHeld.event.ts";

/** A waiting post of the queue, and the time a reshuffle gives it. */
export const Move = Schema.Struct({
  postId: PostId,
  from: Schema.DateTimeUtc,
  to: Schema.DateTimeUtc,
});
export type Move = typeof Move.Type;

/**
 * A member put the queue's waiting posts back on its times as its week now
 * is: each post that moves, from its time to its new one. The queue holds
 * the new times at once; `Reshuffling` then moves each post. A post already
 * on its time is not named.
 */
export class QueueReshuffled extends Domain.Event("QueueReshuffled", {
  moves: Schema.Array(Move),
  // Who asked, as `Post/Behalf.ts`'s `Starter` (not imported: it reads the queue).
  by: Schema.Struct({ userId: UserId, via: Schema.optionalKey(Credential) }),
}) {}

/**
 * Put a queue's waiting posts (those holding one of its times from now on,
 * scheduled or waiting for an approval) back on its times as its week now
 * is: in the order of their times, then of their ids, post n takes the
 * n-th time from now, within a year. Made again, the same plan moves
 * nothing. What a change of the queue's week leaves where it was.
 */
export class ReshuffleQueue extends Domain.Command(
  "ReshuffleQueue",
  {
    middleware: [Session, Audited],
    input: { queueId: QueueId },
    events: [QueueReshuffled],
    rejects: [MissingPermission, QueueNotFound, QueueHasNoRoom],
    reply: { moved: Schema.Int },
  },
  {
    description:
      "Moves a queue's waiting posts onto its times as its week now is: in the order of their times, post n takes the n-th time from now, within a year. A post already on its time stays. Answers how many posts move. Needs post:schedule.",
  },
) {}

/**
 * Give back to the posts of a reshuffle that could not move them (a month
 * was refused, or they changed since) the times they still hold, all at
 * once: each new time the queue holds for a post that did not move onto it
 * is freed first, then each old time is held again only if its post still
 * holds that old slot and no other post holds it, or only a post of these
 * whose new time this is. Decided across the queue and those posts by
 * `PuttingBack`, sent by `Reshuffling`; safe to send twice.
 */
export class PutBack extends Domain.Command(
  "PutBack",
  {
    input: { queueId: QueueId, moves: Schema.Array(Move) },
    events: [SlotFreed, SlotHeld],
  },
  {
    description:
      "Gives posts back the queue's times they held before a reshuffle that could not move them.",
  },
) {}
