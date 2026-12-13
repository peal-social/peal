import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import { memberWith } from "peal-domain-shared/Permission";
import { updatePosts } from "../Permissions.ts";
import { isFreeFor, Name, NameInUse, NameTaken } from "../Saved/Name.aggregate.ts";
import { nameKeyOf } from "../Saved/Name.id.ts";
import { DefaultQueueChosen, Saved } from "../Saved/Saved.aggregate.ts";
import { ChangeQueue, QueueChanged } from "./ChangeQueue.command.ts";
import { keptIn, nameOfQueue, Queue } from "./Queue.aggregate.ts";
import { QueueNotFound } from "./QueueNotFound.rejection.ts";

/**
 * Change a queue as one decision across the queue, its new name and the
 * workspace's saved things: the new name is no other queue's, and the
 * default moves with `isDefault`. The name it had is let go after, by
 * `Tidying`. The posts it placed keep their times.
 */
export class ChangingQueue extends Domain.Decision(ChangeQueue, {
  reads: { queue: Queue, name: Name, saved: Saved },
  keyOf: (cmd) => ({
    queue: cmd.queueId,
    name: nameKeyOf(cmd.workspaceId, "queue", cmd.name),
    saved: cmd.workspaceId,
  }),
  decide: Effect.fn(function* ({ queue, name, saved }, cmd) {
    const kept = keptIn(queue.state, cmd.workspaceId);
    if (kept === undefined) return yield* QueueNotFound.make({ queueId: cmd.queueId });
    yield* memberWith(updatePosts, cmd.workspaceId);
    if (!isFreeFor(name.state, cmd.queueId)) return yield* NameInUse.make({ name: cmd.name });

    const before = nameKeyOf(cmd.workspaceId, "queue", kept.name);
    const after = nameKeyOf(cmd.workspaceId, "queue", cmd.name);
    const wasDefault = saved.state.defaultQueue === cmd.queueId;
    return [
      queue.record(
        QueueChanged.make({
          name: cmd.name,
          week: cmd.week,
          timeZone: cmd.timeZone,
          socialAccountIds: cmd.socialAccountIds,
          freedName: before === after ? null : before,
        }),
      ),
      ...(name.state._tag === "Free" ? [name.record(NameTaken.make({ itemId: cmd.queueId }))] : []),
      ...(cmd.isDefault && !wasDefault
        ? [saved.record(DefaultQueueChosen.make({ queueId: cmd.queueId }))]
        : []),
      ...(!cmd.isDefault && wasDefault
        ? [saved.record(DefaultQueueChosen.make({ queueId: null }))]
        : []),
    ];
  }),
  reply: ({ queue }) => ({ name: nameOfQueue(queue) }),
}) {}
