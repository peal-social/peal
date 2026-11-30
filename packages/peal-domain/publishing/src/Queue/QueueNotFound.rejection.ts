import * as Domain from "@alchemy.run/domain";
import { QueueId } from "./Slot.id.ts";

/** No queue of the caller's workspace has this id: never saved, removed, or another workspace's. */
export class QueueNotFound extends Domain.Rejection(
  "QueueNotFound",
  { queueId: QueueId },
  { httpApiStatus: 404, description: "No queue of the caller's workspace has this id." },
) {}
