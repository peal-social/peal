import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { Schedule } from "./Schedule.projection.ts";
import { DueRow, ThreadIndex } from "./ThreadIndex.ts";

/** The most threads one call answers. */
export const maxDue = 1_000;

/**
 * The threads due at `before`, those that waited longest first: what the
 * server's comments sweep reads next, social account by social account through the gate
 * (ten threads a call, thirty a social account a run, eight social accounts at once,
 * nothing started eight minutes past the run's time), then records with
 * `RecordRead`. Internal, served in process only.
 */
export class Due extends Domain.Query(
  "Due",
  {
    input: {
      before: Schema.DateTimeUtc,
      limit: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: maxDue })),
    },
    success: Schema.Array(DueRow),
    waitsFor: [Schedule],
  },
  { description: "The threads due for a read, those that waited longest first." },
) {}

export const DueLive = Due.toLayer(
  Effect.gen(function* () {
    const index = yield* ThreadIndex;

    return Effect.fn(function* ({ before, limit }) {
      return yield* index.due(before, limit);
    });
  }),
);
