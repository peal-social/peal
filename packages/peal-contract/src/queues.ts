import { Schema } from "effect";
import {
  HttpApiEndpoint,
  HttpApiGroup,
  HttpApiSchema,
  OpenApi,
} from "effect/http-api";

import { Authentication } from "./authentication.ts";
import { ChannelSetNotFound } from "./channel-set-not-found.ts";
import { docsLink } from "./docs-link.ts";
import { Forbidden } from "./forbidden.ts";
import { InstantSchema } from "./instant.ts";
import { InvalidTimeZone } from "./invalid-time-zone.ts";
import { QueueHasNoRoom, QueueNoRoomSchema } from "./queue-has-no-room.ts";
import { QueueNameTaken } from "./queue-name-taken.ts";
import { QueueNotFound } from "./queue-not-found.ts";
import { TooManyQueues } from "./too-many-queues.ts";
import { UnknownChannels } from "./unknown-channels.ts";
import { WorkspaceAccess } from "./workspace-access.ts";
import { workspaceHeaders } from "./workspace-header.ts";

/** The longest name a queue has. */
export const maxQueueNameLength = 60;

/** The most slots one queue's week holds. */
export const maxSlotsPerQueue = 100;

/** The most channels one queue is for. */
export const maxChannelsPerQueue = 50;

/** The most queues a workspace keeps, whatever its plan. */
export const maxQueuesPerWorkspace = 20;

/** How far ahead a post added to a queue looks for a free slot, in days. */
export const queueHorizonDays = 366;

/** The most slots a preview lists. */
export const maxQueuePreview = 50;

/** The slots a preview lists unless `count` says otherwise. */
export const defaultQueuePreview = 10;

/** The days of the week, as a slot names them. */
export const weekdays = [
  "monday",
  "tuesday",
  "wednesday",
  "thursday",
  "friday",
  "saturday",
  "sunday",
] as const;

export const WeekdaySchema = Schema.Literals(weekdays).annotate({
  description: "A day of the week.",
  identifier: "Weekday",
});

export type Weekday = typeof WeekdaySchema.Type;

export const SlotTimeSchema = Schema.String.check(
  Schema.isPattern(/^(?:[01]\d|2[0-3]):[0-5]\d$/u, {
    expected: "a time of day as HH:mm, such as 09:30",
  })
).annotate({
  description:
    "A time of day to the minute, on a 24-hour clock, as `HH:mm`: `09:30`.",
  identifier: "SlotTime",
});

export const QueueSlotSchema = Schema.Struct({
  day: WeekdaySchema.annotateKey({ description: "The slot's day." }),
  time: SlotTimeSchema.annotateKey({
    description:
      "The slot's time of day, on the clock of the queue's time zone. A time daylight saving skips moves to the moment the clocks jump, and a time it repeats happens once.",
  }),
}).annotate({
  description: "A time of the queue's week: a weekday and a wall-clock time.",
  identifier: "QueueSlot",
});

export type QueueSlot = typeof QueueSlotSchema.Type;

const QueueNameSchema = Schema.String.check(
  Schema.isBetweenLength(1, maxQueueNameLength),
  Schema.makeFilter((name: string) => name === name.trim(), {
    expected: "a name without spaces around it",
  }),
  Schema.makeFilter(
    (name: string) => !/[\p{Cc}\u202A-\u202E\u2066-\u2069]/u.test(name),
    {
      expected:
        "a name on one line, without control characters or marks that override its direction",
    }
  )
);

const UuidSchema = Schema.String.annotate({ format: "uuid" });

export const QueueSchema = Schema.Struct({
  channelIds: Schema.Array(UuidSchema).annotateKey({
    description:
      "The ids of the channels a post added to it goes to when it names none, as saved.",
  }),
  channelSetId: Schema.NullOr(UuidSchema).annotateKey({
    description:
      "The id of the channel set such a post goes to as well. Null when none.",
  }),
  createdAt: InstantSchema.annotateKey({
    description: "When the queue was created, in UTC (ISO 8601).",
  }),
  id: UuidSchema.annotateKey({ description: "The queue's id." }),
  isDefault: Schema.Boolean.annotateKey({
    description:
      "Whether it is the workspace's default queue, which a post added to no queue in particular takes.",
  }),
  name: Schema.String.annotateKey({
    description:
      "The queue's name. No other queue of the workspace has it, whatever its case.",
  }),
  slots: Schema.Array(QueueSlotSchema).annotateKey({
    description: "Its week, by day and time.",
  }),
  timeZone: Schema.String.annotateKey({
    description:
      "The IANA time zone its slots are wall-clock times of, such as `Europe/Paris`.",
  }),
  unavailableChannelIds: Schema.Array(UuidSchema).annotateKey({
    description:
      "Those of `channelIds` disconnected since: a post that takes the queue's channels skips them, and says so in its `warnings`.",
  }),
}).annotate({
  description:
    "A weekly timetable of slots in a time zone, for some channels and one channel set at most. A post added to it takes its next free slot.",
  identifier: "Queue",
});

