import * as Domain from "@alchemy.run/domain";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { Activity, DurableClock } from "effect/workflow";
import { PostId } from "peal-domain-shared/Post.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { DropSettings } from "../Approval/DropSettings.rewrite.ts";
import { Settings } from "../Approval/Settings.aggregate.ts";
import { Defaults } from "../Defaults/Defaults.aggregate.ts";
import { DropDefaults } from "../Defaults/DropDefaults.rewrite.ts";
import { Fingerprints } from "../Duplicates/Fingerprints.aggregate.ts";
import { ForgetFingerprints } from "../Duplicates/ForgetFingerprints.rewrite.ts";
import { DropFeed } from "../Feeds/DropFeed.rewrite.ts";
import { DropFollows } from "../Feeds/DropFollows.rewrite.ts";
import { DropItem } from "../Feeds/DropItem.rewrite.ts";
import { Feed } from "../Feeds/Feed.aggregate.ts";
import { FeedItemKeys } from "../Feeds/FeedItemKeys.view.ts";
import { Follows } from "../Feeds/Follows.aggregate.ts";
import { claimLifetime, Item } from "../Feeds/Item.aggregate.ts";
import { DropFollowed } from "../FollowUps/DropFollowed.rewrite.ts";
import { DropFollowUp } from "../FollowUps/DropFollowUp.rewrite.ts";
import { DropFollowUpRule } from "../FollowUps/DropFollowUpRule.rewrite.ts";
import { DropRuleCount } from "../FollowUps/DropRuleCount.rewrite.ts";
import { Followed } from "../FollowUps/Followed.aggregate.ts";
import { FollowUp } from "../FollowUps/FollowUp.aggregate.ts";
import { socialAccountDayIdOf } from "../FollowUps/FollowUp.id.ts";
import { FollowUpRule } from "../FollowUps/FollowUpRule.aggregate.ts";
import { ForgetFollowUpCount } from "../FollowUps/ForgetFollowUpCount.rewrite.ts";
import { SocialAccountDay } from "../FollowUps/SocialAccountDay.aggregate.ts";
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
import { DropLink } from "../Review/DropLink.rewrite.ts";
import { DropPostLinks } from "../Review/DropPostLinks.rewrite.ts";
import { DropThread } from "../Review/DropThread.rewrite.ts";
import { Link } from "../Review/Link.aggregate.ts";
import { PostLinks } from "../Review/PostLinks.aggregate.ts";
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
import { DropPostTags } from "../Tag/DropPostTags.rewrite.ts";
import { DropTag } from "../Tag/DropTag.rewrite.ts";
import { PostTags } from "../Tag/PostTags.aggregate.ts";
import { Tag } from "../Tag/Tag.aggregate.ts";
import { Erasure } from "./Erasure.aggregate.ts";
import { EndErasure } from "./EraseWorkspace.command.ts";
import { FollowUpDays } from "./FollowUpDays.view.ts";
import { Holdings, HoldingsState, noHoldings } from "./Holdings.view.ts";
import { PostTraces, PostTracesState } from "./PostTraces.view.ts";

/** How long a post whose call is in flight is left before it is looked at again. */
export const inFlightWait = Duration.seconds(30);

/** How long a feed's claimed item is left before it is looked at again, while a run may be making its post. */
export const makingWait = Duration.minutes(5);

