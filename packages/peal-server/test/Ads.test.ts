import * as Domain from "@alchemy.run/domain";
import { assert, describe, it } from "@effect/vitest";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Headers from "effect/http/Headers";
import * as Layer from "effect/Layer";
import * as Redacted from "effect/Redacted";
import * as Ref from "effect/Ref";
import * as Schedule from "effect/Schedule";
import { adAccountIdOf } from "peal-domain-ads/AdAccount/AdAccount.id";
import { ConnectionId } from "peal-domain-ads/AdAccount/Connection.id";
import { Announcements as AdsAnnouncements } from "peal-domain-ads/Announcements";
import { BoostId } from "peal-domain-ads/Boost/Boost.id";
import { InternalApi as AdsInternalApi } from "peal-domain-ads/InternalApi.api";
import { MemberApi as AdsApi } from "peal-domain-ads/MemberApi.api";
import type { Modes } from "peal-domain-ads/Mode";
import { Currency } from "peal-domain-ads/Money";
import { NetworkAccountId } from "peal-domain-ads/Network";
import { Posts } from "peal-domain-ads/Placement/Posts.external";
import { TimeZone } from "peal-domain-ads/TimeZone";
import type { PostState } from "peal-domain-publishing/Post/PostState";
import { type Actor, member, system } from "peal-domain-shared/Actor";
import { Audited } from "peal-domain-shared/Audit.middleware";
import { PostId } from "peal-domain-shared/Post.id";
import { PostTargetId } from "peal-domain-shared/PostTarget.id";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { UserId } from "peal-domain-shared/User.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { hostAds, MemoryAdsStores } from "../src/Ads/AdsHost.ts";
import { fixedModes, modesConfig } from "../src/Ads/AdsSettings.ts";
import { ConnectionTokens } from "../src/Ads/ConnectionTokens.ts";
import { DrizzleAdsStores } from "../src/Ads/DrizzleStores.ts";
import { eraseWorkspace } from "../src/Ads/Erasure.ts";
import { FakeNetwork, FakeNetworkLive } from "../src/Ads/FakeNetwork.ts";
import { ManagedAds } from "../src/Ads/ManagedAds.ts";
import { NetworkAdapters } from "../src/Ads/NetworkAdapter.ts";
import { promotableOf } from "../src/Ads/PostsLive.ts";
import { AdsSignIn, AdsSignInLive } from "../src/Ads/SignIn.ts";
import { purge, sweep } from "../src/Ads/Sweep.ts";
import { MemorySignInStore } from "../src/Platforms/Connect/SignInStore.ts";
import { tokenCipherOf } from "../src/SocialAccounts/TokenCipher.ts";
import { MemoryTokenRows } from "../src/SocialAccounts/TokenRows.ts";
import { TokenVaultLive } from "../src/SocialAccounts/TokenVault.ts";
import { byText } from "./order.ts";
import { databaseMissing, databaseUrl, Migrated, url } from "./stores/support.ts";
import { actingAs } from "./support.ts";

// The ads model hosted with the server's own implementations of its ports,
// over Domain.InMemory, called through its Apis as members and as the
// server: the fake network stands in for Meta, and a fake publishing holds
// the post. Synthetic ids, names and amounts only.

/** Publishing as the placement sees it: every post promotable, each hold and release counted. */
class HeldPosts extends Context.Service<
  HeldPosts,
  Ref.Ref<{ readonly holds: number; readonly releases: number }>
>()("Test/Ads/HeldPosts") {}

const HeldPostsLive = Layer.effect(HeldPosts, Ref.make({ holds: 0, releases: 0 }));

const FakePosts = Posts.toLayer(
  Effect.gen(function* () {
    const held = yield* HeldPosts;
    return {
      hold: () =>
        Ref.update(held, (n) => ({ ...n, holds: n.holds + 1 })).pipe(
          Effect.as({
            platform: "facebook" as const,
            platformPostId: "fake-page-post-1",
            socialAccountId: SocialAccountId.make("social-account-synthetic"),
          }),
        ),
      release: () => Ref.update(held, (n) => ({ ...n, releases: n.releases + 1 })),
    };
  }),
);

/** An `Audited` that records nothing: the audit logs are another model's test. */
const PassThrough = Layer.succeed(Audited, (effect) => effect);

// Made-up keys of 32 bytes: never a real keyring.
const keyring = `k1:${Buffer.alloc(32, 7).toString("base64")}`;

