import * as Domain from "@alchemy.run/domain";
import { PostTargetId } from "peal-domain-shared/PostTarget.id";

/** A post no longer refreshed for a day: its history is compacted (`Settling`). */
export class PostSettled extends Domain.Event("PostSettled", {}) {}

/**
 * The deadline, a day after a post stopped being refreshed, after which
 * its history is compacted: by then every model reading its events has
 * read them. Scheduled by `PostDeadlines` under `settle:<targetId>`.
 * Records nothing for a post refreshed again (moved back with its social account)
 * or gone.
 */
export class SettlePost extends Domain.Command(
  "SettlePost",
  {
    input: { targetId: PostTargetId },
    events: [PostSettled],
  },
  { description: "A post no longer refreshed is settled." },
) {}
