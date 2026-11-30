import * as Domain from "@alchemy.run/domain";
import { DeliveryId } from "./Delivery.id.ts";

/** The delivery is past its retention: it leaves the log next. */
export class DeliveryExpired extends Domain.Event("DeliveryExpired", {}) {}

/**
 * The deadline of a delivery, armed `retention` after its creation and
 * again after each resend. Never refused; a delivery whose run is still
 * pending records nothing (a resend re-armed it meanwhile).
 */
export class ExpireDelivery extends Domain.Command(
  "ExpireDelivery",
  { input: { deliveryId: DeliveryId }, events: [DeliveryExpired] },
  { description: "Marks a delivery as past its retention, so it leaves the log." },
) {}
