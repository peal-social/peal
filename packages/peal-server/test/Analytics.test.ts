import * as Domain from "@alchemy.run/domain";
import * as InMemory from "@alchemy.run/domain/InMemory";
import { assert, describe, it } from "@effect/vitest";
import { RuntimeContext } from "alchemy";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Headers from "effect/http/Headers";
import * as Layer from "effect/Layer";
import * as Predicate from "effect/Predicate";
import * as Schedule from "effect/Schedule";
import * as Stream from "effect/Stream";
import { InternalApi as AnalyticsInternalApi } from "peal-domain-analytics/InternalApi.api";
import { MemberApi as AnalyticsApi } from "peal-domain-analytics/MemberApi.api";
import type { PostMetrics } from "peal-domain-analytics/Metrics";
import {
  firstPostRefresh,
  firstSocialAccountRefresh,
  postMinuteOf,
} from "peal-domain-analytics/Schedule";
import { Usage } from "peal-domain-analytics/Usage.external";
import { Likes } from "peal-domain-publishing/FollowUps/Likes.external";
import { member } from "peal-domain-shared/Actor";
import { CalendarDay, calendarDayOf } from "peal-domain-shared/CalendarDay";
import { PostId } from "peal-domain-shared/Post.id";
import { PostTargetId } from "peal-domain-shared/PostTarget.id";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { InternalApi as SocialAccountsInternalApi } from "peal-domain-social-accounts/InternalApi.api";
import { Generation } from "peal-domain-social-accounts/Token/Generation";
import {
  type AnalyticsStores,
  DrizzleAnalyticsStores,
  hostAnalytics,
  MemoryAnalyticsStores,
} from "../src/Analytics/AnalyticsHost.ts";
import { exportColumns, exportLines } from "../src/Analytics/Export.ts";
import { FakeMetrics } from "../src/Analytics/FakeMetrics.ts";
import { eraseWorkspace, trackConnected, trackLive } from "../src/Analytics/Reactions.ts";
import { MemoryReadClaims } from "../src/Analytics/ReadClaims.ts";
import { UsageLive } from "../src/Analytics/UsageLive.ts";
import { pealInMemory } from "../src/PealLive.ts";
import { claimOf } from "../src/SocialAccounts/Connect.ts";
import { TokenVault } from "../src/SocialAccounts/TokenVault.ts";
import { databaseMissing, databaseUrl, Migrated, unique, url } from "./stores/support.ts";
import { actingAs, apart } from "./support.ts";

// Analytics hosted end to end, in process: a social account connected
// through the social accounts model, announced to analytics; a post that
// went live, refreshed on its slot through the gate and the fake
// platform's metrics; the reports, publishing's likes, the purge and the
// erasure. Analytics' own platform runs on a clock the test moves, so a
// refresh due at the account's slot fires when the test says. Synthetic
// ids and tokens only.

const settings = (over: Record<string, string> = {}) =>
  ConfigProvider.layer(
    ConfigProvider.fromUnknown({
      INDEX_DATABASE_URL: databaseUrl === "" ? "postgres://unused" : databaseUrl,
      ...over,
    }),
  );

const metrics = (likes: number): PostMetrics => ({
  likes,
  comments: 1,
  shares: 2,
  quotes: null,
  impressions: 30,
  clicks: null,
  reach: null,
  saves: null,
  views: null,
});

/**
 * The social accounts model's internal client for a member of the test's
 * workspace who connects accounts: its own in-process protocol over the
 * social accounts host alone (a protocol reads the one model in its
 * scope), built in the same Layer as the world, so it shares that host.
 */
class Connector extends Context.Service<
  Connector,
  { readonly accounts: Effect.Success<typeof SocialAccountsInternalApi.client> }
>()("test/Analytics/Connector") {}

/** Everything for one test: the other models in memory, and analytics on a platform whose clock the test moves. */
const worldOf = (stores: Layer.Layer<AnalyticsStores>, ws: WorkspaceId, start: string) => {
  const server = pealInMemory();
  const clock = { now: Date.parse(start) };
  const platform = InMemory.make({ now: () => clock.now });
  const connector = Layer.effect(
    Connector,
    Effect.map(SocialAccountsInternalApi.client, (accounts) => ({ accounts })),
  ).pipe(
    Layer.provide(
      Domain.protocolInProcess(SocialAccountsInternalApi).pipe(
        // The member's own session first: the host's would ask for a sign-in.
        Layer.provide(actingAs(member(ws, ["social-accounts:connect"]))),
        Layer.provide(server.socialAccounts),
      ),
    ),
    Layer.provide(actingAs(member(ws, ["social-accounts:connect"]))),
  );
  // The server, built apart: it hosts analytics too, and the test's own copy
  // (on the test's clock) must share none of it.
  const peal = apart(Layer.mergeAll(server.clients, connector));
  // The fake platform's metrics reader is the server's (its outside's), which the test sets.
  const host = hostAnalytics(
    Layer.mergeAll(platform.layer, stores, peal),
    actingAs(member(ws, ["analytics:read"])),
    peal,
  );
  const layer = Layer.mergeAll(peal, host.clients, host.likes);
  return { layer, clock, control: platform.control };
};

