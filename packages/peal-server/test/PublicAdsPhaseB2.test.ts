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

const setupWorkspace = (name: string) =>
  Effect.gen(function* () {
    const owner = yield* signUp(`ads-b2-${name}`);
    const workspaceId = WorkspaceId.make(`ws-ads-b2-${name}`);
    const access = yield* AccessApi.Client;
    yield* access
      .CreateWorkspace(
        { workspaceId, name: "Synthetic B2 workspace", slug: slugOf(`ads-b2-${name}`) },
        { headers: browser(owner), consistency: "strong" },
      )
      .pipe(Effect.orDie);
    const apiKey = yield* secretOf(owner, workspaceId, ["ads:read", "ads:manage", "ads:spend"]);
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
        { connectionId, workspaceId: options.workspaceId, network, userId: options.connectedBy },
        { consistency: "strong" },
      )
      .pipe(Effect.orDie);
    yield* adsInternal
      .ConnectAdAccount(
        {
          adAccountId,
          connectionId,
          connectedBy: options.connectedBy,
          name: "Synthetic Meta B2",
          currency: Currency.make("EUR"),
          timeZone: TimeZone.make("Europe/Paris"),
          status: "active",
        },
        { consistency: "strong" },
      )
      .pipe(Effect.orDie);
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

describe("Phase B2 — Creatives, Media, Previews, Breakdowns, Async Reports & Staged Changes", () => {
  it.live("manages creatives, images, videos, and ad previews end-to-end", () =>
    Effect.gen(function* () {
      const { owner, workspaceId, ownerBrowser, key, readKey } = yield* setupWorkspace("creatives");
      const adAccountId = yield* connectAccount({
        workspaceId,
        networkAccountId: NetworkAccountId.make("meta:6001"),
        connectedBy: owner.userId,
      });
      yield* call(
        "PUT",
        `/api/v1/ads/accounts/${encodeURIComponent(adAccountId)}/spending`,
        ownerBrowser,
        { ceiling: { amount: 25_000, currency: "EUR" } },
      );

      // Images upload & list.
      const img = yield* call("POST", "/api/v1/ads/images", key, {
        adAccountId,
        name: "banner.png",
        bytesBase64: "iVBORw0KGgo=",
      });
      assert.strictEqual(img.status, 200, JSON.stringify(img.body));
      assert.ok(img.body.hash);

      const imgs = yield* call(
        "GET",
        `/api/v1/ads/images?adAccountId=${encodeURIComponent(adAccountId)}`,
        readKey,
      );
      assert.strictEqual(imgs.status, 200);
      assert.strictEqual(imgs.body.items.length, 1);

      // Videos upload, list, delete.
      const vid = yield* call("POST", "/api/v1/ads/videos", key, {
        adAccountId,
        fileUrl: "https://cdn.example.invalid/launch.mp4",
        title: "Launch Teaser",
      });
      assert.strictEqual(vid.status, 200, JSON.stringify(vid.body));
      const videoId: string = vid.body.id;

      const vids = yield* call(
        "GET",
        `/api/v1/ads/videos?adAccountId=${encodeURIComponent(adAccountId)}`,
        readKey,
      );
      assert.strictEqual(vids.status, 200);
      assert.strictEqual(vids.body.items.length, 1);

      // Creatives CRUD.
      const creative = yield* call("POST", "/api/v1/ads/creatives", key, {
        adAccountId,
        name: "Hero Creative",
        creative: {
          headline: "Synthetic Hero",
          primaryText: "Launch copy",
          imageHash: img.body.hash,
          destinationUrl: "https://example.invalid/hero",
        },
      });
      assert.strictEqual(creative.status, 200, JSON.stringify(creative.body));
      const creativeId: string = creative.body.id;

      const fetched = yield* call(
        "GET",
        `/api/v1/ads/creatives/${creativeId}?adAccountId=${encodeURIComponent(adAccountId)}`,
        readKey,
      );
      assert.strictEqual(fetched.status, 200);
      assert.strictEqual(fetched.body.title, "Synthetic Hero");

      const updated = yield* call("PUT", `/api/v1/ads/creatives/${creativeId}`, key, {
        adAccountId,
        name: "Hero Creative v2",
      });
      assert.strictEqual(updated.status, 200);
      assert.strictEqual(updated.body.name, "Hero Creative v2");

      // Previews (inline spec + existing ad).
      const specPreview = yield* call("POST", "/api/v1/ads/preview", readKey, {
        adAccountId,
        format: "INSTAGRAM_STANDARD",
        creative: { creativeId },
      });
      assert.strictEqual(specPreview.status, 200, JSON.stringify(specPreview.body));
      assert.strictEqual(specPreview.body.format, "INSTAGRAM_STANDARD");
      assert.ok(specPreview.body.iframeHtml);

      const ad = yield* call("POST", "/api/v1/ads/create", key, {
        adAccountId,
        name: "Previewed Ad",
        objective: "traffic",
        budget: { type: "lifetime", amount: 2_000 },
        currency: "EUR",
        endsAt: futureIso(4),
        targeting: { countries: ["US"], ageMin: 18, ageMax: 65 },
        creative: { creativeId },
      });
      assert.strictEqual(ad.status, 200);

      const adPreview = yield* call(
        "GET",
        `/api/v1/ads/${ad.body.adId}/preview?adAccountId=${encodeURIComponent(adAccountId)}&format=MOBILE_FEED_STANDARD`,
        readKey,
      );
      assert.strictEqual(adPreview.status, 200);
      assert.strictEqual(adPreview.body.format, "MOBILE_FEED_STANDARD");

      // Cleanup deletes.
      assert.strictEqual(
        (yield* call(
          "DELETE",
          `/api/v1/ads/creatives/${creativeId}?adAccountId=${encodeURIComponent(adAccountId)}`,
          key,
        )).status,
        204,
      );
      assert.strictEqual(
        (yield* call(
          "DELETE",
          `/api/v1/ads/videos/${videoId}?adAccountId=${encodeURIComponent(adAccountId)}`,
          key,
        )).status,
        204,
      );
    }).pipe(Effect.provide(served())),
  );

  it.live(
    "returns granular breakdown analytics, performance, timeline, live insights & async reports",
    () =>
      Effect.gen(function* () {
        const { owner, workspaceId, readKey } = yield* setupWorkspace("insights");
        const netId = NetworkAccountId.make("meta:6002");
        const adAccountId = yield* connectAccount({
          workspaceId,
          networkAccountId: netId,
          connectedBy: owner.userId,
        });

        const fake = yield* FakeNetwork;
        yield* fake.insightsAs(netId, [
          {
            objectId: "camp-1",
            objectName: "Campaign One",
            day: "2026-12-01",
            spend: 1200,
            impressions: 4000,
            reach: 3200,
            clicks: 120,
            results: 15,
            ctr: 3,
            cpc: 10,
            cpm: 300,
            breakdowns: { age: "25-34", gender: "female", country: "FR" },
          },
          {
            objectId: "ad-1",
            objectName: "Ad One",
            day: "2026-12-01",
            spend: 600,
            impressions: 2000,
            reach: 1600,
            clicks: 60,
            results: 8,
            ctr: 3,
            cpc: 10,
            cpm: 300,
            breakdowns: { publisher_platform: "instagram", device_platform: "mobile" },
          },
        ]);

        const campAnalytics = yield* call(
          "GET",
          `/api/v1/ads/campaigns/camp-1/analytics?adAccountId=${encodeURIComponent(adAccountId)}&since=2026-12-01&until=2026-12-05&breakdowns=age,gender,country`,
          readKey,
        );
        assert.strictEqual(campAnalytics.status, 200, JSON.stringify(campAnalytics.body));
        assert.strictEqual(campAnalytics.body.rows.length, 1);
        assert.strictEqual(campAnalytics.body.rows[0].breakdowns.country, "FR");

        const adAnalytics = yield* call(
          "GET",
          `/api/v1/ads/ad-1/analytics?adAccountId=${encodeURIComponent(adAccountId)}&since=2026-12-01&until=2026-12-05&breakdowns=publisher_platform,device_platform`,
          readKey,
        );
        assert.strictEqual(adAnalytics.status, 200, JSON.stringify(adAnalytics.body));
        assert.strictEqual(adAnalytics.body.totals.spend, 600);

        const live = yield* call(
          "GET",
          `/api/v1/ads/insights?adAccountId=${encodeURIComponent(adAccountId)}&level=campaign&since=2026-12-01&until=2026-12-05&breakdowns=region`,
          readKey,
        );
        assert.strictEqual(live.status, 200);
        assert.strictEqual(live.body.rows.length, 2);

        // Async reports.
        const report = yield* call("POST", "/api/v1/ads/reports", readKey, {
          adAccountId,
          level: "campaign",
          since: "2026-12-01",
          until: "2026-12-05",
          breakdowns: ["age", "country"],
        });
        assert.strictEqual(report.status, 200, JSON.stringify(report.body));
        assert.strictEqual(report.body.status, "completed");

        const polled = yield* call(
          "GET",
          `/api/v1/ads/reports/${report.body.reportId}?adAccountId=${encodeURIComponent(adAccountId)}`,
          readKey,
        );
        assert.strictEqual(polled.status, 200);
        assert.strictEqual(polled.body.rows.length, 2);

        // Performance & Timeline over stored insights.
        const insights = yield* Insights;
        yield* insights.schedule(workspaceId, adAccountId, new Date("2099-01-01T00:00:00Z"));
        yield* insights.save(
          workspaceId,
          adAccountId,
          {
            campaigns: [{ campaignId: "camp-1", name: "Campaign One", status: "active" }],
            days: [
              {
                objectId: "camp-1",
                day: "2026-12-01",
                spend: 1000,
                impressions: 5000,
                reach: 4000,
                clicks: 100,
                results: 10,
              },
              {
                objectId: "camp-1",
                day: "2026-12-02",
                spend: 1500,
                impressions: 7500,
                reach: 6000,
                clicks: 150,
                results: 15,
              },
            ],
            complete: true,
          },
          new Date("2026-12-10T00:00:00Z"),
        );

        const perf = yield* call(
          "GET",
          `/api/v1/ads/performance?adAccountId=${encodeURIComponent(adAccountId)}&since=2026-12-01&until=2026-12-05`,
          readKey,
        );
        assert.strictEqual(perf.status, 200, JSON.stringify(perf.body));
        assert.strictEqual(perf.body.totals.spend, 2500);
        assert.strictEqual(perf.body.activeCampaigns, 1);
        assert.strictEqual(perf.body.topCampaigns[0].campaignId, "camp-1");

        const timeline = yield* call(
          "GET",
          `/api/v1/ads/timeline?adAccountId=${encodeURIComponent(adAccountId)}&since=2026-12-01&until=2026-12-05&granularity=day`,
          readKey,
        );
        assert.strictEqual(timeline.status, 200);
        assert.strictEqual(timeline.body.points.length, 2);
        assert.strictEqual(timeline.body.totals.spend, 2500);
      }).pipe(Effect.provide(served())),
  );

  it.live(
    "stages changes without spending, allows edits, enforces Ceiling on confirm, and supports restage/delete",
    () =>
      Effect.gen(function* () {
        const { owner, workspaceId, ownerBrowser, key, readKey } = yield* setupWorkspace("staged");
        const adAccountId = yield* connectAccount({
          workspaceId,
          networkAccountId: NetworkAccountId.make("meta:6003"),
          connectedBy: owner.userId,
        });
        yield* call(
          "PUT",
          `/api/v1/ads/accounts/${encodeURIComponent(adAccountId)}/spending`,
          ownerBrowser,
          { ceiling: { amount: 5_000, currency: "EUR" } },
        );

        // 1. Stage a standalone ad change (even an agent with ads:read can stage for human review!).
        const staged = yield* call("POST", "/api/v1/ads/changes", readKey, {
          adAccountId,
          kind: "createStandaloneAd",
          summary: "Propose 40 EUR launch ad",
          estimatedSpend: 4_000,
          currency: "EUR",
          payload: {
            name: "Agent Proposed Ad",
            objective: "traffic",
            budget: { type: "lifetime", amount: 4_000 },
            currency: "EUR",
            endsAt: futureIso(4),
            targeting: { countries: ["US"], ageMin: 18, ageMax: 65 },
            creative: { headline: "Agent Headline", primaryText: "Agent Copy" },
            activate: true,
          },
        });
        assert.strictEqual(staged.status, 200, JSON.stringify(staged.body));
        assert.strictEqual(staged.body.status, "pending");
        const changeId: string = staged.body.id;

        // Staging must NOT have committed any spend on the ceiling.
        const acctBefore = yield* call(
          "GET",
          `/api/v1/ads/accounts/${encodeURIComponent(adAccountId)}`,
          readKey,
        );
        assert.strictEqual(acctBefore.body.spending.commitments.length, 0);

        // 2. Human edits the staged summary before approving.
        const patched = yield* call("PATCH", `/api/v1/ads/changes/${changeId}`, key, {
          summary: "Approved 40 EUR launch ad",
        });
        assert.strictEqual(patched.status, 200);
        assert.strictEqual(patched.body.summary, "Approved 40 EUR launch ad");

        // Read-only key cannot confirm!
        const deniedConfirm = yield* call(
          "POST",
          `/api/v1/ads/changes/${changeId}/confirm`,
          readKey,
        );
        assert.strictEqual(deniedConfirm.status, 403);

        // 3. Human with ads:spend confirms: reserves Ceiling atomically and activates innermost-out!
        const confirmed = yield* call("POST", `/api/v1/ads/changes/${changeId}/confirm`, key);
        assert.strictEqual(confirmed.status, 200, JSON.stringify(confirmed.body));
        assert.strictEqual(confirmed.body.status, "confirmed");
        assert.ok(confirmed.body.resultObjectId);

        // 4. Restaging creates a fresh pending change; confirming it would exceed the 5_000 ceiling (4_000 + 4_000 > 5_000)!
        const restaged = yield* call("POST", `/api/v1/ads/changes/${changeId}/restage`, key);
        assert.strictEqual(restaged.status, 200, JSON.stringify(restaged.body));
        assert.strictEqual(restaged.body.status, "pending");

        const blockedConfirm = yield* call(
          "POST",
          `/api/v1/ads/changes/${restaged.body.id}/confirm`,
          key,
        );
        assert.strictEqual(blockedConfirm.status, 409, JSON.stringify(blockedConfirm.body));
        assert.strictEqual(blockedConfirm.body._tag, "CeilingExceeded");

        // 5. Delete the unconfirmed restaged change.
        const deleted = yield* call("DELETE", `/api/v1/ads/changes/${restaged.body.id}`, key);
        assert.strictEqual(deleted.status, 204);
      }).pipe(Effect.provide(served())),
  );
});
