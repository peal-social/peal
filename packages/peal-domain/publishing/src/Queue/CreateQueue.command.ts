import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { Audited } from "peal-domain-shared/Audit.middleware";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { Session } from "peal-domain-shared/Session.middleware";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { NameInUse, NameTaken } from "../Saved/Name.aggregate.ts";
import { nameOf } from "../Saved/Name.id.ts";
import { DefaultQueueChosen, LimitReached, Shelved } from "../Saved/Saved.aggregate.ts";
import { TimeZone } from "../Schedule/TimeZone.ts";
import { isEachOnce, WeeklyTime } from "../Schedule/Week.ts";
import { QueueId } from "./Slot.id.ts";

// The old server's limits (`domain/queue.ts` on main).

/** The longest name a queue has. */
export const maxQueueNameLength = 60;

/** The most times one queue's week holds. */
export const maxTimesPerQueue = 100;

/** The most social accounts one queue is for. */
export const maxSocialAccountsPerQueue = 50;

/** A queue's week: each weekday and time once. */
export const Week = Schema.Array(WeeklyTime).check(
  Schema.isMaxLength(maxTimesPerQueue),
  Schema.makeFilter(isEachOnce, { expected: "each day and time once" }),
);

/** The social accounts a queue is for: possibly none, each once. */
export const QueueSocialAccounts = Schema.Array(SocialAccountId).check(
  Schema.isMaxLength(maxSocialAccountsPerQueue),
  Schema.makeFilter((ids: ReadonlyArray<string>) => new Set(ids).size === ids.length, {
    expected: "each social account once",
  }),
);

/** What a member writes of a queue. */
export const QueueDetails = {
  name: nameOf(maxQueueNameLength),
  week: Week,
  timeZone: TimeZone,
  socialAccountIds: QueueSocialAccounts,
};

/** Another queue already has this id. */
export class QueueExists extends Domain.Rejection(
  "QueueExists",
  { queueId: QueueId },
  { httpApiStatus: 409, description: "A queue already has this id." },
) {}

/** A member saved a queue: a weekly timetable in a zone, for some social accounts. */
export class QueueCreated extends Domain.Event("QueueCreated", {
  workspaceId: WorkspaceId,
  ...QueueDetails,
}) {}

/**
 * Save a queue, under a name no other queue of the workspace has. The
 * workspace's first queue is its default; `isDefault` takes the default
 * from another.
 */
export class CreateQueue extends Domain.Command(
  "CreateQueue",
  {
    middleware: [Session, Audited],
    input: {
      queueId: QueueId,
      workspaceId: WorkspaceId,
      isDefault: Schema.Boolean,
      ...QueueDetails,
    },
    events: [QueueCreated, NameTaken, Shelved, DefaultQueueChosen],
    rejects: [MissingPermission, NameInUse, LimitReached, QueueExists],
    reply: { name: Schema.String },
  },
  {
    description:
      "Saves a queue: the times of the week its posts go out at, in a time zone, for some social accounts. A post added to it takes its next free time. Its name is the workspace's only queue of that name, whatever its case; a workspace keeps 20 queues. Needs post:update.",
  },
) {}
