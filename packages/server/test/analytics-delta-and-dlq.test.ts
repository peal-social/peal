import { describe, expect, test } from "bun:test";
import { AnalyticsTimeSeries } from "@peal/shared/AnalyticsTimeSeries";
import { ApiKeyId, UserId, WorkspaceId } from "@peal/shared/Ids";
import * as Effect from "effect/Effect";
import * as HttpRouter from "effect/http/HttpRouter";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import { AuthService, AuthServiceMemory, SessionLive } from "../src/auth/AuthService.ts";
import { makePaymentProviderMemory } from "../src/billing/StripePaymentProvider.ts";
import { ServerConfigTest } from "../src/config/ServerConfig.ts";
import { OperationalStore, OperationalStoreMemory } from "../src/db/OperationalStore.ts";
import { PlatformStore, PlatformStoreMemory } from "../src/db/PlatformStore.ts";
import { PealServerRoutes } from "../src/http/PealHttpServer.ts";
import { MailerMemory, ReconnectAlertsLive } from "../src/mail/Mailer.ts";
import { PublicHttpFake } from "../src/outbound/PublicHttp.ts";
import {
  makeAdExecutorMemory,
  makePealRuntimeInMemory,
  makePublishDispatcherMemory,
} from "../src/runtime/PealRuntime.ts";
import { ErasureNotifierLive, PostHogServiceMemory } from "../src/telemetry/PostHogService.ts";
import {
  classifyWebhookDeliveryFailure,
  runWebhookDeliveryOnce,
  WEBHOOK_RETRY_BACKOFF_SECONDS,
} from "../src/workers/WebhookDeliveryWorker.ts";

const DeltaBodySchema = Schema.Struct({
  data: Schema.Struct({
    cursor: Schema.String,
    hasMore: Schema.Boolean,
    nextCursor: Schema.String,
    organicAccounts: Schema.Array(Schema.Json),
    organicPosts: Schema.Array(Schema.Json),
    paidAds: Schema.Array(Schema.Json),
    paidAdsIncluded: Schema.Boolean,
    strictSeparationInvariant: Schema.Literal("organic_and_paid_never_blended"),
  }),
});

const BackfillBodySchema = Schema.Struct({
  backfillJobId: Schema.String,
  backfillPending: Schema.Literal(true),
  estimatedReadyInSeconds: Schema.Int,
  strictSeparationInvariant: Schema.Literal("organic_and_paid_never_blended"),
});

const PostsReadyBodySchema = Schema.Struct({
  backfillPending: Schema.Literal(false),
  data: Schema.Array(
    Schema.Struct({
      impressions: Schema.NullOr(Schema.Int),
      platform: Schema.String,
      views: Schema.NullOr(Schema.Int),
    }),
  ),
  strictSeparationInvariant: Schema.Literal("organic_and_paid_never_blended"),
});

const UsageBodySchema = Schema.Struct({
  data: Schema.Struct({
    dlqCount: Schema.Int,
    profilesCount: Schema.Int,
    webhookEndpointsActive: Schema.Int,
    workspaceId: Schema.String,
  }),
});

const ReplayBodySchema = Schema.Struct({
  data: Schema.Struct({
    deliveryId: Schema.String,
    endpointId: Schema.String,
    replayedAt: Schema.String,
    status: Schema.Literal("queued"),
  }),
});

const ErrorBodySchema = Schema.Struct({
  error: Schema.Struct({
    code: Schema.String,
  }),
});

