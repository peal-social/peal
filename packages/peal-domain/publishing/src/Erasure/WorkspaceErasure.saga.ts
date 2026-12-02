import * as Domain from "@alchemy.run/domain";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { Activity, DurableClock } from "effect/workflow";
import { PostId } from "peal-domain-shared/Post.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { Defaults } from "../Defaults/Defaults.aggregate.ts";
import { DropDefaults } from "../Defaults/DropDefaults.rewrite.ts";
import { DropFeed } from "../Feeds/DropFeed.rewrite.ts";
import { DropFollows } from "../Feeds/DropFollows.rewrite.ts";
import { DropItem } from "../Feeds/DropItem.rewrite.ts";
import { Feed } from "../Feeds/Feed.aggregate.ts";
import { FeedItemKeys } from "../Feeds/FeedItemKeys.view.ts";
import { Follows } from "../Feeds/Follows.aggregate.ts";
import { Item } from "../Feeds/Item.aggregate.ts";
import { DropFollowed } from "../FollowUps/DropFollowed.rewrite.ts";
import { DropFollowUp } from "../FollowUps/DropFollowUp.rewrite.ts";
import { DropFollowUpRule } from "../FollowUps/DropFollowUpRule.rewrite.ts";
import { DropRuleCount } from "../FollowUps/DropRuleCount.rewrite.ts";
import { Followed } from "../FollowUps/Followed.aggregate.ts";
import { FollowUp } from "../FollowUps/FollowUp.aggregate.ts";
import { FollowUpRule } from "../FollowUps/FollowUpRule.aggregate.ts";
import { RuleCount } from "../FollowUps/RuleCount.aggregate.ts";
import { DropImport } from "../Import/DropImport.rewrite.ts";
import { Import } from "../Import/Import.aggregate.ts";
import { DropPost } from "../Post/DropPost.rewrite.ts";
import { Post } from "../Post/Post.aggregate.ts";
import { type PageEnd, PostIndex } from "../Post/PostIndex.ts";
import { hasCallInFlight } from "../Post/Target.ts";
import { DropQueue } from "../Queue/DropQueue.rewrite.ts";
import { Queue } from "../Queue/Queue.aggregate.ts";
import { DropRecyclingRule } from "../Recycling/DropRecyclingRule.rewrite.ts";
import { DropRecyclingRules } from "../Recycling/DropRecyclingRules.rewrite.ts";
import { DropRepeated } from "../Recycling/DropRepeated.rewrite.ts";
import { RecyclingRule } from "../Recycling/RecyclingRule.aggregate.ts";
import { RecyclingRules } from "../Recycling/RecyclingRules.aggregate.ts";
import { Repeated } from "../Recycling/Repeated.aggregate.ts";
import { DropThread } from "../Review/DropThread.rewrite.ts";
import { PostThreads } from "../Review/PostThreads.view.ts";
import { Thread } from "../Review/Thread.aggregate.ts";
import { DropName } from "../Saved/DropName.rewrite.ts";
import { DropSaved } from "../Saved/DropSaved.rewrite.ts";
import { Name } from "../Saved/Name.aggregate.ts";
import { Saved } from "../Saved/Saved.aggregate.ts";
import { DropSocialAccountSet } from "../Set/DropSocialAccountSet.rewrite.ts";
import { SocialAccountSet } from "../Set/SocialAccountSet.aggregate.ts";
import { DropSignature } from "../Signature/DropSignature.rewrite.ts";
import { Signature } from "../Signature/Signature.aggregate.ts";
import { DropTag } from "../Tag/DropTag.rewrite.ts";
import { Tag } from "../Tag/Tag.aggregate.ts";
import { Erasure } from "./Erasure.aggregate.ts";
import { EndErasure } from "./EraseWorkspace.command.ts";
import { Holdings, HoldingsState, noHoldings } from "./Holdings.view.ts";

/** How long a post whose call is in flight is left before it is looked at again. */
export const inFlightWait = Duration.seconds(30);

