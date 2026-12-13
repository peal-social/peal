import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import { memberWith } from "peal-domain-shared/Permission";
import { updatePosts } from "../Permissions.ts";
import { isFreeFor, Name, NameInUse, NameTaken } from "../Saved/Name.aggregate.ts";
import { nameKeyOf } from "../Saved/Name.id.ts";
import {
  DefaultQueueChosen,
  hasRoom,
  LimitReached,
  limits,
  Saved,
  Shelved,
} from "../Saved/Saved.aggregate.ts";
import { CreateQueue, QueueCreated, QueueExists } from "./CreateQueue.command.ts";
import { nameOfQueue, Queue } from "./Queue.aggregate.ts";

/**
 * Save a queue as one decision across the queue, its name and the
 * workspace's saved things: a name no other queue of the workspace has,
 * whatever its case, and room under the limit. The workspace's first queue
 * is its default.
 */
export class CreatingQueue extends Domain.Decision(CreateQueue, {
  reads: { queue: Queue, name: Name, saved: Saved },
  keyOf: (cmd) => ({
    queue: cmd.queueId,
    name: nameKeyOf(cmd.workspaceId, "queue", cmd.name),
    saved: cmd.workspaceId,
  }),
  decide: Effect.fn(function* ({ queue, name, saved }, cmd) {
    yield* memberWith(updatePosts, cmd.workspaceId);
    if (queue.state._tag !== "Absent") return yield* QueueExists.make({ queueId: cmd.queueId });
    if (!isFreeFor(name.state, cmd.queueId)) return yield* NameInUse.make({ name: cmd.name });
    if (!hasRoom(saved.state, "queue", cmd.queueId))
      return yield* LimitReached.make({ kind: "queue", maximum: limits.queue });

    const isDefault = cmd.isDefault || saved.state.defaultQueue === null;
    return [
      queue.record(
        QueueCreated.make({
          workspaceId: cmd.workspaceId,
          name: cmd.name,
          week: cmd.week,
          timeZone: cmd.timeZone,
          socialAccountIds: cmd.socialAccountIds,
        }),
      ),
      name.record(NameTaken.make({ itemId: cmd.queueId })),
      saved.record(Shelved.make({ kind: "queue", itemId: cmd.queueId })),
      ...(isDefault ? [saved.record(DefaultQueueChosen.make({ queueId: cmd.queueId }))] : []),
    ];
  }),
  reply: ({ queue }) => ({ name: nameOfQueue(queue) }),
}) {}