const spendMeta: Modes = { meta: "spend", google: "read" };

const stores = {
  memory: MemoryAdsStores,
  postgres: DrizzleAdsStores(url).pipe(Layer.provide(Migrated)),
} as const;

/** The ads model, hosted as `hostAds` hosts it, with the fakes, for one test. */
/**
 * Billing's managed ads as a test sets them: paused or not (`paused`), and
 * every count the sweep asked, by account.
 */
const meter = {
  paused: null as { readonly reason: string; readonly resetsAt: DateTime.Utc } | null,
  counted: [] as Array<{ readonly adAccountId: string; readonly running: ReadonlyArray<string> }>,
};
const managedAds = Layer.succeed(
  ManagedAds,
  ManagedAds.of({
    allowance: () => Effect.sync(() => ({ paused: meter.paused })),
    count: (adAccountId, running) =>
      Effect.sync(() => void meter.counted.push({ adAccountId, running })).pipe(Effect.as(0)),
  }),
);

const world = (where: keyof typeof stores, modes: Modes = spendMeta) => {
  const fake = FakeNetworkLive;
  const adapters = Layer.effect(
    NetworkAdapters,
    Effect.map(FakeNetwork, (network) =>
      NetworkAdapters.of({ of: (name) => network.adapter(name) }),
    ),
  ).pipe(Layer.provide(fake));
  const held = HeldPostsLive;
  const host = hostAds({
    shared: Layer.mergeAll(Domain.InMemory, stores[where]),
    member: Layer.mergeAll(actingAs(system("ads-test")), PassThrough),
    posts: Layer.mergeAll(
      FakePosts.pipe(Layer.provide(held)),
      Layer.succeed(AdsAnnouncements, AdsAnnouncements.of({ announce: () => Effect.void })),
    ),
    vault: TokenVaultLive.pipe(
      Layer.provide(Layer.mergeAll(MemoryTokenRows, tokenCipherOf(keyring))),
    ),
    adapters,
    modes: fixedModes(modes),
    managed: managedAds,
  });
  return Layer.mergeAll(host.ads, host.clients, host.sweeping, fake, held);
};

/** The members' Api as one actor calls it, in process. */
const adsAs = (actor: Actor) =>
  AdsApi.pipe(
    Domain.protocolInProcess,
    Layer.build,
    Effect.flatMap((protocol) => Effect.provide(AdsApi.client, protocol)),
    Effect.provide(actingAs(actor)),
  );

/** Reads until `done` holds, every 50 ms for up to 15 seconds; fails when it never does. */
const waitFor = <A, E, R>(read: Effect.Effect<A, E, R>, done: (a: A) => boolean) =>
  read.pipe(
    Effect.repeat({ schedule: Schedule.spaced("50 millis"), until: done, times: 300 }),
    Effect.filterOrFail(done, () => new Error("never came to pass")),
    Effect.orDie,
  );

const eur = Currency.make("EUR");
const session = { _tag: "Session", secondFactor: false } as const;
const ownerPermissions = ["ads:read", "ads:manage", "ads:spend", "ads:authorize"];

let runs = 0;

/**
 * A workspace whose owner signed in to Meta, connected one ad account and
 * allowed it to spend `ceiling` a month, once the account's row is in the
 * index the network adapter reads.
 */
const connected = (ceiling: number) =>
  Effect.gen(function* () {
    runs += 1;
    const n = `${Date.now()}${runs}`;
    const workspaceId = WorkspaceId.make(`ws-ads-${n}`);
    const ownerId = UserId.make(`user-owner-${n}`);
    const networkAccountId = NetworkAccountId.make(`meta:${n}`);
    const adAccountId = adAccountIdOf(workspaceId, networkAccountId);
    const connectionId = ConnectionId.make(`connection-${n}`);
    const tokens = yield* ConnectionTokens;
    yield* tokens.save(connectionId, "meta", Redacted.make(`synthetic-token-${n}`));
    const internal = yield* AdsInternalApi.Client;
    yield* internal.RecordSignIn({ connectionId, workspaceId, network: "meta", userId: ownerId });
    yield* internal.ConnectAdAccount({
      adAccountId,
      connectionId,
      connectedBy: ownerId,
      name: "Synthetic ads",
      currency: eur,
      timeZone: TimeZone.make("Europe/Paris"),
      status: "active",
    });
    const owner = yield* adsAs(member(workspaceId, ownerPermissions, ownerId, session));
    yield* owner.AllowSpending({ adAccountId, ceiling: { amount: ceiling, currency: eur } });
    yield* waitFor(owner.Accounts({}), (page) =>
      page.entries.some((row) => row.adAccountId === adAccountId),
    );
    return {
      workspaceId,
      adAccountId,
      networkAccountId,
      connectionId,
      owner,
      token: `synthetic-token-${n}`,
    };
  });