/** A social account connected on the fake platform by a member of `ws`, admitted once billing found it a place. */
const connect = (ws: WorkspaceId, name: string) =>
  Effect.gen(function* () {
    const { accounts } = yield* Connector;
    const vault = yield* TokenVault;
    const accountId = SocialAccountId.make(`acc_${name}`);
    const secret = { accessToken: `synthetic-fake-token-${name}`, refreshToken: null };
    const generation = yield* vault.save(accountId, "mastodon", secret, "signIn");
    const claim = yield* claimOf(ws, "mastodon", `fake-${name}`);
    yield* accounts
      .ConnectAccount(
        {
          accountId,
          claim,
          workspaceId: ws,
          platform: "mastodon",
          login: null,
          platformAccountId: `fake-${name}`,
          handle: `@${name}@fake.invalid`,
          displayName: null,
          avatarUrl: null,
          scopes: [],
          lifetime: { _tag: "Lasting" },
          generation: Generation.make(generation),
        },
        { consistency: "strong" },
      )
      .pipe(Effect.orDie);
    const reads = yield* SocialAccountsInternalApi.Client;
    yield* until(
      reads.Access.get(accountId, { atLeast: [] }),
      (access) => access !== null && access._tag === "Connected",
    );

    return { accountId, claim };
  });

/**
 * Reads until it succeeds with what `done` wants, for 20 seconds at most:
 * projections and policies catch up just after a command, later on a busy
 * machine.
 */
const until = <A, E, R>(read: Effect.Effect<A, E, R>, done: (a: A) => boolean) =>
  Effect.exit(read).pipe(
    Effect.repeat({
      schedule: Schedule.spaced("20 millis"),
      until: (exit) => Exit.isSuccess(exit) && done(exit.value),
      times: 1000,
    }),
    Effect.flatten,
  );

/**
 * A name whose social account's posts are refreshed on `minute` past each
 * hour (its own refresh half an hour later): a post published, or an
 * account tracked, on that minute is due the instant it is announced.
 */
const nameOnMinute = (minute: number) => {
  for (;;) {
    const name = unique();
    if (postMinuteOf(`acc_${name}`) === minute) return name;
  }
};

/**
 * When the post goes live and the account is tracked, and the account's
 * name: anywhere in the hour, or on the slot itself, where the first
 * refresh is due before the ledgers have written the rows it saves into.
 */
const cases = [
  {
    title:
      "a connected account and its post are refreshed through the gate, reported, liked and erased",
    start: "2026-11-20T10:15:00Z",
    name: unique,
  },
  {
    title: "a post published on its account's slot keeps its first reading",
    start: "2026-11-20T10:15:00Z",
    name: () => nameOnMinute(15),
  },
  {
    title: "an account tracked on its slot keeps its first reading",
    start: "2026-11-20T10:45:00Z",
    name: () => nameOnMinute(15),
  },
];

const stores = {
  memory: [MemoryAnalyticsStores, true] as const,
  postgres: [
    DrizzleAnalyticsStores(url).pipe(Layer.provide(Migrated), Layer.orDie),
    databaseUrl !== "",
  ] as const,
};

