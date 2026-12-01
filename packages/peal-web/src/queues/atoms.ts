import { Effect } from "effect";
import { Atom } from "effect/reactivity";
import { QueueId } from "peal-domain-publishing/Queue/Slot.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";

import { domainRuntime } from "#api/atoms.ts";
import { inWorkspace, PublishingApi } from "#api/domain.ts";
import { postsChanged } from "#publishing/atoms.ts";
import { publishingCommand } from "#settings/publishing-command.ts";
import type { Sent } from "#settings/publishing-command.ts";

import { queueOf } from "./slots.ts";
import type { Queue, QueueDetails } from "./slots.ts";

// A workspace's queues as the publishing model keeps them: their ids on
// the workspace's shelf (`Shelf`, with the default), each read from its
// timetable (`Timetable`, with the times its posts hold), and the commands
// that add, change and remove one. A change reads the queues and the
// shelf again (`tags:` is the shelf's key); a post placed or moved reads
// them again too, as it takes or frees a time.

/** What reads a workspace's queues again once a change lands. */
export const queuesChanged = (workspaceId: string): readonly string[] => [
  `queues:${workspaceId}`,
  `tags:${workspaceId}`,
];

/** The workspace's queues, oldest first: one removed meanwhile is left out. */
export const workspaceQueues = Atom.family((workspaceId: string) => {
  const options = inWorkspace(workspaceId);

  return domainRuntime
    .atom(
      PublishingApi.Client.pipe(
        Effect.flatMap((publishing) =>
          publishing.Shelf.get(WorkspaceId.make(workspaceId), options).pipe(
            Effect.flatMap((shelf) =>
              Effect.forEach(
                shelf?.queue ?? [],
                (id) =>
                  publishing.Timetable.get(QueueId.make(id), options).pipe(
                    Effect.map((state): readonly Queue[] =>
                      state?._tag === "Kept"
                        ? [queueOf(id, state, shelf?.defaultQueue ?? null)]
                        : []
                    ),
                    Effect.catchTag("QueueNotFound", () =>
                      Effect.succeed<readonly Queue[]>([])
                    )
                  ),
                { concurrency: 6 }
              )
            ),
            Effect.map((found) => found.flat())
          )
        )
      )
    )
    .pipe(
      Atom.withReactivity([
        ...queuesChanged(workspaceId),
        ...postsChanged(workspaceId),
      ])
    );
});

const queueCommand = publishingCommand(queuesChanged);

/** Adds a queue under an id of the caller's, so a retry is the same queue. */
export const createQueue = queueCommand(
  (
    publishing,
    input: Sent & QueueDetails & { readonly queueId: string },
    options
  ) =>
    publishing.CreateQueue(
      {
        isDefault: input.isDefault,
        name: input.name,
        queueId: QueueId.make(input.queueId),
        socialAccountIds: input.socialAccountIds,
        timeZone: input.timeZone,
        week: input.week,
        workspaceId: WorkspaceId.make(input.workspaceId),
      },
      options
    )
);

/** Replaces a queue's name, week, zone and channels, and whether it is the default. */
export const updateQueue = queueCommand(
  (
    publishing,
    input: Sent & QueueDetails & { readonly queueId: string },
    options
  ) =>
    publishing.ChangeQueue(
      {
        isDefault: input.isDefault,
        name: input.name,
        queueId: QueueId.make(input.queueId),
        socialAccountIds: input.socialAccountIds,
        timeZone: input.timeZone,
        week: input.week,
        workspaceId: WorkspaceId.make(input.workspaceId),
      },
      options
    )
);

/**
 * Moves a queue's waiting posts onto its times as its week now is
 * (`ReshuffleQueue`): answers how many move. The model moves each post
 * just after, so the posts and the queues are read again.
 */
export const reshuffleQueue = publishingCommand((workspaceId) => [
  ...queuesChanged(workspaceId),
  ...postsChanged(workspaceId),
])((publishing, input: Sent & { readonly queueId: string }, options) =>
  publishing.ReshuffleQueue({ queueId: QueueId.make(input.queueId) }, options)
);

/** Removes a queue: the posts it placed keep their times. */
export const deleteQueue = queueCommand(
  (publishing, input: Sent & { readonly queueId: string }, options) =>
    publishing.RemoveQueue({ queueId: QueueId.make(input.queueId) }, options)
);