/** A boost of the workspace's post, a lifetime budget of `amount` over three days from now. */
const boostOf = (adAccountId: ReturnType<typeof adAccountIdOf>, boostId: BoostId, amount: number) =>
  Effect.map(DateTime.now, (now) => ({
    boostId,
    adAccountId,
    postId: PostId.make("post-synthetic"),
    targetId: PostTargetId.make("target-synthetic"),
    budget: { _tag: "Lifetime" as const, amount },
    currency: eur,
    startsAt: null,
    endsAt: DateTime.add(now, { days: 3 }),
    targeting: { countries: ["CA"], ageMin: 18, ageMax: 65 },
    specialAdCategory: "none" as const,
    beneficiary: null,
    payer: null,
  }));

const statusOf = (owner: Effect.Success<ReturnType<typeof adsAs>>, boostId: BoostId) =>
  Effect.map(
    owner.Boosts({}),
    (page) => page.entries.find((row) => row.boostId === boostId)?.status,
  );

const spendingCalls = Effect.map(
  Effect.flatMap(FakeNetwork, (fake) => fake.calls),
  (calls) =>
    calls.filter(
      (call) => call.op === "setRunning" && call.object === "campaign" && call.running === true,
    ).length,
);

for (const where of ["memory", "postgres"] as const) {
  const available = where === "memory" || databaseUrl !== "";
  describe.skipIf(!available)(
    `ads, hosted: ${where}${available ? "" : ` (${databaseMissing})`}`,
    () => {
      it.live(
        "two boosts that each fit the ceiling but not together, asked at the same instant, end with exactly one placed",
        () =>
          Effect.gen(function* () {
            const { adAccountId, owner } = yield* connected(3_000);
            const first = BoostId.make(`boost-a-${runs}`);
            const second = BoostId.make(`boost-b-${runs}`);
            const asked = yield* Effect.all(
              [
                Effect.exit(
                  Effect.flatMap(boostOf(adAccountId, first, 2_000), (input) =>
                    owner.RequestBoost(input),
                  ),
                ),
                Effect.exit(
                  Effect.flatMap(boostOf(adAccountId, second, 2_000), (input) =>
                    owner.RequestBoost(input),
                  ),
                ),
              ],
              { concurrency: "unbounded" },
            );
            const accepted = asked.filter(Exit.isSuccess);
            assert.strictEqual(accepted.length, 1);
            const refused = asked.find(Exit.isFailure);
            assert.isDefined(refused);
            assert.include(
              String(
                refused === undefined
                  ? ""
                  : Exit.isFailure(refused)
                    ? JSON.stringify(refused.cause)
                    : "",
              ),
              "CeilingExceeded",
            );

            const placed = Exit.isSuccess(asked[0] ?? Exit.void) ? first : second;
            yield* waitFor(statusOf(owner, placed), (status) => status === "Active");
            const fake = yield* FakeNetwork;
            const objects = yield* fake.objects;
            assert.deepStrictEqual(
              objects.map((each) => [each.boostId, each.object, each.running]).sort(byText),
              [
                [placed, "ad", true],
                [placed, "adSet", true],
                [placed, "campaign", true],
              ],
            );
            assert.strictEqual(yield* spendingCalls, 1);
            // The refused boost was never recorded, nor sent.
            const listed = yield* owner.Boosts({});
            assert.deepStrictEqual(
              listed.entries.map((row) => row.boostId),
              [placed],
            );
            assert.strictEqual((yield* Ref.get(yield* HeldPosts)).holds, 1);
          }).pipe(Effect.scoped, Effect.provide(world(where))),
        60_000,
      );

      it.live(
        "a boost asked while billing has the workspace's managed ads paused is refused, and nothing is recorded or sent",
        () =>
          Effect.gen(function* () {
            const { adAccountId, owner } = yield* connected(3_000);
            const boostId = BoostId.make(`boost-paused-${runs}`);
            meter.paused = {
              reason: "paymentMethodRequired",
              resetsAt: DateTime.makeUnsafe("2027-01-01T00:00:00Z"),
            };
            const exit = yield* Effect.exit(
              owner.RequestBoost(yield* boostOf(adAccountId, boostId, 2_000)),
            ).pipe(Effect.ensuring(Effect.sync(() => (meter.paused = null))));
            assert.isTrue(
              Exit.isFailure(exit) && JSON.stringify(exit.cause).includes("LimitReached"),
            );
            assert.isUndefined(yield* statusOf(owner, boostId));
            // Room again: the same boost goes through.
            yield* owner.RequestBoost(yield* boostOf(adAccountId, boostId, 2_000));
            yield* waitFor(statusOf(owner, boostId), (status) => status === "Active");
          }).pipe(Effect.scoped, Effect.provide(world(where))),
        60_000,
      );

      it.live(
        "a lost answer on the spending call ends unconfirmed, still counted, and nothing is sent again",
        () =>
          Effect.gen(function* () {
            const fake = yield* FakeNetwork;
            // The network takes the spending call and its answer is lost; looking it up cannot tell.
            yield* fake.next(
              { op: "setRunning", object: "campaign", running: true },
              { _tag: "lose", acted: true },
            );
            yield* fake.next({ op: "isRunning", object: "campaign" }, { _tag: "unknown" }, 10);
            const { adAccountId, owner, token } = yield* connected(3_000);
            const boostId = BoostId.make(`boost-lost-${runs}`);
            yield* owner.RequestBoost(yield* boostOf(adAccountId, boostId, 2_000));
            yield* waitFor(statusOf(owner, boostId), (status) => status === "Unconfirmed");
            assert.strictEqual(yield* spendingCalls, 1);
            // Still counted: a boost that fits only if it were not is refused.
            const exit = yield* Effect.exit(
              owner.RequestBoost(
                yield* boostOf(adAccountId, BoostId.make(`boost-more-${runs}`), 1_500),
              ),
            );
            assert.isTrue(
              Exit.isFailure(exit) && JSON.stringify(exit.cause).includes("CeilingExceeded"),
            );
            // Some time on, Peal has still not touched it.
            yield* Effect.sleep("300 millis");
            assert.strictEqual(yield* spendingCalls, 1);
            assert.strictEqual(yield* statusOf(owner, boostId), "Unconfirmed");
            const details = yield* owner.Details.get(boostId);
            assert.strictEqual(
              details?._tag === "Asked" ? details.status._tag : null,
              "Unconfirmed",
            );
            // Every call carried the connection's own token.
            assert.isTrue((yield* fake.tokens).every((each) => each === token));
            // The post stays held while the boost may spend.
            assert.strictEqual((yield* Ref.get(yield* HeldPosts)).releases, 0);
          }).pipe(Effect.scoped, Effect.provide(world(where))),
        60_000,
      );

      it.live(
        "the sweep reads each connected account through its gate, saves what it read, and records what the network says of it, its spend cap too",
        () =>
          Effect.gen(function* () {
            const fake = yield* FakeNetwork;
            const { adAccountId, connectionId, networkAccountId, owner, workspaceId } =
              yield* connected(3_000);
            // The workspace's sign-ins list the owner's, working.
            const signIns = yield* owner.SignIns.get(workspaceId);
            assert.deepInclude(signIns?.signIns[connectionId], {
              network: "meta",
              access: "working",
            });
            yield* fake.readsAs(networkAccountId, {
              campaigns: [
                { campaignId: "c-1", name: "Synthetic campaign", status: "active" },
                { campaignId: "c-2", name: "Synthetic held campaign", status: "paused" },
                { campaignId: "c-3", name: "Synthetic campaign in review", status: "inReview" },
              ],
              days: [
                {
                  objectId: "ad-1",
                  day: "2026-11-29",
                  spend: 120,
                  impressions: 1_000,
                  reach: 800,
                  clicks: 12,
                  results: null,
                },
              ],
              complete: true,
            });
            yield* fake.describeAs(networkAccountId, {
              currency: eur,
              status: "disabled",
              spendCap: 500_000,
              amountSpent: 123_456,
            });
            const now = new Date(Date.now() + 1_000);
            const ran = yield* sweep(now);
            assert.isAtLeast(ran.read, 1);
            const campaigns = yield* owner.Campaigns({ adAccountId });
            assert.deepStrictEqual(
              campaigns.entries.map((each) => each.campaignId),
              ["c-1", "c-2", "c-3"],
            );
            // Each campaign running or in review is counted on billing's managed ads meter.
            assert.deepStrictEqual(
              meter.counted
                .filter((each) => each.adAccountId === adAccountId)
                .map((each) => each.running),
              [["c-1", "c-3"]],
            );
            // The status the network gave reaches the model.
            const listed = yield* waitFor(owner.Accounts({}), (page) =>
              page.entries.some(
                (row) => row.adAccountId === adAccountId && row.status === "disabled",
              ),
            );
            // With the spend cap set at the network and what it spent against it, as read.
            assert.deepInclude(
              listed.entries.find((row) => row.adAccountId === adAccountId),
              { spendCap: 500_000, amountSpent: 123_456 },
            );
            // Read, it is not due again before its turn.
            const again = yield* sweep(now);
            assert.strictEqual(again.read, 0);
            // A refused token puts the account off, and marks the connection.
            yield* fake.next({ op: "describe" }, { _tag: "tokenRejected" });
            const later = new Date(now.getTime() + 7 * 3_600_000);
            const describedBefore = (yield* fake.calls).filter(
              (call) => call.op === "describe" && call.networkAccountId === networkAccountId,
            ).length;
            const refused = yield* sweep(later);
            // Other tests' accounts may share a Postgres: count this one's calls.
            assert.isAtLeast(refused.failed, 1);
            const described = (yield* fake.calls).filter(
              (call) => call.op === "describe" && call.networkAccountId === networkAccountId,
            );
            assert.strictEqual(described.length, describedBefore + 1);
            // The refused token stopped the read before it asked for anything else.
            assert.strictEqual(
              (yield* fake.calls).filter(
                (call) => call.op === "read" && call.networkAccountId === networkAccountId,
              ).length,
              1,
            );
            assert.isAtLeast(yield* purge(later), 0);
          }).pipe(Effect.scoped, Effect.provide(world(where))),
        60_000,
      );

      it.live(
        "erasing a workspace is refused while a boost may spend; once none may, it forgets what was read, the token and the accounts",
        () =>
          Effect.gen(function* () {
            const { workspaceId, adAccountId, connectionId, owner } = yield* connected(3_000);
            const boostId = BoostId.make(`boost-erase-${runs}`);
            yield* owner.RequestBoost(yield* boostOf(adAccountId, boostId, 2_000));
            yield* waitFor(statusOf(owner, boostId), (status) => status === "Active");
            const refused = yield* Effect.exit(eraseWorkspace(workspaceId));
            assert.isTrue(Exit.isFailure(refused));
            yield* owner.StopBoost({ boostId });
            yield* waitFor(statusOf(owner, boostId), (status) => status === "Stopped");
            yield* eraseWorkspace(workspaceId);
            assert.deepStrictEqual((yield* owner.Accounts({})).entries, []);
            const tokens = yield* ConnectionTokens;
            assert.isTrue((yield* tokens.current(connectionId))._tag === "None");
            // The boost stays, a record of money spent.
            assert.strictEqual(yield* statusOf(owner, boostId), "Stopped");
          }).pipe(Effect.scoped, Effect.provide(world(where))),
        60_000,
      );
    },
  );
}

