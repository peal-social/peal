import { assert, describe, it } from "@effect/vitest";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Headers from "effect/http/Headers";
import * as Layer from "effect/Layer";
import * as Redacted from "effect/Redacted";
import { adAccountIdOf } from "peal-domain-ads/AdAccount/AdAccount.id";
import { MemberApi as AdsApi } from "peal-domain-ads/MemberApi.api";
import { NetworkAccountId } from "peal-domain-ads/Network";
import { TimeZone } from "peal-domain-ads/TimeZone";
import type { PostState } from "peal-domain-publishing/Post/PostState";
import { type Actor, member } from "peal-domain-shared/Actor";
import { PostTargetId } from "peal-domain-shared/PostTarget.id";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { UserId } from "peal-domain-shared/User.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { modesConfig } from "../src/Ads/AdsSettings.ts";
import { ConnectionTokens } from "../src/Ads/ConnectionTokens.ts";
import { FakeNetwork } from "../src/Ads/FakeNetwork.ts";
import { NetworkAdapters } from "../src/Ads/NetworkAdapter.ts";
import { promotableOf } from "../src/Ads/PostsLive.ts";
import { AdsSignIn, AdsSignInLive } from "../src/Ads/SignIn.ts";
import { MemorySignInStore } from "../src/Platforms/Connect/SignInStore.ts";
import { tokenCipherOf } from "../src/SocialAccounts/TokenCipher.ts";
import {
  adsAs,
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
        const run = nextRun();
        const workspaceId = WorkspaceId.make(`ws-sign-in-refused-${Date.now()}${run}`);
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
