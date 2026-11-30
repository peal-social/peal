import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { DeliveryId } from "./Delivery.id.ts";

/**
 * A member resent the delivery: run `run` starts after `delayMillis`, with
 * the same event id and body, signed anew.
 */
export class DeliveryResent extends Domain.Event("DeliveryResent", {
  deliveryId: DeliveryId,
  run: Schema.Int,
  delayMillis: Schema.Int,
}) {}