/** The sign-in as one member's requests reach it: the members' Api acts as them. */
const signInAs = (actor: Actor) =>
  Effect.gen(function* () {
    const client = yield* adsAs(actor);
    const context = yield* Layer.build(
      AdsSignInLive.pipe(Layer.provide(Layer.succeed(AdsApi.Client, client))),
    );
    return Context.get(context, AdsSignIn);
  });

/** The failure's tag, or null when it succeeded. */
const tagOf = <A, E extends { readonly _tag: string }, R>(effect: Effect.Effect<A, E, R>) =>
  Effect.map(Effect.flip(effect), (error) => error._tag).pipe(Effect.orElseSucceed(() => null));

describe("connecting ad accounts through a sign-in", () => {
  const signedInWorld = () => {
    const base = world("memory");
    // The adapters again, over the same fake: the sign-in reads them beside the model's sweep.
    const adapters = Layer.effect(
      NetworkAdapters,
      Effect.map(FakeNetwork, (network) =>
        NetworkAdapters.of({ of: (name) => network.adapter(name) }),
      ),
    );
    // One store of sign-ins for every member's requests, as the server keeps one.
    return Layer.mergeAll(MemorySignInStore, tokenCipherOf(keyring)).pipe(
      Layer.provideMerge(Layer.provideMerge(adapters, base)),
    );
  };

  it.live(
    "a member with ads:manage signs in, picks an account the network listed, and it is connected and read",
    () =>
      Effect.gen(function* () {
        runs += 1;
        const workspaceId = WorkspaceId.make(`ws-sign-in-${Date.now()}${runs}`);
        const ownerId = UserId.make(`user-owner-sign-in-${runs}`);
        const owner = member(workspaceId, ownerPermissions, ownerId, session);
        const signIn = yield* signInAs(owner);
        const started = yield* signIn.start(Headers.empty, "meta");
        const url = new URL(started.url);
        assert.strictEqual(
          url.searchParams.get("redirect_uri"),
          "http://localhost:8787/connect/ads/meta/callback",
        );
        const state = url.searchParams.get("state") ?? "";
        assert.notStrictEqual(state, "");

        // Another member of the workspace cannot finish the owner's sign-in; the state is spent either way.
        const other = yield* signInAs(
          member(workspaceId, ownerPermissions, UserId.make("user-other"), session),
        );
        assert.strictEqual(
          yield* tagOf(
            other.callback(Headers.empty, "meta", { state, code: "synthetic-code", error: null }),
          ),
          "SignInFailed",
        );
        assert.strictEqual(
          yield* tagOf(
            signIn.callback(Headers.empty, "meta", { state, code: "synthetic-code", error: null }),
          ),
          "SignInFailed",
        );

        const again =
          new URL((yield* signIn.start(Headers.empty, "meta")).url).searchParams.get("state") ?? "";
        const listing = yield* signIn.callback(Headers.empty, "meta", {
          state: again,
          code: "synthetic-code",
          error: null,
        });
        assert.deepStrictEqual(listing.accounts, [
          {
            networkAccountId: NetworkAccountId.make("meta:2001"),
            name: "Synthetic ad account",
            currency: eur,
            timeZone: TimeZone.make("Europe/Paris"),
            status: "active",
            connectable: true,
          },
        ]);
        assert.strictEqual(
          yield* tagOf(
            signIn.choose(Headers.empty, "meta", {
              selection: listing.selection,
              picked: ["meta:9999"],
            }),
          ),
          "NotOffered",
        );

        const again2 =
          new URL((yield* signIn.start(Headers.empty, "meta")).url).searchParams.get("state") ?? "";
        const second = yield* signIn.callback(Headers.empty, "meta", {
          state: again2,
          code: "synthetic-code",
          error: null,
        });
        const chosen = yield* signIn.choose(Headers.empty, "meta", {
          selection: second.selection,
          picked: ["meta:2001"],
        });
        const adAccountId = adAccountIdOf(workspaceId, NetworkAccountId.make("meta:2001"));
        assert.deepStrictEqual(chosen.adAccountIds, [adAccountId]);

        const reader = yield* adsAs(owner);
        yield* waitFor(reader.Accounts({}), (page) =>
          page.entries.some((row) => row.adAccountId === adAccountId),
        );
        // The token the network gave is the one the account's calls carry.
        const tokens = yield* ConnectionTokens;
        const accounts = yield* reader.Accounts({});
        const connectionId = accounts.entries.find(
          (row) => row.adAccountId === adAccountId,
        )?.connectionId;
        assert.isDefined(connectionId);
        const token = connectionId === undefined ? undefined : yield* tokens.current(connectionId);
        assert.strictEqual(
          token?._tag === "Some" ? Redacted.value(token.value) : null,
          "synthetic-token-synthetic-code",
        );
      }).pipe(Effect.scoped, Effect.provide(signedInWorld())),
    60_000,
  );

  it.live(
    "an API key and a sign-in the person refused at the network are refused; Google, read only, may be signed in to",
    () =>
      Effect.gen(function* () {
        runs += 1;
        const workspaceId = WorkspaceId.make(`ws-sign-in-refused-${Date.now()}${runs}`);
        const viaKey = yield* signInAs(
          member(workspaceId, ownerPermissions, "user-key", {
            _tag: "ApiKey",
            keyId: "key-synthetic",
          }),
        );
        assert.strictEqual(yield* tagOf(viaKey.start(Headers.empty, "meta")), "PersonRequired");
        const owner = yield* signInAs(member(workspaceId, ownerPermissions, "user-owner", session));
        const state =
          new URL((yield* owner.start(Headers.empty, "meta")).url).searchParams.get("state") ?? "";
        assert.strictEqual(
          yield* tagOf(
            owner.callback(Headers.empty, "meta", { state, code: null, error: "access_denied" }),
          ),
          "SignInFailed",
        );
        assert.strictEqual(yield* tagOf(owner.start(Headers.empty, "google")), null);
      }).pipe(Effect.scoped, Effect.provide(signedInWorld())),
    60_000,
  );
});

