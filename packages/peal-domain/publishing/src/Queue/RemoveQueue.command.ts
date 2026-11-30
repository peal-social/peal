import * as Domain from "@alchemy.run/domain";
import { Audited } from "peal-domain-shared/Audit.middleware";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { Session } from "peal-domain-shared/Session.middleware";
import { NameKey } from "../Saved/Name.id.ts";
import { QueueNotFound } from "./QueueNotFound.rejection.ts";
import { QueueId } from "./Slot.id.ts";

/**
 * A member removed a queue. The posts it placed keep their times: they go
 * out as planned, and their slots go with the queue. `Tidying` lets its
 * name go and stops counting it.
 */
export class QueueRemoved extends Domain.Event("QueueRemoved", { freedName: NameKey }) {}

/** Remove a queue. A post can no longer be added to it; those it placed keep their times. */
export class RemoveQueue extends Domain.Command(
  "RemoveQueue",
  {
    middleware: [Session, Audited],
    input: { queueId: QueueId },
    events: [QueueRemoved],
    rejects: [MissingPermission, QueueNotFound],
  },
  {
    description:
      "Removes a queue. The posts it placed keep their times and go out as planned; none can be added to it again. Needs post:update.",
  },
) {}
