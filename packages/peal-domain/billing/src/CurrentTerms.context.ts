import * as Domain from "@alchemy.run/domain";
import { Terms } from "./RateCard.ts";

/**
 * Whether this server bills, and the rate card in force, for the command or
 * query being handled. `Pricing` provides it; `decide` and query handlers
 * read it, so the figures stay data the server gives, never constants of
 * the model.
 */
export class CurrentTerms extends Domain.RequestContext<CurrentTerms>()(
  "Peal/Billing/CurrentTerms",
  Terms,
) {}