export type Queue = typeof QueueSchema.Type;

const slotKeyOf = ({ day, time }: QueueSlot) => `${day}@${time}`;

export const QueueDetailsSchema = Schema.Struct({
  channelIds: Schema.optionalKey(
    Schema.Array(UuidSchema).check(
      Schema.isMaxLength(maxChannelsPerQueue),
      Schema.makeFilter(
        (channelIds: readonly string[]) =>
          new Set(channelIds).size === channelIds.length,
        { expected: "each channel once" }
      )
    )
  ).annotateKey({
    description: `The ids of the channels a post added to it goes to when it names none, ${String(maxChannelsPerQueue)} at most, each once, connected now. Left out, none: a post added to it then names its channels.`,
  }),
  channelSetId: Schema.optionalKey(UuidSchema).annotateKey({
    description:
      "The id of a channel set such a post goes to as well, as `channels.sets.list` answers it. Left out, none.",
  }),
  isDefault: Schema.optionalKey(Schema.Boolean).annotateKey({
    description:
      "True to make it the workspace's default queue, instead of the one that was. Left out, false; the first queue of a workspace is its default.",
  }),
  name: QueueNameSchema.annotateKey({
    description: `The queue's name: ${String(maxQueueNameLength)} characters at most, on one line, with no spaces at either end. No other queue of the workspace may have it, whatever its case.`,
  }),
  slots: Schema.Array(QueueSlotSchema)
    .check(
      Schema.isMaxLength(maxSlotsPerQueue),
      Schema.makeFilter(
        (slots: readonly QueueSlot[]) =>
          new Set(slots.map(slotKeyOf)).size === slots.length,
        { expected: "each day and time once" }
      )
    )
    .annotateKey({
      description: `Its week: ${String(maxSlotsPerQueue)} slots at most, each day and time once.`,
    }),
  timeZone: Schema.String.annotateKey({
    description:
      "The IANA time zone of its slots, such as `Europe/Paris`, kept as written. An offset such as `+01:00` is refused.",
  }),
}).annotate({
  description:
    "A queue's name, time zone, slots and channels, as a member writes them.",
  identifier: "QueueDetails",
});

export type QueueDetails = typeof QueueDetailsSchema.Type;

export const PreviewSlotSchema = Schema.Struct({
  at: InstantSchema.annotateKey({
    description: "When the slot comes, in UTC (ISO 8601).",
  }),
  postId: Schema.NullOr(UuidSchema).annotateKey({
    description:
      "The id of the post that holds the slot. Null while it is free.",
  }),
}).annotate({
  description:
    "A coming slot of a queue, and the post that holds it, if one does.",
  identifier: "PreviewSlot",
});

export type PreviewSlot = typeof PreviewSlotSchema.Type;

export const QueuePreviewSchema = Schema.Struct({
  nextFree: Schema.NullOr(InstantSchema).annotateKey({
    description:
      "The slot a post added now would take, in UTC (ISO 8601), which may come after `slots`. Null when there is none, and `noRoom` says why.",
  }),
  noRoom: Schema.NullOr(QueueNoRoomSchema).annotateKey({
    description:
      "Why no slot is free: the queue has no slot (`noSlots`), or every slot of the coming year is taken (`full`). Null when one is.",
  }),
  slots: Schema.Array(PreviewSlotSchema).annotateKey({
    description: "The queue's next slots after now, in order.",
  }),
}).annotate({
  description:
    "A queue's coming slots, and the slot a post added now would take. It is advice: the slot is decided when a post is added.",
  identifier: "QueuePreview",
});

export type QueuePreview = typeof QueuePreviewSchema.Type;

