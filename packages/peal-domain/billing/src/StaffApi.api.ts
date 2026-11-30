import * as Domain from "@alchemy.run/domain";
import { Billing } from "./Billing.model.ts";

/** What the server's staff reach: taking a customer's free tier away after abuse, giving it back, and settling money owed back that the payment provider did not give. */
export class StaffApi extends Domain.Api(
  "billing-staff",
  { model: Billing, commands: ["RequirePaymentMethod", "RestoreFreeTier", "SettleCreditProblem"], views: [], streams: [], queries: [] },
  { description: "Billing as the server's staff handle abuse of the free tier." },
) {}
