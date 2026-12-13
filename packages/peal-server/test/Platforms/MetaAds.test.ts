import * as Domain from "@alchemy.run/domain";
import { assert, describe, it } from "@effect/vitest";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";
import { adAccountIdOf } from "peal-domain-ads/AdAccount/AdAccount.id";
import { ConnectionId } from "peal-domain-ads/AdAccount/Connection.id";
import { Announcements as AdsAnnouncements } from "peal-domain-ads/Announcements";
import { BoostId } from "peal-domain-ads/Boost/Boost.id";
import { InternalApi as AdsInternalApi } from "peal-domain-ads/InternalApi.api";
import { MemberApi as AdsApi } from "peal-domain-ads/MemberApi.api";
import { Currency } from "peal-domain-ads/Money";
import { NetworkAccountId } from "peal-domain-ads/Network";
import { Posts } from "peal-domain-ads/Placement/Posts.external";
import { TimeZone } from "peal-domain-ads/TimeZone";
import { type Actor, member, system } from "peal-domain-shared/Actor";
import { Audited } from "peal-domain-shared/Audit.middleware";
import { PostId } from "peal-domain-shared/Post.id";
import { PostTargetId } from "peal-domain-shared/PostTarget.id";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { UserId } from "peal-domain-shared/User.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { hostAds, MemoryAdsStores } from "../../src/Ads/AdsHost.ts";
import { fixedModes } from "../../src/Ads/AdsSettings.ts";
import { ConnectionTokens } from "../../src/Ads/ConnectionTokens.ts";
import { type NetworkAdapter, NetworkAdapters } from "../../src/Ads/NetworkAdapter.ts";
import { type Placed, type Promoted, PromotedPosts } from "../../src/Ads/Placings.ts";
import {
  deauthorizeConnections,
  eraseConnections,
  splitHolders,
} from "../../src/Ads/PlatformUsers.ts";
import {
  metaAdsNetwork,
  minorUnitsOf,
  nameOf,
} from "../../src/Platforms/MetaAds/MetaAdsNetwork.ts";
import { tokenCipherOf } from "../../src/SocialAccounts/TokenCipher.ts";
import { MemoryTokenRows } from "../../src/SocialAccounts/TokenRows.ts";
import { TokenVault, TokenVaultLive } from "../../src/SocialAccounts/TokenVault.ts";
import { actingAs } from "../support.ts";
import { facebookPost, orderOf, placingOf } from "./adsSupport.ts";
import { fakeHttp } from "./fakeServers.ts";
import { fakeMarketing } from "./marketingFake.ts";
import { hosts, paramsOf } from "./metaFake.ts";
import { app } from "./metaSupport.ts";

// Meta's ad network against a fake of the Marketing API built from its
// reference: the sign-in and the accounts it reaches, an account's facts,
// a boost's objects made paused from what the `Placing` view holds, found
// again by name, turned on and off, a lost answer never sent again, the
// sweep's reads stopping at Meta's usage ceilings; then the ads model's
// placement saga over this adapter, end to end. Synthetic data only.

const redirectUri = "https://app.peal.test/connect/ads/meta/callback";

const setUp = (mode: "read" | "spend" = "spend", declined: ReadonlyArray<string> = []) =>
  Effect.gen(function* () {
    const marketing = fakeMarketing({ declined });
    const http = fakeHttp({ [hosts.facebookGraph]: marketing.handler });
    const context = yield* Layer.build(http.layer);
    const network = yield* metaAdsNetwork({ app, hosts, mode }).pipe(Effect.provide(context));

    const token = Redacted.make(marketing.userToken);
    const reach = { networkAccountId: NetworkAccountId.make(`meta:${marketing.accountId}`), token };
    return { marketing, http, network, reach };
  }).pipe(Effect.scoped);

const boostId = BoostId.make("boost-meta-synthetic");

