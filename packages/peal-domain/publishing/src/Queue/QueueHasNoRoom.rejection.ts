import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { QueueId } from "./Slot.id.ts";

/**
 * The queue has no time to give: it has none in its week (`noSlots`), or
 * every one within a year from now is held (`full`).
 */
export class QueueHasNoRoom extends Domain.Rejection(
  "QueueHasNoRoom",
  { queueId: QueueId, reason: Schema.Literals(["noSlots", "full"]) },
  {
    httpApiStatus: 409,
    description: "The queue has no free time within a year: it has no times, or every one is held.",
  },
) {}
