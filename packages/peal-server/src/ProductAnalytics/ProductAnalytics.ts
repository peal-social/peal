import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import type { ProductAnalyticsErasureFailed } from "./ProductAnalyticsErasureFailed.ts";
import type { GroupIdentifyEvent, ProductEvent } from "./ProductEvent.ts";

/** What became of an erasure's persons at the provider. */
export type ErasureOutcome =
  /** Product analytics is off: there is nothing of them anywhere. */
  | "none"
  /** The provider took the deletion. */
  | "deleted"
  /** No key to delete with: their ids are logged for the operator. */
  | "manual";

/**
 * Product analytics: what the server calls when something worth counting
 * happens. `capture` takes an event of unknown shape and checks it against
 * `ProductEvent` (ids, enums, counts and flags only); `identifyGroup` takes
 * a non-PII `GroupIdentifyEvent` for `workspace` or `billing_account` group
 * profiles. An event that does not pass is counted and left out, logged by
 * its name alone. Neither ever fails, dies, or waits on the network: events
 * are queued and sent in batches. Nothing is sent about an excluded user or
 * workspace, nor about one forgotten in this process.
 *
 * `forget` is an erasure's: nothing more is sent about these distinct ids,
 * what waits of them is dropped, and they are deleted at the provider with
 * their events and recordings (`ErasureOutcome`).
 */
export class ProductAnalytics extends Context.Service<
  ProductAnalytics,
  {
    readonly enabled: boolean;
    readonly capture: (event: ProductEvent) => Effect.Effect<void>;
    readonly identifyGroup: (event: GroupIdentifyEvent) => Effect.Effect<void>;
    readonly forget: (
      distinctIds: ReadonlyArray<string>,
    ) => Effect.Effect<ErasureOutcome, ProductAnalyticsErasureFailed>;
  }
>()("Peal/ProductAnalytics") {
  /** Off: nothing is sent nor kept. */
  static readonly none = Layer.succeed(
    ProductAnalytics,
    ProductAnalytics.of({
      enabled: false,
      capture: () => Effect.void,
      identifyGroup: () => Effect.void,
      forget: () => Effect.succeed("none"),
    }),
  );
}
