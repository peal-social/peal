import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import { Payments } from "../Payments.external.ts";
import { UsageClaimed } from "./ClaimUsage.command.ts";
import { UsageForgiven } from "./ForgiveUsage.command.ts";
import { Period } from "./Period.aggregate.ts";
import { periodOf } from "./Period.id.ts";
import { UsageReturned } from "./ReturnUsage.command.ts";
import { SettleReport } from "./SettleReport.command.ts";

/**
 * Whenever a change of what is billed was recorded, report it to the
 * payment provider, then record how that ended. The report is decided with
 * the count it reports, so none is lost; it is sent under its identifier and
 * its event's time, the same on every run, so a run again counts once at the
 * provider. A book's events are reported in order: an outage holds its later
 * reports until it passes.
 */
export class UsageReporting extends Domain.Policy(
  "UsageReporting",
  { from: Period, on: [UsageClaimed, UsageReturned, UsageForgiven] },
  { description: "Reports each change of billed usage to the payment provider, once." },
) {}

export const UsageReportingLive = UsageReporting.toLayer(
  Effect.gen(function* () {
    const payments = yield* Payments;
    const periods = yield* Period;
    return Effect.fn(function* ({ source, event, envelope }) {
      const report = event.report;
      if (report === null) return;
      const refusal = yield* payments
        .reportUsage({ ...report, at: envelope.at })
        .pipe(
          Effect.as(null),
          Effect.catchTag("UsageRefused", (refused) => Effect.succeed(refused.code)),
        );
      const { customerId, month } = periodOf(source.id);
      yield* periods.send(new SettleReport({ customerId, month, identifier: report.identifier, refusal }));
    });
  }),
);
