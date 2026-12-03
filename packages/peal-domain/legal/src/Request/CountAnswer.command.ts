import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { RequestId } from "./Request.id.ts";

/** How many records the answer holds, as of when it was given: kept with its record. */
export class AnswerCounted extends Domain.Event("AnswerCounted", {
  /** How many closed accounts it names. */
  accounts: Schema.Int,
  /** How many connections it holds; null when the request did not cover them. */
  connections: Schema.NullOr(Schema.Int),
}) {}

/**
 * Keep how many records an answer holds. `AnswerCount` sends it once the
 * answer is recorded. Never refused; it records nothing for a request not
 * answered, or counted already.
 */
export class CountAnswer extends Domain.Command(
  "CountAnswer",
  {
    input: { requestId: RequestId, accounts: Schema.Int, connections: Schema.NullOr(Schema.Int) },
    events: [AnswerCounted],
  },
  {
    description:
      "Keeps how many closed accounts and connections an answer to an authority's request holds.",
  },
) {}
