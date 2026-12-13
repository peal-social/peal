import * as Domain from "@alchemy.run/domain";
import { assert, describe, it } from "@effect/vitest";
import { RuntimeContext } from "alchemy";
import * as Cause from "effect/Cause";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as Headers from "effect/http/Headers";
import * as Layer from "effect/Layer";
import * as Redacted from "effect/Redacted";
import { AccountIndex } from "peal-domain-ads/AdAccount/AccountIndex";
import { AccountLedger } from "peal-domain-ads/AdAccount/AccountLedger.projection";
import { AdAccount } from "peal-domain-ads/AdAccount/AdAccount.aggregate";
import { adAccountIdOf } from "peal-domain-ads/AdAccount/AdAccount.id";
import {
  AccountName,
  AdAccountConnected,
} from "peal-domain-ads/AdAccount/ConnectAdAccount.command";
import { ConnectionId } from "peal-domain-ads/AdAccount/Connection.id";
import { MemberApi as AdsApi } from "peal-domain-ads/MemberApi.api";
import { modesOf } from "peal-domain-ads/Mode";
import { NetworkAccountId } from "peal-domain-ads/Network";
import { Insights, MemoryInsights } from "peal-domain-ads/Reads/Insights";
import { Syncing, SyncingLive } from "peal-domain-ads/Reads/Syncing.policy";
import { TimeZone } from "peal-domain-ads/TimeZone";
import type { PostState } from "peal-domain-publishing/Post/PostState";
import type { Target as PostTarget } from "peal-domain-publishing/Post/Target";
import { type Actor, member } from "peal-domain-shared/Actor";
import { PostTargetId } from "peal-domain-shared/PostTarget.id";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { UserId } from "peal-domain-shared/User.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { modesConfig } from "../src/Ads/AdsSettings.ts";
import { ConnectionTokens } from "../src/Ads/ConnectionTokens.ts";
import { FakeNetwork } from "../src/Ads/FakeNetwork.ts";
import { NetworkAdapters } from "../src/Ads/NetworkAdapter.ts";
import { Reaching } from "../src/Ads/NetworkLive.ts";
import { promotableOf } from "../src/Ads/PostsLive.ts";
import { AdsSignIn, AdsSignInLive } from "../src/Ads/SignIn.ts";
import { sweep } from "../src/Ads/Sweep.ts";
import { MemorySignInStore } from "../src/Platforms/Connect/SignInStore.ts";
import { tokenCipherOf } from "../src/SocialAccounts/TokenCipher.ts";
import {
  adsAs,
  connected,
  eur,
  keyring,
  nextRun,
  ownerPermissions,
  registerHostedAdsTests,
  session,
  waitFor,
  world,
} from "./ads-support.ts";

registerHostedAdsTests("memory");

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
        const run = nextRun();
        const workspaceId = WorkspaceId.make(`ws-sign-in-${Date.now()}${run}`);
        const ownerId = UserId.make(`user-owner-sign-in-${run}`);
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
        const otherError = yield* tagOf(
          other.callback(Headers.empty, "meta", { state, code: "synthetic-code", error: null }),
        );
        assert.strictEqual(otherError, "SignInFailed");
        const replayError = yield* tagOf(
          signIn.callback(Headers.empty, "meta", { state, code: "synthetic-code", error: null }),
        );
        assert.strictEqual(replayError, "SignInFailed");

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
        const chooseError = yield* tagOf(
          signIn.choose(Headers.empty, "meta", {
            selection: listing.selection,
            picked: ["meta:9999"],
          }),
        );
        assert.strictEqual(chooseError, "NotOffered");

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
        const run = nextRun();
        const workspaceId = WorkspaceId.make(`ws-sign-in-refused-${Date.now()}${run}`);
        const viaKey = yield* signInAs(
          member(workspaceId, ownerPermissions, "user-key", {
            _tag: "ApiKey",
            keyId: "key-synthetic",
          }),
        );
        const apiKeyError = yield* tagOf(viaKey.start(Headers.empty, "meta"));
        assert.strictEqual(apiKeyError, "PersonRequired");
        const owner = yield* signInAs(member(workspaceId, ownerPermissions, "user-owner", session));
        const state =
          new URL((yield* owner.start(Headers.empty, "meta")).url).searchParams.get("state") ?? "";
        const deniedError = yield* tagOf(
          owner.callback(Headers.empty, "meta", { state, code: null, error: "access_denied" }),
        );
        assert.strictEqual(deniedError, "SignInFailed");
        const googleStartError = yield* tagOf(owner.start(Headers.empty, "google"));
        assert.strictEqual(googleStartError, null);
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
      const unset = yield* read({});
      assert.deepStrictEqual(unset, Exit.succeed(modesOf({})));
      const blank = yield* read({ PEAL_ADS: " " });
      assert.deepStrictEqual(blank, Exit.succeed(modesOf({})));
      const defaultSpend = yield* read({ PEAL_ADS: "spend" });
      assert.deepStrictEqual(defaultSpend, Exit.succeed(modesOf({ meta: "spend" })));
      const googleAndMeta = yield* read({ PEAL_ADS: "spend", PEAL_ADS_NETWORKS: "google, meta" });
      assert.deepStrictEqual(
        googleAndMeta,
        Exit.succeed(modesOf({ meta: "spend", google: "read" })),
      );
      const googleOnly = yield* read({ PEAL_ADS: "read", PEAL_ADS_NETWORKS: "google" });
      assert.deepStrictEqual(googleOnly, Exit.succeed(modesOf({ google: "read" })));
    }),
  );

  it.effect("anything else stops the server", () =>
    Effect.gen(function* () {
      const badMode = yield* read({ PEAL_ADS: "maybe" });
      assert.isTrue(Exit.isFailure(badMode));
      const badNetwork = yield* read({ PEAL_ADS: "read", PEAL_ADS_NETWORKS: "meta,unknownnet" });
      assert.isTrue(Exit.isFailure(badNetwork));
    }),
  );
});

