import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { Announcements } from "peal-domain-billing/Announcements";
import { Billing, BillingHandlers } from "peal-domain-billing/Billing.model";
import type { Pricing } from "peal-domain-billing/Pricing.middleware";
import { BillingVault } from "./BillingVault.ts";
import { contractsInMemory } from "./ContractPorts.ts";

/** The billing model with its policies, views and query. */
export const billingModel = Billing.layer(BillingHandlers);

/**
 * The billing model hosted: its member Api's middleware (`member`: the
 * session and the audit), the `Pricing` middleware (`PricingLive`: the
 * rate card as the settings say), over the platform, the stores and the
 * outside systems in `shared`, which must hold `Payments` (`PaymentsLive`
 * on a server, the provider's SDK with a key, memory without). What it
 * tells the workspaces of a month's thresholds goes to `announcements`
 * (nowhere by default; `hostPeal` hands it the notifications). The
 * contract functions reach `contracts` (in memory by default).
 */
export const hostBilling = <M, EM, RM, S, ES, RS, EP>(
  member: Layer.Layer<M, EM, RM>,
  shared: Layer.Layer<S, ES, RS>,
  pricing: Layer.Layer<Pricing, EP>,
  announcements: Layer.Layer<Announcements> = Layer.succeed(
    Announcements,
    Announcements.of({ announce: () => Effect.void }),
  ),
  contracts: Layer.Layer<Layer.Success<typeof contractsInMemory>> = contractsInMemory,
) =>
  Layer.mergeAll(member, pricing).pipe(
    Layer.provideMerge(billingModel),
    Layer.provide(announcements),
    Layer.provide(contracts),
    // Its own Vault: what a form's sender writes is sealed per request.
    Layer.provide(BillingVault),
    Layer.provide(shared),
  );
