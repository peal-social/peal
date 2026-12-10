import * as Domain from "@alchemy.run/domain";
import { Billing } from "./Billing.model.ts";

/**
 * What the server and the other models reach, in process only: the
 * workspaces model bills each workspace to its customer, the payment
 * provider's webhook adapter reports subscriptions and payments, the
 * models that spend a meter claim usage, give it back and ask whether it
 * has room (`Room`), and an erasure closes a customer (`CloseCustomer`). Its commands
 * carry no session, only `Pricing`, so it must never be served over the
 * network.
 */
export class InternalApi extends Domain.Api(
  "billing-internal",
  {
    model: Billing,
    commands: [
      "AddWorkspace",
      "RecordSubscription",
      "RecordPayment",
      "ClaimUsage",
      "ReturnUsage",
      "ForgiveUsage",
      "ReservePlace",
      "ReleasePlace",
      "TransferPlace",
      "RecordProviderCustomer",
      "RecordCreditProblem",
      "SettleReport",
      "ReceiveRequest",
      "ConfirmRequest",
      "ReleaseSender",
      "CloseCustomer",
    ],
    views: ["Payer", "Pool", "TiedSenders"],
    streams: [],
    queries: ["Limits", "Room", "RequestDetails", "CustomerSubscriptions"],
  },
  { description: "Billing as the server and the other models reach it, in process." },
) {}