const organicSnapshot = (
  workspaceId: string,
  {
    day,
    likes,
    platform = "instagram",
  }: { readonly day: string; readonly likes: number; readonly platform?: string },
) => ({
  connectionId: `conn_${platform}`,
  entityKey: `conn_${platform}:post_1:${day}`,
  payloadJson: JSON.stringify({
    avgWatchTimeMs: null,
    clicks: null,
    comments: null,
    completionRate: null,
    connectionId: `conn_${platform}`,
    granularity: "lifetime",
    impressions: null,
    isFinalized: false,
    likes,
    organizationId: workspaceId,
    platform,
    platformPostId: "post_1",
    postId: null,
    profileId: null,
    quotes: null,
    reach: null,
    saves: null,
    scope: "organic",
    shares: null,
    snapshotDate: day,
    syncedAt: `${day}T12:00:00.000Z`,
    views: null,
    watchTimeMs: null,
  }),
  platformOrNetwork: platform,
  scope: "organic_post" as const,
  syncedAt: `${day}T12:00:00.000Z`,
});

/** Read a week later, as a late sync does: the day is the one in the row, not the day it was read. */
const paidSnapshot = (
  workspaceId: string,
  {
    currency,
    day,
    spend,
  }: { readonly currency: string; readonly day: string; readonly spend: number },
) => ({
  adAccountId: `ad_${currency}`,
  entityKey: `ad_${currency}:cmp_1:${day}`,
  payloadJson: JSON.stringify({
    adAccountId: `ad_${currency}`,
    adId: null,
    adSetId: null,
    attributionWindow: "7d_click",
    campaignId: "cmp_1",
    clicks: 1,
    conversionAction: "purchase",
    conversionValueMinorUnits: null,
    conversions: 0,
    cpcMinorUnits: null,
    cpmMinorUnits: null,
    ctr: null,
    currency,
    day,
    impressions: 10,
    isFinalized: true,
    linkedPostId: null,
    nativeBoostPostRef: null,
    network: "meta",
    organizationId: workspaceId,
    profileId: null,
    reach: null,
    roas: null,
    scope: "paid",
    spendMinorUnits: spend,
    syncedAt: "2026-12-27T12:00:00.000Z",
  }),
  platformOrNetwork: "meta",
  scope: "paid_ad" as const,
  syncedAt: "2026-12-27T12:00:00.000Z",
});

const makeTestHarness = () =>
  Effect.gen(function* () {
    const auth = yield* AuthService;
    const platformStore = yield* PlatformStore;
    const opStore = yield* OperationalStore;
    const workspaceId = WorkspaceId.make("ws_analytics_v1");

    yield* auth.registerApiKey({
      apiKeyId: ApiKeyId.make("key_organic_only"),
      revoked: false,
      role: "editor",
      scopes: ["workspace:read"],
      secret: "peal_sk_organic_only",
      userId: UserId.make("usr_1"),
      workspaceId,
    });

    yield* auth.registerApiKey({
      apiKeyId: ApiKeyId.make("key_with_ads"),
      revoked: false,
      role: "owner",
      scopes: ["workspace:read", "ads:read"],
      secret: "peal_sk_with_ads",
      userId: UserId.make("usr_1"),
      workspaceId,
    });

    yield* auth.registerApiKey({
      apiKeyId: ApiKeyId.make("key_with_write"),
      revoked: false,
      role: "owner",
      scopes: ["workspace:read", "workspace:write"],
      secret: "peal_sk_with_write",
      userId: UserId.make("usr_1"),
      workspaceId,
    });

    const payments = makePaymentProviderMemory();
    const dispatcher = makePublishDispatcherMemory();
    const executor = makeAdExecutorMemory();
    const runtime = makePealRuntimeInMemory();

    const infra = Layer.mergeAll(
      Layer.succeed(AuthService, auth),
      Layer.succeed(PlatformStore, platformStore),
      Layer.succeed(OperationalStore, opStore),
      MailerMemory,
      PostHogServiceMemory,
      ServerConfigTest({ apiUrl: "https://api.peal.example", appUrl: "https://app.peal.example" }),
    );
    const externals = Layer.mergeAll(
      SessionLive,
      ErasureNotifierLive,
      ReconnectAlertsLive,
      payments.layer,
      dispatcher.layer,
      executor.layer,
    ).pipe(Layer.provide(infra));
    const runtimeWithAuth = Layer.mergeAll(
      infra,
      externals,
      runtime.layer.pipe(Layer.provide(externals)),
    );
    const routesLayer = PealServerRoutes.pipe(Layer.provide(runtimeWithAuth));
    const { dispose, handler } = HttpRouter.toWebHandler(routesLayer);

    return { dispose, handler, opStore, platformStore, workspaceId };
  }).pipe(
    Effect.provide([
      AuthServiceMemory,
      PlatformStoreMemory,
      OperationalStoreMemory,
      ServerConfigTest({}),
    ]),
  );

