import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { memberWith } from "peal-domain-shared/Permission";
import { PostId } from "peal-domain-shared/Post.id";
import { Session } from "peal-domain-shared/Session.middleware";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { readPosts } from "../Permissions.ts";
import { FeedStarted } from "./CreateFeed.command.ts";
import { ItemReason, Outcome } from "./Entry.ts";
import { Feed } from "./Feed.aggregate.ts";
import { FeedId } from "./Feed.id.ts";
import { FeedNotFound } from "./FeedNotFound.rejection.ts";
import { Item, ItemAbandoned, ItemClaimed, ItemRecorded } from "./Item.aggregate.ts";
import { ItemsFound } from "./RecordRead.command.ts";

/** How many of a feed's items its list keeps: the newest. */
export const listedItems = 50;

/** One item a feed met, and what became of it: waiting to be made, made, held back, skipped, abandoned. */
export const ListedItem = Schema.Struct({
  digest: Schema.String,
  title: Schema.NullOr(Schema.String),
  link: Schema.NullOr(Schema.String),
  publishedAt: Schema.NullOr(Schema.DateTimeUtc),
  outcome: Schema.NullOr(Outcome),
  reason: Schema.NullOr(ItemReason),
  postId: Schema.NullOr(PostId),
});
export type ListedItem = typeof ListedItem.Type;

const FeedItemsState = Schema.Struct({
  workspaceId: Schema.NullOr(WorkspaceId),
  items: Schema.Array(ListedItem),
});
type FeedItemsState = typeof FeedItemsState.Type;

// An item's key is `<feedId>/<digest>`.
const splitKey = (itemKey: string) => {
  const slash = itemKey.lastIndexOf("/");
  return {
    feedId: FeedId.make(itemKey.slice(0, Math.max(0, slash))),
    digest: itemKey.slice(slash + 1),
  };
};

const withItem = (
  s: FeedItemsState,
  digest: string,
  change: Partial<ListedItem>,
): FeedItemsState => ({
  ...s,
  items: s.items.map((item) => (item.digest === digest ? { ...item, ...change } : item)),
});

/**
 * A feed's newest items, newest first, as its workspace's members read
 * them: each item's title, link and date, and what became of it (a post
 * made, a draft held back instead, skipped, with why). Kept to the newest
 * `listedItems`.
 */
export class FeedItems extends Domain.View(
  "FeedItems",
  {
    from: [Feed, Item],
    key: FeedId,
    keyOf: {
      FeedStarted: ({ source }) => FeedId.make(source.id),
      ItemsFound: ({ source }) => FeedId.make(source.id),
      ItemClaimed: ({ source }) => splitKey(source.id).feedId,
      ItemAbandoned: ({ source }) => splitKey(source.id).feedId,
      ItemRecorded: ({ source }) => splitKey(source.id).feedId,
    },
    middleware: [Session],
    rejects: [MissingPermission, FeedNotFound],
    state: FeedItemsState,
    initial: { workspaceId: null, items: [] },
    evolve: {
      FeedStarted: (s, e: FeedStarted) => ({ ...s, workspaceId: e.workspaceId }),
      ItemsFound: (s, e: ItemsFound) => {
        const known = new Set(s.items.map((item) => item.digest));
        const found: ReadonlyArray<ListedItem> = [
          ...e.make.map((entry) => ({
            digest: entry.digest,
            title: entry.title,
            link: entry.link,
            publishedAt: entry.publishedAt,
            outcome: null,
            reason: null,
            postId: null,
          })),
          ...e.skipped.map((skip) => ({
            digest: skip.digest,
            title: null,
            link: null,
            publishedAt: null,
            outcome: "skipped" as const,
            reason: skip.reason,
            postId: null,
          })),
        ].filter((item) => !known.has(item.digest));
        return { ...s, items: [...found.toReversed(), ...s.items].slice(0, listedItems) };
      },
      ItemClaimed: (s, _e: ItemClaimed, { source }) =>
        withItem(s, splitKey(source.id).digest, { outcome: "claimed" }),
      ItemAbandoned: (s, _e: ItemAbandoned, { source }) =>
        withItem(s, splitKey(source.id).digest, { outcome: "abandoned" }),
      ItemRecorded: (s, e: ItemRecorded, { source }) =>
        withItem(s, splitKey(source.id).digest, {
          outcome: e.outcome,
          reason: e.reason,
          postId: e.postId,
        }),
    },
  },
  {
    description:
      "A feed's newest items, newest first, and what became of each: made, held back, skipped, with why. Needs post:read.",
  },
) {}

/** A member of the feed's workspace with post:read; a feed never followed is not found. */
export const FeedItemsLive = FeedItems.toLayer(
  Effect.succeed(
    Effect.fn(function* (request, state) {
      if (state === null || state.workspaceId === null)
        return yield* FeedNotFound.make({ feedId: request.key });
      yield* memberWith(readPosts, state.workspaceId);
    }),
  ),
);
