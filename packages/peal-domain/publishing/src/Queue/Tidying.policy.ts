import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import { FreeName, Name } from "../Saved/Name.aggregate.ts";
import { Saved, Unshelve } from "../Saved/Saved.aggregate.ts";
import { QueueChanged } from "./ChangeQueue.command.ts";
import { Queue } from "./Queue.aggregate.ts";
import { QueueRemoved } from "./RemoveQueue.command.ts";

/**
 * Whenever a queue is renamed or removed, let its former name go; whenever
 * it is removed, stop counting it. Both are safe to run twice: a name
 * another queue took since stays its, and a queue not counted changes
 * nothing.
 */
export class QueueTidying extends Domain.Policy(
  "QueueTidying",
  { from: Queue, on: [QueueChanged, QueueRemoved] },
  { description: "Lets a renamed or removed queue's name go, and stops counting a removed queue." },
) {}

export const QueueTidyingLive = QueueTidying.toLayer(
  Effect.gen(function* () {
    const names = yield* Name;
    const saved = yield* Saved;
    const queues = yield* Queue;

    return Effect.fn(function* ({ source, event }) {
      if (event.freedName !== null)
        yield* names.send(FreeName.make({ nameKey: event.freedName, itemId: source.id }));
      if (event._tag !== "QueueRemoved") return;
      const queue = yield* queues.get(source);
      if (queue._tag !== "Removed") return;
      yield* saved.send(
        Unshelve.make({ workspaceId: queue.workspaceId, kind: "queue", itemId: source.id }),
      );
    });
  }),
);
