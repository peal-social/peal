import * as Domain from "@alchemy.run/domain";
import * as Layer from "effect/Layer";
import { ContractRequest } from "./Contract/ContractRequest.aggregate.ts";
import { ContractRequests, ContractRequestsLive } from "./Contract/ContractRequests.view.ts";
import { OpenRequests, OpenRequestsLive } from "./Contract/OpenRequests.view.ts";
import { Recipient } from "./Contract/Recipient.aggregate.ts";
import { RequestCarrying, RequestCarryingLive } from "./Contract/RequestCarrying.policy.ts";
import { RequestDeciding, RequestDecidingLive } from "./Contract/RequestDeciding.policy.ts";
import { RequestDetails, RequestDetailsLive } from "./Contract/RequestDetails.query.ts";
import { RequestMatching, RequestMatchingLive } from "./Contract/RequestMatching.policy.ts";
import { RequestTelling, RequestTellingLive } from "./Contract/RequestTelling.policy.ts";
import { SenderRetention, SenderRetentionLive } from "./Contract/SenderRetention.policy.ts";
import { Senders, SendersLive } from "./Contract/Senders.query.ts";
import { TiedSenders } from "./Contract/TiedSenders.view.ts";
import { CreditProblem } from "./CreditProblem/CreditProblem.aggregate.ts";
import { CreditProblems, CreditProblemsLive } from "./CreditProblem/CreditProblems.view.ts";
import { AccountDays, AccountDaysLive } from "./Customer/AccountDays.view.ts";
import {
  AccountDaysReporting,
  AccountDaysReportingLive,
} from "./Customer/AccountDaysReporting.policy.ts";
import { Closing, ClosingLive } from "./Customer/Closing.policy.ts";
import { Customer } from "./Customer/Customer.aggregate.ts";
import {
  CustomerSubscriptions,
  CustomerSubscriptionsLive,
} from "./Customer/CustomerSubscriptions.query.ts";
import { DayStart, DayStartLive } from "./Customer/DayStart.policy.ts";
import { DuplicateEnding, DuplicateEndingLive } from "./Customer/DuplicateEnding.policy.ts";
import { LimitOverrides, LimitOverridesLive } from "./Customer/LimitOverrides.view.ts";
import { Oversight, OversightLive } from "./Customer/Oversight.view.ts";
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
import { Room, RoomLive } from "./Period/Room.query.ts";
import { Thresholding, ThresholdingLive } from "./Period/Thresholding.policy.ts";
import { Usage, UsageLive } from "./Period/Usage.view.ts";
import { UsageReporting, UsageReportingLive } from "./Period/UsageReporting.policy.ts";
import { Prices, PricesLive } from "./Prices.query.ts";
import { Billed, BilledLive } from "./Workspace/Billed.view.ts";
import { Enrolment } from "./Workspace/Enrolment.decision.ts";
import { Payer } from "./Workspace/Payer.view.ts";
import { Workspace } from "./Workspace/Workspace.aggregate.ts";

/**
 * Peal's billing: the customers that pay, the workspaces each pays for,
 * their plans and standing as the payment provider reports them, the
 * usage their workspaces claim each period, reported to the provider, and
 * the requests to cancel a contract or withdraw from it.
 */
export class Billing extends Domain.Model(
  "Billing",
  {
    aggregates: [Customer, Workspace, Period, CreditProblem, ContractRequest, Recipient],
    decisions: [Enrolment, Claim, Return, Forgiveness],
    views: [
      Payer,
      Pool,
      Standing,
      Usage,
      Oversight,
      LimitOverrides,
      CreditProblems,
      Billed,
      AccountDays,
      ContractRequests,
      OpenRequests,
      TiedSenders,
    ],
    policies: [
      PeriodDeadlines,
      PeriodRemoval,
      ChargeCarry,
      UsageReporting,
      DuplicateEnding,
      Closing,
      DayStart,
      AccountDaysReporting,
      Thresholding,
      RequestMatching,
      RequestDeciding,
      RequestCarrying,
      RequestTelling,
      SenderRetention,
    ],
    queries: [Limits, Room, Prices, RequestDetails, Senders, CustomerSubscriptions],
    rewrites: [DropPeriod],
  },
  {
    description:
      "Customers, their plans and standing from the payment provider, and the usage they claim each period.",
  },
) {}

/** The policies, the guarded views and the queries. They require the Payments, Contracts, Holders and RequestMail external systems, and the model's `Domain.Vault`, which seals what a form's sender wrote. */
export const BillingHandlers = Layer.mergeAll(
  ThresholdingLive,
  PeriodDeadlinesLive,
  PeriodRemovalLive,
  ChargeCarryLive,
  UsageReportingLive,
  DuplicateEndingLive,
  ClosingLive,
  DayStartLive,
  AccountDaysReportingLive,
  StandingLive,
  UsageLive,
  OversightLive,
  LimitOverridesLive,
  CreditProblemsLive,
  LimitsLive,
  RoomLive,
  BilledLive,
  AccountDaysLive,
  PricesLive,
  RequestMatchingLive,
  RequestDecidingLive,
  RequestCarryingLive,
  RequestTellingLive,
  ContractRequestsLive,
  OpenRequestsLive,
  RequestDetailsLive,
  SenderRetentionLive,
  SendersLive,
  CustomerSubscriptionsLive,
);
