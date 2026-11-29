import { Schema } from "effect";

import { errorEnvelope } from "./error-envelope.ts";

export const QueueNoRoomSchema = Schema.Literals(["noSlots", "full"]).annotate({
  description:
    "Why a queue has no slot to give. `noSlots`: it has no slot at all. `full`: every slot of the year to come is taken.",
  identifier: "QueueNoRoom",
});

export type QueueNoRoom = typeof QueueNoRoomSchema.Type;

export class QueueHasNoRoom extends Schema.TaggedError<QueueHasNoRoom>()(
  "QueueHasNoRoom",
  {
    ...errorEnvelope,
    queueId: Schema.String.annotate({ format: "uuid" }).annotateKey({
      description: "The id of the queue with no free slot.",
    }),
    reason: QueueNoRoomSchema.annotateKey({
      description: "Why the queue has no slot to give.",
    }),
  },
  {
    description:
      "The queue `queueId` has no slot for the post: it has no slot at all (`noSlots`), or every slot of the year to come is taken (`full`). Add slots to the queue, or choose a time. Nothing was made or moved.",
    httpApiStatus: 409,
  }
) {}
