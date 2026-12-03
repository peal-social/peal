import * as Domain from "@alchemy.run/domain";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import { ClaimItem } from "./ClaimItem.command.ts";
import { Feed } from "./Feed.aggregate.ts";
import {
  claimLifetime,
  Item,
  ItemAbandoned,
  ItemClaimed,
  type ItemState,
} from "./Item.aggregate.ts";

const one = (s: ItemState | ReadonlyArray<ItemState>): ItemState | undefined =>
  "_tag" in s ? s : s[0];

/**
 * Claim an item as one decision with its feed: only a feed still followed
 * and not stopped claims, so a read in flight when its feed was removed,
 * stopped or erased makes no post. A new item is claimed; one claimed
 * less than `claimLifetime` ago goes again; an older one is abandoned; one
 * done stays as it is.
 */
export class ClaimingItem extends Domain.Decision(ClaimItem, {
  reads: { feed: Feed, item: Item },
  keyOf: (cmd) => ({ feed: cmd.feedId, item: cmd.itemKey }),
  decide: ({ feed, item }, _, { now }) => {
    const f = feed.state;
    if (f._tag !== "Following" || f.status._tag === "Stopped") return [];
    const s = item.state;
    if (s._tag === "Unseen") return [item.record(ItemClaimed.make())];
    if (s._tag === "Done") return [];
    return Duration.isLessThan(DateTime.distance(s.at, now), claimLifetime)
      ? []
      : [item.record(ItemAbandoned.make())];
  },
  reply: ({ feed, item }, events) => {
    const f = "_tag" in feed ? feed : feed[0];
    const following = f?._tag === "Following" && f.status._tag !== "Stopped";
    return {
      go:
        following &&
        one(item)?._tag === "Claimed" &&
        !events.some((event) => event._tag === "ItemAbandoned"),
    };
  },
}) {}
