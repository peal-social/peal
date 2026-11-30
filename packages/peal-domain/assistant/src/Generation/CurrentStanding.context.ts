import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";

/**
 * What billing says of the workspace's customer when a generation is asked
 * for: whether the server bills at all, and whether the customer has a
 * payment method (an active or past due subscription; a trial needs none).
 * Nothing of a generation is metered, but a slideshow on a server that
 * bills needs a payment method.
 */
export const Standing = Schema.Struct({ billed: Schema.Boolean, paymentMethod: Schema.Boolean });
export type Standing = typeof Standing.Type;

export class CurrentStanding extends Domain.RequestContext<CurrentStanding>()(
  "Peal/Assistant/CurrentStanding",
  Standing,
) {}
