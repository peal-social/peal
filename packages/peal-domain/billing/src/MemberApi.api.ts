import * as Domain from "@alchemy.run/domain";
import { Billing } from "./Billing.model.ts";

/** What the members of a paying workspace reach: where its customer stands, its usage by month, its spend caps. */
export class MemberApi extends Domain.Api(
  "billing",
  { model: Billing, commands: ["SetSpendCap", "PlaceOrder", "OpenPortal"], views: ["Standing", "Usage"], streams: [], queries: [] },
  {
    description:
      "A paying workspace's billing: its plan and standing, its usage of each month meter by meter, and the spend caps of the writing assistant and of X.",
  },
) {}
