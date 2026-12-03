import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { Audited } from "peal-domain-shared/Audit.middleware";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { PostId } from "peal-domain-shared/Post.id";
import { PostTargetId } from "peal-domain-shared/PostTarget.id";
import { Session } from "peal-domain-shared/Session.middleware";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { AccountStatus } from "../AdAccount/AccountStatus.ts";
import { AdAccountId } from "../AdAccount/AdAccount.id.ts";
import { AdAccountNotFound } from "../AdAccount/AdAccountNotFound.rejection.ts";
import { HeldElsewhere } from "../Ceiling/AllowSpending.command.ts";
import { Month } from "../Ceiling/Month.ts";
import { CurrencyMismatch } from "../CurrencyMismatch.rejection.ts";
import { Amount, Currency, Money } from "../Money.ts";
import { Operator } from "../Operator.middleware.ts";
import { SpendingUnavailable } from "../SpendingUnavailable.rejection.ts";
import { BoostId } from "./Boost.id.ts";
import { Order, StatusName } from "./BoostState.ts";
import { Budget } from "./Budget.ts";
import { LimitReached } from "./LimitReached.rejection.ts";
import { Metering } from "./Metering.middleware.ts";
import { Violation } from "./Plan.ts";
import { SpecialAdCategory, Targeting } from "./Targeting.ts";

/** The boost breaks Peal's rules, named field by field. Nothing was counted. */
export class InvalidBoost extends Domain.Rejection(
  "InvalidBoost",
  { violations: Schema.Array(Violation) },
  {
    httpApiStatus: 422,
    description: "The boost breaks Peal's rules; each violation names the field at fault.",
  },
) {}

/** The network does not let the account run ads now (disabled, unpaid, in review). */
export class AccountUnusable extends Domain.Rejection(
  "AccountUnusable",
  { status: AccountStatus },
  {
    httpApiStatus: 409,
    description: "The ad network does not let this account run ads now; its status is named.",
  },
) {}

/** No owner allowed the account to spend through Peal. */
export class SpendingOff extends Domain.Rejection(
  "SpendingOff",
  {},
  { httpApiStatus: 409, description: "No owner allowed this ad account to spend through Peal." },
) {}

/**
 * The boost would take the account past its monthly ceiling in `month`:
 * what the account's boosts already commit there, and what this one asks.
 */
export class CeilingExceeded extends Domain.Rejection(
  "CeilingExceeded",
  { ceiling: Money, month: Month, committed: Amount, requested: Amount },
  {
    httpApiStatus: 409,
    description:
      "The boost would take the ad account past its monthly ceiling in the month named: what is already committed there, and what this boost asks.",
  },
) {}

/** The id names a boost that was asked differently: an id answers one boost, never another. */
export class BoostExists extends Domain.Rejection(
  "BoostExists",
  { boostId: BoostId },
  { httpApiStatus: 409, description: "This boost id names another boost. Use a new one." },
) {}

/**
 * A boost was asked, and counted against its account's ceiling: its
 * campaign is made next, paused, before anything spends.
 */
export class BoostRequested extends Domain.Event("BoostRequested", {
  order: Order,
  committed: Amount,
}) {}

/** A boost's commitment, counted in every month its run touches. */
export class SpendCommitted extends Domain.Event("SpendCommitted", {
  boostId: BoostId,
  workspaceId: WorkspaceId,
  months: Schema.Array(Month),
  committed: Amount,
}) {}

/**
 * Boost one of the workspace's published posts on one of its ad accounts.
 * Decided at once with the account's ceiling: the boost is counted against
 * every calendar month its run touches, or refused, and two boosts asked
 * together are counted one after the other, so they can never both pass a
 * ceiling only one fits. Its campaign is then made, paused, and turned on
 * only after the ceiling is checked again. Refused while billing has the
 * workspace's managed ads paused this month (`LimitReached`).
 */
export class RequestBoost extends Domain.Command(
  "RequestBoost",
  {
    middleware: [Session, Audited, Operator, Metering],
    input: {
      boostId: BoostId,
      adAccountId: AdAccountId,
      postId: PostId,
      targetId: PostTargetId,
      budget: Budget,
      currency: Currency,
      startsAt: Schema.NullOr(Schema.DateTimeUtc),
      endsAt: Schema.DateTimeUtc,
      targeting: Targeting,
      specialAdCategory: SpecialAdCategory,
      beneficiary: Schema.NullOr(
        Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(512)),
      ),
      payer: Schema.NullOr(Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(512))),
    },
    events: [BoostRequested, SpendCommitted],
    rejects: [
      MissingPermission,
      AdAccountNotFound,
      SpendingUnavailable,
      AccountUnusable,
      CurrencyMismatch,
      InvalidBoost,
      SpendingOff,
      HeldElsewhere,
      CeilingExceeded,
      BoostExists,
      LimitReached,
    ],
    reply: { committed: Amount, months: Schema.Array(Month), status: StatusName },
  },
  {
    description:
      "Boosts a published post on an ad account, within the monthly ceiling its owner allowed, in the account's currency. Replies what the boost commits, in which months. Needs ads:spend.",
  },
) {}