/** An ad's creative as Graph read it: a JSON body's object, or a form's JSON text. */
const Creative = Schema.Record(Schema.String, Schema.Unknown);
const creativeOf = Schema.decodeUnknownSync(
  Schema.Union([Creative, Schema.fromJsonString(Creative)]),
);

/** The three objects of a boost, made in order, as the saga makes them. */
const makeAll = (
  network: NetworkAdapter,
  reach: { readonly networkAccountId: NetworkAccountId; readonly token: Redacted.Redacted<string> },
  placing: Placed,
) =>
  Effect.gen(function* () {
    const campaign = yield* network.create({
      ...reach,
      boostId,
      object: "campaign",
      parentId: null,
      placing,
    });
    const adSet = yield* network.create({
      ...reach,
      boostId,
      object: "adSet",
      parentId: campaign.objectId,
      placing,
    });
    const ad = yield* network.create({
      ...reach,
      boostId,
      object: "ad",
      parentId: adSet.objectId,
      placing,
    });

    return { campaign: campaign.objectId, adSet: adSet.objectId, ad: ad.objectId };
  });

describe("Meta's ad network", () => {
  it.effect(
    "signs in with Facebook Login for the ads permissions, and lists the accounts reached",
    () =>
      Effect.gen(function* () {
        const { marketing, network } = yield* setUp();
        const url = network.signIn.authorizationUrl({
          state: "synthetic-state",
          codeChallenge: "unused",
          redirectUri,
        });
        const params = new URL(url).searchParams;
        assert.strictEqual(
          params.get("scope"),
          "ads_read,ads_management,pages_show_list,pages_read_engagement,pages_manage_ads",
        );
        assert.strictEqual(params.get("auth_type"), "rerequest");
        const code = marketing.approve(url);
        const signedIn = yield* network.signIn.exchange({
          code,
          codeVerifier: Redacted.make("unused"),
          redirectUri,
        });
        assert.strictEqual(signedIn.person, "synthetic-ads-user-1");
        assert.strictEqual(Redacted.value(signedIn.token), marketing.userToken);
        // A code used twice is not traded again.
        const again = yield* network.signIn
          .exchange({ code, codeVerifier: Redacted.make("unused"), redirectUri })
          .pipe(Effect.flip);
        assert.strictEqual(
          again._tag === "SignInFailed" ? again.reason : again._tag,
          "codeRejected",
        );
        const listed = yield* network.signIn.accounts(signedIn.token);
        assert.isTrue(listed.complete);
        // An account without a currency Peal keeps is left out; one without a zone offered without one.
        assert.deepStrictEqual(
          listed.accounts.map((each) => [
            each.networkAccountId,
            each.name,
            each.currency,
            each.timeZone,
            each.status,
          ]),
          [
            ["meta:1234567890", "Synthetic ads", "EUR", "Europe/Paris", "active"],
            ["meta:2001", "No zone", "USD", null, "disabled"],
          ],
        );
        // Every Graph call carried the main app's proof (the fake refuses one without).
        assert.isTrue(
          marketing
            .requests()
            .filter((each) => !each.path.endsWith("/oauth/access_token"))
            .every((each) => each.query.has("appsecret_proof")),
        );
      }),
  );

  it.effect(
    "asks only to read where the operator reads, and a person who declined reading is refused",
    () =>
      Effect.gen(function* () {
        const { marketing, network } = yield* setUp("read", ["ads_read"]);
        const url = network.signIn.authorizationUrl({
          state: "s",
          codeChallenge: "unused",
          redirectUri,
        });
        assert.strictEqual(new URL(url).searchParams.get("scope"), "ads_read");
        const refused = yield* network.signIn
          .exchange({
            code: marketing.approve(url),
            codeVerifier: Redacted.make("unused"),
            redirectUri,
          })
          .pipe(Effect.flip);
        assert.strictEqual(
          refused._tag === "SignInFailed" ? refused.reason : refused._tag,
          "refused",
        );
      }),
  );

  it.effect("reads an account's facts: a cap of 0 is none, amounts in minor units", () =>
    Effect.gen(function* () {
      const { network, reach } = yield* setUp();
      const facts = yield* network.describe(reach);
      assert.deepStrictEqual(facts, {
        currency: Currency.make("EUR"),
        status: "active",
        spendCap: 500_000,
        amountSpent: 1_250,
      });
    }),
  );

  it.effect(
    "makes a boost's campaign, ad set and ad, each paused, from the order, the ad showing the Page's post",
    () =>
      Effect.gen(function* () {
        const { marketing, network, reach } = yield* setUp();
        const made = yield* makeAll(network, reach, placingOf());
        const [campaign, adSet, ad] = marketing.objects();
        assert.deepStrictEqual(
          [campaign?.id, adSet?.id, ad?.id],
          [made.campaign, made.adSet, made.ad],
        );
        // Every object paused, named after the boost.
        assert.isTrue(
          marketing
            .objects()
            .every((each) => each.status === "PAUSED" && each.name === nameOf(boostId)),
        );
        assert.strictEqual(campaign?.params["objective"], "OUTCOME_ENGAGEMENT");
        assert.deepStrictEqual(campaign?.params["special_ad_categories"], []);
        assert.strictEqual(String(adSet?.params["campaign_id"]), made.campaign);
        assert.strictEqual(String(adSet?.params["lifetime_budget"]), "2000");
        assert.strictEqual(adSet?.params["start_time"], "2026-12-02T10:00:00.000Z");
        assert.strictEqual(adSet?.params["end_time"], "2026-12-05T10:00:00.000Z");
        assert.deepStrictEqual(adSet?.params["targeting"], {
          geo_locations: { countries: ["FR", "BE"] },
          age_min: 25,
          age_max: 45,
          targeting_automation: { advantage_audience: 0 },
        });
        assert.strictEqual(adSet?.params["dsa_beneficiary"], "Synthetic Bakery");
        assert.strictEqual(adSet?.params["dsa_payor"], "Synthetic Bakery SAS");
        // The ad set's id past 2^53, kept exact.
        assert.strictEqual(ad?.params["adset_id"], made.adSet);
        const creative = creativeOf(ad?.params["creative"]);
        assert.strictEqual(creative["object_story_id"], "1001_55");
        assert.deepStrictEqual(creative["contextual_multi_ads"], { enroll_status: "OPT_OUT" });
        assert.deepStrictEqual(creative["degrees_of_freedom_spec"], {
          creative_features_spec: {
            product_extensions: { action_metadata: { type: "MANUAL" }, enroll_status: "OPT_OUT" },
          },
        });
      }),
  );

  it.effect(
    "a daily budget goes as the ad set's daily budget; an Instagram media runs as its linked Page",
    () =>
      Effect.gen(function* () {
        const { marketing, network, reach } = yield* setUp();
        const instagram: Promoted = {
          platform: "instagram",
          platformPostId: "17900000000000001",
          platformAccountId: marketing.instagramId,
        };
        yield* makeAll(
          network,
          reach,
          placingOf(instagram, orderOf({ budget: { _tag: "Daily", amount: 700 } })),
        );
        const [, adSet, ad] = marketing.objects();
        assert.strictEqual(String(adSet?.params["daily_budget"]), "700");
        assert.isUndefined(adSet?.params["lifetime_budget"]);
        const creative = creativeOf(ad?.params["creative"]);
        assert.deepStrictEqual(
          [
            creative["instagram_user_id"],
            creative["object_id"],
            creative["source_instagram_media_id"],
          ],
          [marketing.instagramId, marketing.pageId, "17900000000000001"],
        );
      }),
  );

  it.effect("an ad whose post publishing no longer names is refused, nothing sent", () =>
    Effect.gen(function* () {
      const { marketing, network, reach } = yield* setUp();
      const campaign = yield* network.create({
        ...reach,
        boostId,
        object: "campaign",
        parentId: null,
        placing: placingOf(null),
      });
      const adSet = yield* network.create({
        ...reach,
        boostId,
        object: "adSet",
        parentId: campaign.objectId,
        placing: placingOf(null),
      });
      const refused = yield* network
        .create({
          ...reach,
          boostId,
          object: "ad",
          parentId: adSet.objectId,
          placing: placingOf(null),
        })
        .pipe(Effect.flip);
      assert.strictEqual(
        refused._tag === "NetworkRefused" ? refused.kind : refused._tag,
        "postNotPromotable",
      );
      assert.strictEqual(marketing.objects().filter((each) => each.kind === "ad").length, 0);
    }),
  );

  it.effect(
    "a create whose answer was lost is unknown, and its object is then found by name, never made twice",
    () =>
      Effect.gen(function* () {
        const { http, marketing, network, reach } = yield* setUp();
        const before = yield* network.find({ ...reach, boostId, object: "campaign" });
        assert.deepStrictEqual(before, {
          _tag: "Absent",
        });
        yield* http.next(
          hosts.facebookGraph,
          (request) => request.method === "POST" && request.path.endsWith("/campaigns"),
          "loseAnswer",
        );
        const lost = yield* network
          .create({ ...reach, boostId, object: "campaign", parentId: null, placing: placingOf() })
          .pipe(Effect.flip);
        assert.strictEqual(lost._tag, "OutcomeUnknown");
        const found = yield* network.find({ ...reach, boostId, object: "campaign" });
        assert.deepStrictEqual(found, {
          _tag: "Found",
          objectId: marketing.objects()[0]?.id ?? "",
        });
        assert.strictEqual(marketing.objects().length, 1);
        // A connection cut once the request left: it may have landed.
        yield* http.next(
          hosts.facebookGraph,
          (request) => request.method === "POST",
          "unreachable",
        );
        const adSet = yield* network
          .create({
            ...reach,
            boostId,
            object: "adSet",
            parentId: marketing.objects()[0]?.id ?? null,
            placing: placingOf(),
          })
          .pipe(Effect.flip);
        assert.strictEqual(adSet._tag, "OutcomeUnknown");
      }),
  );

  it.effect(
    "turns objects on and off, reads them back, and a lost or failed answer is unknown, never a refusal",
    () =>
      Effect.gen(function* () {
        const { http, marketing, network, reach } = yield* setUp();
        const made = yield* makeAll(network, reach, placingOf());
        yield* network.setRunning({ ...reach, objectId: made.ad, running: true });
        const adStatus = yield* network.isRunning({ ...reach, objectId: made.ad });
        assert.deepStrictEqual(adStatus, {
          _tag: "Found",
          running: true,
        });
        const campaignStatus = yield* network.isRunning({ ...reach, objectId: made.campaign });
        assert.deepStrictEqual(campaignStatus, {
          _tag: "Found",
          running: false,
        });
        yield* http.next(
          hosts.facebookGraph,
          (request) => request.method === "POST" && request.path.endsWith(`/${made.campaign}`),
          "loseAnswer",
        );
        const lost = yield* network
          .setRunning({ ...reach, objectId: made.campaign, running: true })
          .pipe(Effect.flip);
        assert.strictEqual(lost._tag, "OutcomeUnknown");
        assert.strictEqual(marketing.statusCalls(made.campaign), 1);
        // Meta failing on it says nothing of what it did.
        marketing.failNext((request) => request.method === "POST", {
          status: 500,
          body: { error: { code: 2, is_transient: true } },
        });
        assert.strictEqual(
          (yield* network
            .setRunning({ ...reach, objectId: made.adSet, running: true })
            .pipe(Effect.flip))._tag,
          "OutcomeUnknown",
        );
        // A read Meta fails on cannot tell.
        marketing.statusReadsFail(true);
        assert.strictEqual(
          (yield* network.isRunning({ ...reach, objectId: made.ad }).pipe(Effect.flip))._tag,
          "NetworkUnavailable",
        );
      }),
  );

  it.effect(
    "Meta's refusals by code: a budget too low, a rate limit for now, a refused token",
    () =>
      Effect.gen(function* () {
        const { marketing, network, reach } = yield* setUp();
        const campaign = yield* network.create({
          ...reach,
          boostId,
          object: "campaign",
          parentId: null,
          placing: placingOf(),
        });
        marketing.failNext((request) => request.method === "POST", {
          status: 400,
          body: { error: { code: 100, error_subcode: 1_885_272 } },
        });
        const low = yield* network
          .create({
            ...reach,
            boostId,
            object: "adSet",
            parentId: campaign.objectId,
            placing: placingOf(),
          })
          .pipe(Effect.flip);
        assert.deepStrictEqual(low._tag === "NetworkRefused" ? [low.kind, low.code] : [low._tag], [
          "budgetTooLow",
          "graph100.1885272",
        ]);
        marketing.failNext(() => true, { status: 400, body: { error: { code: 17 } } });
        assert.strictEqual(
          (yield* network.describe(reach).pipe(Effect.flip))._tag,
          "NetworkUnavailable",
        );
        marketing.failNext(() => true, { status: 403, body: { error: { code: 200 } } });
        const permission = yield* network.describe(reach).pipe(Effect.flip);
        assert.strictEqual(
          permission._tag === "NetworkRefused" ? permission.kind : permission._tag,
          "permission",
        );
        marketing.revokeAll();
        assert.strictEqual(
          (yield* network.describe(reach).pipe(Effect.flip))._tag,
          "TokenRejected",
        );
        assert.strictEqual(
          (yield* network
            .setRunning({ ...reach, objectId: campaign.objectId, running: true })
            .pipe(Effect.flip))._tag,
          "TokenRejected",
        );
      }),
  );

  it.effect(
    "reads campaigns and each ad's and each campaign's days, spend rounded up to cents",
    () =>
      Effect.gen(function* () {
        const { marketing, network, reach } = yield* setUp();
        const made = yield* makeAll(network, reach, placingOf());
        marketing.insights.push(
          {
            campaign_id: made.campaign,
            date_start: "2026-11-28",
            date_stop: "2026-11-28",
            spend: "12.341",
            impressions: "1000",
            reach: "800",
            clicks: "12",
          },
          {
            ad_id: made.ad,
            date_start: "2026-11-28",
            date_stop: "2026-11-28",
            spend: "12.341",
            impressions: "1000",
            reach: "800",
            clicks: "12",
            actions: [{ action_type: "post_engagement", value: "40" }],
          },
          { ad_id: made.ad, date_start: "2026-11-29", spend: "not a number" },
        );
        const snapshot = yield* network.read({
          ...reach,
          adAccountId: orderOf().adAccountId,
          since: "2026-11-01",
        });
        assert.isTrue(snapshot.complete);
        assert.deepStrictEqual(snapshot.campaigns, [
          { campaignId: made.campaign, name: nameOf(boostId), status: "other" },
        ]);
        assert.deepStrictEqual(snapshot.days, [
          {
            objectId: made.campaign,
            day: "2026-11-28",
            spend: 1235,
            impressions: 1000,
            reach: 800,
            clicks: 12,
            results: null,
          },
          {
            objectId: made.ad,
            day: "2026-11-28",
            spend: 1235,
            impressions: 1000,
            reach: 800,
            clicks: 12,
            results: 40,
          },
        ]);
        const asked = marketing.requests().find((each) => each.path.endsWith("/insights"));
        assert.strictEqual(asked?.query.get("time_increment"), "1");
        assert.include(
          String(asked === undefined ? "" : paramsOf(asked)["time_range"]),
          "2026-11-01",
        );
      }),
  );

  it.effect("a read stops where Meta says its limits are near, and is then not complete", () =>
    Effect.gen(function* () {
      const { marketing, network, reach } = yield* setUp();
      marketing.usageAt(80);
      const snapshot = yield* network.read({
        ...reach,
        adAccountId: orderOf().adAccountId,
        since: "2026-11-01",
      });
      assert.isFalse(snapshot.complete);
      // The account read said the limits were near: no listing followed it.
      assert.isFalse(
        marketing
          .requests()
          .some((each) => each.path.endsWith("/campaigns") || each.path.endsWith("/insights")),
      );
    }),
  );

  it("counts spend in minor units by Meta's table, rounded up", () => {
    assert.strictEqual(minorUnitsOf("12.341", "EUR"), 1235);
    assert.strictEqual(minorUnitsOf("12", "JPY"), 12);
    assert.strictEqual(minorUnitsOf("12.1", "JPY"), 13);
    assert.isNull(minorUnitsOf("-1", "EUR"));
  });
});

