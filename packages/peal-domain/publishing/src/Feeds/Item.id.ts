import * as Schema from "effect/Schema";
import { PostId } from "peal-domain-shared/Post.id";
import type { FeedId } from "./Feed.id.ts";

/** One item of one feed, `<feedId>/<digest>`: the value made into a post once. */
export const ItemKey = Schema.String.pipe(Schema.brand("ItemKey"));
export type ItemKey = typeof ItemKey.Type;

export const itemKeyOf = (feedId: FeedId, digest: string): ItemKey =>
  ItemKey.make(`${feedId}/${digest}`);

/** The command id the post made from an item is sent under: a second run is answered the first post. */
export const commandIdOf = (feedId: FeedId, digest: string): string => `feed:${feedId}:${digest}`;

/** The post made from an item: derived from it, so a second run names the same post. */
export const postIdOf = (feedId: FeedId, digest: string): PostId =>
  PostId.make(`feed-${feedId}-${digest.slice(0, 32)}`);
