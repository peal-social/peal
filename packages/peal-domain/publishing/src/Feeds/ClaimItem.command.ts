import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { FeedId } from "./Feed.id.ts";
import { ItemAbandoned, ItemClaimed } from "./Item.aggregate.ts";
import { ItemKey } from "./Item.id.ts";

/**
 * Claim an item of a feed before making its post: `go` when it is new, or
 * claimed less than `claimLifetime` ago (the run that claimed it may have
 * stopped); otherwise nothing is made. `ClaimingItem` decides it with the
 * feed, so a feed gone, removed or stopped claims nothing.
 */
export class ClaimItem extends Domain.Command(
  "ClaimItem",
  {
    input: { feedId: FeedId, itemKey: ItemKey },
    events: [ItemClaimed, ItemAbandoned],
    reply: { go: Schema.Boolean },
  },
  {
    description:
      "Claims a feed's item before its post is made, or answers that it is not to be made.",
  },
) {}
