import type * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import type * as Redacted from "effect/Redacted";
import {
  type DeliveryIndex,
  MemoryDeliveryIndex,
} from "peal-domain-webhooks/Delivery/DeliveryIndex";
import { DrizzleDeliveryIndex, DrizzleSecretRows, DrizzleSendCounts } from "./DrizzleStores.ts";
import { MemorySecretRows, type SecretRows } from "./SecretRows.ts";
import { MemorySendCounts, type SendCounts } from "./SendCounts.ts";

/**
 * The webhooks model's stores: the delivery log, the sealed secrets and
 * header values, and the counts of manual sends.
 */
export type WebhooksStores = DeliveryIndex | SecretRows | SendCounts;

/** Every webhooks store in memory, fresh each time it is built. */
export const WebhooksMemoryStores: Layer.Layer<WebhooksStores> = Layer.mergeAll(
  MemoryDeliveryIndex,
  MemorySecretRows,
  MemorySendCounts,
);

/**
 * Every webhooks store on Postgres, in the `webhooks` schema. Built after
 * the migrations, as the server's other Drizzle stores are (`DrizzleStores`).
 */
export const WebhooksDrizzleStores = <E, R>(url: Effect.Effect<Redacted.Redacted<string>, E, R>) =>
  Layer.mergeAll(DrizzleDeliveryIndex(url), DrizzleSecretRows(url), DrizzleSendCounts(url));
