import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import { DropPeriod } from "./DropPeriod.rewrite.ts";
import { PeriodExpired } from "./ExpirePeriod.command.ts";
import { Period } from "./Period.aggregate.ts";

/** Whenever a book expires, remove it whole. The rewrite id names the book, so a redelivery rewrites once. */
export class PeriodRemoval extends Domain.Policy(
  "PeriodRemoval",
  { from: Period, on: [PeriodExpired] },
  { description: "Removes a customer's book of a month once it has expired." },
) {}

export const PeriodRemovalLive = PeriodRemoval.toLayer(
  Effect.gen(function* () {
    const periods = yield* Period;

    return Effect.fn(function* ({ source }) {
      yield* periods
        .rewrite(source, DropPeriod.make(), { rewriteId: `drop:${source.id}` })
        .pipe(Effect.orDie);
    });
  }),
);
