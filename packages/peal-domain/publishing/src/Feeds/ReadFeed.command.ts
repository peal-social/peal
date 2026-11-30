import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { FeedId } from "./Feed.id.ts";

/**
 * A read of the feed is due, the `read`-th: the `Fetching` policy reads the
 * address and records what it gave under that number. Nothing else reads
 * the feed until it is recorded.
 */
export class ReadDue extends Domain.Event("ReadDue", { read: Schema.Int }) {}

/**
 * The feed's time to be read came: its deadline, armed by `FeedTiming` at
 * the time the feed keeps, or sent at once when a member adds, moves or
 * resumes it. Never refused: a feed paused, stopped, removed, read since
 * or already being read records nothing.
 */
export class ReadFeed extends Domain.Command(
  "ReadFeed",
  { input: { feedId: FeedId }, events: [ReadDue] },
  { description: "A feed's time to be read came: a read starts, unless it is not due." },
) {}
