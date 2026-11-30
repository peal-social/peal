import * as Domain from "@alchemy.run/domain";
import { Billing } from "./Billing.model.ts";

/** What the server's staff reach: taking a customer's free tier away after abuse, and giving it back. */
export class StaffApi extends Domain.Api(
  "billing-staff",
  { model: Billing, commands: ["RequirePaymentMethod", "RestoreFreeTier"], views: [], streams: [], queries: [] },
  { description: "Billing as the server's staff handle abuse of the free tier." },
) {}