/** How many times a claimed item is looked at: as long as a claim stands, `claimLifetime`. */
export const makingRounds = Math.ceil(Duration.toMillis(claimLifetime) / Duration.toMillis(makingWait));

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
 *    follow-ups (`drop/follow-ups`), whose deadlines go with them, once
 *    each is taken off the social accounts' days it counted on
 *    (`drop/days`, where another workspace's follow-ups stay); and the
 *    workspace's counts of them (`drop/counts`). A feed's items go once
 *    no run is making one (`made/<feed>/<n>`): a run claims with its
 *    feed, so none claims after the feed went, and one that claimed
 *    before makes its post before the posts are listed. A claim older
 *    than `claimLifetime`, measured from when the erasure was asked, is
 *    not waited on: no run makes its post.
 * 2. Its queues, imports, default options (those still its own), tags,
 *    signatures, sets, the names it gave them, what it saved, and its
 *    approval settings (`drop/saved`).
 * 3. `list` reads its posts' ids from the index, a page at a time; for
 *    each, `quiet/<post>/<n>` waits until no call to a platform is in
 *    flight for it (one that went may have gone live: it ends first, and
 *    is never cut short), then its review threads, its review links (with
 *    the names visitors decided under), its tags, what it sent in its
 *    social accounts' fingerprints (another workspace's posts keep
 *    theirs), and itself are removed.
 *
 * Each removal waits until every view and the index have caught up. A
 * post deleted while a round waits makes that round stop at its next
 * step. The views are read without a write to wait on, so something made
 * just before the workspace was deleted may not be in them yet: the whole
 * erasure runs a second time (`again/…`), which finds it, and removes
 * nothing more of what the first removed. Ids only in the run.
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
    const settings = yield* Settings;
    const followUpDays = yield* FollowUpDays;
    const accountDays = yield* SocialAccountDay;
    const postTraces = yield* PostTraces;
    const links = yield* Link;
    const postLinks = yield* PostLinks;
    const postTags = yield* PostTags;
    const fingerprints = yield* Fingerprints;

    return Effect.fn(function* ({ key }) {
      const since = yield* Activity.make({
        name: "since",
        success: Schema.NullOr(Schema.DateTimeUtc),
        execute: Effect.map(erasures.get(Erasure.ref(key)), (s) => s.since),
      });
      // Whether a claim made at `at` still stands at the erasure's `n`th look, `makingWait` apart.
      const standsAt = (at: DateTime.Utc, n: number) =>
        since === null ||
        DateTime.isGreaterThan(DateTime.addDuration(at, claimLifetime), DateTime.addDuration(since, Duration.millis(Duration.toMillis(makingWait) * (n - 1))));

      // Twice: what the views had not folded yet when the first pass read them, the second finds.
      for (const pass of [1, 2]) {
        const step = (name: string) => (pass === 1 ? name : `again/${name}`);
        const held = yield* Activity.make({
          name: step("holdings"),
          success: HoldingsState,
          execute: Effect.map(holdings.get(key).pipe(Effect.orDie), (view) =>
            Option.getOrElse(view, () => noHoldings),
          ),
        });

        for (const feedId of held.feeds) {
          yield* Activity.make({
            name: step(`drop/feed/${feedId}`),
            execute: feeds.rewrite(feedId, new DropFeed()).pipe(Effect.flatMap(feeds.rewritten), Effect.orDie),
          });
          // A run that claimed an item before the feed went makes its post first, so the posts' list
          // holds it; a claim older than `claimLifetime` is never made, and is not waited on.
          for (let n = 1; n <= makingRounds; n += 1) {
            const making = yield* Activity.make({
              name: step(`made/${feedId}/${n}`),
              success: Schema.Boolean,
              execute: Effect.gen(function* () {
                const listed = yield* itemKeys.get(feedId).pipe(Effect.orDie);
                for (const itemKey of Option.match(listed, { onNone: () => [], onSome: (view) => view.items })) {
                  const item = yield* items.get(Item.ref(itemKey));
                  if (item._tag === "Claimed" && standsAt(item.at, n)) return true;
                }
                return false;
              }),
            });
            if (!making) break;
            yield* DurableClock.sleep({ name: step(`making/${feedId}/${n}`), duration: makingWait, inMemoryThreshold: Duration.zero });
          }
          yield* Activity.make({
            name: step(`drop/items/${feedId}`),
            execute: Effect.gen(function* () {
              const listed = yield* itemKeys.get(feedId).pipe(Effect.orDie);
              for (const itemKey of Option.match(listed, { onNone: () => [], onSome: (view) => view.items })) {
                yield* items.rewrite(itemKey, new DropItem()).pipe(Effect.flatMap(items.rewritten), Effect.orDie);
              }
            }),
          });
        }

        yield* Activity.make({
          name: step("drop/recycling"),
          execute: Effect.gen(function* () {
            for (const rule of held.recyclingRules) {
              yield* recyclingRules.rewrite(rule.ruleId, new DropRecyclingRule()).pipe(Effect.flatMap(recyclingRules.rewritten), Effect.orDie);
              yield* repeated.rewrite(rule.sourcePostId, new DropRepeated()).pipe(Effect.flatMap(repeated.rewritten), Effect.orDie);
            }
          }),
        });

        yield* Activity.make({
          name: step("drop/days"),
          execute: Effect.gen(function* () {
            for (const followUpId of held.followUps) {
              const found = yield* followUpDays.get(followUpId).pipe(Effect.orDie);
              if (Option.isNone(found) || found.value.socialAccountId === null) continue;
              for (const day of found.value.days) {
                const dayId = socialAccountDayIdOf(found.value.socialAccountId, day);
                const counted = yield* accountDays.get(SocialAccountDay.ref(dayId));
                if (!counted.counted.includes(followUpId)) continue;
                yield* accountDays
                  .rewrite(dayId, new ForgetFollowUpCount({ followUpId }))
                  .pipe(Effect.flatMap(accountDays.rewritten), Effect.orDie);
              }
            }
          }),
        });

        yield* Activity.make({
          name: step("drop/follow-ups"),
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
          name: step("drop/counts"),
          execute: Effect.gen(function* () {
            yield* follows.rewrite(key, new DropFollows()).pipe(Effect.flatMap(follows.rewritten), Effect.orDie);
            yield* ruleCounts.rewrite(key, new DropRuleCount()).pipe(Effect.flatMap(ruleCounts.rewritten), Effect.orDie);
            yield* recyclingCounts.rewrite(key, new DropRecyclingRules()).pipe(Effect.flatMap(recyclingCounts.rewritten), Effect.orDie);
          }),
        });

        yield* Activity.make({
          name: step("drop/saved"),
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
            yield* settings.rewrite(key, new DropSettings()).pipe(Effect.flatMap(settings.rewritten), Effect.orDie);
          }),
        });

        const ids = yield* Activity.make({
          name: step("list"),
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
              name: step(`quiet/${postId}/${n}`),
              success: Schema.Boolean,
              execute: Effect.map(posts.get(postId), (s) => s._tag !== "Created" || !s.targets.some(hasCallInFlight)),
            });
            if (quiet) break;
            yield* DurableClock.sleep({ name: step(`in-flight/${postId}/${n}`), duration: inFlightWait, inMemoryThreshold: Duration.zero });
          }
          const ofPost = yield* Activity.make({
            name: step(`threads/${postId}`),
            success: Schema.Array(Schema.String),
            execute: Effect.map(postThreads.get(postId).pipe(Effect.orDie), (view) =>
              Option.match(view, { onNone: () => [], onSome: (v) => v.threads }),
            ),
          });
          for (const threadId of ofPost) {
            yield* Activity.make({
              name: step(`drop-thread/${threadId}`),
              execute: threads
                .rewrite(threadId as never, new DropThread())
                .pipe(Effect.flatMap(threads.rewritten), Effect.orDie),
            });
          }
          const traces = yield* Activity.make({
            name: step(`traces/${postId}`),
            success: PostTracesState,
            execute: Effect.map(postTraces.get(postId).pipe(Effect.orDie), (view) =>
              Option.getOrElse(view, () => ({ links: [], fingerprints: [] })),
            ),
          });
          yield* Activity.make({
            name: step(`drop-traces/${postId}`),
            execute: Effect.gen(function* () {
              for (const linkId of traces.links) {
                yield* links.rewrite(linkId, new DropLink()).pipe(Effect.flatMap(links.rewritten), Effect.orDie);
              }
              yield* postLinks.rewrite(postId, new DropPostLinks()).pipe(Effect.flatMap(postLinks.rewritten), Effect.orDie);
              yield* postTags.rewrite(postId, new DropPostTags()).pipe(Effect.flatMap(postTags.rewritten), Effect.orDie);
              for (const socialAccountId of traces.fingerprints) {
                yield* fingerprints
                  .rewrite(socialAccountId, new ForgetFingerprints({ postId }))
                  .pipe(Effect.flatMap(fingerprints.rewritten), Effect.orDie);
              }
            }),
          });
          yield* Activity.make({
            name: step(`drop/${postId}`),
            execute: posts.rewrite(postId, new DropPost()).pipe(Effect.flatMap(posts.rewritten), Effect.orDie),
          });
        }
      }

      yield* Activity.make({
        name: "erased",
        execute: erasures.send(new EndErasure({ workspaceId: key }), { commandId: `erased:${key}` }).pipe(Effect.orDie),
      });
    });
  }),
);
