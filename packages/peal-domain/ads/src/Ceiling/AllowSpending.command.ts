import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { Audited } from "peal-domain-shared/Audit.middleware";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { PersonRequired } from "peal-domain-shared/PersonRequired.rejection";
import { Session } from "peal-domain-shared/Session.middleware";
import { UserId } from "peal-domain-shared/User.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { AdAccountId } from "../AdAccount/AdAccount.id.ts";
import { AdAccountNotFound } from "../AdAccount/AdAccountNotFound.rejection.ts";
import { CurrencyMismatch } from "../CurrencyMismatch.rejection.ts";
import { Money } from "../Money.ts";
import { Operator } from "../Operator.middleware.ts";
import { SpendingUnavailable } from "../SpendingUnavailable.rejection.ts";

/**
 * Another workspace connected the same account at the network and holds
 * its spending: one ceiling counts the network account's money, so only
 * one workspace sets it.
 */
export class HeldElsewhere extends Domain.Rejection(
  "HeldElsewhere",
  {},
  {
    httpApiStatus: 409,
    description: "Another workspace holds this ad account's spending. Its owner stops it first.",
  },
) {}

/** The ceiling must be above zero: to spend nothing, stop spending. */
export class CeilingEmpty extends Domain.Rejection(
  "CeilingEmpty",
  {},
  {
    httpApiStatus: 422,
    description: "The monthly ceiling must be above zero. To spend nothing, stop spending.",
  },
) {}

/**
 * An owner allowed the account to spend through Peal, at most `ceiling` in
 * each calendar month of its time zone; or changed the ceiling, up or down.
 */
export class SpendingAllowed extends Domain.Event("SpendingAllowed", {
  workspaceId: WorkspaceId,
  ceiling: Money,
  by: UserId,
}) {}

/**
 * Allow an ad account to spend, with the most its boosts may commit in one
 * calendar month of its time zone, in its currency; or change that ceiling.
 * Only an owner, in person. A ceiling may always be lowered, even under
 * running boosts: they keep what they committed, and no new boost passes it.
 * Peal never raises a ceiling on its own.
 */
export class AllowSpending extends Domain.Command(
  "AllowSpending",
  {
    middleware: [Session, Audited, Operator],
    input: { adAccountId: AdAccountId, ceiling: Money },
    events: [SpendingAllowed],
    rejects: [
      MissingPermission,
      PersonRequired,
      AdAccountNotFound,
      SpendingUnavailable,
      CurrencyMismatch,
      CeilingEmpty,
      HeldElsewhere,
    ],
    reply: { ceiling: Schema.NullOr(Money) },
  },
  {
    description:
      "Allows an ad account to spend through Peal up to a monthly ceiling in its own currency, or changes the ceiling. Owners only (ads:authorize), in their own session.",
  },
) {}
