import * as Domain from "@alchemy.run/domain";
import type * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Result from "effect/Result";
import { CurrentActor } from "peal-domain-shared/CurrentActor.context";
import type { PostId } from "peal-domain-shared/Post.id";
import { PostTargetId } from "peal-domain-shared/PostTarget.id";
import { sendOnBehalf } from "../Post/Behalf.ts";
import type { Content } from "../Post/Content.ts";
import { CreatePost } from "../Post/CreatePost.command.ts";
import { Creating } from "../Post/Creating.decision.ts";
import { Members } from "../Post/Members.external.ts";
import { SendPost } from "../Post/SendPost.command.ts";
import type { Destination } from "../Post/Target.ts";
import { QueueId } from "../Queue/Slot.id.ts";
import { Known } from "../Rules/Known.context.ts";
import { Saved } from "../Saved/Saved.aggregate.ts";
import { ClaimingItem } from "./ClaimingItem.decision.ts";
import { ClaimItem } from "./ClaimItem.command.ts";
import type { Entry, ItemReason } from "./Entry.ts";
import { Feed } from "./Feed.aggregate.ts";
import type { FeedId } from "./Feed.id.ts";
import type { Following } from "./FeedState.ts";
import { Item, RecordItem } from "./Item.aggregate.ts";
import { commandIdOf, itemKeyOf, postIdOf } from "./Item.id.ts";
import { ItemsFound } from "./RecordRead.command.ts";
import { StopFeed } from "./StopFeed.command.ts";
import { writtenFrom } from "./Template.ts";

/** Why the queue refused an item's post, as the item's record says it. */
export const reasonOf = (tag: string): ItemReason => {
  switch (tag) {
    case "PlanLimitReached":
      return "planLimit";
    case "QueueHasNoRoom":
    case "SlotTaken":
      return "queueFull";
    case "DuplicatePost":
      return "duplicate";
    case "QueueNotFound":
      return "queueGone";
    case "UnknownSocialAccounts":
      return "noSocialAccounts";
    default:
      return "contentRejected";
  }
};

const targetsOf = (feed: Following, postId: PostId): ReadonlyArray<Destination> =>
  feed.socialAccounts.map((socialAccount) => ({
    targetId: PostTargetId.make(`${postId}/${socialAccount.socialAccountId}`),
    socialAccountId: socialAccount.socialAccountId,
    ...(socialAccount.options === undefined ? {} : { options: socialAccount.options }),
  }));

/**
 * Whenever a read finds new items, make each a post, acting as whoever
 * started the feed as they are now, each item once:
 *
 * 1. The item is claimed with its feed (`ClaimingItem`), which a feed gone
 *    or stopped since the read refuses: one made, skipped or abandoned is
 *    left alone; one claimed under 23 hours ago is made again, and its
 *    command id answers the first post.
 * 2. The template writes the post's text; an item it writes nothing from
 *    is `skipped` `empty`.
 * 3. In draft mode, a draft (`CreatePost`); in queue mode, a post on the
 *    queue's next free time (`SendPost` through `sendOnBehalf`), on the
 *    feed's queue or the workspace's default. Both under the command id
 *    `feed:<feedId>:<digest>` and a post id derived from it.
 * 4. What the queue refuses becomes a draft, `heldBack` with why; a queue
 *    gone stops the feed `queueGone`; a starter gone records the item
 *    `skipped` `starterGone`, then stops the feed `starterGone`, so no
 *    claim is left standing.
 */
export class Making extends Domain.Policy(
  "Making",
  { from: Feed, on: [ItemsFound] },
  {
    description:
      "Makes a post of each new item a feed's read found, as whoever started the feed, each item once.",
  },
) {}

/** The runtime's context, which every external system's call needs and the platform provides each run. */
type Runtime = Effect.Services<ReturnType<(typeof Members)["Service"]["now"]>>;

