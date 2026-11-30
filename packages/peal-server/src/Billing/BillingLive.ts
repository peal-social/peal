import { Billing, BillingHandlers } from "peal-domain-billing/Billing.model";
import type { Pricing } from "peal-domain-billing/Pricing.middleware";
import * as Layer from "effect/Layer";

/** The billing model with its policies, views and query. */
export const billingModel = Billing.layer(BillingHandlers);

/**
 * The billing model hosted: its member Api's middleware (`member`: the
 * session and the audit), the `Pricing` middleware (`PricingLive`: the
 * rate card as the settings say), over the platform, the stores and the
 * outside systems in `shared`, which must hold `Payments` (`PaymentsLive`
 * on a server, the provider's SDK with a key, memory without).
 */
export const hostBilling = <M, EM, RM, S, ES, RS, EP>(
  member: Layer.Layer<M, EM, RM>,
  shared: Layer.Layer<S, ES, RS>,
  pricing: Layer.Layer<Pricing, EP>,
) => Layer.mergeAll(member, pricing).pipe(Layer.provideMerge(billingModel), Layer.provide(shared));
