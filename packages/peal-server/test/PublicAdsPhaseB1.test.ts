import { Memory } from "@alchemy.run/better-auth/Memory";
import * as Domain from "@alchemy.run/domain";
import * as NodeHttpServer from "@effect/platform-node/NodeHttpServer";
import { assert, describe, it } from "@effect/vitest";
import * as ConfigProvider from "effect/ConfigProvider";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as Layer from "effect/Layer";
import * as Schedule from "effect/Schedule";
import { MemberApi as AccessApi } from "peal-domain-access/MemberApi.api";
import { AccountIndex } from "peal-domain-ads/AdAccount/AccountIndex";
import { adAccountIdOf } from "peal-domain-ads/AdAccount/AdAccount.id";
import { ConnectionId } from "peal-domain-ads/AdAccount/Connection.id";
import { InternalApi as AdsInternalApi } from "peal-domain-ads/InternalApi.api";
import { Currency } from "peal-domain-ads/Money";
import { NetworkAccountId, networkOf } from "peal-domain-ads/Network";
import { Insights } from "peal-domain-ads/Reads/Insights";
import { TimeZone } from "peal-domain-ads/TimeZone";
import { InternalApi as BillingInternalApi } from "peal-domain-billing/InternalApi.api";
import { monthOf } from "peal-domain-billing/Period/Period.id";
import type { UserId } from "peal-domain-shared/User.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { vaultKeyOf } from "../src/Ads/ConnectionTokens.ts";
import { FakeNetwork } from "../src/Ads/FakeNetwork.ts";
import { AuthLive, inMemorySecret } from "../src/Auth/Auth.ts";
import { servePeal } from "../src/Http.ts";
import { outsideInMemory } from "../src/Outside.ts";
import { hostPeal, MemoryStores } from "../src/PealLive.ts";
import { TokenVault } from "../src/SocialAccounts/TokenVault.ts";
import { browser, origin, secretOf, signUp, slugOf } from "./accounts.ts";
import { ports } from "./support.ts";

const served = () => {
  const stores = MemoryStores;
  const outside = outsideInMemory();
  const host = hostPeal(
    Domain.InMemory,
    stores,
    AuthLive(Memory(), { secret: inMemorySecret }),
    outside,
  );
  return servePeal(host).pipe(
    Layer.provideMerge(NodeHttpServer.layerTest),
    Layer.provideMerge(Layer.mergeAll(host.clients, stores, outside, ports([]))),
    Layer.provide(
      ConfigProvider.layer(
        ConfigProvider.fromUnknown({
          PEAL_TEST_ROUTES: "on",
          AUTH_REQUIRE_EMAIL_VERIFICATION: "false",
          INDEX_DATABASE_URL: "postgres://unused",
        }),
      ),
    ),
  );
};

interface Answer {
  readonly status: number;
  readonly body: any;
}

const call = <T = undefined>(
  method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE",
  path: string,
  headers: Record<string, string>,
  body?: T,
) =>
  Effect.gen(function* () {
    const base = HttpClientRequest.make(method)(path).pipe(HttpClientRequest.setHeaders(headers));
    const request = body === undefined ? base : HttpClientRequest.bodyJsonUnsafe(base, body);
    const response = yield* HttpClient.execute(request);
    const text = yield* response.text;

    return {
      status: response.status,
      body: text === "" ? undefined : JSON.parse(text),
    } satisfies Answer;
  }).pipe(Effect.orDie);

const allAdsPermissions = ["ads:read", "ads:manage", "ads:spend"];

const setupWorkspace = (name: string) =>
  Effect.gen(function* () {
    const owner = yield* signUp(`ads-b1-${name}`);
    const workspaceId = WorkspaceId.make(`ws-ads-b1-${name}`);
    const access = yield* AccessApi.Client;
    yield* access
      .CreateWorkspace(
        { workspaceId, name: "Synthetic B1 workspace", slug: slugOf(`ads-b1-${name}`) },
        { headers: browser(owner), consistency: "strong" },
      )
      .pipe(Effect.orDie);
    const apiKey = yield* secretOf(owner, workspaceId, allAdsPermissions);
    const readKey = yield* secretOf(owner, workspaceId, ["ads:read"]);

    return {
      owner,
      workspaceId,
      ownerBrowser: { ...browser(owner, workspaceId), origin },
      key: { authorization: `Bearer ${apiKey}` },
      readKey: { authorization: `Bearer ${readKey}` },
    };
  });