// --- The placement saga over this adapter ----------------------------------

const FakePosts = Posts.toLayer(
  Effect.succeed({
    hold: () =>
      Effect.succeed({
        platform: "facebook" as const,
        platformPostId: "1001_55",
        socialAccountId: SocialAccountId.make("social-account-synthetic"),
      }),
    release: () => Effect.void,
  }),
);

const keyring = `k1:${Buffer.alloc(32, 7).toString("base64")}`;

const world = (
  marketing: ReturnType<typeof fakeMarketing>,
  http = fakeHttp({ [hosts.facebookGraph]: marketing.handler }),
) => {
  const adapters = Layer.effect(
    NetworkAdapters,
    Effect.map(metaAdsNetwork({ app, hosts, mode: "spend" }), (network) =>
      NetworkAdapters.of({ of: (name) => (name === "meta" ? network : undefined) }),
    ),
  ).pipe(Layer.provide(http.layer));
  // One vault for the host and the test: a Layer is shared by reference within a build.
  const vault = TokenVaultLive.pipe(
    Layer.provide(Layer.mergeAll(MemoryTokenRows, tokenCipherOf(keyring))),
  );
  const host = hostAds({
    shared: Layer.mergeAll(Domain.InMemory, MemoryAdsStores),
    member: Layer.mergeAll(
      actingAs(system("meta-ads-test")),
      Layer.succeed(Audited, (effect) => effect),
    ),
    posts: Layer.mergeAll(
      FakePosts,
      Layer.succeed(AdsAnnouncements, AdsAnnouncements.of({ announce: () => Effect.void })),
    ),
    vault,
    adapters,
    modes: fixedModes({ meta: "spend", google: "read" }),
    promoted: Layer.succeed(
      PromotedPosts,
      PromotedPosts.of({ of: () => Effect.succeed(facebookPost) }),
    ),
  });
  return Layer.mergeAll(host.ads, host.clients, host.sweeping, vault);
};