describe("what publishing holds for a boost", () => {
  const ws = WorkspaceId.make("ws-synthetic");
  const targetId = PostTargetId.make("target-synthetic");
  const socialAccountId = SocialAccountId.make("social-account-synthetic");
  const at = DateTime.makeUnsafe("2026-11-30T09:00:00Z");
  const post = (status: PostTarget["status"], options?: PostTarget["options"]): PostState => ({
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
  });
  const published: PostTarget["status"] = {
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
      reason(post(published, { platform: "facebook", format: "reel" })),
      "notFeedPost",
    );
    assert.strictEqual(
      reason(post(published, { platform: "instagram", format: "story" })),
      "notFeedPost",
    );
  });
});

describe("ads sweep vs forgetting", () => {
  it.live(
    "disconnecting an ad account while a sweep is reading does not resurrect it in sweeps or insights",
    () =>
      Effect.gen(function* () {
        const { adAccountId, networkAccountId, owner } = yield* connected(3_000);
        const insights = yield* Insights;
        const fake = yield* FakeNetwork;
        const baseReaching = yield* Reaching;
        yield* fake.readsAs(networkAccountId, {
          campaigns: [{ campaignId: "c-race", name: "Synthetic race campaign", status: "active" }],
          days: [],
          complete: true,
        });
        yield* fake.describeAs(networkAccountId, {
          currency: eur,
          status: "active",
          spendCap: 100_000,
          amountSpent: 1_000,
        });

        const enteredRead = yield* Deferred.make<void>();
        const resumeRead = yield* Deferred.make<void>();
        const pausedReaching = Reaching.of({
          reach: (netId, accountId) =>
            Effect.map(baseReaching.reach(netId, accountId), ({ adapter, reach }) => ({
              reach,
              adapter: {
                ...adapter,
                read: (input) =>
                  Effect.gen(function* () {
                    yield* Deferred.succeed(enteredRead, undefined);
                    yield* Deferred.await(resumeRead);
                    return yield* adapter.read(input);
                  }),
              },
            })),
        });

        const now = new Date(Date.now() + 1_000);
        yield* waitFor(insights.due(now, 100), (due) => due.includes(adAccountId));

        // Start sweep; it pauses inside adapter.read().
        const sweepFiber = yield* Effect.forkChild(
          sweep(now).pipe(Effect.provideService(Reaching, pausedReaching)),
        );
        yield* Deferred.await(enteredRead);

        // Concurrently disconnect the account and wait for AccountIndex + Forgetting to clear it.
        yield* owner.DisconnectAdAccount({ adAccountId });
        yield* waitFor(owner.Accounts({}), (page) =>
          page.entries.every((row) => row.adAccountId !== adAccountId),
        );
        yield* waitFor(insights.due(new Date("2999-01-01T00:00:00Z"), 100), (due) =>
          due.every((id) => id !== adAccountId),
        );

        // Let the in-flight sweep finish.
        yield* Deferred.succeed(resumeRead, undefined);
        const ran = yield* Fiber.join(sweepFiber);
        assert.strictEqual(ran.read, 0);

        // Must NOT resurrect the forgotten account in sweeps, campaigns, or facts.
        const dueAfterSweep = yield* insights.due(new Date("2999-01-01T00:00:00Z"), 100);
        assert.notInclude(dueAfterSweep, adAccountId);
        assert.deepStrictEqual(
          (yield* insights.campaigns(adAccountId, { after: null, take: 10 })).entries,
          [],
        );
        assert.strictEqual((yield* insights.described([adAccountId])).size, 0);
      }).pipe(Effect.scoped, Effect.provide(world("memory"))),
    30_000,
  );

  it.live(
    "a stale sweep row whose account is no longer connected in AccountIndex is forgotten instead of looping every 5 minutes",
    () =>
      Effect.gen(function* () {
        const { adAccountId, workspaceId, owner } = yield* connected(3_000);
        const insights = yield* Insights;
        const index = yield* AccountIndex;
        const now = new Date(Date.now() + 1_000);

        yield* owner.DisconnectAdAccount({ adAccountId });
        yield* waitFor(
          index.ofWorkspace(workspaceId),
          (rows) => rows.find((r) => r.adAccountId === adAccountId)?.connected === false,
        );
        yield* waitFor(insights.due(new Date("2999-01-01T00:00:00Z"), 100), (due) =>
          due.every((id) => id !== adAccountId),
        );

        // Inject a stale sweep row (e.g. from an out-of-order schedule or pre-fix resurrection).
        yield* insights.schedule(workspaceId, adAccountId, now);
        const dueBeforeSweep = yield* insights.due(now, 100);
        assert.include(dueBeforeSweep, adAccountId);

        const ran = yield* sweep(now);
        assert.strictEqual(ran.read, 0);
        // Must be deleted rather than rescheduled 5 minutes later.
        const dueAfterSweep = yield* insights.due(new Date("2999-01-01T00:00:00Z"), 100);
        assert.notInclude(dueAfterSweep, adAccountId);
      }).pipe(Effect.scoped, Effect.provide(world("memory"))),
    30_000,
  );

  it.effect(
    "Syncing fails without scheduling when AccountLedger times out, then schedules once the ledger catches up",
    () =>
      Effect.gen(function* () {
        let caughtUp = false;
        const workspaceId = WorkspaceId.make("ws-sync-retry-synthetic");
        const networkAccountId = NetworkAccountId.make("meta:4001");
        const adAccountId = adAccountIdOf(workspaceId, networkAccountId);
        const connectionId = ConnectionId.make("conn-sync-retry-synthetic");
        const connectedBy = UserId.make("user-sync-retry-synthetic");
        const event = AdAccountConnected.make({
          workspaceId,
          connectionId,
          connectedBy,
          name: AccountName.make("Synthetic sync retry account"),
          currency: eur,
          timeZone: TimeZone.make("Europe/Paris"),
          status: "active",
        });
        const stream = `AdAccount:${adAccountId}`;
        const adAccountLayer = Layer.mock(AdAccount, {
          get: () =>
            Effect.succeed({
              _tag: "Connected" as const,
              workspaceId: event.workspaceId,
              connectionId: event.connectionId,
              connectedBy: event.connectedBy,
              name: event.name,
              currency: event.currency,
              timeZone: event.timeZone,
              status: event.status,
            }),
        });
        const ledgerLayer = Layer.succeed(AccountLedger.Progress, {
          history: Effect.succeed({ complete: true }),
          caughtUp: (receipt) =>
            caughtUp
              ? Effect.void
              : Effect.fail(
                  Domain.ConsistencyTimeout.make({
                    view: "AccountLedger",
                    key: adAccountId,
                    stream: receipt.stream,
                    version: receipt.version,
                  }),
                ),
        });
        const at = DateTime.makeUnsafe("2026-11-30T10:00:00Z");
        const ref = AdAccount.ref(adAccountId);
        const trigger = {
          key: ref,
          route: undefined,
          source: ref,
          event,
          envelope: { stream, seq: 1, at, commandId: "cmd-sync-retry-1" },
          state: undefined,
        } as Parameters<Syncing["Service"]>[0];

        yield* Effect.gen(function* () {
          const handle = yield* Syncing;
          const insights = yield* Insights;

          // While AccountLedger lags, Syncing must die with ConsistencyTimeout and NOT schedule prematurely.
          const first = yield* Effect.exit(handle(trigger));
          assert.isTrue(Exit.isFailure(first));
          if (Exit.isFailure(first)) {
            const err = Cause.squash(first.cause) as { readonly _tag?: string };
            assert.strictEqual(err._tag, "ConsistencyTimeout");
          }
          const dueBeforeCatchUp = yield* insights.due(new Date("2026-11-30T10:00:01Z"), 10);
          assert.deepStrictEqual(dueBeforeCatchUp, []);

          // Once AccountLedger catches up, retrying the delivery schedules the sweep row.
          caughtUp = true;
          yield* handle(trigger);
          const dueAfterCatchUp = yield* insights.due(new Date("2026-11-30T10:00:01Z"), 10);
          assert.deepStrictEqual(dueAfterCatchUp, [adAccountId]);
        }).pipe(
          Effect.provide([
            SyncingLive.pipe(
              Layer.provideMerge(MemoryInsights),
              Layer.provide(Layer.mergeAll(adAccountLayer, ledgerLayer)),
            ),
            RuntimeContext.phantom,
          ]),
        );
      }),
  );
});
