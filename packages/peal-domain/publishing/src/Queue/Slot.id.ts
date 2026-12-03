import * as DateTime from "effect/DateTime";
import * as Schema from "effect/Schema";

/** A workspace's queue: a weekly timetable of times its posts go out at, one post a time. */
export const QueueId = Schema.String.pipe(Schema.brand("QueueId"));
export type QueueId = typeof QueueId.Type;

/** One time of a queue, `<queueId>@<ISO instant>`: at most one post holds it. */
export const SlotId = Schema.String.pipe(Schema.brand("SlotId"));
export type SlotId = typeof SlotId.Type;

export const slotIdOf = (queueId: QueueId, at: DateTime.Utc): SlotId =>
  SlotId.make(`${queueId}@${DateTime.formatIso(at)}`);

/** The queue a slot is one of. */
export const queueOfSlot = (slotId: SlotId): QueueId =>
  QueueId.make(slotId.slice(0, slotId.lastIndexOf("@")));

/** The instant a slot is. */
export const instantOfSlot = (slotId: SlotId): DateTime.Utc =>
  DateTime.makeUnsafe(slotId.slice(slotId.lastIndexOf("@") + 1));
