import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import { Payments } from "../Payments.external.ts";
import { Customer } from "./Customer.aggregate.ts";
import { PeakRaised } from "./StartDay.command.ts";

/**
 * Whenever a peak bills account-days, report them to the payment provider
 * under the report's identifier and the event's time, the same on every
 * run, so a run again counts once there. A refusal is the report's own
 * fault and is not sent again: it is logged for the operator. An outage
 * fails the run, which runs again.
 */
export class AccountDaysReporting extends Domain.Policy(
  "AccountDaysReporting",
  { from: Customer, on: [PeakRaised] },
  {
    description:
      "Reports the account-days a customer's daily peak bills to the payment provider, once.",
  },
) {}

export const AccountDaysReportingLive = AccountDaysReporting.toLayer(
  Effect.gen(function* () {
    const payments = yield* Payments;

    return Effect.fn(function* ({ event, envelope }) {
      const report = event.report;
      if (report === null) return;
      yield* payments
        .reportAccountDays({ ...report, at: envelope.at })
        .pipe(
          Effect.catchTag("UsageRefused", (refused) =>
            Effect.logError("The payment provider refused a report of account-days").pipe(
              Effect.annotateLogs({ identifier: report.identifier, code: refused.code }),
            ),
          ),
        );
    });
  }),
);
