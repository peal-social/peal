import * as Domain from "@alchemy.run/domain";
import { Audited } from "peal-domain-shared/Audit.middleware";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { PersonRequired } from "peal-domain-shared/PersonRequired.rejection";
import { Session } from "peal-domain-shared/Session.middleware";
import { AdAccountId } from "../AdAccount/AdAccount.id.ts";
import { AdAccountNotFound } from "../AdAccount/AdAccountNotFound.rejection.ts";
import { BoostsRunning } from "./BoostsRunning.rejection.ts";
import { SpendingStopped } from "./SpendingStopped.event.ts";

/**
 * Stop an ad account spending through Peal. Only an owner, in person.
 * Refused while a boost on it is requested, active or unconfirmed: stop the
 * boost first. Stopping what is already stopped records nothing.
 */
export class StopSpending extends Domain.Command(
  "StopSpending",
  {
    middleware: [Session, Audited],
    input: { adAccountId: AdAccountId },
    events: [SpendingStopped],
    rejects: [MissingPermission, PersonRequired, AdAccountNotFound, BoostsRunning],
  },
  {
    description:
      "Stops an ad account spending through Peal. Refused while one of its boosts runs or may run. Owners only (ads:authorize), in their own session.",
  },
) {}