const adsAs = (actor: Actor) =>
  AdsApi.pipe(
    Domain.protocolInProcess,
    Layer.build,
    Effect.flatMap((protocol) => Effect.provide(AdsApi.client, protocol)),
    Effect.provide(actingAs(actor)),
  );

const waitFor = <A, E, R>(read: Effect.Effect<A, E, R>, done: (a: A) => boolean) =>
  read.pipe(
    Effect.repeat({ schedule: Schedule.spaced("50 millis"), until: done, times: 300 }),
    Effect.filterOrFail(done, () => new Error("never came to pass")),
    Effect.orDie,
  );

const eur = Currency.make("EUR");
let runs = 0;

/** A workspace whose owner connected the fake's ad account and allowed it to spend. */
const connected = (marketing: ReturnType<typeof fakeMarketing>) =>
  Effect.gen(function* () {
    runs += 1;
    const ws = WorkspaceId.make(`ws-meta-ads-${runs}`);
    const ownerId = UserId.make(`user-meta-owner-${runs}`);
    const networkAccountId = NetworkAccountId.make(`meta:${marketing.accountId}`);
    const adAccountId = adAccountIdOf(ws, networkAccountId);
    const connectionId = ConnectionId.make(`connection-meta-${runs}`);
    yield* (yield* ConnectionTokens).save(
      connectionId,
      "meta",
      Redacted.make(marketing.userToken),
      "synthetic-ads-user-1",
    );
    const internal = yield* AdsInternalApi.Client;
    yield* internal.RecordSignIn({
      connectionId,
      workspaceId: ws,
      network: "meta",
      userId: ownerId,
    });
    yield* internal.ConnectAdAccount({
      adAccountId,
      connectionId,
      connectedBy: ownerId,
      name: "Synthetic ads",
      currency: eur,
      timeZone: TimeZone.make("Europe/Paris"),
      status: "active",
    });
    const owner = yield* adsAs(
      member(ws, ["ads:read", "ads:manage", "ads:spend", "ads:authorize"], ownerId, {
        _tag: "Session",
        secondFactor: false,
      }),
    );
    yield* owner.AllowSpending({ adAccountId, ceiling: { amount: 10_000, currency: eur } });
    yield* waitFor(owner.Accounts({}), (page) =>
      page.entries.some((row) => row.adAccountId === adAccountId),
    );

    return { adAccountId, owner, connectionId };
  });