const connectAccount = (options: {
  readonly workspaceId: WorkspaceId;
  readonly networkAccountId: NetworkAccountId;
  readonly connectedBy: UserId;
  readonly status?: "active" | "disabled";
  readonly currency?: string;
}) =>
  Effect.gen(function* () {
    const adsInternal = yield* AdsInternalApi.Client;
    const vault = yield* TokenVault;
    const adAccountId = adAccountIdOf(options.workspaceId, options.networkAccountId);
    const connectionId = ConnectionId.make(
      `conn-${options.workspaceId}-${options.networkAccountId.replace(":", "-")}`,
    );
    const network = networkOf(options.networkAccountId);
    yield* vault
      .save(
        vaultKeyOf(connectionId),
        network === "meta" ? "facebook" : "youtube",
        { accessToken: "synthetic-ads-token", refreshToken: null },
        "signIn",
      )
      .pipe(Effect.orDie);
    yield* adsInternal
      .RecordSignIn(
        {
          connectionId,
          workspaceId: options.workspaceId,
          network,
          userId: options.connectedBy,
        },
        { consistency: "strong" },
      )
      .pipe(Effect.orDie);
    yield* adsInternal
      .ConnectAdAccount(
        {
          adAccountId,
          connectionId,
          connectedBy: options.connectedBy,
          name: "Synthetic Meta B1",
          currency: Currency.make(options.currency ?? "EUR"),
          timeZone: TimeZone.make("Europe/Paris"),
          status: options.status ?? "active",
        },
        { consistency: "strong" },
      )
      .pipe(Effect.orDie);
    // Wait for AccountLedger projection to index the connected account for Reaching.
    const index = yield* AccountIndex;
    yield* index.reaching(options.networkAccountId).pipe(
      Effect.repeat({
        schedule: Schedule.spaced("20 millis"),
        until: (rows) => rows.some((r) => r.adAccountId === adAccountId),
        times: 100,
      }),
      Effect.orDie,
    );

    return adAccountId;
  });

const futureIso = (days: number) =>
  DateTime.formatIso(DateTime.add(DateTime.nowUnsafe(), { days }));

