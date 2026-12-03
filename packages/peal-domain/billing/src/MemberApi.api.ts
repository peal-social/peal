import * as Domain from "@alchemy.run/domain";
import { Billing } from "./Billing.model.ts";

/** What the members of a paying workspace reach: where its customer stands, its usage by month, its spend caps. */
export class MemberApi extends Domain.Api(
  "billing",
  {
    model: Billing,
    commands: ["SetSpendCap", "PlaceOrder", "OpenPortal", "CancelContract", "WithdrawContract"],
    views: ["Standing", "Usage", "Billed", "AccountDays", "ContractRequests"],
    streams: [],
    queries: ["Prices"],
  },
  {
    description:
      "A paying workspace's billing: its plan and standing, its usage of each month meter by meter, and the spend caps of the writing assistant and of X; which customer pays for a workspace, its social accounts by day over a month, whether this server bills and at which rates, and cancelling its contract or withdrawing from it, with what became of each request.",
  },
) {}