const boostOf = (adAccountId: ReturnType<typeof adAccountIdOf>, id: BoostId) =>
  Effect.map(DateTime.now, (now) => ({
    boostId: id,
    adAccountId,
    postId: PostId.make("post-synthetic"),
    targetId: PostTargetId.make("target-synthetic"),
    budget: { _tag: "Lifetime" as const, amount: 2_000 },
    currency: eur,
    startsAt: null,
    endsAt: DateTime.add(now, { days: 3 }),
    targeting: { countries: ["CA"], ageMin: 18, ageMax: 65 },
    specialAdCategory: "none" as const,
    beneficiary: null,
    payer: null,
  }));

const statusOf = (owner: Effect.Success<ReturnType<typeof adsAs>>, id: BoostId) =>
  Effect.map(owner.Boosts({}), (page) => page.entries.find((row) => row.boostId === id)?.status);

describe("a boost placed at Meta by the ads model", () => {
  it.live(
    "is made paused, turned on from the innermost out, and runs",
    () => {
      const marketing = fakeMarketing();
      return Effect.gen(function* () {
        const { adAccountId, owner } = yield* connected(marketing);
        const id = BoostId.make(`boost-meta-run-${runs}`);
        const boost = yield* boostOf(adAccountId, id);
        yield* owner.RequestBoost(boost);
        yield* waitFor(statusOf(owner, id), (status) => status === "Active");
        const objects = marketing.objects();
        assert.deepStrictEqual(
          objects.map((each) => [each.kind, each.status]),
          [
            ["campaign", "ACTIVE"],
            ["adSet", "ACTIVE"],
            ["ad", "ACTIVE"],
          ],
        );
        // Turned on ad, then ad set, then campaign: the campaign's is the one that spends, last.
        const activations = marketing
          .requests()
          .filter(
            (each) =>
              each.method === "POST" &&
              objects.some((object) => each.path.endsWith(`/${object.id}`)),
          )
          .map((each) => objects.find((object) => each.path.endsWith(`/${object.id}`))?.kind);
        assert.deepStrictEqual(activations, ["ad", "adSet", "campaign"]);
      }).pipe(Effect.scoped, Effect.provide(world(marketing)));
    },
    60_000,
  );

  it.live(
    "Meta's callbacks about the person who signed in reach their ad connection: a deauthorization marks it, a deletion drops its token",
    () => {
      const marketing = fakeMarketing();
      return Effect.gen(function* () {
        const { connectionId } = yield* connected(marketing);
        const vault = yield* TokenVault;
        // The connection is found by the person sealed with its token, beside the social accounts.
        const holders = yield* vault.holdersOf("facebook", "synthetic-ads-user-1");
        const { accounts, connections } = splitHolders(holders);
        assert.deepStrictEqual(accounts, []);
        assert.deepStrictEqual(
          connections.map((each) => each.connectionId),
          [connectionId],
        );
        const otherHolders = yield* vault.holdersOf("facebook", "another-user");
        assert.deepStrictEqual(otherHolders, []);
        // A deauthorization made before the last sign-in is not about this token.
        yield* deauthorizeConnections(connections, DateTime.makeUnsafe(0));
        yield* deauthorizeConnections(connections, null);
        yield* eraseConnections(connections, "synthetic-code");
        const connectionTokens = yield* ConnectionTokens;
        const currentToken = yield* connectionTokens.current(connectionId);
        assert.isTrue(Option.isNone(currentToken));
        const remainingHolders = yield* vault.holdersOf("facebook", "synthetic-ads-user-1");
        assert.deepStrictEqual(remainingHolders, []);
      }).pipe(Effect.scoped, Effect.provide(world(marketing)));
    },
    60_000,
  );

  it.live(
    "is paused, resumed and stopped at Meta, by its campaign",
    () => {
      const marketing = fakeMarketing();
      return Effect.gen(function* () {
        const { adAccountId, owner } = yield* connected(marketing);
        const id = BoostId.make(`boost-meta-pause-${runs}`);
        const boost = yield* boostOf(adAccountId, id);
        yield* owner.RequestBoost(boost);
        yield* waitFor(statusOf(owner, id), (status) => status === "Active");
        const campaign = () => marketing.objects().find((each) => each.kind === "campaign");
        yield* owner.PauseBoost({ boostId: id });
        yield* waitFor(statusOf(owner, id), (status) => status === "Paused");
        assert.strictEqual(campaign()?.status, "PAUSED");
        yield* owner.ResumeBoost({ boostId: id });
        yield* waitFor(statusOf(owner, id), (status) => status === "Active");
        assert.strictEqual(campaign()?.status, "ACTIVE");
        yield* owner.StopBoost({ boostId: id });
        yield* waitFor(statusOf(owner, id), (status) => status === "Stopped");
        assert.strictEqual(campaign()?.status, "PAUSED");
        // Only the campaign was paused and turned on again; what sits under it kept running.
        assert.isTrue(
          marketing
            .objects()
            .filter((each) => each.kind !== "campaign")
            .every((each) => each.status === "ACTIVE"),
        );
      }).pipe(Effect.scoped, Effect.provide(world(marketing)));
    },
    60_000,
  );

  it.live(
    "a lost answer on the campaign's activation that Meta cannot confirm leaves the boost unconfirmed, sent once",
    () => {
      const marketing = fakeMarketing();
      const http = fakeHttp({ [hosts.facebookGraph]: marketing.handler });
      return Effect.gen(function* () {
        const { adAccountId, owner } = yield* connected(marketing);
        const id = BoostId.make(`boost-meta-lost-${runs}`);
        const campaignOf = () => marketing.objects().find((each) => each.kind === "campaign");
        // The campaign's activation: Meta acts and the answer is lost; no status can be read back.
        yield* http.next(
          hosts.facebookGraph,
          (request) =>
            request.method === "POST" &&
            campaignOf() !== undefined &&
            request.path.endsWith(`/${campaignOf()?.id}`),
          "loseAnswer",
        );
        marketing.statusReadsFail(true);
        const boost = yield* boostOf(adAccountId, id);
        yield* owner.RequestBoost(boost);
        yield* waitFor(statusOf(owner, id), (status) => status === "Unconfirmed");
        const campaign = campaignOf();
        assert.strictEqual(campaign?.status, "ACTIVE");
        assert.strictEqual(marketing.statusCalls(campaign?.id ?? ""), 1);
        // Some time on, Peal has still not touched it.
        yield* Effect.sleep("300 millis");
        assert.strictEqual(marketing.statusCalls(campaign?.id ?? ""), 1);
        const status = yield* statusOf(owner, id);
        assert.strictEqual(status, "Unconfirmed");
      }).pipe(Effect.scoped, Effect.provide(world(marketing, http)));
    },
    60_000,
  );
});