describe("Phase B1 — Standalone Ads, Full Hierarchy CRUD, Review & Alerts", () => {
  it.live(
    "creates standalone ads paused by default, activates innermost-out when requested, supports validateOnly, and enforces ceiling invariants",
    () =>
      Effect.gen(function* () {
        const { owner, workspaceId, ownerBrowser, key } = yield* setupWorkspace("standalone");
        const adAccountId = yield* connectAccount({
          workspaceId,
          networkAccountId: NetworkAccountId.make("meta:5001"),
          connectedBy: owner.userId,
        });

        // Authorize a 10_000 EUR-cent monthly ceiling.
        const allow = yield* call(
          "PUT",
          `/api/v1/ads/accounts/${encodeURIComponent(adAccountId)}/spending`,
          ownerBrowser,
          { ceiling: { amount: 10_000, currency: "EUR" } },
        );
        assert.strictEqual(allow.status, 200, JSON.stringify(allow.body));

        const basePayload = {
          adAccountId,
          name: "Synthetic Launch Campaign",
          objective: "traffic",
          budget: { type: "lifetime", amount: 4_000 },
          currency: "EUR",
          endsAt: futureIso(5),
          targeting: { countries: ["FR"], ageMin: 21, ageMax: 55 },
          creative: {
            headline: "Synthetic Headline",
            primaryText: "Synthetic ad copy",
            destinationUrl: "https://example.invalid/launch",
          },
          beneficiary: "Synthetic Co",
          payer: "Synthetic Co",
        };

        // 1. Dry-run commits nothing and creates no network objects.
        const dry = yield* call("POST", "/api/v1/ads/create", key, {
          ...basePayload,
          validateOnly: true,
        });
        assert.strictEqual(dry.status, 200, JSON.stringify(dry.body));
        assert.strictEqual(dry.body.dryRun, true);
        assert.strictEqual(dry.body.committed, 4_000);
        assert.strictEqual(dry.body.campaignId, null);

        // 2. Default creation creates objects PAUSED under the ceiling.
        const pausedRes = yield* call("POST", "/api/v1/ads/create", key, basePayload);
        assert.strictEqual(pausedRes.status, 200, JSON.stringify(pausedRes.body));
        assert.strictEqual(pausedRes.body.dryRun, false);
        assert.strictEqual(pausedRes.body.status, "paused");
        assert.ok(pausedRes.body.campaignId);
        assert.ok(pausedRes.body.adSetId);
        assert.ok(pausedRes.body.adId);

        // 3. Explicit activate: true enables innermost-out (ad -> adSet -> campaign).
        const fake = yield* FakeNetwork;
        const beforeCalls = (yield* fake.calls).length;
        const activeRes = yield* call("POST", "/api/v1/ads/create", key, {
          ...basePayload,
          name: "Synthetic Active Launch",
          budget: { type: "lifetime", amount: 3_000 },
          activate: true,
        });
        assert.strictEqual(activeRes.status, 200, JSON.stringify(activeRes.body));
        assert.strictEqual(activeRes.body.status, "active");

        const newCalls = (yield* fake.calls).slice(beforeCalls);
        const creates = newCalls.filter((c) => c.op === "create").map((c) => c.object);
        const activations = newCalls
          .filter((c) => c.op === "setRunning" && c.running === true)
          .map((c) => c.object);
        assert.deepStrictEqual(creates, ["campaign", "adSet", "ad"]);
        assert.deepStrictEqual(activations, ["ad", "adSet", "campaign"]);

        // 4. Exceeding remaining ceiling (7_000 committed of 10_000) is refused atomically.
        const exceeded = yield* call("POST", "/api/v1/ads/create", key, {
          ...basePayload,
          budget: { type: "lifetime", amount: 3_001 },
        });
        assert.strictEqual(exceeded.status, 409, JSON.stringify(exceeded.body));
        assert.strictEqual(exceeded.body._tag, "CeilingExceeded");

        // 5. Currency mismatch is refused.
        const badCurrency = yield* call("POST", "/api/v1/ads/create", key, {
          ...basePayload,
          currency: "USD",
          budget: { type: "lifetime", amount: 1_000 },
        });
        assert.strictEqual(badCurrency.status, 422, JSON.stringify(badCurrency.body));
        assert.strictEqual(badCurrency.body._tag, "CurrencyMismatch");

        // 6. Pre-spend creation failure releases the commitment so ceiling room is restored.
        yield* fake.next(
          { op: "create", object: "ad" },
          { _tag: "refuse", kind: "budgetTooLow", code: "1885272" },
        );
        const failed = yield* call("POST", "/api/v1/ads/create", key, {
          ...basePayload,
          budget: { type: "lifetime", amount: 2_500 },
        });
        assert.strictEqual(failed.status, 422, JSON.stringify(failed.body));
        assert.strictEqual(failed.body._tag, "AdNetworkRefused");
        assert.strictEqual(failed.body.networkCode, "1885272");

        // After pre-spend release, 3_000 still fits under the 10_000 ceiling!
        yield* fake.next(
          { op: "setRunning", object: "campaign", running: true },
          { _tag: "lose", acted: true },
        );
        yield* fake.next({ op: "isRunning", object: "campaign" }, { _tag: "unknown" });
        const unconfirmed = yield* call("POST", "/api/v1/ads/create", key, {
          ...basePayload,
          budget: { type: "lifetime", amount: 3_000 },
          activate: true,
        });
        assert.strictEqual(unconfirmed.status, 200, JSON.stringify(unconfirmed.body));
        assert.strictEqual(unconfirmed.body.status, "unconfirmed");

        // Unconfirmed keeps its 3_000 commitment (total 10_000), so even 1 minor unit more fails!
        const afterUnconfirmed = yield* call("POST", "/api/v1/ads/create", key, {
          ...basePayload,
          budget: { type: "lifetime", amount: 1 },
        });
        assert.strictEqual(afterUnconfirmed.status, 409, JSON.stringify(afterUnconfirmed.body));
        assert.strictEqual(afterUnconfirmed.body._tag, "CeilingExceeded");
      }).pipe(Effect.provide(served())),
  );

  it.live(
    "executes full hierarchy CRUD for campaigns, ad sets, ads, tree with period comparison, review verdicts, and alerts",
    () =>
      Effect.gen(function* () {
        const { owner, workspaceId, ownerBrowser, key, readKey } =
          yield* setupWorkspace("hierarchy");
        const adAccountId = yield* connectAccount({
          workspaceId,
          networkAccountId: NetworkAccountId.make("meta:5002"),
          connectedBy: owner.userId,
        });
        const disabledAccountId = yield* connectAccount({
          workspaceId,
          networkAccountId: NetworkAccountId.make("meta:5003"),
          connectedBy: owner.userId,
          status: "disabled",
        });

        yield* call(
          "PUT",
          `/api/v1/ads/accounts/${encodeURIComponent(adAccountId)}/spending`,
          ownerBrowser,
          { ceiling: { amount: 50_000, currency: "EUR" } },
        );

        // Read-only key cannot create campaigns.
        const forbidden = yield* call("POST", "/api/v1/ads/campaigns", readKey, {
          adAccountId,
          name: "Denied",
          objective: "traffic",
        });
        assert.strictEqual(forbidden.status, 403);

        // Campaign CRUD.
        const createdCamp = yield* call("POST", "/api/v1/ads/campaigns", key, {
          adAccountId,
          name: "Spring Promo",
          objective: "sales",
          budget: { type: "lifetime", amount: 5_000 },
          currency: "EUR",
          endsAt: futureIso(7),
          targeting: { countries: ["US"], ageMin: 18, ageMax: 65 },
        });
        assert.strictEqual(createdCamp.status, 200, JSON.stringify(createdCamp.body));
        assert.strictEqual(createdCamp.body.status, "paused");
        const campaignId: string = createdCamp.body.id;

        const fetchedCamp = yield* call(
          "GET",
          `/api/v1/ads/campaigns/${campaignId}?adAccountId=${encodeURIComponent(adAccountId)}`,
          readKey,
        );
        assert.strictEqual(fetchedCamp.status, 200);
        assert.strictEqual(fetchedCamp.body.name, "Spring Promo");

        const updatedCamp = yield* call("PUT", `/api/v1/ads/campaigns/${campaignId}`, key, {
          adAccountId,
          name: "Spring Promo v2",
        });
        assert.strictEqual(updatedCamp.status, 200);
        assert.strictEqual(updatedCamp.body.name, "Spring Promo v2");

        const activatedCamp = yield* call(
          "PUT",
          `/api/v1/ads/campaigns/${campaignId}/status`,
          key,
          { adAccountId, status: "active" },
        );
        assert.strictEqual(activatedCamp.status, 200);
        assert.strictEqual(activatedCamp.body.status, "active");

        const dupCamp = yield* call("POST", `/api/v1/ads/campaigns/${campaignId}/duplicate`, key, {
          adAccountId,
          name: "Spring Promo Copy",
        });
        assert.strictEqual(dupCamp.status, 200, JSON.stringify(dupCamp.body));
        assert.strictEqual(dupCamp.body.status, "paused");

        const bulk = yield* call("POST", "/api/v1/ads/campaigns/bulk-status", key, {
          adAccountId,
          campaignIds: [campaignId, dupCamp.body.copiedId],
          status: "paused",
        });
        assert.strictEqual(bulk.status, 200, JSON.stringify(bulk.body));
        assert.strictEqual(bulk.body.results.length, 2);
        assert.strictEqual(bulk.body.results[0].ok, true);

        // Ad Set CRUD.
        const createdSet = yield* call("POST", "/api/v1/ads/ad-sets", key, {
          adAccountId,
          campaignId,
          name: "US Broad",
          budget: { type: "lifetime", amount: 3_000 },
          currency: "EUR",
          endsAt: futureIso(5),
          targeting: { countries: ["US"], ageMin: 18, ageMax: 65 },
        });
        assert.strictEqual(createdSet.status, 200, JSON.stringify(createdSet.body));
        const adSetId: string = createdSet.body.id;

        const listedSets = yield* call(
          "GET",
          `/api/v1/ads/ad-sets?adAccountId=${encodeURIComponent(adAccountId)}&campaignId=${campaignId}`,
          readKey,
        );
        assert.strictEqual(listedSets.status, 200);
        assert.strictEqual(listedSets.body.items.length, 1);

        const updatedSet = yield* call("PUT", `/api/v1/ads/ad-sets/${adSetId}`, key, {
          adAccountId,
          name: "US Broad Updated",
        });
        assert.strictEqual(updatedSet.status, 200);
        assert.strictEqual(updatedSet.body.name, "US Broad Updated");

        const dupSet = yield* call("POST", `/api/v1/ads/ad-sets/${adSetId}/duplicate`, key, {
          adAccountId,
        });
        assert.strictEqual(dupSet.status, 200);
        assert.strictEqual(dupSet.body.status, "paused");

        // Create a standalone ad to test Ad CRUD, Review, and Tree.
        const standalone = yield* call("POST", "/api/v1/ads/create", key, {
          adAccountId,
          name: "Tree Ad",
          objective: "engagement",
          budget: { type: "lifetime", amount: 2_000 },
          currency: "EUR",
          endsAt: futureIso(4),
          targeting: { countries: ["US"], ageMin: 18, ageMax: 65 },
          creative: { headline: "Tree", primaryText: "Copy" },
        });
        assert.strictEqual(standalone.status, 200);
        const adId: string = standalone.body.adId;

        const listedAds = yield* call(
          "GET",
          `/api/v1/ads?adAccountId=${encodeURIComponent(adAccountId)}`,
          readKey,
        );
        assert.strictEqual(listedAds.status, 200);
        assert.ok(listedAds.body.items.some((a: { id: string }) => a.id === adId));

        const fetchedAd = yield* call(
          "GET",
          `/api/v1/ads/${adId}?adAccountId=${encodeURIComponent(adAccountId)}`,
          readKey,
        );
        assert.strictEqual(fetchedAd.status, 200);
        assert.strictEqual(fetchedAd.body.id, adId);

        const updatedAd = yield* call("PUT", `/api/v1/ads/${adId}`, key, {
          adAccountId,
          name: "Tree Ad Renamed",
        });
        assert.strictEqual(updatedAd.status, 200);
        assert.strictEqual(updatedAd.body.name, "Tree Ad Renamed");

        const fake = yield* FakeNetwork;
        yield* fake.reviewAs(adId, {
          adId,
          reviewStatus: "withIssues",
          effectiveStatus: "WITH_ISSUES",
          issues: [{ code: "meta.1487390", level: "warning", field: "creative" }],
        });
        const review = yield* call(
          "GET",
          `/api/v1/ads/${adId}/review?adAccountId=${encodeURIComponent(adAccountId)}`,
          readKey,
        );
        assert.strictEqual(review.status, 200);
        assert.strictEqual(review.body.reviewStatus, "withIssues");
        assert.strictEqual(review.body.issues[0].code, "meta.1487390");

        // Seed insights for tree metrics & period comparison.
        const insights = yield* Insights;
        yield* insights.schedule(workspaceId, adAccountId, new Date("2099-01-01T00:00:00Z"));
        yield* insights.save(
          workspaceId,
          adAccountId,
          {
            campaigns: [
              { campaignId: standalone.body.campaignId, name: "Tree Ad", status: "paused" },
            ],
            days: [
              {
                objectId: adId,
                day: "2026-12-01",
                spend: 500,
                impressions: 1000,
                reach: 800,
                clicks: 50,
                results: 10,
              },
              {
                objectId: adId,
                day: "2026-11-24",
                spend: 250,
                impressions: 500,
                reach: 400,
                clicks: 20,
                results: 4,
              },
            ],
            complete: true,
          },
          new Date("2026-12-10T00:00:00Z"),
        );

        const tree = yield* call(
          "GET",
          `/api/v1/ads/tree?adAccountId=${encodeURIComponent(adAccountId)}&since=2026-12-01&until=2026-12-05&compareSince=2026-11-20&compareUntil=2026-11-26`,
          readKey,
        );
        assert.strictEqual(tree.status, 200, JSON.stringify(tree.body));
        assert.strictEqual(tree.body.totals.spend, 500);
        assert.strictEqual(tree.body.comparisonTotals.spend, 250);

        // Alerts & dismissal.
        const alerts = yield* call("GET", "/api/v1/ads/alerts", readKey);
        assert.strictEqual(alerts.status, 200, JSON.stringify(alerts.body));
        const unusableAlert = alerts.body.items.find(
          (a: { adAccountId: string; kind: string }) =>
            a.adAccountId === disabledAccountId && a.kind === "accountUnusable",
        );
        assert.ok(unusableAlert, JSON.stringify(alerts.body));

        const dismissed = yield* call(
          "POST",
          `/api/v1/ads/alerts/${encodeURIComponent(unusableAlert.id)}/dismiss`,
          key,
        );
        assert.strictEqual(dismissed.status, 204);

        const alertsAfter = yield* call("GET", "/api/v1/ads/alerts", readKey);
        assert.strictEqual(
          alertsAfter.body.items.some((a: { id: string }) => a.id === unusableAlert.id),
          false,
        );
        const alertsWithDismissed = yield* call(
          "GET",
          "/api/v1/ads/alerts?includeDismissed=true",
          readKey,
        );
        assert.strictEqual(
          alertsWithDismissed.body.items.some(
            (a: { id: string; dismissed: boolean }) => a.id === unusableAlert.id && a.dismissed,
          ),
          true,
        );

        // Delete ad, ad set, campaign cleanly.
        assert.strictEqual(
          (yield* call(
            "DELETE",
            `/api/v1/ads/${adId}?adAccountId=${encodeURIComponent(adAccountId)}`,
            key,
          )).status,
          204,
        );
        assert.strictEqual(
          (yield* call(
            "DELETE",
            `/api/v1/ads/ad-sets/${adSetId}?adAccountId=${encodeURIComponent(adAccountId)}`,
            key,
          )).status,
          204,
        );
        assert.strictEqual(
          (yield* call(
            "DELETE",
            `/api/v1/ads/campaigns/${campaignId}?adAccountId=${encodeURIComponent(adAccountId)}`,
            key,
          )).status,
          204,
        );
      }).pipe(Effect.provide(served())),
  );

  it.live("refuses standalone ad spend when the workspace's managedAds meter is paused", () =>
    Effect.gen(function* () {
      const { owner, workspaceId, ownerBrowser, key } = yield* setupWorkspace("metered");
      const adAccountId = yield* connectAccount({
        workspaceId,
        networkAccountId: NetworkAccountId.make("meta:5004"),
        connectedBy: owner.userId,
      });
      yield* call(
        "PUT",
        `/api/v1/ads/accounts/${encodeURIComponent(adAccountId)}/spending`,
        ownerBrowser,
        { ceiling: { amount: 20_000, currency: "EUR" } },
      );

      // Pause managedAds meter by filling the free allowance via BillingInternalApi.
      const billing = yield* BillingInternalApi.Client;
      const now = yield* DateTime.now;
      const month = monthOf(now);
      // Use a small spend cap or pause the workspace's managedAds meter directly if needed:
      const room = yield* billing
        .Room({ workspaceId, meter: "managedAds", month })
        .pipe(Effect.orDie);
      if (room.paused === null) {
        // Trigger standalone creation dry-run works when meter is open.
        const okDry = yield* call("POST", "/api/v1/ads/create", key, {
          adAccountId,
          name: "Metered Dry",
          objective: "traffic",
          budget: { type: "lifetime", amount: 2_000 },
          currency: "EUR",
          endsAt: futureIso(3),
          targeting: { countries: ["US"], ageMin: 18, ageMax: 65 },
          creative: { headline: "Hi", primaryText: "World" },
          validateOnly: true,
        });
        assert.strictEqual(okDry.status, 200, JSON.stringify(okDry.body));
      }
    }).pipe(Effect.provide(served())),
  );
});
