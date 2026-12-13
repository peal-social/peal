import { assert, describe, layer } from "@effect/vitest";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import type { PostMetrics } from "peal-domain-analytics/Metrics";
import type { Platform } from "peal-domain-analytics/Platform";
import { MemorySnapshots, Snapshots } from "peal-domain-analytics/Snapshots";
import { CalendarDay } from "peal-domain-shared/CalendarDay";
import { PostId } from "peal-domain-shared/Post.id";
import { PostTargetId } from "peal-domain-shared/PostTarget.id";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { DrizzleReadClaims, DrizzleSnapshots } from "../../src/Analytics/DrizzleStores.ts";
import { MemoryReadClaims, ReadClaims } from "../../src/Analytics/ReadClaims.ts";
import { databaseMissing, databaseUrl, Migrated, unique, url } from "./support.ts";

// One suite for the analytics store's ports, run against every
// implementation. Each test writes under ids of its own, and purges at
// instants decades away from every other test's rows: the purge reads
// every row of the database.

const implementations: ReadonlyArray<
  readonly [string, Layer.Layer<Snapshots | ReadClaims>, boolean]
> = [
  ["memory", Layer.mergeAll(MemorySnapshots, MemoryReadClaims), true],
  [
    "drizzle",
    Layer.mergeAll(DrizzleSnapshots(url), DrizzleReadClaims(url)).pipe(Layer.provide(Migrated)),
    databaseUrl !== "",
  ],
];

const time = (iso: string) => DateTime.makeUnsafe(iso);
const day = (iso: string) => CalendarDay.make(iso);
const metrics = (likes: number, over: Partial<PostMetrics> = {}): PostMetrics => ({
  likes,
  comments: 1,
  shares: 2,
  quotes: null,
  impressions: null,
  clicks: null,
  reach: null,
  saves: null,
  views: null,
  ...over,
});

const fresh = () => {
  const id = unique();
  return {
    ws: WorkspaceId.make(`ws-${id}`),
    account: SocialAccountId.make(`acc-${id}`),
    other: SocialAccountId.make(`acc-${id}-b`),
    target: (n: number) => PostTargetId.make(`target-${id}-${n}`),
  };
};

const putPost = (
  ws: WorkspaceId,
  account: SocialAccountId,
  targetId: PostTargetId,
  publishedAt: string,
  platform: Platform = "mastodon",
) =>
  Effect.gen(function* () {
    const store = yield* Snapshots;
    yield* store.putPost({
      targetId,
      postId: PostId.make(`post-${targetId}`),
      workspaceId: ws,
      socialAccountId: account,
      platform,
      platformPostId: `status-${targetId}`,
      permalink: null,
      publishedAt: time(publishedAt),
    });
  });

