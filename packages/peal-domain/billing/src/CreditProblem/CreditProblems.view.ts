import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { staffOnly } from "peal-domain-shared/Permission";
import { Session } from "peal-domain-shared/Session.middleware";
import { StaffOnly } from "peal-domain-shared/StaffOnly.rejection";
import { CreditProblem } from "./CreditProblem.aggregate.ts";
import { CreditProblemKind } from "./RecordCreditProblem.command.ts";

/** The one key every open problem is listed under. */
export const OpenProblems = Schema.Literal("open");
export type OpenProblems = typeof OpenProblems.Type;

/** A problem staff still have to settle, as they read it. */
export const OpenProblem = Schema.Struct({
  kind: CreditProblemKind,
  /** In the currency's minor units. */
  amount: Schema.Int,
  currency: Schema.NonEmptyString,
  code: Schema.NullOr(Schema.String),
  reference: Schema.NonEmptyString,
  recordedAt: Schema.DateTimeUtc,
});
export type OpenProblem = typeof OpenProblem.Type;

/**
 * Every credit problem not settled yet, by its key (`refund:<refundId>`):
 * the server's staff read it to find what to pay back by hand. A problem
 * leaves it once settled, so it holds only what is open.
 */
export class CreditProblems extends Domain.View(
  "CreditProblems",
  {
    from: [CreditProblem],
    key: OpenProblems,
    keyOf: {
      CreditProblemRecorded: () => "open" as const,
      CreditProblemSettled: () => "open" as const,
    },
    middleware: [Session],
    rejects: [StaffOnly],
    state: Schema.Struct({ problems: Schema.Record(Schema.String, OpenProblem) }),
    initial: { problems: {} },
    evolve: {
      CreditProblemRecorded: (v, e, { at, source }) => ({
        problems: {
          ...v.problems,
          [source.id]: {
            kind: e.kind,
            amount: e.amount,
            currency: e.currency,
            code: e.code,
            reference: e.reference,
            recordedAt: at,
          },
        },
      }),
      CreditProblemSettled: (v, _, { source }) => ({
        problems: Object.fromEntries(
          Object.entries(v.problems).filter(([key]) => key !== source.id),
        ),
      }),
    },
  },
  {
    description:
      "Every credit problem not settled yet, by its key: money owed back that the payment provider did not give (a refund that failed, a credit it refused), with the amount, the currency, the provider's code and reference, and when it was recorded. Read with the key `open`. Staff only.",
  },
) {}

/** The server's staff only. */
export const CreditProblemsLive = CreditProblems.toLayer(
  Effect.succeed(
    Effect.fn(function* () {
      yield* staffOnly();
    }),
  ),
);
