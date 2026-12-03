import * as Schema from "effect/Schema";

/**
 * A delivery's id: one event to one endpoint, `<eventId>~<endpointId>`, so
 * the policy that creates deliveries creates each once, and resending
 * keeps its id (a resend is another run of the same delivery).
 */
export const DeliveryId = Schema.NonEmptyString.pipe(Schema.brand("DeliveryId"));
export type DeliveryId = typeof DeliveryId.Type;

export const deliveryIdOf = (eventId: string, endpointId: string): DeliveryId =>
  DeliveryId.make(`${eventId}~${endpointId}`);

/** One run of a delivery: the first, or a resend. A saga run is keyed by it. */
export const RunId = Schema.NonEmptyString.pipe(Schema.brand("RunId"));
export type RunId = typeof RunId.Type;

export const runIdOf = (deliveryId: DeliveryId, run: number): RunId =>
  RunId.make(`${deliveryId}#${run}`);
