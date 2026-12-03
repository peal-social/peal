import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { FeedId } from "./Feed.id.ts";
import { Item } from "./Item.aggregate.ts";
import { ItemKey } from "./Item.id.ts";

// An item's key is `<feedId>/<digest>`.
const feedOf = (itemKey: string): FeedId =>
  FeedId.make(itemKey.slice(0, Math.max(0, itemKey.lastIndexOf("/"))));

const added = (keys: ReadonlyArray<ItemKey>, key: string): ReadonlyArray<ItemKey> =>
  keys.includes(ItemKey.make(key)) ? keys : [...keys, ItemKey.make(key)];

/** Every item of each feed that was claimed or recorded, by key: what a workspace's erasure removes with the feed. Internal. */
export class FeedItemKeys extends Domain.View(
  "FeedItemKeys",
  {
    from: [Item],
    key: FeedId,
    keyOf: {
      ItemClaimed: ({ source }) => feedOf(source.id),
      ItemAbandoned: ({ source }) => feedOf(source.id),
      ItemRecorded: ({ source }) => feedOf(source.id),
    },
    state: Schema.Struct({ items: Schema.Array(ItemKey) }),
    initial: { items: [] },
    evolve: {
      ItemClaimed: (s, _e, { source }) => ({ items: added(s.items, source.id) }),
      ItemAbandoned: (s, _e, { source }) => ({ items: added(s.items, source.id) }),
      ItemRecorded: (s, _e, { source }) => ({ items: added(s.items, source.id) }),
    },
  },
  { description: "The items of each feed, by key." },
) {}