for (const [where, [store, available]] of Object.entries(stores)) {
  describe.skipIf(!available)(
    `analytics hosted: ${where}${available ? "" : ` (${databaseMissing})`}`,
    () => {
      for (const { title, start, name: nameOf } of cases)
        it.live(
          title,
          () => {
            const ws = WorkspaceId.make(`ws-analytics-${unique()}`);
            const world = worldOf(store, ws, start);
            const moveTo = (iso: string | DateTime.Utc) =>
              Effect.gen(function* () {
                world.clock.now = Predicate.isString(iso)
                  ? Date.parse(iso)
                  : DateTime.toEpochMillis(iso);
                yield* world.control.drain;
              });
            return Effect.gen(function* () {
              const name = nameOf();
              const { accountId, claim } = yield* connect(ws, name);
              const fake = yield* FakeMetrics;
              yield* fake.setPost(`status-${name}`, metrics(7));
              yield* fake.setSocialAccount(accountId, {
                counters: { followers: 42, following: 3, posts: 10 },
                days: [{ day: CalendarDay.make("2026-11-19"), views: 120, reach: null }],
              });

              // The social accounts model announced it; publishing announced the post live.
              yield* trackConnected({
                socialAccountId: accountId,
                workspaceId: ws,
                platform: "mastodon",
                claim,
              });
              const publishedAt = DateTime.makeUnsafe(world.clock.now);
              const targetId = PostTargetId.make(`target-${name}`);
              yield* trackLive({
                targetId,
                postId: PostId.make(`post-${name}`),
                workspaceId: ws,
                socialAccountId: accountId,
                platform: "mastodon",
                platformPostId: `status-${name}`,
                permalink: null,
                publishedAt,
                story: false,
              });
              // A story, and a post on a site, are never tracked.
              yield* trackLive({
                targetId: PostTargetId.make(`story-${name}`),
                postId: PostId.make(`post-${name}`),
                workspaceId: ws,
                socialAccountId: accountId,
                platform: "mastodon",
                platformPostId: `story-${name}`,
                permalink: null,
                publishedAt,
                story: true,
              });
              // A post on an account the social accounts model does not know: its first refresh finds it gone.
              const stray = PostTargetId.make(`stray-${name}`);
              yield* trackLive({
                targetId: stray,
                postId: PostId.make(`stray-${name}`),
                workspaceId: ws,
                socialAccountId: SocialAccountId.make(`acc_unknown_${name}`),
                platform: "mastodon",
                platformPostId: `stray-${name}`,
                permalink: null,
                publishedAt,
                story: false,
              });

              // The first slots, the post's, the account's and the stray post's, in the order they come:
              // the clock never goes back, so a refresh armed after the clock passed its slot is due at once.
              // Nothing waits for the ledgers: a refresh is armed only once they hold the row it saves into.
              const analytics = yield* AnalyticsApi.Client;
              const today = calendarDayOf(publishedAt);
              const slots = [
                firstPostRefresh(publishedAt, accountId),
                firstSocialAccountRefresh(publishedAt, accountId),
                firstPostRefresh(publishedAt, SocialAccountId.make(`acc_unknown_${name}`)),
              ].sort((a, b) => DateTime.toEpochMillis(a) - DateTime.toEpochMillis(b));
              for (const slot of slots) yield* moveTo(slot);

              const post = yield* until(
                analytics.PostSnapshots({ targetId }),
                (p) => p.latest !== null,
              );
              assert.deepStrictEqual(post.latest, metrics(7));
              assert.strictEqual(post.snapshots.length, 1);
              const storyExit = yield* Effect.exit(
                analytics.PostSnapshots({ targetId: PostTargetId.make(`story-${name}`) }),
              );
              assert.strictEqual(Exit.isFailure(storyExit), true);
              const gone = yield* until(
                analytics.PostSnapshots({ targetId: stray }),
                (p) => p.untracked !== null,
              );
              assert.strictEqual(gone.untracked, "disconnected");

              const summary = yield* until(analytics.Summary({ from: today, to: today }), (s) =>
                s.socialAccounts.some((line) => line.followers !== null),
              );
              assert.deepStrictEqual(
                summary.socialAccounts.map((line) => [
                  line.socialAccountId,
                  line.followers,
                  line.totals.likes,
                  line.totals.impressions,
                ]),
                [[accountId, 42, 7, 30]],
              );
              const days = yield* analytics
                .Days({ from: CalendarDay.make("2026-11-19"), to: today })
                .pipe(Effect.orDie);
              assert.deepStrictEqual(
                days.days.map((d) => [d.day, d.followers, d.views]),
                [
                  ["2026-11-19", null, 120],
                  [today, 42, null],
                ],
              );
              const page = yield* analytics.Posts({ from: today, to: today }).pipe(Effect.orDie);
              assert.deepStrictEqual(
                page.posts.map((p) => p.targetId).sort(),
                [stray, targetId].sort(),
              );

              // Publishing's follow-up rules read the likes analytics last counted.
              const likes = yield* Likes;
              const countedLikes = yield* likes.count({
                socialAccountId: accountId,
                platformPostId: `status-${name}`,
              });
              assert.deepStrictEqual(countedLikes, {
                _tag: "Counted",
                likes: 7,
              });
              const missingLikes = yield* likes.count({
                socialAccountId: accountId,
                platformPostId: "status-never",
              });
              assert.deepStrictEqual(missingLikes, {
                _tag: "NotCounted",
              });
              const internal = yield* AnalyticsInternalApi.Client;
              const internalLikes = yield* internal
                .PostLikes({ socialAccountId: accountId, platformPostId: `status-${name}` })
                .pipe(Effect.orDie);
              assert.deepStrictEqual(internalLikes, { likes: 7 });

              // The report as files: a CSV line a post after the header, and a JSON line a day.
              const csv = yield* Stream.runCollect(
                exportLines("posts", "csv", { from: today, to: today }, Headers.empty),
              );
              assert.strictEqual(csv.length, 3);
              assert.strictEqual(
                csv[0],
                `${exportColumns.posts.map((column) => `"${column}"`).join(",")}\r\n`,
              );
              assert.isTrue(
                csv.some((line) => line.includes(`"${targetId}"`) && line.includes(",7,1,2,,30,")),
              );
              const json = yield* Stream.runCollect(
                exportLines("days", "ndjson", { from: today, to: today }, Headers.empty),
              );
              assert.deepStrictEqual(
                json.map((line) => JSON.parse(line)),
                [
                  {
                    date: today,
                    socialAccountId: accountId,
                    platform: "mastodon",
                    followers: 42,
                    following: 3,
                    posts: 10,
                    views: null,
                    reach: null,
                  },
                ],
              );

              // The workspace is erased: nothing of it is reported again.
              yield* eraseWorkspace(ws);
              yield* world.control.drain;
              const erased = yield* until(
                analytics.Posts({ from: today, to: today }),
                (p) => p.posts.length === 0,
              );
              assert.deepStrictEqual(erased.posts, []);
              const after = yield* until(
                analytics.Summary({ from: today, to: today }),
                (summary) => summary.socialAccounts.length === 0,
              );
              assert.deepStrictEqual(after.socialAccounts, []);
            }).pipe(
              Effect.scoped,
              Effect.provide([world.layer.pipe(Layer.provide(settings())), RuntimeContext.phantom]),
            );
          },
          60_000,
        );
    },
  );
}