describe("the operator's ads settings", () => {
  const read = (settings: Record<string, string>) =>
    Effect.exit(
      modesConfig.pipe(Effect.provide(ConfigProvider.layer(ConfigProvider.fromUnknown(settings)))),
    );

  it.effect("off unless set, Meta unless the networks are named, and Google Ads never spends", () =>
    Effect.gen(function* () {
      assert.deepStrictEqual(yield* read({}), Exit.succeed({ meta: "off", google: "off" }));
      assert.deepStrictEqual(
        yield* read({ PEAL_ADS: " " }),
        Exit.succeed({ meta: "off", google: "off" }),
      );
      assert.deepStrictEqual(
        yield* read({ PEAL_ADS: "spend" }),
        Exit.succeed({ meta: "spend", google: "off" }),
      );
      assert.deepStrictEqual(
        yield* read({ PEAL_ADS: "spend", PEAL_ADS_NETWORKS: "google, meta" }),
        Exit.succeed({ meta: "spend", google: "read" }),
      );
      assert.deepStrictEqual(
        yield* read({ PEAL_ADS: "read", PEAL_ADS_NETWORKS: "google" }),
        Exit.succeed({ meta: "off", google: "read" }),
      );
    }),
  );

  it.effect("anything else stops the server", () =>
    Effect.gen(function* () {
      assert.isTrue(Exit.isFailure(yield* read({ PEAL_ADS: "maybe" })));
      assert.isTrue(
        Exit.isFailure(yield* read({ PEAL_ADS: "read", PEAL_ADS_NETWORKS: "meta,tiktok" })),
      );
    }),
  );
});

