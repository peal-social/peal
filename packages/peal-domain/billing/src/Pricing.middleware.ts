import * as RpcMiddleware from "effect/rpc/RpcMiddleware";
import type { CurrentTerms } from "./CurrentTerms.context.ts";

/**
 * Provides the {@link CurrentTerms}: `Unmetered` on a server without a
 * payment provider's key, else `Metered` with the rate card. The server
 * implements it from its settings; the caller never chooses the figures.
 * It never refuses.
 */
export class Pricing extends RpcMiddleware.Service<Pricing, { provides: CurrentTerms }>()(
  "Peal/Billing/Pricing",
) {}
