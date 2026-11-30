import { Thresholding, ThresholdingLive } from "./Period/Thresholding.policy.ts";
import * as Domain from "@alchemy.run/domain";
import * as Layer from "effect/Layer";
import { CreditProblem } from "./CreditProblem/CreditProblem.aggregate.ts";
import { AccountDaysReporting, AccountDaysReportingLive } from "./Customer/AccountDaysReporting.policy.ts";
import { Customer } from "./Customer/Customer.aggregate.ts";
import { DayStart, DayStartLive } from "./Customer/DayStart.policy.ts";
import { DuplicateEnding, DuplicateEndingLive } from "./Customer/DuplicateEnding.policy.ts";
import { Pool } from "./Customer/Pool.view.ts";
import { Standing, StandingLive } from "./Customer/Standing.view.ts";
import { Limits, LimitsLive } from "./Limits/Limits.query.ts";
import { ChargeCarry, ChargeCarryLive } from "./Period/ChargeCarry.policy.ts";
import { Claim } from "./Period/Claim.decision.ts";
import { DropPeriod } from "./Period/DropPeriod.rewrite.ts";
import { Forgiveness } from "./Period/Forgiveness.decision.ts";
import { Period } from "./Period/Period.aggregate.ts";
import { PeriodDeadlines, PeriodDeadlinesLive } from "./Period/PeriodDeadlines.policy.ts";
import { PeriodRemoval, PeriodRemovalLive } from "./Period/PeriodRemoval.policy.ts";
import { Return } from "./Period/Return.decision.ts";
import { Usage, UsageLive } from "./Period/Usage.view.ts";
import { UsageReporting, UsageReportingLive } from "./Period/UsageReporting.policy.ts";
import { Enrolment } from "./Workspace/Enrolment.decision.ts";
import { Payer } from "./Workspace/Payer.view.ts";
import { Workspace } from "./Workspace/Workspace.aggregate.ts";

/**
 * Peal's billing: the customers that pay, the workspaces each pays for,
 * their plans and standing as the payment provider reports them, and the
 * usage their workspaces claim each period, reported to the provider.
 */
export class Billing extends Domain.Model(
  "Billing",
  {
    aggregates: [Customer, Workspace, Period, CreditProblem],
    decisions: [Enrolment, Claim, Return, Forgiveness],
    views: [Payer, Pool, Standing, Usage],
    policies: [PeriodDeadlines, PeriodRemoval, ChargeCarry, UsageReporting, DuplicateEnding, DayStart, AccountDaysReporting, Thresholding],
    queries: [Limits],
    rewrites: [DropPeriod],
  },
  { description: "Customers, their plans and standing from the payment provider, and the usage they claim each period." },
) {}

/** The policies, the guarded views and the query. They require the Payments external system. */
export const BillingHandlers = Layer.mergeAll(
  ThresholdingLive,
  PeriodDeadlinesLive,
  PeriodRemovalLive,
  ChargeCarryLive,
  UsageReportingLive,
  DuplicateEndingLive,
  DayStartLive,
  AccountDaysReportingLive,
  StandingLive,
  UsageLive,
  LimitsLive,
);