describe("PR #7 — Strictly separated analytics, 202 backfillPending, /delta scope isolation, usage & webhook DLQ", () => {
  test("returns 202 backfillPending while backfill runs, 200 nullable organic posts once ready, and strictly enforces ads:read on /ads and /delta", async () => {
    const { dispose, handler, platformStore, workspaceId } =
      await Effect.runPromise(makeTestHarness());
    try {
      await Effect.runPromise(
        platformStore.upsertBackfillJob({
          accountRefId: "conn_ig_1",
          estimatedReadyInSeconds: 30,
          scope: "organic_post",
          status: "pending",
          workspaceId,
        }),
      );

      // Cold start -> HTTP 202 backfillPending
      const res202 = await handler(
        new Request("http://peal.test/v1/analytics/posts?connectionId=conn_ig_1", {
          headers: { authorization: "Bearer peal_sk_organic_only" },
        }),
      );
      expect(res202.status).toBe(202);
      const pendingBody = Schema.decodeUnknownSync(BackfillBodySchema)(await res202.json());
      expect(pendingBody.backfillPending).toBe(true);
      expect(pendingBody.estimatedReadyInSeconds).toBe(30);

      // Seed 1 organic post snapshot + 1 paid ad snapshot & mark backfill ready
      await Effect.runPromise(
        Effect.all(
          [
            platformStore.upsertBackfillJob({
              accountRefId: "conn_ig_1",
              scope: "organic_post",
              status: "ready",
              workspaceId,
            }),
            platformStore.recordAnalyticsSnapshot({
              connectionId: "conn_ig_1",
              entityKey: "conn_ig_1:ig_post_1",
              payloadJson: JSON.stringify({
                avgWatchTimeMs: null,
                clicks: null,
                comments: 5,
                completionRate: null,
                connectionId: "conn_ig_1",
                granularity: "lifetime",
                impressions: null,
                isFinalized: true,
                likes: 42,
                organizationId: workspaceId,
                platform: "instagram",
                platformPostId: "ig_post_1",
                postId: null,
                profileId: null,
                quotes: null,
                reach: 800,
                saves: 12,
                scope: "organic",
                shares: 7,
                snapshotDate: "2026-12-18",
                syncedAt: "2026-12-18T12:00:00.000Z",
                views: 1100,
                watchTimeMs: null,
              }),
              platformOrNetwork: "instagram",
              scope: "organic_post",
              syncedAt: "2026-12-18T12:00:00.000Z",
              workspaceId,
            }),
            platformStore.recordAnalyticsSnapshot({
              adAccountId: "ad_acct_meta_1",
              entityKey: "ad_acct_meta_1:cmp_1:2026-12-18",
              payloadJson: JSON.stringify({
                adAccountId: "ad_acct_meta_1",
                adId: null,
                adSetId: null,
                attributionWindow: "1d_view_7d_click",
                campaignId: "cmp_1",
                clicks: 95,
                conversionAction: "purchase",
                conversionValueMinorUnits: 45_000,
                conversions: 4,
                cpcMinorUnits: 120,
                cpmMinorUnits: 850,
                ctr: 0.019,
                currency: "USD",
                day: "2026-12-18",
                impressions: 5000,
                isFinalized: true,
                linkedPostId: null,
                nativeBoostPostRef: null,
                network: "meta",
                organizationId: workspaceId,
                profileId: null,
                reach: 4100,
                roas: 3.94,
                scope: "paid",
                spendMinorUnits: 11_400,
                syncedAt: "2026-12-18T12:00:00.000Z",
              }),
              platformOrNetwork: "meta",
              scope: "paid_ad",
              syncedAt: "2026-12-18T12:00:00.000Z",
              workspaceId,
            }),
          ],
          { concurrency: 1 },
        ),
      );

      // Ready -> HTTP 200 with null impressions and non-null views
      const res200 = await handler(
        new Request("http://peal.test/v1/analytics/posts?connectionId=conn_ig_1", {
          headers: { authorization: "Bearer peal_sk_organic_only" },
        }),
      );
      expect(res200.status).toBe(200);
      const readyBody = Schema.decodeUnknownSync(PostsReadyBodySchema)(await res200.json());
      expect(readyBody.data).toHaveLength(1);
      expect(readyBody.data[0]?.views).toBe(1100);
      expect(readyBody.data[0]?.impressions).toBeNull();

      // Paid ads without ads:read -> 403 FORBIDDEN_SCOPE
      const resAdsForbidden = await handler(
        new Request("http://peal.test/v1/analytics/ads", {
          headers: { authorization: "Bearer peal_sk_organic_only" },
        }),
      );
      expect(resAdsForbidden.status).toBe(403);
      expect(
        Schema.decodeUnknownSync(ErrorBodySchema)(await resAdsForbidden.json()).error.code,
      ).toBe("FORBIDDEN_SCOPE");

      // Delta without ads:read -> paidAdsIncluded=false, paidAds=[]
      const resDeltaNoAds = await handler(
        new Request("http://peal.test/v1/analytics/delta?since=0", {
          headers: { authorization: "Bearer peal_sk_organic_only" },
        }),
      );
      expect(resDeltaNoAds.status).toBe(200);
      const deltaNoAds = Schema.decodeUnknownSync(DeltaBodySchema)(await resDeltaNoAds.json());
      expect(deltaNoAds.data.paidAdsIncluded).toBe(false);
      expect(deltaNoAds.data.paidAds).toEqual([]);
      expect(deltaNoAds.data.organicPosts).toHaveLength(1);

      // Delta filtering adAccountId without ads:read -> 403 FORBIDDEN_SCOPE
      const resDeltaFilterForbidden = await handler(
        new Request("http://peal.test/v1/analytics/delta?adAccountId=ad_acct_meta_1", {
          headers: { authorization: "Bearer peal_sk_organic_only" },
        }),
      );
      expect(resDeltaFilterForbidden.status).toBe(403);

      // Delta WITH ads:read -> paidAdsIncluded=true, both arrays separated
      const resDeltaWithAds = await handler(
        new Request("http://peal.test/v1/analytics/delta?since=0", {
          headers: { authorization: "Bearer peal_sk_with_ads" },
        }),
      );
      expect(resDeltaWithAds.status).toBe(200);
      const deltaWithAds = Schema.decodeUnknownSync(DeltaBodySchema)(await resDeltaWithAds.json());
      expect(deltaWithAds.data.paidAdsIncluded).toBe(true);
      expect(deltaWithAds.data.organicPosts).toHaveLength(1);
      expect(deltaWithAds.data.paidAds).toHaveLength(1);
      expect(deltaWithAds.data.nextCursor).toBe("2");
    } finally {
      await dispose();
    }
  });

  test("GET /v1/analytics/timeseries reads the stored days, and only shows ad spend to ads:read", async () => {
    const { dispose, handler, platformStore, workspaceId } =
      await Effect.runPromise(makeTestHarness());
    const read = (query: string, key = "peal_sk_with_ads") =>
      handler(
        new Request(`http://peal.test/v1/analytics/timeseries?${query}`, {
          headers: { authorization: `Bearer ${key}` },
        }),
      );
    const seriesOf = async (response: Response) =>
      Schema.decodeUnknownSync(Schema.Struct({ data: AnalyticsTimeSeries }))(await response.json())
        .data;

    try {
      await Effect.runPromise(
        platformStore.recordAnalyticsSnapshots(workspaceId, [
          organicSnapshot(workspaceId, { day: "2026-12-09", likes: 40 }),
          organicSnapshot(workspaceId, { day: "2026-12-10", likes: 45 }),
          organicSnapshot(workspaceId, { day: "2026-12-10", likes: 3, platform: "youtube" }),
          paidSnapshot(workspaceId, { currency: "USD", day: "2026-12-10", spend: 1200 }),
          paidSnapshot(workspaceId, { currency: "EUR", day: "2026-12-10", spend: 900 }),
          paidSnapshot(workspaceId, { currency: "USD", day: "2026-12-20", spend: 5 }),
        ]),
      );

      const range = "from=2026-12-10&to=2026-12-12";
      const organic = await read(`scope=organic&${range}`, "peal_sk_organic_only");
      expect(organic.status).toBe(200);
      const organicSeries = await seriesOf(organic);
      expect(organicSeries.paid).toBeNull();
      expect(organicSeries.organic?.points).toMatchObject([
        { date: "2026-12-10", impressions: null, likes: 5, origin: "native" },
      ]);
      expect(organicSeries.organic?.youtubePoints).toHaveLength(1);

      const peal = await seriesOf(await read(`scope=organic&origin=peal&${range}`));
      expect(peal.organic?.points).toEqual([]);

      const paid = await seriesOf(await read(`scope=paid&${range}`));
      expect(paid.organic).toBeNull();
      expect(
        paid.paid?.spendByCurrency.map(({ currency, points }) => [
          currency,
          points.map(({ spendMinorUnits }) => spendMinorUnits),
        ]),
      ).toEqual([
        ["EUR", [900]],
        ["USD", [1200]],
      ]);

      // The first and last days there are have no day before or after them.
      for (const edge of ["1970-01-01", "9999-12-31"]) {
        const atTheEdge = await read(`scope=organic&from=${edge}&to=${edge}`);
        expect({ edge, status: atTheEdge.status }).toEqual({ edge, status: 200 });
      }

      const forbidden = await read(`scope=paid&${range}`, "peal_sk_organic_only");
      expect(forbidden.status).toBe(403);
      expect(await forbidden.text()).not.toContain("1200");

      for (const query of [
        "scope=organic&from=2026-12-12&to=2026-12-10",
        "scope=organic&from=2026-09-01&to=2026-12-10",
        "scope=organic&from=2026-02-30&to=2026-03-01",
        "scope=organic&from=2026-12-10",
        `scope=organic&adAccountId=ad_1&${range}`,
        `scope=paid&origin=peal&${range}`,
      ]) {
        const refused = await read(query);
        expect({ query, status: refused.status }).toEqual({ query, status: 400 });
        expect(await refused.text()).toContain('"code":"INVALID_REQUEST"');
      }

      const listed = await handler(
        new Request("http://peal.test/v1/analytics/posts?from=2026-12-10&to=2026-12-10", {
          headers: { authorization: "Bearer peal_sk_organic_only" },
        }),
      );
      const listedBody = Schema.decodeUnknownSync(PostsReadyBodySchema)(await listed.json());
      expect(listedBody.data).toHaveLength(2);
    } finally {
      await dispose();
    }
  });

  test("webhook 8-step backoff, immediate 4xx DLQ quarantine, usage DLQ count, and DLQ replay work end to end", async () => {
    expect(WEBHOOK_RETRY_BACKOFF_SECONDS).toEqual([10, 30, 120, 600, 1800, 3600, 14_400, 54_000]);
    expect(classifyWebhookDeliveryFailure(404, { attempt: 1, maxAttempts: 8 })).toEqual({
      backoffMs: null,
      quarantineToDlq: true,
      retryable: false,
    });
    expect(classifyWebhookDeliveryFailure(422, { attempt: 1, maxAttempts: 8 })).toEqual({
      backoffMs: null,
      quarantineToDlq: true,
      retryable: false,
    });
    expect(classifyWebhookDeliveryFailure(503, { attempt: 1, maxAttempts: 8 })).toEqual({
      backoffMs: 10_000,
      quarantineToDlq: false,
      retryable: true,
    });
    expect(classifyWebhookDeliveryFailure(503, { attempt: 8, maxAttempts: 8 })).toEqual({
      backoffMs: null,
      quarantineToDlq: true,
      retryable: false,
    });

    const { dispose, handler, opStore, platformStore, workspaceId } =
      await Effect.runPromise(makeTestHarness());
    try {
      await Effect.runPromise(
        opStore.enqueueJob({
          fingerprint: null,
          id: "job_wh_410",
          kind: "webhookDelivery",
          maxAttempts: 8,
          payloadJson: JSON.stringify({
            endpointId: "whe_gone",
            endpointUrl: "https://hooks.example.com/peal",
            eventType: "post.published",
            payloadJson: '{"type":"post.published"}',
            secret: `whsec_${btoa("test_secret_key_32_bytes_here")}`,
            workspaceId,
          }),
          runAtMs: 0,
          targetRef: "whe_gone",
          workspaceId,
        }),
      );

      const summary = await Effect.runPromise(
        runWebhookDeliveryOnce(10).pipe(
          Effect.provide([
            Layer.succeed(OperationalStore, opStore),
            Layer.succeed(PlatformStore, platformStore),
            PublicHttpFake(() => ({ body: "gone", status: 410 })),
          ]),
        ),
      );
      expect(summary.quarantined).toBe(1);
      expect(summary.retried).toBe(0);
      const [quarantined] = await Effect.runPromise(platformStore.listWebhookDlq(workspaceId));
      const replayUrl = `http://peal.test/v1/webhooks/endpoints/whe_gone/deliveries/${quarantined?.deliveryId ?? "missing"}/replay`;

      // Usage reports dlqCount === 1
      const usageBefore = await handler(
        new Request("http://peal.test/v1/usage", {
          headers: { authorization: "Bearer peal_sk_with_ads" },
        }),
      );
      expect(usageBefore.status).toBe(200);
      expect(
        Schema.decodeUnknownSync(UsageBodySchema)(await usageBefore.json()).data.dlqCount,
      ).toBe(1);

      // Read-only key without workspace:write is rejected with 403 FORBIDDEN_SCOPE on replay
      const replayForbidden = await handler(
        new Request(replayUrl, {
          headers: { authorization: "Bearer peal_sk_with_ads" },
          method: "POST",
        }),
      );
      expect(replayForbidden.status).toBe(403);
      expect(
        Schema.decodeUnknownSync(ErrorBodySchema)(await replayForbidden.json()).error.code,
      ).toBe("FORBIDDEN_SCOPE");

      // Replay quarantined delivery with workspace:write -> queued and dlqCount drops to 0
      const replayRes = await handler(
        new Request(replayUrl, {
          headers: { authorization: "Bearer peal_sk_with_write" },
          method: "POST",
        }),
      );
      expect(replayRes.status).toBe(200);
      const replayBody = Schema.decodeUnknownSync(ReplayBodySchema)(await replayRes.json());
      expect(replayBody.data.status).toBe("queued");

      const usageAfter = await handler(
        new Request("http://peal.test/v1/usage", {
          headers: { authorization: "Bearer peal_sk_with_ads" },
        }),
      );
      expect(Schema.decodeUnknownSync(UsageBodySchema)(await usageAfter.json()).data.dlqCount).toBe(
        0,
      );
    } finally {
      await dispose();
    }
  });
});
