import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { PostId } from "peal-domain-shared/Post.id";
import { RecyclingEnded } from "./EndRecycling.command.ts";
import { RecyclingRuleId } from "./RecyclingRule.id.ts";

/**
 * The rule's occurrence went out as `postId`, at `at` (a queue's time may
 * be later than `dueAt`): it counts, and the next is due at `nextDueAt`,
 * one interval after `dueAt` counted from the source's time, or none when
 * the ending is reached.
 */
export class OccurrenceMade extends Domain.Event("OccurrenceMade", {
  occurrence: Schema.Int,
  postId: PostId,
  dueAt: Schema.DateTimeUtc,
  at: Schema.DateTimeUtc,
  nextDueAt: Schema.NullOr(Schema.DateTimeUtc),
}) {}

/**
 * Record the post an occurrence made. Sent by `Recycler` once `SendPost`
 * answered; a rule that recorded it already, or no longer waits for it,
 * records nothing.
 */
export class RecordOccurrence extends Domain.Command(
  "RecordOccurrence",
  {
    input: {
      ruleId: RecyclingRuleId,
      occurrence: Schema.Int,
      postId: PostId,
      at: Schema.DateTimeUtc,
    },
    events: [OccurrenceMade, RecyclingEnded],
  },
  { description: "Records the post a recycling rule's occurrence made, and when the next is due." },
) {}
