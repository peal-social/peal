import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { UserId } from "peal-domain-shared/User.id";
import { HoldIndex } from "./HoldIndex.ts";

/**
 * Whether the law has Peal keep a closed account's identification, and
 * when it closed: what a copy of the person's data says of the hold,
 * never what it holds. Internal: no middleware, so only the in-process
 * InternalApi serves it.
 */
export class Held extends Domain.Query(
  "Held",
  {
    input: { userId: UserId },
    success: Schema.Struct({ held: Schema.Boolean, closedAt: Schema.NullOr(Schema.DateTimeUtc) }),
  },
  {
    description:
      "Whether a legal hold keeps an account's identification, and when the account closed.",
  },
) {}

export const HeldLive = Held.toLayer(
  Effect.gen(function* () {
    const index = yield* HoldIndex;

    return Effect.fn(function* ({ userId }) {
      const [row] = yield* index.find({ userId });

      return { held: row !== undefined, closedAt: row?.closedAt ?? null };
    });
  }),
);
