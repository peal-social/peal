import * as Domain from "@alchemy.run/domain";
import { Billing } from "./Billing.model.ts";

/**
 * What the server's staff reach: a customer as they see it, taking its
 * free tier away after abuse and giving it back, with a reason, and the
 * money owed back that the payment provider did not give, open and
 * settled by hand.
 */
export class StaffApi extends Domain.Api(
  "billing-staff",
  {
    model: Billing,
    commands: [
      "RequirePaymentMethod",
      "RestoreFreeTier",
      "GrantLimitOverride",
      "RevokeLimitOverride",
      "SettleCreditProblem",
      "ApplyRequest",
      "CloseRequest",
    ],
    views: ["Oversight", "LimitOverrides", "CreditProblems", "OpenRequests"],
    streams: [],
    queries: ["Senders"],
  },
  {
    description:
      "Billing as the server's staff handle abuse of the free tier, money owed back, and the requests to cancel or withdraw the form could not apply.",
  },
) {}
