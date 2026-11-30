import * as Domain from "@alchemy.run/domain";
import { FeedId } from "./Feed.id.ts";
import { StopReason } from "./Entry.ts";

/** The feed stopped: it is read no more until a member resumes it. */
export class FeedStopped extends Domain.Event("FeedStopped", { reason: StopReason }) {}

/**
 * Stop a feed whose starter is gone or whose queue was removed, as the
 * `Making` policy found when it made a post. One stopped already stays as
 * it stopped.
 */
export class StopFeed extends Domain.Command(
  "StopFeed",
  { input: { feedId: FeedId, reason: StopReason }, events: [FeedStopped] },
  { description: "Stops a feed whose starter is gone or whose queue was removed." },
) {}