/**
 * Erases a deleted workspace's publishing, each step named after what it
 * removes, so a step run again removes nothing more:
 *
 * 1. `holdings` reads every automation and saved thing it ever had
 *    (`Holdings`). Its automations go first, so they make no post and
 *    read no feed once the posts are listed: each feed (`drop/feed/<id>`,
 *    which disarms its next read) then its items (`drop/items/<id>`); the
 *    recycling rules with their sources (`drop/recycling`); the follow-up
 *    rules with the posts and social accounts they followed, and their
 *    follow-ups (`drop/follow-ups`), whose deadlines go with them; and the
 *    workspace's counts of them (`drop/counts`).
 * 2. Its queues, imports, default options (those still its own), tags,
 *    signatures, sets, the names it gave them, and what it saved
 *    (`drop/saved`).
 * 3. `list` reads its posts' ids from the index, a page at a time; for
 *    each, `quiet/<post>/<n>` waits until no call to a platform is in
 *    flight for it (one that went may have gone live: it ends first, and
 *    is never cut short), then its review threads and itself are removed
 *    (`DropThread`, `DropPost`).
 *
 * Each removal waits until every view and the index have caught up. A
 * post deleted while a round waits makes that round stop at its next
 * step. Ids only in the run.
 */
export class WorkspaceErasure extends Domain.Saga(
  "WorkspaceErasure",
  { key: WorkspaceId, input: {} },
  {
    description:
      "Erases a deleted workspace's automations, saved things and posts with their review threads, each post once no call is in flight.",
  },
) {}