export const ReshuffleStopSchema = Schema.Literals([
  "planLimit",
  "full",
  "changed",
]).annotate({
  description:
    "Why a reshuffle stopped before every waiting post was on its slot. `planLimit`: a month the plan has no room in. `full`: no slot left within the coming year. `changed`: while it ran, the queue's timetable was saved, the queue deleted, or a post added to it on a slot it had not reached yet.",
  identifier: "ReshuffleStop",
});

export type ReshuffleStop = typeof ReshuffleStopSchema.Type;

export const QueueReshuffleSchema = Schema.Struct({
  moved: Schema.Int.annotateKey({
    description: "How many posts it moved onto their slots.",
  }),
  remaining: Schema.Int.annotateKey({
    description: "How many posts it had not placed when it stopped.",
  }),
  stoppedBy: Schema.NullOr(ReshuffleStopSchema).annotateKey({
    description:
      "Why it stopped before placing every post. Null when it went through.",
  }),
  unchanged: Schema.Int.annotateKey({
    description:
      "How many posts it left where they were: already on their slots, not the caller's to move, or changed by someone else while it ran.",
  }),
}).annotate({
  description: "What a reshuffle of a queue did.",
  identifier: "QueueReshuffle",
});

export type QueueReshuffle = typeof QueueReshuffleSchema.Type;

const queue = {
  queueId: UuidSchema.annotate({
    description: "The queue's id, as `automations.queues.list` answers it.",
  }),
};

const details = `A slot is a weekday and a time of day (\`HH:mm\`) in the queue's IANA time zone, each pair once, ${maxSlotsPerQueue} at most: a time daylight saving skips moves to the moment the clocks jump, and a time it repeats happens once. A queue may be for some of the workspace's channels (\`channelIds\`, connected ones, ${maxChannelsPerQueue} at most) and one channel set (\`channelSetId\`), which a post added to it goes to when it names none. Its name is one no other queue of the workspace has, whatever its case. \`isDefault\` makes it the workspace's default queue, the one a post added to no queue in particular takes, instead of the one that was.`;

/**
 * A workspace's queues: weekly timetables a post is added to instead of
 * being given a time.
 */