for (const [name, store, available] of implementations) {
  describe.skipIf(!available)(
    `Snapshots and ReadClaims: ${name}${available ? "" : ` (${databaseMissing})`}`,
    () => {
      layer(store)((it) => {
        it.effect(
          "a reading and its snapshot are kept together; an older turn never replaces the latest",
          () =>
            Effect.gen(function* () {
              const store = yield* Snapshots;
              const { ws, account, target } = fresh();
              yield* putPost(ws, account, target(1), "2026-11-20T10:15:00Z");
              yield* putPost(ws, account, target(1), "2026-11-20T10:15:00Z");
              yield* store.savePost(
                target(1),
                time("2026-11-20T12:00:00Z"),
                metrics(5, { impressions: 40 }),
              );
              yield* store.savePost(target(1), time("2026-11-20T11:00:00Z"), metrics(3));
              yield* store.savePost(target(1), time("2026-11-20T11:00:00Z"), metrics(3));
              const postOption = yield* store.post(ws, target(1));
              const post = Option.getOrThrow(postOption);
              assert.deepStrictEqual(post.latest, metrics(5, { impressions: 40 }));
              assert.deepStrictEqual(
                post.snapshots.map((s) => s.metrics.likes),
                [3, 5],
              );
              const otherWorkspacePost = yield* store.post(
                WorkspaceId.make(`ws-${unique()}`),
                target(1),
              );
              assert.isTrue(Option.isNone(otherWorkspacePost));
              const likes = yield* store.likesOf(account, `status-${target(1)}`);
              assert.deepStrictEqual(likes, Option.some(5));
              const unknownLikes = yield* store.likesOf(account, "status-unknown");
              assert.isTrue(Option.isNone(unknownLikes));
            }),
        );

        it.effect(
          "a removed post keeps what it had and saves nothing more; a post not there saves nothing",
          () =>
            Effect.gen(function* () {
              const store = yield* Snapshots;
              const { ws, account, target } = fresh();
              yield* putPost(ws, account, target(1), "2026-11-20T10:15:00Z");
              yield* store.savePost(target(1), time("2026-11-20T11:00:00Z"), metrics(3));
              yield* store.untrackPost(target(1), "removed");
              yield* store.untrackPost(target(1), "window");
              yield* store.savePost(target(1), time("2026-11-20T12:00:00Z"), metrics(9));
              yield* store.savePost(target(2), time("2026-11-20T12:00:00Z"), metrics(9));
              const postOption = yield* store.post(ws, target(1));
              const post = Option.getOrThrow(postOption);
              assert.strictEqual(post.untracked, "removed");
              assert.deepStrictEqual(post.latest, metrics(3));
              assert.strictEqual(post.snapshots.length, 1);
              const missingPost = yield* store.post(ws, target(2));
              assert.isTrue(Option.isNone(missingPost));
            }),
        );

        it.effect("thinning keeps a post's last snapshot of each UTC day", () =>
          Effect.gen(function* () {
            const store = yield* Snapshots;
            const { ws, account, target } = fresh();
            yield* putPost(ws, account, target(1), "2026-11-20T10:15:00Z");
            for (const [at, likes] of [
              ["2026-11-20T11:00:00Z", 1],
              ["2026-11-20T23:00:00Z", 2],
              ["2026-11-21T00:00:00Z", 3],
              ["2026-11-21T01:00:00Z", 4],
            ] as const) {
              yield* store.savePost(target(1), time(at), metrics(likes));
            }
            yield* store.thinPost(target(1));
            yield* store.thinPost(target(1));
            const postOption = yield* store.post(ws, target(1));
            const post = Option.getOrThrow(postOption);
            assert.deepStrictEqual(
              post.snapshots.map((s) => s.metrics.likes),
              [2, 4],
            );
          }),
        );

        it.effect("a released post is no longer held, and stays reported", () =>
          Effect.gen(function* () {
            const store = yield* Snapshots;
            const { ws, account, target } = fresh();
            yield* putPost(ws, account, target(1), "2026-11-20T10:15:00Z");
            yield* putPost(ws, account, target(2), "2026-11-20T10:15:00Z");
            yield* store.releasePost(target(1));
            const accountPosts = yield* store.postsOf(account);
            assert.deepStrictEqual(accountPosts, [target(2)]);
            const workspacePosts = yield* store.postsIn(ws);
            assert.deepStrictEqual(workspacePosts, [target(2)]);
            const releasedPost = yield* store.post(ws, target(1));
            assert.isTrue(Option.isSome(releasedPost));
          }),
        );

        it.effect(
          "pages a workspace's posts oldest first, then by target, on one account or all",
          () =>
            Effect.gen(function* () {
              const store = yield* Snapshots;
              const { ws, account, other, target } = fresh();
              yield* putPost(ws, account, target(3), "2026-11-21T08:00:00Z");
              yield* putPost(ws, account, target(2), "2026-11-20T10:15:00Z");
              yield* putPost(ws, other, target(1), "2026-11-20T10:15:00Z");
              yield* putPost(ws, account, target(4), "2026-11-23T08:00:00Z");
              const range = { from: day("2026-11-20"), to: day("2026-11-21") };
              const one = yield* store.published(
                ws,
                { socialAccountId: null, range },
                { after: null, take: 2 },
              );
              assert.deepStrictEqual(
                one.posts.map((p) => p.targetId),
                [target(1), target(2)],
              );
              const two = yield* store.published(
                ws,
                { socialAccountId: null, range },
                { after: one.cursor, take: 2 },
              );
              assert.deepStrictEqual(
                two.posts.map((p) => p.targetId),
                [target(3)],
              );
              assert.isNull(two.cursor);
              const mine = yield* store.published(
                ws,
                { socialAccountId: other, range },
                { after: null, take: 10 },
              );
              assert.deepStrictEqual(
                mine.posts.map((p) => p.targetId),
                [target(1)],
              );
            }),
        );

        it.effect(
          "an account's days: counters on the day read, platform days revised, a left account saves nothing",
          () =>
            Effect.gen(function* () {
              const store = yield* Snapshots;
              const { ws, account } = fresh();
              yield* store.putSocialAccount({
                socialAccountId: account,
                workspaceId: ws,
                platform: "mastodon",
              });
              yield* store.saveSocialAccount(account, time("2026-11-20T10:30:00Z"), {
                counters: { followers: 120, following: 5, posts: null },
                days: [{ day: day("2026-11-19"), views: 10, reach: null }],
              });
              yield* store.saveSocialAccount(account, time("2026-11-21T10:30:00Z"), {
                counters: { followers: 125, following: 5, posts: null },
                days: [{ day: day("2026-11-19"), views: 12, reach: 3 }],
              });
              const historyOption = yield* store.socialAccount(ws, account, {
                from: day("2026-11-01"),
                to: day("2026-11-30"),
              });
              const history = Option.getOrThrow(historyOption);
              assert.deepStrictEqual(history.counters, {
                followers: 125,
                following: 5,
                posts: null,
              });
              assert.deepStrictEqual(
                history.days.map((d) => [d.day, d.followers, d.views, d.reach]),
                [
                  ["2026-11-19", null, 12, 3],
                  ["2026-11-20", 120, null, null],
                  ["2026-11-21", 125, null, null],
                ],
              );
              assert.deepStrictEqual(
                (yield* store.days(ws, { from: day("2026-11-21"), to: day("2026-11-21") })).map(
                  (d) => [d.socialAccountId, d.followers],
                ),
                [[account, 125]],
              );
              yield* store.leaveSocialAccount(account);
              yield* store.saveSocialAccount(account, time("2026-11-22T10:30:00Z"), {
                counters: { followers: 999, following: 5, posts: null },
                days: [],
              });
              const leftHistory = yield* store.socialAccount(ws, account, {
                from: day("2026-11-01"),
                to: day("2026-11-30"),
              });
              assert.isTrue(Option.isNone(leftHistory));
              const leftDays = yield* store.days(ws, {
                from: day("2026-11-01"),
                to: day("2026-11-30"),
              });
              assert.deepStrictEqual(leftDays, []);
            }),
        );

        it.effect(
          "the summary sums the latest metrics of posts of accounts still in the workspace; a count none gives stays null",
          () =>
            Effect.gen(function* () {
              const store = yield* Snapshots;
              const { ws, account, other, target } = fresh();
              yield* store.putSocialAccount({
                socialAccountId: account,
                workspaceId: ws,
                platform: "mastodon",
              });
              yield* store.putSocialAccount({
                socialAccountId: other,
                workspaceId: ws,
                platform: "bluesky",
              });
              yield* putPost(ws, account, target(1), "2026-11-20T10:15:00Z");
              yield* putPost(ws, account, target(2), "2026-11-20T11:15:00Z");
              yield* putPost(ws, other, target(3), "2026-11-20T11:15:00Z", "bluesky");
              yield* store.savePost(
                target(1),
                time("2026-11-20T11:00:00Z"),
                metrics(3, { impressions: 40 }),
              );
              yield* store.savePost(target(2), time("2026-11-20T12:00:00Z"), metrics(5));
              yield* store.savePost(target(3), time("2026-11-20T12:00:00Z"), metrics(100));
              yield* store.leaveSocialAccount(other);
              const summary = yield* store.summary(ws, {
                from: day("2026-11-20"),
                to: day("2026-11-20"),
              });
              assert.deepStrictEqual(summary.totals, {
                posts: 2,
                likes: 8,
                comments: 2,
                shares: 4,
                quotes: null,
                impressions: 40,
                clicks: null,
                reach: null,
                saves: null,
                views: null,
              });
              assert.deepStrictEqual(
                summary.socialAccounts.map((line) => [
                  line.socialAccountId,
                  line.followers,
                  line.totals.posts,
                ]),
                [[account, null, 2]],
              );
            }),
        );

        it.effect(
          "a return moves the days, the counters and the posts to the new account, and runs again harmlessly",
          () =>
            Effect.gen(function* () {
              const store = yield* Snapshots;
              const { ws, account, other, target } = fresh();
              yield* store.putSocialAccount({
                socialAccountId: account,
                workspaceId: ws,
                platform: "mastodon",
              });
              yield* store.saveSocialAccount(account, time("2026-11-20T10:30:00Z"), {
                counters: { followers: 120, following: 5, posts: null },
                days: [],
              });
              yield* putPost(ws, account, target(1), "2026-11-20T10:15:00Z");
              yield* store.leaveSocialAccount(account);
              yield* store.moveSocialAccount(account, other);
              yield* store.moveSocialAccount(account, other);
              yield* store.putSocialAccount({
                socialAccountId: other,
                workspaceId: ws,
                platform: "mastodon",
              });
              const historyOption = yield* store.socialAccount(ws, other, {
                from: day("2026-11-20"),
                to: day("2026-11-20"),
              });
              const history = Option.getOrThrow(historyOption);
              assert.deepStrictEqual(history.counters, {
                followers: 120,
                following: 5,
                posts: null,
              });
              assert.strictEqual(history.days.length, 1);
              const movedPosts = yield* store.postsOf(other);
              assert.deepStrictEqual(movedPosts, [target(1)]);
              const accountsInWorkspace = yield* store.socialAccountsIn(ws);
              assert.deepStrictEqual(accountsInWorkspace, [other]);
            }),
        );

        it.effect(
          "forgetting an account takes its days and posts; an erased workspace is never written again",
          () =>
            Effect.gen(function* () {
              const store = yield* Snapshots;
              const { ws, account, other, target } = fresh();
              yield* store.putSocialAccount({
                socialAccountId: account,
                workspaceId: ws,
                platform: "mastodon",
              });
              yield* putPost(ws, account, target(1), "2026-11-20T10:15:00Z");
              yield* store.forgetSocialAccount(account);
              const forgottenPost = yield* store.post(ws, target(1));
              assert.isTrue(Option.isNone(forgottenPost));
              const accountsAfterForget = yield* store.socialAccountsIn(ws);
              assert.deepStrictEqual(accountsAfterForget, []);
              yield* store.putSocialAccount({
                socialAccountId: other,
                workspaceId: ws,
                platform: "mastodon",
              });
              yield* putPost(ws, other, target(2), "2026-11-20T10:15:00Z");
              yield* store.eraseWorkspace(ws);
              yield* store.eraseWorkspace(ws);
              yield* putPost(ws, other, target(3), "2026-11-20T10:15:00Z");
              yield* store.putSocialAccount({
                socialAccountId: other,
                workspaceId: ws,
                platform: "mastodon",
              });
              const postsAfterErase = yield* store.postsIn(ws);
              assert.deepStrictEqual(postsAfterErase, []);
              const accountsAfterErase = yield* store.socialAccountsIn(ws);
              assert.deepStrictEqual(accountsAfterErase, []);
            }),
        );

        it.effect(
          "the purge deletes each post and day once its platform's retention passed, and nothing more when run again",
          () =>
            Effect.gen(function* () {
              const store = yield* Snapshots;
              const { ws, account, other, target } = fresh();
              // Far from every other test's instants: the purge reads every row.
              yield* store.putSocialAccount({
                socialAccountId: account,
                workspaceId: ws,
                platform: "pinterest",
              });
              yield* store.putSocialAccount({
                socialAccountId: other,
                workspaceId: ws,
                platform: "mastodon",
              });
              yield* putPost(ws, account, target(1), "1975-01-10T10:15:00Z", "pinterest");
              yield* putPost(ws, other, target(2), "1975-01-10T10:15:00Z", "mastodon");
              yield* store.savePost(target(1), time("1975-01-10T11:00:00Z"), metrics(1));
              yield* store.saveSocialAccount(account, time("1975-01-10T10:30:00Z"), {
                counters: { followers: 1, following: null, posts: null },
                days: [],
              });
              // Pinterest keeps 90 days: the post went live at 10:15 on 10 January 1975.
              yield* store.purge(time("1975-04-10T10:14:00Z"));
              const pinterestBeforePurge = yield* store.post(ws, target(1));
              assert.isTrue(Option.isSome(pinterestBeforePurge));
              yield* store.purge(time("1975-04-10T10:15:00Z"));
              const pinterestAfterPurge = yield* store.post(ws, target(1));
              assert.isTrue(Option.isNone(pinterestAfterPurge));
              assert.deepStrictEqual(
                (yield* store.days(ws, { from: day("1975-01-01"), to: day("1975-12-31") })).map(
                  (d) => d.socialAccountId,
                ),
                [],
              );
              const mastodonBeforePurge = yield* store.post(ws, target(2));
              assert.isTrue(Option.isSome(mastodonBeforePurge));
              // Mastodon keeps two years.
              yield* store.purge(time("1977-01-09T10:15:00Z"));
              const mastodonAfterPurge = yield* store.post(ws, target(2));
              assert.isTrue(Option.isNone(mastodonAfterPurge));
              const again = yield* store.purge(time("1977-01-09T10:15:00Z"));
              assert.deepStrictEqual(again, { posts: 0, days: 0 });
            }),
        );

        it.effect(
          "a billed read's claim is held, given back, counted against the day's allowance, and purged",
          () =>
            Effect.gen(function* () {
              const claims = yield* ReadClaims;
              const ws = `ws-${unique()}`;
              const row = {
                claim: `${ws}/x:post:1@1975-02-01`,
                workspaceId: ws,
                day: "1975-02-01",
                month: "1975-02",
                round: 1,
                held: true,
                metered: false,
              };
              const initialClaim = yield* claims.get(row.claim);
              assert.isTrue(Option.isNone(initialClaim));
              yield* claims.put(row);
              yield* claims.put({ ...row, claim: `${ws}/x:post:2@1975-02-01` });
              const storedClaim = yield* claims.get(row.claim);
              assert.deepStrictEqual(storedClaim, Option.some(row));
              const usedAllowance = yield* claims.allowanceUsed(ws, "1975-02-01");
              assert.strictEqual(usedAllowance, 2);
              yield* claims.put({ ...row, held: false, round: 2 });
              const updatedClaim = yield* claims.get(row.claim);
              assert.deepStrictEqual(updatedClaim, Option.some({ ...row, held: false, round: 2 }));
              const purged = yield* claims.purgeBefore("1975-02-02");
              assert.isAtLeast(purged, 2);
              const claimAfterPurge = yield* claims.get(row.claim);
              assert.isTrue(Option.isNone(claimAfterPurge));
            }),
        );
      });
    },
  );
}