describe("X's reads, claimed before X is asked", () => {
  const usageWith = (over: Record<string, string>) => {
    const peal = pealInMemory();
    // Calling an external system's service outside a policy runs it as the platform would: with a runtime context.
    return Layer.mergeAll(
      UsageLive.pipe(
        Layer.provide(Layer.mergeAll(peal.clients, MemoryReadClaims)),
        Layer.provide(settings(over)),
      ),
      RuntimeContext.phantom,
    );
  };
  const ws = WorkspaceId.make("ws-x-reads");
  const claim = (resource: string) => `${ws}/x:post:${resource}@2026-11-20`;

  it.live("are refused while the operator has not turned them on", () =>
    Effect.gen(function* () {
      const usage = yield* Usage;
      const refused = yield* Effect.flip(
        usage.claim({ claim: claim("1"), workspaceId: ws, kind: "post" }),
      );
      assert.strictEqual(refused._tag, "ReadsOff");
    }).pipe(Effect.provide(usageWith({}))),
  );

  it.live(
    "where the server does not bill, count once a day against the operator's allowance, given back or not",
    () =>
      Effect.gen(function* () {
        const usage = yield* Usage;
        const firstClaim = yield* usage.claim({ claim: claim("1"), workspaceId: ws, kind: "post" });
        assert.deepStrictEqual(firstClaim, { fresh: true });
        const repeatClaim = yield* usage.claim({
          claim: claim("1"),
          workspaceId: ws,
          kind: "post",
        });
        assert.deepStrictEqual(repeatClaim, { fresh: false });
        yield* usage.giveBack({ claim: claim("1"), workspaceId: ws });
        // The allowance counted it: the day's one read is spent.
        const afterGiveBack = yield* usage.claim({
          claim: claim("1"),
          workspaceId: ws,
          kind: "post",
        });
        assert.deepStrictEqual(afterGiveBack, { fresh: false });
        const spent = yield* Effect.flip(
          usage.claim({ claim: claim("2"), workspaceId: ws, kind: "post" }),
        );
        assert.strictEqual(spent._tag, "NoRoom");
      }).pipe(Effect.provide(usageWith({ X_ANALYTICS: "true", X_ANALYTICS_DAILY_READS: "1" }))),
  );

  it.live("where the server bills, a workspace with no room on the meter is refused", () =>
    Effect.gen(function* () {
      const usage = yield* Usage;
      const refused = yield* Effect.flip(
        usage.claim({ claim: claim("1"), workspaceId: ws, kind: "post" }),
      );
      assert.strictEqual(refused._tag, "NoRoom");
    }).pipe(
      Effect.provide(
        usageWith({ X_ANALYTICS: "true", STRIPE_SECRET_KEY: "sk_test_synthetic_analytics" }),
      ),
    ),
  );
});
