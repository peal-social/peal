import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { Month } from "../Schedule/Schedule.ts";

/**
 * Billing's answer to a claim on a workspace's posts of one month: one unit
 * of the month's allowance, granted, or refused because the month is full
 * or the workspace is over its plan (more social accounts or members than it pays
 * for). A claim is keyed by the post and the month (`claimIdOf`), so asking
 * again for a post that holds its month's unit is granted and spends nothing.
 */
export const ClaimAnswer = Schema.Union([
  Schema.TaggedStruct("Granted", { month: Month }),
  Schema.TaggedStruct("Refused", {
    month: Month,
    reason: Schema.Literals(["monthFull", "overPlan"]),
  }),
]);
export type ClaimAnswer = typeof ClaimAnswer.Type;

/**
 * The answer to the claim `MonthlyAllowance` made before the command
 * reached its decision. `decide` reads it as it reads the actor.
 */
export class AllowanceClaim extends Domain.RequestContext<AllowanceClaim>()(
  "Peal/Publishing/AllowanceClaim",
  ClaimAnswer,
) {}
