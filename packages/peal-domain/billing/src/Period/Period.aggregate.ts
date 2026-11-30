import * as Domain from "@alchemy.run/domain";
import { PeriodOpened, UsageClaimed } from "./ClaimUsage.command.ts";
import { ClosePeriod, PeriodClosed } from "./ClosePeriod.command.ts";
import { ExpirePeriod, PeriodExpired } from "./ExpirePeriod.command.ts";
import { UsageForgiven } from "./ForgiveUsage.command.ts";
import { PeriodId, periodId } from "./Period.id.ts";
import { PeriodState, chargeOf, initialPeriod, withCount } from "./PeriodState.ts";
import { applied } from "./Report.ts";
import { UsageReturned } from "./ReturnUsage.command.ts";
import { ReportRefused, SettleReport, UsageReported } from "./SettleReport.command.ts";

/**
 * One customer's usage of one calendar month (UTC), across the workspaces
 * it pays for: a book per period, so no instance grows past a month, its
 * charge carried to the customer when it closes, and the book removed when
 * its retention ends. Claims and give-backs are decisions with the
 * customer, which says what the meters allow.
 */
export class Period extends Domain.Aggregate(
  "Period",
  {
    id: PeriodId,
    state: PeriodState,
    initial: initialPeriod,
    events: [PeriodOpened, UsageClaimed, UsageReturned, UsageForgiven],
    commands: [SettleReport, ClosePeriod, ExpirePeriod],
    keyOf: (command) => periodId(command.customerId, command.month),
    decide: {
      SettleReport: (_, cmd) =>
        cmd.refusal === null
          ? [new UsageReported({ identifier: cmd.identifier })]
          : [new ReportRefused({ identifier: cmd.identifier, code: cmd.refusal })],
      ClosePeriod: (s) => (s.closed ? [] : [new PeriodClosed({ charge: chargeOf(s) })]),
      ExpirePeriod: () => [new PeriodExpired()],
    },
    evolve: {
      PeriodOpened: (s) => ({ ...s, opened: true }),
      UsageClaimed: (s, e) => withCount(s, e.meter, applied(s.meters[e.meter], e)),
      UsageReturned: (s, e) => withCount(s, e.meter, applied(s.meters[e.meter], e)),
      UsageForgiven: (s, e) =>
        withCount(s, e.meter, { ...applied(s.meters[e.meter], e), forgiven: e.forgivenAfter }),
      UsageReported: (s) => s,
      ReportRefused: (s) => s,
      PeriodClosed: (s) => ({ ...s, closed: true }),
      PeriodExpired: (s) => s,
    },
    invariants: {
      NeverBelowZero: (s) =>
        Object.values(s.meters).every((m) => m.used >= 0 && m.billed >= 0 && m.charge >= 0 && m.forgiven >= 0),
    },
  },
  { description: "One customer's usage of one calendar month, meter by meter." },
) {}