describe("what publishing holds for a boost", () => {
  const ws = WorkspaceId.make("ws-synthetic");
  const targetId = PostTargetId.make("target-synthetic");
  const socialAccountId = SocialAccountId.make("social-account-synthetic");
  const at = DateTime.makeUnsafe("2026-11-30T09:00:00Z");
  const post = (status: unknown, options?: unknown): PostState =>
    ({
      _tag: "Created",
      workspaceId: ws,
      authorId: null,
      content: { parts: [] },
      targets: [
        {
          targetId,
          socialAccountId,
          round: 1,
          liveParts: [],
          calls: [],
          dueAt: null,
          status,
          ...(options === undefined ? {} : { options }),
        },
      ],
      revision: 1,
      requests: 0,
      approvedSubject: null,
      status: { _tag: "Draft" },
    }) as unknown as PostState;
  const published = {
    _tag: "Published",
    publishedAt: at,
    platformPostId: "page-post-1",
    permalink: null,
    keptPrivate: false,
    thumbnailNotSet: false,
  };

  it("a published feed post of the workspace is promotable, by the id of its first part", () => {
    assert.deepStrictEqual(promotableOf(post(published), ws, targetId), {
      _tag: "Promotable",
      socialAccountId,
      platformPostId: "page-post-1",
    });
    assert.strictEqual(
      promotableOf(post(published, { platform: "facebook", format: "feed" }), ws, targetId)._tag,
      "Promotable",
    );
  });

  it("another workspace's, an unknown target, one not published, a story or a reel are not", () => {
    const reason = (state: PostState, workspaceId = ws) => {
      const found = promotableOf(state, workspaceId, targetId);
      return found._tag === "Refused" ? found.reason : null;
    };
    assert.strictEqual(reason(post(published), WorkspaceId.make("ws-other")), "notFound");
    assert.strictEqual(reason({ _tag: "Absent" }), "notFound");
    assert.strictEqual(reason(post({ _tag: "Pending" })), "notPublished");
    assert.strictEqual(reason(post({ ...published, platformPostId: null })), "notPublished");
    assert.strictEqual(
      reason(post(published, { platform: "facebook", format: "story" })),
      "notFeedPost",
    );
    assert.strictEqual(
      reason(post(published, { platform: "instagram", format: "reel" })),
      "notFeedPost",
    );
  });
});
