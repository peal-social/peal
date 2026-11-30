import * as Domain from "@alchemy.run/domain";
import { Delivery } from "./Delivery.aggregate.ts";

/** Removes a delivery past its retention, or of an erased workspace, and its rows in the log. */
export class DropDelivery extends Domain.Rewrite(
  "DropDelivery",
  { of: Delivery, delete: true },
  { description: "Removes a delivery whose retention ended, or whose workspace was erased." },
) {}
