import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { memberWith } from "peal-domain-shared/Permission";
import { PostId } from "peal-domain-shared/Post.id";
import { Session } from "peal-domain-shared/Session.middleware";
import { FeedId } from "../Feeds/Feed.id.ts";
import { Item, ItemRecorded } from "../Feeds/Item.aggregate.ts";
import { readPosts } from "../Permissions.ts";
import { OccurrenceMade } from "../Recycling/RecordOccurrence.command.ts";
import { RecyclingRule } from "../Recycling/RecyclingRule.aggregate.ts";
import { RecyclingRuleId } from "../Recycling/RecyclingRule.id.ts";
import { Post } from "./Post.aggregate.ts";
import { PostNotFound } from "./PostNotFound.rejection.ts";

/** What made a post: a member (none here), a recycling rule's occurrence, or a feed's item. */
export const MakerState = Schema.Union([
  Schema.TaggedStruct("None", {}),
  Schema.TaggedStruct("Recycling", { ruleId: RecyclingRuleId, occurrence: Schema.Int }),
  Schema.TaggedStruct("Feed", { feedId: FeedId }),
]);
export type MakerState = typeof MakerState.Type;

// An item's key is `<feedId>/<digest>`: its feed is what comes before the last slash.
const feedOfItem = (itemKey: string): FeedId =>
  FeedId.make(itemKey.slice(0, Math.max(0, itemKey.lastIndexOf("/"))));

/**
 * The rule that made a post, by the post's id: the recycling rule whose
 * occurrence it is, or the feed whose item it came from. A post a member
 * wrote reads as `None`. What the post's page names under its title.
 */
export class Maker extends Domain.View(
  "Maker",
  {
    from: [RecyclingRule, Item],
    key: PostId,
    keyOf: {
      OccurrenceMade: ({ event }) => event.postId,
      ItemRecorded: ({ event }) => event.postId ?? undefined,
    },
    middleware: [Session],
    rejects: [MissingPermission, PostNotFound],
    state: MakerState,
    initial: { _tag: "None" },
    evolve: {
      OccurrenceMade: (_, e: OccurrenceMade, { source }) => ({
        _tag: "Recycling" as const,
        ruleId: RecyclingRuleId.make(source.id),
        occurrence: e.occurrence,
      }),
      ItemRecorded: (s, _e: ItemRecorded, { source }) =>
        s._tag === "None" ? { _tag: "Feed" as const, feedId: feedOfItem(source.id) } : s,
    },
  },
  {
    description:
      "The rule that made a post: a recycling rule's occurrence, or a feed's item; none for a post a member wrote. Needs post:read.",
  },
) {}

/** A member with post:read of the post's workspace; a post deleted or never written is not found. */
export const MakerLive = Maker.toLayer(
  Effect.gen(function* () {
    const posts = yield* Post;

    return Effect.fn(function* (request) {
      const post = yield* posts.get(Post.ref(request.key));
      if (post._tag !== "Created") return yield* PostNotFound.make({ postId: request.key });
      yield* memberWith(readPosts, post.workspaceId);
    });
  }),
);