export const MakingLive = Making.toLayer(
  Effect.gen(function* () {
    const feeds = yield* Feed;
    const items = yield* Item;
    const claiming = yield* ClaimingItem;
    const creating = yield* Creating;
    const members = yield* Members;
    const saved = yield* Saved;
    // What sending a post on the starter's behalf reaches, provided to each run.
    // Less the runtime's own context, which the platform gives each run.
    const reach =
      yield* Effect.context<Exclude<Effect.Services<ReturnType<typeof sendOnBehalf>>, Runtime>>();

    // A draft, made as the starter is now; `false` when they are gone or may not write posts.
    const draft = Effect.fn(function* (
      feed: Following,
      postId: PostId,
      content: Content,
      commandId: string,
    ) {
      const member = yield* members.now({
        workspaceId: feed.workspaceId,
        userId: feed.starter.userId,
      });
      if (member._tag === "Gone") return false;
      const actor = {
        _tag: "Member" as const,
        userId: feed.starter.userId,
        workspaceId: feed.workspaceId,
        permissions: member.permissions,
        ...(feed.starter.via === undefined ? {} : { via: feed.starter.via }),
      };
      const made = yield* creating
        .send(
          CreatePost.make({
            postId,
            workspaceId: feed.workspaceId,
            content,
            targets: targetsOf(feed, postId),
          }),
          { commandId },
        )
        .pipe(
          Effect.provideService(CurrentActor, actor),
          Effect.provideService(Known, { socialAccounts: [], files: [] }),
          Effect.result,
        );

      return Result.isSuccess(made) || made.failure._tag === "PostExists";
    });

    const make = Effect.fn(function* (
      feedId: FeedId,
      feed: Following,
      entry: Entry,
      at: DateTime.Utc,
    ) {
      const itemKey = itemKeyOf(feedId, entry.digest);
      const record = (
        outcome: "made" | "heldBack" | "skipped",
        reason: ItemReason | null,
        postId: PostId | null,
      ) => items.send(RecordItem.make({ itemKey, outcome, reason, postId }));
      const stop = (reason: "starterGone" | "queueGone") =>
        feeds.send(StopFeed.make({ feedId, reason }));
      const { reply } = yield* claiming.send(ClaimItem.make({ feedId, itemKey }));
      if (!reply.go) return "on" as const;
      const text = writtenFrom(feed.template, entry);
      if (text === undefined) {
        yield* record("skipped", "empty", null);
        return "on" as const;
      }
      const postId = postIdOf(feedId, entry.digest);
      const commandId = commandIdOf(feedId, entry.digest);
      const content: Content = { parts: [{ text, media: [], delaySeconds: 0 }] };
      if (feed.mode._tag === "Draft") {
        if (!(yield* draft(feed, postId, content, commandId))) {
          yield* record("skipped", "starterGone", null);
          yield* stop("starterGone");
          return "stopped" as const;
        }
        yield* record("made", null, postId);
        return "on" as const;
      }
      const fallback = (yield* saved.get(Saved.ref(feed.workspaceId))).defaultQueue;
      const queueId = feed.mode.queueId ?? (fallback === null ? null : QueueId.make(fallback));
      const sent =
        queueId === null
          ? ({ _tag: "Refused", rejection: { _tag: "QueueNotFound" } } as const)
          : yield* sendOnBehalf(
              feed.workspaceId,
              feed.starter,
              SendPost.make({
                postId,
                workspaceId: feed.workspaceId,
                content,
                targets: targetsOf(feed, postId),
                when: { _tag: "NextSlot" },
                queueId,
                allowDuplicate: false,
              }),
              commandId,
              at,
            ).pipe(Effect.provide(reach));
      if (sent._tag === "Gone") {
        yield* record("skipped", "starterGone", null);
        yield* stop("starterGone");
        return "stopped" as const;
      }
      if (sent._tag === "Sent") {
        yield* record("made", null, postId);
        return "on" as const;
      }
      if (sent.rejection._tag === "MissingPermission") {
        yield* record("skipped", "starterGone", null);
        yield* stop("starterGone");
        return "stopped" as const;
      }
      const reason = reasonOf(sent.rejection._tag);
      // What the queue refused is kept as a draft, for a member to look at.
      const kept = yield* draft(feed, postId, content, `${commandId}:draft`);
      yield* record(kept ? "heldBack" : "skipped", reason, kept ? postId : null);
      if (reason === "queueGone") {
        yield* stop("queueGone");
        return "stopped" as const;
      }

      return "on" as const;
    });

    return Effect.fn(function* ({ source, event, envelope }) {
      for (const entry of event.make) {
        const feed = yield* feeds.get(source);
        if (feed._tag !== "Following" || feed.status._tag === "Stopped") return;
        if ((yield* make(source.id, feed, entry, envelope.at)) === "stopped") return;
      }
    });
  }),
);
