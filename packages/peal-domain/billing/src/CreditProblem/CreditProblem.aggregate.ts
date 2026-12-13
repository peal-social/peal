import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { staffOnly } from "peal-domain-shared/Permission";
import { CreditProblemRecorded, RecordCreditProblem } from "./RecordCreditProblem.command.ts";
import {
  CreditProblemNotFound,
  CreditProblemSettled,
  SettleCreditProblem,
} from "./SettleCreditProblem.command.ts";

/**
 * Money owed back that the payment provider did not give, keyed by the
 * problem (`refund:<refundId>`): recorded once, settled once by staff.
 */
export class CreditProblem extends Domain.Aggregate(
  "CreditProblem",
  {
    id: Schema.NonEmptyString,
    state: Schema.Struct({ recorded: Schema.Boolean, settled: Schema.Boolean }),
    initial: { recorded: false, settled: false },
    commands: [RecordCreditProblem, SettleCreditProblem],
    keyOf: (command) => command.key,
    decide: {
      RecordCreditProblem: (s, cmd) =>
        s.recorded
          ? []
          : [
              CreditProblemRecorded.make({
                kind: cmd.kind,
                amount: cmd.amount,
                currency: cmd.currency,
                code: cmd.code,
                reference: cmd.reference,
              }),
            ],
      SettleCreditProblem: Effect.fn(function* (s, cmd) {
        const staff = yield* staffOnly();
        if (!s.recorded) return yield* CreditProblemNotFound.make({ key: cmd.key });

        return s.settled
          ? []
          : [
              CreditProblemSettled.make({
                by: staff.staffId,
                reason: cmd.reason,
                refundId: cmd.refundId,
              }),
            ];
      }),
    },
    evolve: {
      CreditProblemRecorded: (s) => ({ ...s, recorded: true }),
      CreditProblemSettled: (s) => ({ ...s, settled: true }),
    },
    reply: { SettleCreditProblem: (s) => ({ settled: s.settled }) },
  },
  {
    description:
      "Money owed back that the payment provider did not give, for staff to settle by hand.",
  },
) {}