export const WorkspaceErasureLive = WorkspaceErasure.toLayer(
  Effect.gen(function* () {
    const posts = yield* Post;
    const threads = yield* Thread;
    const erasures = yield* Erasure;
    const index = yield* PostIndex;
    const postThreads = yield* PostThreads;
    const holdings = yield* Holdings;
    const itemKeys = yield* FeedItemKeys;
    const feeds = yield* Feed;
    const items = yield* Item;
    const follows = yield* Follows;
    const followUpRules = yield* FollowUpRule;
    const followUps = yield* FollowUp;
    const followed = yield* Followed;
    const ruleCounts = yield* RuleCount;
    const recyclingRules = yield* RecyclingRule;
    const repeated = yield* Repeated;
    const recyclingCounts = yield* RecyclingRules;
    const queues = yield* Queue;
    const imports = yield* Import;
    const defaults = yield* Defaults;
    const tags = yield* Tag;
    const signatures = yield* Signature;
    const sets = yield* SocialAccountSet;
    const names = yield* Name;
    const saved = yield* Saved;

    return Effect.fn(function* ({ key }) {
      const held = yield* Activity.make({
        name: "holdings",
        success: HoldingsState,
        execute: Effect.map(holdings.get(key).pipe(Effect.orDie), (view) =>
          Option.getOrElse(view, () => noHoldings),
        ),
      });

      for (const feedId of held.feeds) {
        yield* Activity.make({
          name: `drop/feed/${feedId}`,
          execute: feeds.rewrite(feedId, new DropFeed()).pipe(Effect.flatMap(feeds.rewritten), Effect.orDie),
        });
        yield* Activity.make({
          name: `drop/items/${feedId}`,
          execute: Effect.gen(function* () {
            const listed = yield* itemKeys.get(feedId).pipe(Effect.orDie);
            for (const itemKey of Option.match(listed, { onNone: () => [], onSome: (view) => view.items })) {
              yield* items.rewrite(itemKey, new DropItem()).pipe(Effect.flatMap(items.rewritten), Effect.orDie);
            }
          }),
        });
      }

      yield* Activity.make({
        name: "drop/recycling",
        execute: Effect.gen(function* () {
          for (const rule of held.recyclingRules) {
            yield* recyclingRules.rewrite(rule.ruleId, new DropRecyclingRule()).pipe(Effect.flatMap(recyclingRules.rewritten), Effect.orDie);
            yield* repeated.rewrite(rule.sourcePostId, new DropRepeated()).pipe(Effect.flatMap(repeated.rewritten), Effect.orDie);
          }
        }),
      });

      yield* Activity.make({
        name: "drop/follow-ups",
        execute: Effect.gen(function* () {
          for (const rule of held.followUpRules) {
            yield* followUpRules.rewrite(rule.ruleId, new DropFollowUpRule()).pipe(Effect.flatMap(followUpRules.rewritten), Effect.orDie);
            yield* followed.rewrite(rule.scopeKey, new DropFollowed()).pipe(Effect.flatMap(followed.rewritten), Effect.orDie);
          }
          for (const followUpId of held.followUps) {
            yield* followUps.rewrite(followUpId, new DropFollowUp()).pipe(Effect.flatMap(followUps.rewritten), Effect.orDie);
          }
        }),
      });

      yield* Activity.make({
        name: "drop/counts",
        execute: Effect.gen(function* () {
          yield* follows.rewrite(key, new DropFollows()).pipe(Effect.flatMap(follows.rewritten), Effect.orDie);
          yield* ruleCounts.rewrite(key, new DropRuleCount()).pipe(Effect.flatMap(ruleCounts.rewritten), Effect.orDie);
          yield* recyclingCounts.rewrite(key, new DropRecyclingRules()).pipe(Effect.flatMap(recyclingCounts.rewritten), Effect.orDie);
        }),
      });

      yield* Activity.make({
        name: "drop/saved",
        execute: Effect.gen(function* () {
          for (const queueId of held.queues) {
            yield* queues.rewrite(queueId, new DropQueue()).pipe(Effect.flatMap(queues.rewritten), Effect.orDie);
          }
          for (const importId of held.imports) {
            yield* imports.rewrite(importId, new DropImport()).pipe(Effect.flatMap(imports.rewritten), Effect.orDie);
          }
          // Default options are kept by social account: only those still the workspace's own go.
          for (const socialAccountId of held.defaults) {
            const kept = yield* defaults.get(Defaults.ref(socialAccountId));
            if (kept._tag !== "Kept" || kept.workspaceId !== key) continue;
            yield* defaults.rewrite(socialAccountId, new DropDefaults()).pipe(Effect.flatMap(defaults.rewritten), Effect.orDie);
          }
          for (const tagId of held.tags) {
            yield* tags.rewrite(tagId, new DropTag()).pipe(Effect.flatMap(tags.rewritten), Effect.orDie);
          }
          for (const signatureId of held.signatures) {
            yield* signatures.rewrite(signatureId, new DropSignature()).pipe(Effect.flatMap(signatures.rewritten), Effect.orDie);
          }
          for (const setId of held.sets) {
            yield* sets.rewrite(setId, new DropSocialAccountSet()).pipe(Effect.flatMap(sets.rewritten), Effect.orDie);
          }
          for (const nameKey of held.names) {
            yield* names.rewrite(nameKey, new DropName()).pipe(Effect.flatMap(names.rewritten), Effect.orDie);
          }
          yield* saved.rewrite(key, new DropSaved()).pipe(Effect.flatMap(saved.rewritten), Effect.orDie);
        }),
      });

      const ids = yield* Activity.make({
        name: "list",
        success: Schema.Array(PostId),
        execute: Effect.gen(function* () {
          const found: Array<PostId> = [];
          let after = Option.none<PageEnd>();
          for (;;) {
            const page = yield* index.page(key, {}, { after, take: 500 });
            for (const row of page.entries) found.push(row.postId);
            const last = page.entries.at(-1);
            if (page.entries.length < 500 || last === undefined) return found;
            after = Option.some({ sort: "createdDesc", at: last.createdAt.epochMilliseconds, id: last.postId });
          }
        }),
      });

      for (const postId of ids) {
        for (let n = 1; ; n += 1) {
          const quiet = yield* Activity.make({
            name: `quiet/${postId}/${n}`,
            success: Schema.Boolean,
            execute: Effect.map(posts.get(postId), (s) => s._tag !== "Created" || !s.targets.some(hasCallInFlight)),
          });
          if (quiet) break;
          yield* DurableClock.sleep({ name: `in-flight/${postId}/${n}`, duration: inFlightWait, inMemoryThreshold: Duration.zero });
        }
        const ofPost = yield* Activity.make({
          name: `threads/${postId}`,
          success: Schema.Array(Schema.String),
          execute: Effect.map(postThreads.get(postId).pipe(Effect.orDie), (view) =>
            Option.match(view, { onNone: () => [], onSome: (v) => v.threads }),
          ),
        });
        for (const threadId of ofPost) {
          yield* Activity.make({
            name: `drop-thread/${threadId}`,
            execute: threads
              .rewrite(threadId as never, new DropThread())
              .pipe(Effect.flatMap(threads.rewritten), Effect.orDie),
          });
        }
        yield* Activity.make({
          name: `drop/${postId}`,
          execute: posts.rewrite(postId, new DropPost()).pipe(Effect.flatMap(posts.rewritten), Effect.orDie),
        });
      }

      yield* Activity.make({
        name: "erased",
        execute: erasures.send(new EndErasure({ workspaceId: key }), { commandId: `erased:${key}` }).pipe(Effect.orDie),
      });
    });
  }),
);
