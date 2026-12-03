import * as Domain from "@alchemy.run/domain";
import { DeliveryId } from "./Delivery.id.ts";

/** No delivery of this endpoint has this id: it never was, or left the log. */
export class DeliveryNotFound extends Domain.Rejection(
  "DeliveryNotFound",
  { deliveryId: DeliveryId },
  {
    httpApiStatus: 404,
    description: "No delivery of this endpoint has this id, or it left the log.",
  },
) {}
