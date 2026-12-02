import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { PostTargetId } from "peal-domain-shared/PostTarget.id";

/** A post no longer refreshed has settled: it is dropped, its metrics staying in the store (`Settling`). */
export class PostSettled extends Domain.Event("PostSettled", {}) {}

/**
 * The deadline after which a post no longer refreshed is dropped: a day,
 * by when every reader of its events has read them, or a week and a day
 * for a post whose social account left, a month and a day for one removed
 * from its platform, tracked or not (`settleAfterOf`). Scheduled by
 * `PostDeadlines` under `settle:<targetId>:<seq>`, one per untracking,
 * `since` naming the event that untracked it. Records nothing for a post
 * refreshed again (moved back with its social account), gone, or
 * untracked again since (removed later: its own deadline settles it).
 */
export class SettlePost extends Domain.Command(
  "SettlePost",
  {
    input: { targetId: PostTargetId, since: Schema.optionalKey(Schema.Int) },
    events: [PostSettled],
  },
  { description: "A post no longer refreshed is settled." },
) {}
