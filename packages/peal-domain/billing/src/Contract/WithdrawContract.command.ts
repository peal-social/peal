import * as Domain from "@alchemy.run/domain";
import { Audited } from "peal-domain-shared/Audit.middleware";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { PersonRequired } from "peal-domain-shared/PersonRequired.rejection";
import { Session } from "peal-domain-shared/Session.middleware";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { BillingOff } from "../Customer/BillingOff.rejection.ts";
import { Pricing } from "../Pricing.middleware.ts";
import { Received } from "./CancelContract.command.ts";
import { ContractRequestId } from "./ContractRequest.id.ts";
import { RequestReceived } from "./RequestReceived.event.ts";

/**
 * Withdraw from the paying workspace's contract, as a consumer within 14
 * days of it (Code de la consommation L221-18 and L221-21): a member with
 * billing:manage, in their own session. Recorded as received now, the
 * moment the 14 days and the refund count from, then applied by itself:
 * the subscription ends at once and what was paid for the part of the
 * period not supplied goes back. Refused, once decided, to a business with
 * a verified VAT number and past the 14 days. The same request sent again
 * records nothing and answers the same.
 */
export class WithdrawContract extends Domain.Command(
  "WithdrawContract",
  {
    middleware: [Session, Audited, Pricing],
    input: { requestId: ContractRequestId, customerId: WorkspaceId },
    events: [RequestReceived],
    rejects: [MissingPermission, PersonRequired, BillingOff],
    reply: Received,
  },
  {
    description:
      "Withdraws from the paying workspace's contract within 14 days of it, as a consumer: it ends at once and the part of the period not supplied is refunded. Received now, applied by itself; read what became of it in `ContractRequests`. In person, with billing:manage.",
  },
) {}