export class QueuesApi extends HttpApiGroup.make("automations.queues")
  .add(
    HttpApiEndpoint.get("list", "/", {
      error: Forbidden,
      headers: workspaceHeaders,

      success: Schema.Array(QueueSchema),
    }).annotateMerge(
      OpenApi.annotations({
        description:
          "Lists the workspace's queues, the default first, then by name, each with its slots, its channels and those of them disconnected since (`unavailableChannelIds`). Needs post:read and channel:read.",
        externalDocs: docsLink(
          "/developers/posting/queues",
          "Queues, repeats and feeds"
        ),
        summary: "List queues",
      })
    ),
    HttpApiEndpoint.post("create", "/", {
      error: [
        Forbidden,
        QueueNameTaken,
        TooManyQueues,
        UnknownChannels,
        ChannelSetNotFound,
        InvalidTimeZone,
      ],
      headers: workspaceHeaders,

      payload: QueueDetailsSchema,
      success: QueueSchema.pipe(HttpApiSchema.status(201)),
    }).annotateMerge(
      OpenApi.annotations({
        description: `Saves a queue. ${details} The first queue of a workspace is its default. A workspace keeps ${maxQueuesPerWorkspace} queues at most. Needs post:update and channel:read.`,
        externalDocs: docsLink(
          "/developers/posting/queues",
          "Queues, repeats and feeds"
        ),
        summary: "Create a queue",
      })
    ),
    HttpApiEndpoint.get("get", "/:queueId", {
      error: [Forbidden, QueueNotFound],
      headers: workspaceHeaders,
      params: queue,
      success: QueueSchema,
    }).annotateMerge(
      OpenApi.annotations({
        description:
          "Answers with a queue of the workspace. Needs post:read and channel:read.",
        externalDocs: docsLink(
          "/developers/posting/queues",
          "Queues, repeats and feeds"
        ),
        summary: "Get a queue",
      })
    ),
    HttpApiEndpoint.put("update", "/:queueId", {
      error: [
        Forbidden,
        QueueNotFound,
        QueueNameTaken,
        UnknownChannels,
        ChannelSetNotFound,
        InvalidTimeZone,
      ],
      headers: workspaceHeaders,
      params: queue,
      payload: QueueDetailsSchema,
      success: QueueSchema,
    }).annotateMerge(
      OpenApi.annotations({
        description: `Replaces a queue's name, zone, slots and channels: every channel must be connected now, so this is also how a disconnected one is taken out. ${details} Posts the queue placed keep their times: a slot that changed frees nothing and moves nothing. Saving the default with \`isDefault\` false, or without \`isDefault\`, leaves the workspace without one, and a post then sent to the default queue is refused (QueueNotFound): send \`isDefault\` true to keep it the default. Needs post:update and channel:read.`,
        externalDocs: docsLink(
          "/developers/posting/queues",
          "Queues, repeats and feeds"
        ),
        summary: "Update a queue",
      })
    ),
    HttpApiEndpoint.delete("delete", "/:queueId", {
      error: [Forbidden, QueueNotFound],
      headers: workspaceHeaders,
      params: queue,
      success: HttpApiSchema.NoContent,
    }).annotateMerge(
      OpenApi.annotations({
        description:
          "Deletes a queue. The posts it placed stay scheduled at their times, and no longer name it (`queueId` null). Deleting the default leaves the workspace without one until another is made default. Needs post:update.",
        externalDocs: docsLink(
          "/developers/posting/queues",
          "Queues, repeats and feeds"
        ),
        summary: "Delete a queue",
      })
    ),
    HttpApiEndpoint.get("slots", "/:queueId/slots", {
      error: [Forbidden, QueueNotFound],
      headers: workspaceHeaders,
      params: queue,
      query: {
        count: Schema.optionalKey(
          Schema.Int.check(
            Schema.isBetween({ maximum: maxQueuePreview, minimum: 1 })
          ).annotate({
            description: `How many slots to list, from 1 to ${String(maxQueuePreview)}. ${String(defaultQueuePreview)} when left out.`,
          })
        ),
      },
      success: QueuePreviewSchema,
    }).annotateMerge(
      OpenApi.annotations({
        description: `Lists the queue's next \`count\` slots after now (${defaultQueuePreview} unless given, ${maxQueuePreview} at most), each with the post that holds it, or null, and \`nextFree\`, the slot a post added now would take, which may come after them; null with \`noRoom\` when there is none: the queue has no slot (\`noSlots\`), or every slot of the next ${queueHorizonDays} days is taken (\`full\`). A slot is taken while a post the queue placed is scheduled, awaiting approval or publishing at exactly that instant. The preview holds nothing: the slot is decided when the post is added. Needs post:read.`,
        externalDocs: docsLink(
          "/developers/posting/queues",
          "Queues, repeats and feeds"
        ),
        summary: "Preview a queue's slots",
      })
    ),
    HttpApiEndpoint.post("reshuffle", "/:queueId/reshuffle", {
      error: [Forbidden, QueueNotFound, QueueHasNoRoom],
      headers: workspaceHeaders,
      params: queue,
      success: QueueReshuffleSchema,
    }).annotateMerge(
      OpenApi.annotations({
        description: `Moves the posts that wait in the queue (scheduled or awaiting approval, after now) onto its slots as they are now, after its timetable changed: in the order of their times, the first onto the first free slot, and so on, those moved by hand included; a slot a publishing post holds is skipped. Each move is what moving a post by hand does (a new time, the month's room in the plan, and \`post.scheduled\` told for a scheduled post), but for approvals: a scheduled post goes through the approval policy as the caller's, and a post that waits for an approval keeps waiting, at its new time, whoever calls, under the request it had (\`post.approval_requested\` is told with the new time, and nobody is asked again to decide); moving it by hand is how a caller whose posts need no approval schedules it. A post already on its slot is left as it is. Answers how many posts moved, how many were left where they were (on their slots already, scheduled ones when the caller may only ask for posts to go out, or those moved, sent back or cancelled by someone else meanwhile), and how many remain unplaced: it stops, keeping what it moved, at a month the plan has no room in (\`stoppedBy\` \`planLimit\`), when no slot is left within ${queueHorizonDays} days (\`full\`), or when the queue was saved meanwhile (\`changed\`); call it again to go on. Called twice, the second call moves nothing. QueueHasNoRoom (\`noSlots\`) for a queue without slots. Needs post:schedule, or post:create where posts wait for an approval.`,
        externalDocs: docsLink(
          "/developers/posting/queues",
          "Queues, repeats and feeds"
        ),
        summary: "Reshuffle a queue",
      })
    )
  )
  .middleware(WorkspaceAccess)
  .middleware(Authentication)
  .prefix("/api/v1/automations/queues") {}
