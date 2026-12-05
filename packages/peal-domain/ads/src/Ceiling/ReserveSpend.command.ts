import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { Audited } from "peal-domain-shared/Audit.middleware";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { Session } from "peal-domain-shared/Session.middleware";
import { AdAccountId } from "../AdAccount/AdAccount.id.ts";
import { AdAccountNotFound } from "../AdAccount/AdAccountNotFound.rejection.ts";
import { BoostId } from "../Boost/Boost.id.ts";
import { Budget } from "../Boost/Budget.ts";
import { LimitReached } from "../Boost/LimitReached.rejection.ts";
import { Metering } from "../Boost/Metering.middleware.ts";
import {
  AccountUnusable,
  BoostExists,
  CeilingExceeded,
  InvalidBoost,
  SpendCommitted,
  SpendingOff,
} from "../Boost/RequestBoost.command.ts";
import { SpecialAdCategory, Targeting } from "../Boost/Targeting.ts";
import { CurrencyMismatch } from "../CurrencyMismatch.rejection.ts";
import { Amount, Currency } from "../Money.ts";
import { Operator } from "../Operator.middleware.ts";
import { SpendingUnavailable } from "../SpendingUnavailable.rejection.ts";
import { HeldElsewhere } from "./AllowSpending.command.ts";
import { Month } from "./Month.ts";

/**
 * Reserve spend on an ad account's monthly ceiling for a standalone ad,
 * budgeted campaign/ad set, messaging/call ad, or confirmed staged change.
 * Decided atomically with the account and ceiling via `SpendingReservation`,
 * using the exact same `admit` arithmetic and `managedAds` billing guard as
 * `RequestBoost`. Never commits past the ceiling, never mixes currencies,
 * and refuses when `managedAds` is paused.
 */
export class ReserveSpend extends Domain.Command(
  "ReserveSpend",
  {
    middleware: [Session, Audited, Operator, Metering],
    input: {
      commitmentId: BoostId,
      adAccountId: AdAccountId,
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
    events: [SpendCommitted],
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
    reply: {
      committed: Amount,
      months: Schema.Array(Month),
    },
  },
  {
    description:
      "Atomically reserves spend against an ad account's monthly ceiling for a standalone ad or managed campaign change. Needs ads:spend.",
  },
) {}
