import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { Audited } from "peal-domain-shared/Audit.middleware";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { Session } from "peal-domain-shared/Session.middleware";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { NameInUse, NameTaken } from "../Saved/Name.aggregate.ts";
import { NameKey } from "../Saved/Name.id.ts";
import { DefaultQueueChosen } from "../Saved/Saved.aggregate.ts";
import { QueueDetails } from "./CreateQueue.command.ts";
import { QueueNotFound } from "./QueueNotFound.rejection.ts";
import { QueueId } from "./Slot.id.ts";

/**
 * A member changed a queue. The posts it placed keep their times and their
 * slots: a new week moves none of them. `freedName` is the name it had,
 * when it has another now, which `Tidying` lets go.
 */
export class QueueChanged extends Domain.Event("QueueChanged", {
  ...QueueDetails,
  freedName: Schema.NullOr(NameKey),
}) {}

/** Replace a queue's name, week, zone and social accounts, and make it the default or not. */
export class ChangeQueue extends Domain.Command(
  "ChangeQueue",
  {
    middleware: [Session, Audited],
    input: {
      queueId: QueueId,
      workspaceId: WorkspaceId,
      isDefault: Schema.Boolean,
      ...QueueDetails,
    },
    events: [QueueChanged, NameTaken, DefaultQueueChosen],
    rejects: [MissingPermission, QueueNotFound, NameInUse],
    reply: { name: Schema.String },
  },
  {
    description:
      "Replaces a queue's name, times, time zone and social accounts. The posts it placed keep their times. `isDefault` makes it the queue a post added to no queue in particular takes, or stops it being one. Needs post:update.",
  },
) {}
