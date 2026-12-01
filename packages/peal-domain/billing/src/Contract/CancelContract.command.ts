import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { Audited } from "peal-domain-shared/Audit.middleware";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { PersonRequired } from "peal-domain-shared/PersonRequired.rejection";
import { Session } from "peal-domain-shared/Session.middleware";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { BillingOff } from "../Customer/BillingOff.rejection.ts";
import { Pricing } from "../Pricing.middleware.ts";
import { ContractRequestId } from "./ContractRequest.id.ts";
import { DesiredDayTooFar } from "./DesiredDayTooFar.rejection.ts";
import { RequestReceived } from "./RequestReceived.event.ts";

/** What a request answers: the moment it was received, which counts. */
export const Received = { receivedAt: Schema.DateTimeUtc };

/**
 * Cancel the paying workspace's contract online, as French law asks it be
 * possible in a few clicks (Code de la consommation L215-1-1): a member
 * with billing:manage, in their own session, never an API key, an
 * application or staff acting as them. Recorded as received now, then
 * applied by itself: a paid plan ends with its period, or on the later day
 * asked for, and nothing more is charged; a trial ends at once. The same
 * request sent again records nothing and answers the same.
 */
export class CancelContract extends Domain.Command(
  "CancelContract",
  {
    middleware: [Session, Audited, Pricing],
    input: {
      requestId: ContractRequestId,
      customerId: WorkspaceId,
      /** When the contract should end, if later than the period paid for; null for as soon as it allows. */
      desiredAt: Schema.NullOr(Schema.DateTimeUtc),
    },
    events: [RequestReceived],
    rejects: [MissingPermission, PersonRequired, BillingOff, DesiredDayTooFar],
    reply: Received,
  },
  {
    description:
      "Cancels the paying workspace's contract: it ends with the period paid for, or on the later day asked for (`desiredAt`, at most 400 days ahead), and a trial ends at once. Received now, applied by itself; read what became of it in `ContractRequests`. In person, with billing:manage.",
  },
) {}
