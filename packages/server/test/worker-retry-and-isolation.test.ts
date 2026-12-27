import * as net from "node:net";
import { describe, expect, it } from "@effect/vitest";
import {
  ConnectSocialAccount,
  CreatePost,
  CreateWorkspace,
  PealApi,
  SchedulePost,
  StartPostPublishing,
} from "@peal/domain";
import {
  MediaAssetId,
  PostId,
  PostTargetId,
  SocialAccountId,
  UserId,
  WorkspaceId,
} from "@peal/shared/Ids";
import { TimeZone } from "@peal/shared/TimeZone";
import * as Cause from "effect/Cause";
import * as Clock from "effect/Clock";
import * as DateTime from "effect/DateTime";
import * as Deferred from "effect/Deferred";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as Headers from "effect/http/Headers";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as Layer from "effect/Layer";
import * as Logger from "effect/Logger";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import * as References from "effect/References";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import * as TestClock from "effect/testing/TestClock";
import { makeGoogleAdsAdapter } from "../src/adapters/ads/GoogleAdsAdapter.ts";
import { makeMetaAdsAdapter } from "../src/adapters/ads/MetaAdsAdapter.ts";
import { makeTikTokAdsAdapter } from "../src/adapters/ads/TikTokAdsAdapter.ts";
import { makeXAdsAdapter } from "../src/adapters/ads/XAdsAdapter.ts";
import { SocialAdapterRegistryLive } from "../src/adapters/Registry.ts";
import { makeBlueskyAdapter } from "../src/adapters/social/BlueskyAdapter.ts";
import { makeFacebookAdapter } from "../src/adapters/social/FacebookAdapter.ts";
import { makeInstagramAdapter } from "../src/adapters/social/InstagramAdapter.ts";
import { makeLinkedInAdapter } from "../src/adapters/social/LinkedInAdapter.ts";
import { SocialAdapterError, SocialAdapterRegistry } from "../src/adapters/social/SocialAdapter.ts";
import type { SocialPlatformAdapter } from "../src/adapters/social/SocialAdapter.ts";
import { makeThreadsAdapter } from "../src/adapters/social/ThreadsAdapter.ts";
import { makeTikTokAdapter } from "../src/adapters/social/TikTokAdapter.ts";
import { makeXAdapter } from "../src/adapters/social/XAdapter.ts";
import { makeYouTubeAdapter } from "../src/adapters/social/YouTubeAdapter.ts";
import { AuthService, AuthServiceLive, SessionLive } from "../src/auth/AuthService.ts";
import { PealBetterAuthLive } from "../src/auth/EnterpriseAuth.ts";
import {
  TokenVault,
  TokenVaultError,
  TokenVaultLive,
  isPermanentVaultCredentialError,
} from "../src/auth/TokenVault.ts";
import { makePaymentProviderMemory } from "../src/billing/StripePaymentProvider.ts";
import { ServerConfigTest } from "../src/config/ServerConfig.ts";
import type { OperationalStoreShape } from "../src/db/OperationalStore.ts";
import {
  FINAL_ATTEMPT_LEASE_EXPIRED_ERROR,
  OperationalStore,
  OperationalStoreError,
  OperationalStoreMemory,
} from "../src/db/OperationalStore.ts";
import { PlatformStoreMemory } from "../src/db/PlatformStore.ts";
import { Mailer, MailerMemory, ReconnectAlertsLive } from "../src/mail/Mailer.ts";
import { MediaStorageMemory } from "../src/media/MediaStorage.ts";
import {
  OutboundDnsLookupError,
  PublicHttp,
  PublicHttpFake,
  PublicHttpLive,
  SsrfBlockedError,
  resolveAndValidateOutboundUrl,
} from "../src/outbound/PublicHttp.ts";
import { makeAdExecutorMemory, makePealRuntimeInMemory } from "../src/runtime/PealRuntime.ts";
import { PostHogServiceMemory } from "../src/telemetry/PostHogService.ts";
import { ErasureCascadeLive } from "../src/workers/ErasureWorker.ts";
import { publishJobId } from "../src/workers/JobIds.ts";
import { runLiveVerificationOnce } from "../src/workers/LiveVerificationWorker.ts";
import {
  LiveVerificationPayloadSchema,
  PublishDispatcherLive,
  WebhookDeliveryPayloadSchema,
  computePublishFingerprint,
  runPostDispatchOnce,
} from "../src/workers/PostDispatchWorker.ts";
import { AccountRefreshLockStore, runTokenHealthOnce } from "../src/workers/TokenHealthWorker.ts";
import { runWebhookDeliveryOnce } from "../src/workers/WebhookDeliveryWorker.ts";
import { isolateWorkerItemDefect } from "../src/workers/WorkerMetrics.ts";

const makeSocialCreds = (externalAccountId = "ext_1", handle = "@northwind") => ({
  accessToken: Redacted.make("tok_synthetic_retry_safety"),
  externalAccountId,
  handle,
});

const startRawHttpServer = (
  handler: () => { readonly body?: string; readonly delayMs?: number; readonly status: number },
): Promise<{ readonly close: () => Promise<void>; readonly port: number }> =>
  new Promise((resolve, reject) => {
    const server = net.createServer((socket) => {
      socket.on("error", () => {});
      socket.once("data", () => {
        const { body = "", delayMs = 0, status } = handler();
        const bytes = Buffer.from(body, "utf8");
        const writeResponse = () => {
          socket.end(
            `HTTP/1.1 ${String(status)} X\r\ncontent-length: ${String(bytes.byteLength)}\r\nconnection: close\r\n\r\n${body}`,
          );
        };
        if (delayMs > 0) {
          setTimeout(writeResponse, delayMs);
        } else {
          writeResponse();
        }
      });
    });
    server.on("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const addr = server.address();
      if (addr === null || Schema.is(Schema.String)(addr)) {
        reject(new Error("Expected numeric TCP address"));
        return;
      }
      resolve({
        close: () =>
          new Promise<void>((resolveClosed) => {
            server.close(() => {
              resolveClosed();
            });
          }),
        port: addr.port,
      });
    });
  });

const makeDispatchHarness = (options?: {
  readonly fakeHttpLayer?: Layer.Layer<PublicHttp | HttpClient.HttpClient>;
  readonly socialAdapters?: Readonly<Partial<Record<string, SocialPlatformAdapter>>>;
  readonly wrapStore?: (base: OperationalStoreShape) => OperationalStoreShape;
}) => {
  const httpLayer = options?.fakeHttpLayer ?? PublicHttpFake(() => ({ body: "{}", status: 200 }));
  const configLayer = ServerConfigTest({
    apiUrl: "https://api.peal.example",
    appUrl: "https://app.peal.example",
    billingEnabled: false,
    xClientId: Option.some("x_client_synthetic"),
    xClientSecret: Option.some(Redacted.make("x_secret_synthetic")),
  });
  const wrapStore = options?.wrapStore;
  const storeLayer =
    wrapStore !== undefined
      ? Layer.effect(
          OperationalStore,
          Effect.map(OperationalStore, (base) => wrapStore(base)),
        ).pipe(Layer.provide(OperationalStoreMemory))
      : OperationalStoreMemory;

  const base = Layer.mergeAll(
    configLayer,
    storeLayer,
    PlatformStoreMemory,
    MailerMemory,
    PostHogServiceMemory,
    MediaStorageMemory,
    httpLayer,
    Logger.layer([]),
  );
  const betterAuthLayer = PealBetterAuthLive.pipe(Layer.provide(base));
  const vaultLayer = TokenVaultLive.pipe(Layer.provide(base));
  const authServiceLayer = AuthServiceLive.pipe(
    Layer.provide(Layer.mergeAll(base, betterAuthLayer)),
  );
  const sessionLayer = SessionLive.pipe(Layer.provide(authServiceLayer));
  const reconnectAlertsLayer = ReconnectAlertsLive.pipe(Layer.provide(base));
  const erasureLayer = ErasureCascadeLive.pipe(Layer.provide(base));
  const infra = Layer.mergeAll(
    base,
    betterAuthLayer,
    vaultLayer,
    authServiceLayer,
    sessionLayer,
    reconnectAlertsLayer,
    erasureLayer,
  );
  const runtime = makePealRuntimeInMemory();
  const payments = makePaymentProviderMemory();
  const executor = makeAdExecutorMemory();
  const baseAdapters = SocialAdapterRegistryLive.pipe(Layer.provide(httpLayer));
  const adaptersLayer =
    options?.socialAdapters !== undefined
      ? Layer.effect(
          SocialAdapterRegistry,
          Effect.map(SocialAdapterRegistry, (real) =>
            SocialAdapterRegistry.of({
              all: real.all.map((adapter) => options.socialAdapters?.[adapter.platform] ?? adapter),
              get: (platform) => options.socialAdapters?.[platform] ?? real.get(platform),
            }),
          ),
        ).pipe(Layer.provide(baseAdapters))
      : baseAdapters;
  const dispatcherLayer = PublishDispatcherLive.pipe(Layer.provide(infra));
  const deps = Layer.mergeAll(
    infra,
    adaptersLayer,
    payments.layer,
    executor.layer,
    dispatcherLayer,
  );
  const fullLayer = Layer.mergeAll(deps, runtime.layer.pipe(Layer.provide(deps)));

  return { fullLayer, runtime };
};

const setupWorkspaceAndAccount = (input: {
  readonly externalAccountId?: string;
  readonly handle?: string;
  readonly platform: "bluesky" | "instagram" | "linkedin" | "threads" | "x" | "youtube";
  readonly socialAccountId: string;
  readonly workspaceId: string;
}) =>
  Effect.gen(function* () {
    const auth = yield* AuthService;
    const peal = yield* PealApi.Client;
    const store = yield* OperationalStore;
    const vault = yield* TokenVault;

    const wsId = WorkspaceId.make(input.workspaceId);
    const ownerId = UserId.make(`usr_${input.workspaceId}`);
    const socId = SocialAccountId.make(input.socialAccountId);
    const personToken = `tok_person_${input.workspaceId}`;
    const ownerToken = `tok_owner_${input.workspaceId}`;

    yield* store.upsertMembership({
      email: `owner@${input.workspaceId}.example`,
      mfaEnabled: true,
      name: "Workspace Owner",
      role: "owner",
      userId: ownerId,
      workspaceId: wsId,
    });
    yield* auth.registerSession({
      secondFactor: true,
      token: personToken,
      userId: ownerId,
    });
    yield* auth.registerSession({
      role: "owner",
      secondFactor: true,
      token: ownerToken,
      userId: ownerId,
      workspaceId: wsId,
    });

    const personHeaders = Headers.fromInput({ authorization: `Bearer ${personToken}` });
    const ownerHeaders = Headers.fromInput({ authorization: `Bearer ${ownerToken}` });

    yield* peal.CreateWorkspace(
      new CreateWorkspace({
        name: `Workspace ${input.workspaceId}`,
        ownerId,
        slug: input.workspaceId.replaceAll("_", "-"),
        timeZone: TimeZone.make("UTC"),
        workspaceId: wsId,
      }),
      { headers: personHeaders },
    );

    const externalAccountId = input.externalAccountId ?? "urn:li:person:synthetic_1";
    const handle = input.handle ?? "@northwind";

    yield* peal.ConnectSocialAccount(
      new ConnectSocialAccount({
        displayName: handle,
        externalAccountId,
        handle,
        loginKind: null,
        platform: input.platform,
        socialAccountId: socId,
        tokenExpiresAt: null,
        vaultRef: `vault:${input.workspaceId}:${input.socialAccountId}`,
        workspaceId: wsId,
      }),
      { headers: ownerHeaders },
    );

    yield* vault.storeSocialCredential({
      accountRefId: input.socialAccountId,
      credentials: {
        accessToken: Redacted.make(`tok_${input.socialAccountId}`),
        externalAccountId,
        handle,
        ...(input.platform === "bluesky" ? { serviceUrl: "https://bsky.social" } : {}),
      },
      expiresAtMs: null,
      platform: input.platform,
      refreshToken: null,
      scopes: "publish",
      workspaceId: input.workspaceId,
      xAnalyticsOptIn: false,
    });

    return { ownerHeaders, socId, wsId };
  });

const createAndScheduleDuePost = (input: {
  readonly parts: readonly { readonly mediaIds: readonly string[]; readonly text: string }[];
  readonly platform: "bluesky" | "instagram" | "linkedin" | "threads" | "x" | "youtube";
  readonly postId: string;
  readonly runtime: ReturnType<typeof makePealRuntimeInMemory>;
  readonly socialAccountId: SocialAccountId;
  readonly targetId: string;
  readonly workspaceId: WorkspaceId;
  readonly ownerHeaders: Headers.Headers;
}) =>
  Effect.gen(function* () {
    const peal = yield* PealApi.Client;
    const store = yield* OperationalStore;
    const postId = PostId.make(input.postId);

    yield* peal.CreatePost(
      new CreatePost({
        idempotencyKey: `idem_${input.postId}`,
        parts: input.parts.map((part) => ({
          mediaIds: part.mediaIds.map((mediaId) => MediaAssetId.make(mediaId)),
          text: part.text,
        })),
        postId,
        targets: [
          {
            platform: input.platform,
            socialAccountId: input.socialAccountId,
            targetId: PostTargetId.make(input.targetId),
          },
        ],
        workspaceId: input.workspaceId,
      }),
      { headers: input.ownerHeaders },
    );

    const nowMs = yield* Clock.currentTimeMillis;
    yield* peal.SchedulePost(
      new SchedulePost({
        postId,
        scheduledAt: DateTime.makeUnsafe(nowMs - 1_000),
        timeZone: TimeZone.make("UTC"),
        workspaceId: input.workspaceId,
      }),
      { headers: input.ownerHeaders },
    );

    const jobId = publishJobId(input.workspaceId, input.postId).id;
    yield* input.runtime.control.drain;
    let job = yield* store.getJob(jobId);
    for (let attempt = 0; attempt < 50 && job === null; attempt += 1) {
      yield* Effect.sleep(Duration.millis(5));
      yield* input.runtime.control.drain;
      job = yield* store.getJob(jobId);
    }

    expect(job).not.toBeNull();
    return { jobId, postId };
  });

describe("PR-08a: Publish retry safety, defect isolation, error classification & refresh atomicity", () => {
  it.live(
    "D1: disables distilled SDK retries on timed-out and 503/429 final publish calls across all 8 social adapters",
    () =>
      Effect.gen(function* () {
        const cases: ReadonlyArray<{
          readonly commitPattern: RegExp;
          readonly media: ReadonlyArray<{
            readonly byteSize: number;
            readonly mimeType: string;
            readonly url: string;
          }>;
          readonly name: string;
          readonly platform:
            | "bluesky"
            | "facebook"
            | "instagram"
            | "linkedin"
            | "threads"
            | "tiktok"
            | "x"
            | "youtube";
          readonly makeAdapter: (
            publicHttp: PublicHttp["Service"],
            httpClient: HttpClient.HttpClient,
          ) => SocialPlatformAdapter;
        }> = [
          {
            commitPattern: /\/2\/tweets$/,
            makeAdapter: (_p, h) => makeXAdapter(h),
            media: [],
            name: "x",
            platform: "x",
          },
          {
            commitPattern: /\/posts$/,
            makeAdapter: (_p, h) => makeLinkedInAdapter(h),
            media: [],
            name: "linkedin",
            platform: "linkedin",
          },
          {
            commitPattern: /\/feed$/,
            makeAdapter: (_p, h) => makeFacebookAdapter(h),
            media: [],
            name: "facebook",
            platform: "facebook",
          },
          {
            commitPattern: /\/threads_publish$/,
            makeAdapter: (_p, h) => makeThreadsAdapter(h),
            media: [],
            name: "threads",
            platform: "threads",
          },
          {
            commitPattern: /com\.atproto\.repo\.createRecord/,
            makeAdapter: (_p, h) =>
              makeBlueskyAdapter({ apiClient: h, mediaClient: h, uploadClient: h }),
            media: [],
            name: "bluesky",
            platform: "bluesky",
          },
          {
            commitPattern: /\/media_publish$/,
            makeAdapter: (_p, h) => makeInstagramAdapter(h),
            media: [
              { byteSize: 4, mimeType: "image/png", url: "https://cdn.peal.example/photo.png" },
            ],
            name: "instagram",
            platform: "instagram",
          },
          {
            commitPattern: /\/videos/,
            makeAdapter: (_p, h) => makeYouTubeAdapter(h),
            media: [
              { byteSize: 4, mimeType: "video/mp4", url: "https://cdn.peal.example/clip.mp4" },
            ],
            name: "youtube",
            platform: "youtube",
          },
          {
            commitPattern: /\/post\/publish\/video\/init/,
            makeAdapter: (publicHttp, h) =>
              makeTikTokAdapter(publicHttp, h, { uploadMode: "pull_from_url" }),
            media: [
              { byteSize: 4, mimeType: "video/mp4", url: "https://cdn.peal.example/clip.mp4" },
            ],
            name: "tiktok",
            platform: "tiktok",
          },
        ];

        for (const mode of ["timeout", "503", "429"] as const) {
          for (const entry of cases) {
            let commitHits = 0;

            const fakeLayer = PublicHttpFake(
              (request) => {
                const url = new URL(request.url);
                if (request.method === "GET" && url.pathname.endsWith("/container_1")) {
                  return { body: JSON.stringify({ status: "FINISHED" }), status: 200 };
                }
                if (request.method === "GET") {
                  return { body: "video-bytes", status: 200 };
                }
                if (url.pathname.includes("creator_info/query")) {
                  return {
                    body: JSON.stringify({
                      data: { privacy_level_options: ["PUBLIC_TO_EVERYONE"] },
                      error: { code: "ok", message: "" },
                    }),
                    status: 200,
                  };
                }
                if (/\/(media|threads)$/.test(url.pathname)) {
                  return { body: JSON.stringify({ id: "container_1" }), status: 200 };
                }
                if (entry.commitPattern.test(url.pathname)) {
                  commitHits += 1;
                  if (mode === "timeout") {
                    return Effect.never;
                  }
                  const status = Number(mode);
                  return {
                    body: JSON.stringify({
                      detail: "upstream busy",
                      error: { code: status, message: "upstream busy" },
                      message: "upstream busy",
                    }),
                    status,
                  };
                }
                return { body: "{}", status: 200 };
              },
              { timeoutMs: 35 },
            );

            const result = yield* Effect.gen(function* () {
              const pub = yield* PublicHttp;
              const http = yield* HttpClient.HttpClient;
              const adapter = entry.makeAdapter(pub, http);
              return yield* adapter
                .publish({
                  credentials: makeSocialCreds(
                    entry.platform === "linkedin" ? "urn:li:person:1" : "acct_1",
                  ),
                  media: entry.media,
                  targetOptions:
                    entry.platform === "tiktok"
                      ? { platform: "tiktok", privacyLevel: "PUBLIC_TO_EVERYONE" }
                      : { platform: entry.platform },
                  text: "Non-idempotent publish safety test",
                })
                .pipe(Effect.result);
            }).pipe(Effect.provide(fakeLayer));

            expect(Result.isFailure(result)).toBe(true);
            expect(commitHits, `${entry.name} (${mode}) must never retry commit`).toBe(1);
          }
        }
      }),
  );

  it.live(
    "D1: disables distilled SDK retries on timed-out ad mutations across Meta, Google, TikTok, and X Ads adapters",
    () =>
      Effect.gen(function* () {
        const adCreds = {
          accessToken: Redacted.make("tok_synthetic_ads:secret_synthetic_ads"),
          currency: "USD",
          externalAccountId: "1234567890",
        };

        // Meta Ads campaign create timeout -> exactly 1 POST
        let metaHits = 0;
        const metaLayer = PublicHttpFake(
          (request) => {
            if (request.method === "POST") {
              metaHits += 1;
              return Effect.never;
            }
            return { body: "{}", status: 200 };
          },
          { timeoutMs: 35 },
        );
        const metaRes = yield* Effect.gen(function* () {
          const http = yield* HttpClient.HttpClient;
          return yield* makeMetaAdsAdapter(http)
            .applyAndVerify({
              credentials: { ...adCreds, externalAccountId: "act_123456" },
              field: "campaign",
              kind: "createPausedCampaign",
              proposedValue: "Q4 Launch",
              targetRef: "act_123456",
            })
            .pipe(Effect.result);
        }).pipe(Effect.provide(metaLayer));
        expect(Result.isFailure(metaRes)).toBe(true);
        expect(metaHits).toBe(1);

        // Google Ads mutateCustomersCampaigns timeout -> exactly 1 mutate POST
        let googleMutateHits = 0;
        const googleLayer = PublicHttpFake(
          (request) => {
            if (request.url.includes("googleAds:search")) {
              return {
                body: JSON.stringify({
                  results: [
                    {
                      campaign: {
                        resourceName: "customers/1234567890/campaigns/555",
                        status: "ENABLED",
                      },
                      campaignBudget: {
                        amountMicros: "50000000",
                        resourceName: "customers/1234567890/campaignBudgets/777",
                      },
                    },
                  ],
                }),
                status: 200,
              };
            }
            if (request.url.includes("campaigns:mutate")) {
              googleMutateHits += 1;
              return Effect.never;
            }
            return { body: "{}", status: 200 };
          },
          { timeoutMs: 35 },
        );
        const googleRes = yield* Effect.gen(function* () {
          const http = yield* HttpClient.HttpClient;
          return yield* makeGoogleAdsAdapter(http)
            .applyAndVerify({
              credentials: adCreds,
              field: "status",
              kind: "pauseCampaign",
              proposedValue: "PAUSED",
              targetRef: "customers/1234567890/campaigns/555",
            })
            .pipe(Effect.result);
        }).pipe(Effect.provide(googleLayer));
        expect(Result.isFailure(googleRes)).toBe(true);
        expect(googleMutateHits).toBe(1);

        // TikTok Ads createSmartPlusCampaign timeout -> exactly 1 POST
        let tiktokHits = 0;
        const tiktokLayer = PublicHttpFake(
          (request) => {
            if (request.method === "POST") {
              tiktokHits += 1;
              return Effect.never;
            }
            return { body: "{}", status: 200 };
          },
          { timeoutMs: 35 },
        );
        const tiktokRes = yield* Effect.gen(function* () {
          const http = yield* HttpClient.HttpClient;
          return yield* makeTikTokAdsAdapter(http)
            .applyAndVerify({
              credentials: { ...adCreds, externalAccountId: "adv_123" },
              field: "campaign",
              kind: "createPausedCampaign",
              proposedDailyBudgetCents: 5000,
              proposedValue: "TikTok Campaign",
              targetRef: "adv_123",
            })
            .pipe(Effect.result);
        }).pipe(Effect.provide(tiktokLayer));
        expect(Result.isFailure(tiktokRes)).toBe(true);
        expect(tiktokHits).toBe(1);

        // X Ads status update timeout -> exactly 1 PUT
        let xAdsPutHits = 0;
        const xAdsLayer = PublicHttpFake(
          (request) => {
            if (request.method === "GET") {
              return {
                body: JSON.stringify({
                  data: {
                    daily_budget_amount_local_micro: 50_000_000,
                    entity_status: "ACTIVE",
                    id: "camp_x_1",
                  },
                }),
                status: 200,
              };
            }
            if (request.method === "PUT") {
              xAdsPutHits += 1;
              return Effect.never;
            }
            return { body: "{}", status: 200 };
          },
          { timeoutMs: 35 },
        );
        const xAdsRes = yield* Effect.gen(function* () {
          const http = yield* HttpClient.HttpClient;
          return yield* makeXAdsAdapter(http, {
            consumerKey: "ck_synthetic",
            consumerSecret: "cs_synthetic",
            enabled: true,
          })
            .applyAndVerify({
              credentials: { ...adCreds, externalAccountId: "18ce54d4x5t" },
              field: "status",
              kind: "pauseCampaign",
              proposedValue: "PAUSED",
              targetRef: "camp_x_1",
            })
            .pipe(Effect.result);
        }).pipe(Effect.provide(xAdsLayer));
        expect(Result.isFailure(xAdsRes)).toBe(true);
        expect(xAdsPutHits).toBe(1);
      }),
  );

  it.live(
    "D3: classifies pre-publish failures as retryable pre_publish_error so PostDispatchWorker releases fingerprint and succeeds on retry",
    () =>
      Effect.gen(function* () {
        // 1. Adapter-level: Instagram container creation 503 returns pre_publish_error (never network_error)
        let containerCalls = 0;
        let publishCalls = 0;
        const igHttp = PublicHttpFake((request) => {
          if (request.url.includes("/media_publish")) {
            publishCalls += 1;
            return { body: JSON.stringify({ id: "ig_pub_ok" }), status: 200 };
          }
          if (request.url.includes("/media") && request.method === "POST") {
            containerCalls += 1;
            return {
              body: JSON.stringify({ error: { message: "Temporary Graph error" } }),
              status: 503,
            };
          }
          return { body: "{}", status: 200 };
        });

        const igFailure = yield* Effect.gen(function* () {
          const http = yield* HttpClient.HttpClient;
          return yield* makeInstagramAdapter(http)
            .publish({
              credentials: makeSocialCreds("17841400001"),
              media: [
                { byteSize: 100, mimeType: "image/png", url: "https://cdn.peal.example/a.png" },
              ],
              targetOptions: { platform: "instagram" },
              text: "Pre-publish failure test",
            })
            .pipe(Effect.result);
        }).pipe(Effect.provide(igHttp));

        expect(Result.isFailure(igFailure)).toBe(true);
        if (Result.isFailure(igFailure)) {
          expect(igFailure.failure.kind).toBe("pre_publish_error");
        }
        expect(containerCalls).toBeGreaterThanOrEqual(1);
        expect(publishCalls).toBe(0);

        // 2. Worker-level: pre_publish_error releases fingerprint so attempt 2 retries and publishes!
        let failFirstAttempt = true;
        let adapterCalls = 0;
        const customLinkedin: SocialPlatformAdapter = {
          fetchNativePosts: () => Effect.succeed([]),
          platform: "linkedin",
          publish: () => {
            adapterCalls += 1;
            if (failFirstAttempt) {
              failFirstAttempt = false;
              return Effect.fail(
                new SocialAdapterError({
                  kind: "pre_publish_error",
                  platform: "linkedin",
                  reason: "Media download failed before publish commit",
                }),
              );
            }
            return Effect.succeed({
              externalPostId: "urn:li:share:recovered_1",
              liveVerified: true,
              mode: "direct",
              permalink: "https://www.linkedin.com/feed/update/urn:li:share:recovered_1",
              platform: "linkedin",
              threadIds: ["urn:li:share:recovered_1"],
              warnings: [],
            });
          },
          verifyLive: (_c, externalPostId) =>
            Effect.succeed({
              externalPostId,
              platform: "linkedin",
              publiclyVisible: true,
              verified: true,
            }),
        };

        const { fullLayer, runtime } = makeDispatchHarness({
          socialAdapters: { linkedin: customLinkedin },
        });

        yield* Effect.gen(function* () {
          const peal = yield* PealApi.Client;
          const store = yield* OperationalStore;
          const { ownerHeaders, socId, wsId } = yield* setupWorkspaceAndAccount({
            platform: "linkedin",
            socialAccountId: "soc_d3_li",
            workspaceId: "ws_d3_retry",
          });

          const { jobId, postId } = yield* createAndScheduleDuePost({
            ownerHeaders,
            parts: [{ mediaIds: [], text: "Pre-publish retryable post" }],
            platform: "linkedin",
            postId: "post_d3_1",
            runtime,
            socialAccountId: socId,
            targetId: "tgt_d3_1",
            workspaceId: wsId,
          });

          const first = yield* runPostDispatchOnce(10);
          expect(first.retriedJobs).toBe(1);
          expect(first.publishedTargets).toBe(0);
          expect(adapterCalls).toBe(1);

          // Re-arm job due now and run attempt 2: must NOT settle as unconfirmed, must publish!
          const nowMs = yield* Clock.currentTimeMillis;
          yield* store.failJob({
            workspaceId: wsId,
            jobId,
            reason: "retry now",
            retryAtMs: nowMs - 1_000,
          });
          const second = yield* runPostDispatchOnce(10);
          expect(second.publishedTargets).toBe(1);
          expect(second.failedTargets).toBe(0);
          expect(adapterCalls).toBe(2);

          yield* runtime.control.drain;
          const postsView = yield* peal.WorkspacePosts.get(wsId, { headers: ownerHeaders });
          expect(postsView?.posts[postId]?.status).toBe("published");
        }).pipe(Effect.provide(fullLayer));
      }),
  );

  it.effect(
    "D3: Instagram video container polling supports slower >60s transcoding without timing out at 31s",
    () =>
      Effect.gen(function* () {
        let pollCalls = 0;
        const fakeHttp = PublicHttpFake((request) => {
          if (request.url.includes("/media_publish")) {
            return { body: JSON.stringify({ id: "ig_slow_vid_pub" }), status: 200 };
          }
          if (request.url.includes("/media") && request.method === "POST") {
            return { body: JSON.stringify({ id: "ig_slow_container" }), status: 200 };
          }
          if (request.url.includes("ig_slow_container") && request.method === "GET") {
            pollCalls += 1;
            return {
              body: JSON.stringify({
                id: "ig_slow_container",
                status_code: pollCalls >= 26 ? "FINISHED" : "IN_PROGRESS",
              }),
              status: 200,
            };
          }
          return { body: "{}", status: 200 };
        });

        yield* Effect.gen(function* () {
          const http = yield* HttpClient.HttpClient;
          const fiber = yield* Effect.forkChild(
            makeInstagramAdapter(http).publish({
              credentials: makeSocialCreds("17841400001"),
              media: [
                {
                  byteSize: 5_000_000,
                  mimeType: "video/mp4",
                  url: "https://cdn.peal.example/slow-reel.mp4",
                },
              ],
              targetOptions: { platform: "instagram" },
              text: "Slow transcoding reel",
            }),
          );

          for (let step = 0; step < 30; step += 1) {
            yield* TestClock.adjust(Duration.seconds(5));
          }

          const result = yield* Fiber.join(fiber);
          expect(result.externalPostId).toBe("ig_slow_vid_pub");
          expect(pollCalls).toBe(26);
        }).pipe(Effect.provide(fakeHttp));
      }),
  );

  it.live(
    "D7: PublicHttp maps out-of-range statuses (600, 999) to typed HttpClientError and handles 205/304 without defects; WebhookDeliveryWorker & PostDispatchWorker isolate per-job defects",
    () =>
      Effect.gen(function* () {
        let currentStatus = 200;
        const rawServer = yield* Effect.promise(() =>
          startRawHttpServer(() => ({ body: "", status: currentStatus })),
        );

        try {
          const liveLayer = PublicHttpLive({
            allowInsecureLocalhost: true,
            timeoutMs: 2_000,
          });

          for (const okStatus of [200, 205, 304] as const) {
            currentStatus = okStatus;
            const status = yield* Effect.gen(function* () {
              const http = yield* PublicHttp;
              const response = yield* http.execute(
                HttpClientRequest.post(`http://127.0.0.1:${String(rawServer.port)}/`),
              );

              return response.status;
            }).pipe(Effect.provide(liveLayer));
            expect(status).toBe(okStatus);
          }

          for (const badStatus of [600, 999] as const) {
            currentStatus = badStatus;
            const result = yield* Effect.gen(function* () {
              const http = yield* PublicHttp;
              return yield* http.execute(
                HttpClientRequest.post(`http://127.0.0.1:${String(rawServer.port)}/`),
              );
            }).pipe(Effect.provide(liveLayer), Effect.result);

            expect(Result.isFailure(result)).toBe(true);
            if (Result.isFailure(result)) {
              expect(result.failure._tag).toBe("HttpClientError");
              if (result.failure._tag === "HttpClientError") {
                expect(result.failure.reason._tag).toBe("TransportError");
                expect(result.failure.reason.description).toContain(
                  `out-of-range HTTP status ${String(badStatus)}`,
                );
              }
            }
          }
        } finally {
          yield* Effect.promise(() => rawServer.close());
        }

        // WebhookDeliveryWorker: bad endpoint returning HTTP 999 never aborts sibling tenant returning HTTP 200
        const badServer = yield* Effect.promise(() =>
          startRawHttpServer(() => ({ body: "bad", status: 999 })),
        );
        const goodServer = yield* Effect.promise(() =>
          startRawHttpServer(() => ({ body: "ok", delayMs: 40, status: 200 })),
        );

        try {
          yield* Effect.gen(function* () {
            const store = yield* OperationalStore;
            for (const [id, port] of [
              ["wh_bad", badServer.port],
              ["wh_good", goodServer.port],
            ] as const) {
              const payloadJson = yield* Schema.encodeEffect(WebhookDeliveryPayloadSchema)({
                endpointUrl: `http://127.0.0.1:${String(port)}/`,
                eventType: "post.published",
                payloadJson: "{}",
                secret: "whsec_synthetic_test",
                workspaceId: `ws_${id}`,
              });
              yield* store.enqueueJob({
                fingerprint: null,
                id,
                kind: "webhookDelivery",
                maxAttempts: 3,
                payloadJson,
                runAtMs: 0,
                targetRef: id,
                workspaceId: `ws_${id}`,
              });
            }

            const summary = yield* runWebhookDeliveryOnce(10);
            expect(summary.delivered).toBe(1);
            expect(summary.retried).toBe(1);
            const badJob = yield* store.getJob("wh_bad");
            const goodJob = yield* store.getJob("wh_good");
            expect(goodJob?.status).toBe("completed");
            expect(badJob?.status).toBe("pending");
          }).pipe(
            Effect.provide([
              OperationalStoreMemory,
              PublicHttpLive({ allowInsecureLocalhost: true, timeoutMs: 2_000 }),
              Logger.layer([]),
            ]),
          );
        } finally {
          yield* Effect.promise(() => Promise.all([badServer.close(), goodServer.close()]));
        }

        // PostDispatchWorker: defect in one tenant's job never interrupts sibling tenant's publish
        const { fullLayer, runtime } = makeDispatchHarness({
          fakeHttpLayer: PublicHttpFake((request) => {
            if (request.url.includes("com.atproto.repo.createRecord")) {
              return {
                body: JSON.stringify({
                  cid: "cid_sibling",
                  uri: "at://did:plc:def_b/app.bsky.feed.post/1",
                }),
                status: 200,
              };
            }
            return { body: "{}", status: 200 };
          }),
          wrapStore: (base) => ({
            ...base,
            checkAndRecordFingerprint: (input) =>
              input.postId === "post_defect_a"
                ? Effect.yieldNow.pipe(Effect.andThen(Effect.die("simulated storage defect")))
                : base.checkAndRecordFingerprint(input),
          }),
        });

        yield* Effect.gen(function* () {
          const peal = yield* PealApi.Client;
          const tenantA = yield* setupWorkspaceAndAccount({
            externalAccountId: "did:plc:def_a",
            platform: "bluesky",
            socialAccountId: "soc_def_a",
            workspaceId: "ws_def_a",
          });
          const tenantB = yield* setupWorkspaceAndAccount({
            externalAccountId: "did:plc:def_b",
            platform: "bluesky",
            socialAccountId: "soc_def_b",
            workspaceId: "ws_def_b",
          });

          yield* createAndScheduleDuePost({
            ownerHeaders: tenantA.ownerHeaders,
            parts: [{ mediaIds: [], text: "Tenant A triggers defect" }],
            platform: "bluesky",
            postId: "post_defect_a",
            runtime,
            socialAccountId: tenantA.socId,
            targetId: "tgt_def_a",
            workspaceId: tenantA.wsId,
          });
          const { postId: postIdB } = yield* createAndScheduleDuePost({
            ownerHeaders: tenantB.ownerHeaders,
            parts: [{ mediaIds: [], text: "Tenant B must still publish" }],
            platform: "bluesky",
            postId: "post_defect_b",
            runtime,
            socialAccountId: tenantB.socId,
            targetId: "tgt_def_b",
            workspaceId: tenantB.wsId,
          });

          const summary = yield* runPostDispatchOnce(10);
          expect(summary.publishedTargets).toBe(1);
          expect(summary.completedJobs).toBe(1);
          expect(summary.retriedJobs).toBe(1);

          yield* runtime.control.drain;
          const viewB = yield* peal.WorkspacePosts.get(tenantB.wsId, {
            headers: tenantB.ownerHeaders,
          });
          expect(viewB?.posts[postIdB]?.status).toBe("published");
        }).pipe(Effect.provide(fullLayer));
      }),
  );

  it.live(
    "D8: crash after confirmPublishFingerprint recovers domain status to published on retry, and expired final-attempt leases settle domain status cleanly",
    () =>
      Effect.gen(function* () {
        // Part A: crash after confirmPublishFingerprint -> attempt 2 records `published` without re-calling adapter
        let crashOnce = true;
        let publishHits = 0;

        const harnessA = makeDispatchHarness({
          fakeHttpLayer: PublicHttpFake((request) => {
            if (request.url.includes("com.atproto.repo.createRecord")) {
              publishHits += 1;
              return {
                body: JSON.stringify({
                  cid: "cid_d8",
                  uri: "at://did:plc:d8_a/app.bsky.feed.post/1",
                }),
                status: 200,
              };
            }
            return { body: "{}", status: 200 };
          }),
          wrapStore: (base) => ({
            ...base,
            confirmPublishFingerprint: ({ workspaceId, accountRefId, fingerprint }) =>
              base.confirmPublishFingerprint({ workspaceId, accountRefId, fingerprint }).pipe(
                Effect.andThen(
                  Effect.suspend(() => {
                    if (crashOnce) {
                      crashOnce = false;
                      return Effect.die("crash after fingerprint confirm");
                    }
                    return Effect.void;
                  }),
                ),
              ),
          }),
        });

        yield* Effect.gen(function* () {
          const peal = yield* PealApi.Client;
          const store = yield* OperationalStore;
          const { ownerHeaders, socId, wsId } = yield* setupWorkspaceAndAccount({
            externalAccountId: "did:plc:d8_a",
            platform: "bluesky",
            socialAccountId: "soc_d8_a",
            workspaceId: "ws_d8_a",
          });

          const { jobId, postId } = yield* createAndScheduleDuePost({
            ownerHeaders,
            parts: [{ mediaIds: [], text: "Crash after confirm recovery" }],
            platform: "bluesky",
            postId: "post_d8_crash",
            runtime: harnessA.runtime,
            socialAccountId: socId,
            targetId: "tgt_d8_crash",
            workspaceId: wsId,
          });

          // Attempt 1 publishes, confirms fingerprint, then dies before RecordTargetOutcome
          yield* runPostDispatchOnce(10);
          expect(publishHits).toBe(1);
          yield* harnessA.runtime.control.drain;
          const midView = yield* peal.WorkspacePosts.get(wsId, { headers: ownerHeaders });
          expect(midView?.posts[postId]?.status).toBe("publishing");

          // Attempt 2 runs: hits confirmed fingerprint branch, records published in domain, zero duplicate publish!
          const nowMs = yield* Clock.currentTimeMillis;
          yield* store.failJob({
            workspaceId: wsId,
            jobId,
            reason: "reclaim",
            retryAtMs: nowMs - 1_000,
          });
          const second = yield* runPostDispatchOnce(10);
          expect(second.deduplicatedTargets).toBe(1);
          expect(second.completedJobs).toBe(1);
          expect(publishHits).toBe(1);

          yield* harnessA.runtime.control.drain;
          const finalView = yield* peal.WorkspacePosts.get(wsId, { headers: ownerHeaders });
          expect(finalView?.posts[postId]?.status).toBe("published");
        }).pipe(Effect.provide(harnessA.fullLayer));

        // Part B: final-attempt lease expiry settles stranded `"publishing"` post (failed if untouched, unconfirmed if ambiguous)
        const harnessB = makeDispatchHarness();
        yield* Effect.gen(function* () {
          const mailer = yield* Mailer;
          const peal = yield* PealApi.Client;
          const store = yield* OperationalStore;
          const auth = yield* AuthService;
          const sysHeaders = yield* auth.internalSystemHeaders("post-dispatch-worker");

          const { ownerHeaders, socId, wsId } = yield* setupWorkspaceAndAccount({
            externalAccountId: "did:plc:d8_b",
            platform: "bluesky",
            socialAccountId: "soc_d8_b",
            workspaceId: "ws_d8_b",
          });

          const { jobId, postId } = yield* createAndScheduleDuePost({
            ownerHeaders,
            parts: [{ mediaIds: [], text: "Final attempt expired lease post" }],
            platform: "bluesky",
            postId: "post_d8_expired",
            runtime: harnessB.runtime,
            socialAccountId: socId,
            targetId: "tgt_d8_expired",
            workspaceId: wsId,
          });

          // Simulate a post already transitioned to `"publishing"` whose final attempt (3/3) expired its lease
          const nowMs = yield* Clock.currentTimeMillis;
          yield* store.enqueueJob({
            fingerprint: null,
            id: jobId,
            kind: "publishPost",
            maxAttempts: 1,
            payloadJson: JSON.stringify({ postId: "post_d8_expired", workspaceId: "ws_d8_b" }),
            runAtMs: nowMs - 10_000,
            targetRef: "post_d8_expired",
            workspaceId: "ws_d8_b",
          });
          // Claim with 0ms lease so it is immediately expired on final attempt (attempts=1 === maxAttempts=1)
          const claimed = yield* store.claimDueJobs("publishPost", { limit: 10, leaseMs: 0 });
          expect(claimed).toHaveLength(1);

          yield* peal.StartPostPublishing(new StartPostPublishing({ postId, workspaceId: wsId }), {
            headers: sysHeaders,
          });
          yield* harnessB.runtime.control.drain;
          const beforeReap = yield* peal.WorkspacePosts.get(wsId, { headers: ownerHeaders });
          expect(beforeReap?.posts[postId]?.status).toBe("publishing");

          // Next dispatch tick reaps the expired final attempt and notifies the domain!
          yield* runPostDispatchOnce(10);
          yield* harnessB.runtime.control.drain;

          const afterReap = yield* peal.WorkspacePosts.get(wsId, { headers: ownerHeaders });
          expect(afterReap?.posts[postId]?.status).toBe("failed");
          const reapedJob = yield* store.getJob(jobId);
          expect(reapedJob?.status).toBe("failed");
          expect(reapedJob?.lastError).toBe(FINAL_ATTEMPT_LEASE_EXPIRED_ERROR);
          const emails = yield* mailer.getSentEmails;
          expect(emails.length).toBeGreaterThanOrEqual(1);
        }).pipe(Effect.provide(harnessB.fullLayer));
      }),
  );

  it.live(
    "D9: transient vault store error retries publish without marking social account needsReconnect",
    () =>
      Effect.gen(function* () {
        let failTokenRead = true;
        const { fullLayer, runtime } = makeDispatchHarness({
          fakeHttpLayer: PublicHttpFake((request) => {
            if (request.url.includes("com.atproto.repo.createRecord")) {
              return {
                body: JSON.stringify({
                  cid: "cid_d9",
                  uri: "at://did:plc:d9/app.bsky.feed.post/1",
                }),
                status: 200,
              };
            }
            return { body: "{}", status: 200 };
          }),
          wrapStore: (base) => ({
            ...base,
            getEncryptedToken: (accountRefId) =>
              failTokenRead
                ? Effect.fail(new OperationalStoreError({ reason: "connection reset by peer" }))
                : base.getEncryptedToken(accountRefId),
          }),
        });

        yield* Effect.gen(function* () {
          const peal = yield* PealApi.Client;
          const store = yield* OperationalStore;
          const { ownerHeaders, socId, wsId } = yield* setupWorkspaceAndAccount({
            externalAccountId: "did:plc:d9",
            platform: "bluesky",
            socialAccountId: "soc_d9",
            workspaceId: "ws_d9",
          });

          const { jobId, postId } = yield* createAndScheduleDuePost({
            ownerHeaders,
            parts: [{ mediaIds: [], text: "Transient DB read test" }],
            platform: "bluesky",
            postId: "post_d9_1",
            runtime,
            socialAccountId: socId,
            targetId: "tgt_d9_1",
            workspaceId: wsId,
          });

          const first = yield* runPostDispatchOnce(10);
          expect(first.retriedJobs).toBe(1);
          expect(first.failedTargets).toBe(0);
          yield* runtime.control.drain;

          // Account MUST remain active (never disconnected on transient DB error!)
          const conns = yield* peal.WorkspaceConnections.get(wsId, { headers: ownerHeaders });
          expect(conns?.connections[socId]?.status).toBe("active");

          // Store recovers -> attempt 2 publishes cleanly!
          failTokenRead = false;
          const nowMs = yield* Clock.currentTimeMillis;
          yield* store.failJob({
            workspaceId: wsId,
            jobId,
            reason: "retry now",
            retryAtMs: nowMs - 1_000,
          });
          const second = yield* runPostDispatchOnce(10);
          expect(second.publishedTargets).toBe(1);

          yield* runtime.control.drain;
          const postsView = yield* peal.WorkspacePosts.get(wsId, { headers: ownerHeaders });
          expect(postsView?.posts[postId]?.status).toBe("published");
        }).pipe(Effect.provide(fullLayer));
      }),
  );

  it.effect("a story is no duplicate of the feed post with the same photo and text", () =>
    Effect.gen(function* () {
      const post = {
        mediaUrls: ["https://cdn.peal.example/photo.jpg"],
        platform: "facebook",
        socialAccountId: "sa_page",
        text: "Winter menu",
        workspaceId: "ws_1",
      };
      const feed = yield* computePublishFingerprint(post);
      const story = yield* computePublishFingerprint({ ...post, format: "story" });
      const storyAgain = yield* computePublishFingerprint({ ...post, format: "story" });
      const noFormat = yield* computePublishFingerprint({ ...post, format: undefined });
      expect(story).not.toBe(feed);
      expect(storyAgain).toBe(story);
      expect(noFormat).toBe(feed);
    }),
  );

  it.live(
    "D16: computePublishFingerprint includes threadParts so threads with the same opening text and different replies never collide",
    () =>
      Effect.gen(function* () {
        const fp1 = yield* computePublishFingerprint({
          mediaUrls: [],
          platform: "bluesky",
          socialAccountId: "soc_thread",
          text: "Weekly update",
          threadParts: ["week 1"],
          workspaceId: "ws_thread",
        });
        const fp2 = yield* computePublishFingerprint({
          mediaUrls: [],
          platform: "bluesky",
          socialAccountId: "soc_thread",
          text: "Weekly update",
          threadParts: ["week 2"],
          workspaceId: "ws_thread",
        });
        const fpSingle = yield* computePublishFingerprint({
          mediaUrls: [],
          platform: "bluesky",
          socialAccountId: "soc_thread",
          text: "Weekly update",
          workspaceId: "ws_thread",
        });

        expect(fp1).not.toBe(fp2);
        expect(fp1).not.toBe(fpSingle);

        const fpEmptyArray = yield* computePublishFingerprint({
          mediaUrls: [],
          platform: "bluesky",
          socialAccountId: "soc_thread",
          text: "Weekly update",
          threadParts: [],
          workspaceId: "ws_thread",
        });
        const fpBlankOnly = yield* computePublishFingerprint({
          mediaUrls: [],
          platform: "bluesky",
          socialAccountId: "soc_thread",
          text: "Weekly update",
          threadParts: ["   "],
          workspaceId: "ws_thread",
        });
        const fpTrailingBlank = yield* computePublishFingerprint({
          mediaUrls: [],
          platform: "bluesky",
          socialAccountId: "soc_thread",
          text: "Weekly update",
          threadParts: ["week 1", "   "],
          workspaceId: "ws_thread",
        });
        expect(fpEmptyArray).toBe(fpSingle);
        expect(fpBlankOnly).toBe(fpSingle);
        expect(fpTrailingBlank).toBe(fp1);

        let createCount = 0;
        const { fullLayer, runtime } = makeDispatchHarness({
          fakeHttpLayer: PublicHttpFake((request) => {
            if (request.url.includes("com.atproto.repo.createRecord")) {
              createCount += 1;
              return {
                body: JSON.stringify({
                  cid: `cid_th_${String(createCount)}`,
                  uri: `at://did:plc:th/app.bsky.feed.post/${String(createCount)}`,
                }),
                status: 200,
              };
            }
            return { body: "{}", status: 200 };
          }),
        });

        yield* Effect.gen(function* () {
          const peal = yield* PealApi.Client;
          const { ownerHeaders, socId, wsId } = yield* setupWorkspaceAndAccount({
            externalAccountId: "did:plc:th",
            platform: "bluesky",
            socialAccountId: "soc_th_1",
            workspaceId: "ws_th_1",
          });

          const firstPost = yield* createAndScheduleDuePost({
            ownerHeaders,
            parts: [
              { mediaIds: [], text: "Weekly update" },
              { mediaIds: [], text: "week 1" },
            ],
            platform: "bluesky",
            postId: "post_th_1",
            runtime,
            socialAccountId: socId,
            targetId: "tgt_th_1",
            workspaceId: wsId,
          });
          const run1 = yield* runPostDispatchOnce(10);
          expect(run1.publishedTargets).toBe(1);

          const secondPost = yield* createAndScheduleDuePost({
            ownerHeaders,
            parts: [
              { mediaIds: [], text: "Weekly update" },
              { mediaIds: [], text: "week 2" },
            ],
            platform: "bluesky",
            postId: "post_th_2",
            runtime,
            socialAccountId: socId,
            targetId: "tgt_th_2",
            workspaceId: wsId,
          });
          const run2 = yield* runPostDispatchOnce(10);
          expect(run2.publishedTargets).toBe(1);
          expect(run2.deduplicatedTargets).toBe(0);

          yield* runtime.control.drain;
          const view = yield* peal.WorkspacePosts.get(wsId, { headers: ownerHeaders });
          expect(view?.posts[firstPost.postId]?.status).toBe("published");
          expect(view?.posts[secondPost.postId]?.status).toBe("published");
        }).pipe(Effect.provide(fullLayer));
      }),
  );

  it.live(
    "D17: transient DNS lookup failure is classified as retryable transport error rather than permanent SsrfBlockedError",
    () =>
      Effect.gen(function* () {
        const dnsFailureResolver = () => Promise.reject(new Error("getaddrinfo EAI_AGAIN"));

        // Direct validator returns OutboundDnsLookupError (not SsrfBlockedError)
        const dnsExit = yield* resolveAndValidateOutboundUrl("https://hooks.example.com/events", {
          dnsResolver: dnsFailureResolver,
          resolveDns: true,
        }).pipe(Effect.result);
        expect(Result.isFailure(dnsExit)).toBe(true);
        if (Result.isFailure(dnsExit)) {
          expect(Schema.is(OutboundDnsLookupError)(dnsExit.failure)).toBe(true);
          expect(Schema.is(SsrfBlockedError)(dnsExit.failure)).toBe(false);
        }

        // Private IP resolution STILL fails with SsrfBlockedError
        const privateExit = yield* resolveAndValidateOutboundUrl(
          "https://rebind.example.com/events",
          {
            dnsResolver: () => Promise.resolve([{ address: "127.0.0.1", family: 4 }]),
            resolveDns: true,
          },
        ).pipe(Effect.result);
        expect(Result.isFailure(privateExit)).toBe(true);
        if (Result.isFailure(privateExit)) {
          expect(Schema.is(SsrfBlockedError)(privateExit.failure)).toBe(true);
        }

        // PublicHttp + WebhookDeliveryWorker + XAdapter with transient DNS failure
        const dnsHttpLayer = PublicHttpLive({
          dnsResolver: dnsFailureResolver,
          resolveDns: true,
        });

        yield* Effect.gen(function* () {
          const pub = yield* PublicHttp;
          const http = yield* HttpClient.HttpClient;
          const store = yield* OperationalStore;

          const webhookRes = yield* pub
            .execute(HttpClientRequest.post("https://hooks.example.com/x"))
            .pipe(Effect.result);
          expect(Result.isFailure(webhookRes)).toBe(true);
          if (Result.isFailure(webhookRes)) {
            expect(webhookRes.failure._tag).toBe("HttpClientError");
          }

          const xRes = yield* makeXAdapter(http)
            .publish({
              credentials: makeSocialCreds("1", "@h"),
              media: [],
              targetOptions: { platform: "x" },
              text: "DNS transient test",
            })
            .pipe(Effect.result);
          expect(Result.isFailure(xRes)).toBe(true);
          if (Result.isFailure(xRes)) {
            expect(xRes.failure.kind).toBe("pre_publish_error");
          }

          // WebhookDeliveryWorker retries instead of immediately quarantining to DLQ
          const payloadJson = yield* Schema.encodeEffect(WebhookDeliveryPayloadSchema)({
            endpointUrl: "https://hooks.example.com/x",
            eventType: "post.published",
            payloadJson: "{}",
            secret: "whsec_dns_test",
            workspaceId: "ws_dns",
          });
          yield* store.enqueueJob({
            fingerprint: null,
            id: "wh_dns_retry",
            kind: "webhookDelivery",
            maxAttempts: 3,
            payloadJson,
            runAtMs: 0,
            targetRef: "ep_dns",
            workspaceId: "ws_dns",
          });

          const whSummary = yield* runWebhookDeliveryOnce(10);
          expect(whSummary.retried).toBe(1);
          expect(whSummary.quarantined).toBe(0);
        }).pipe(
          Effect.provide([
            OperationalStoreMemory,
            PlatformStoreMemory,
            dnsHttpLayer,
            Logger.layer([]),
          ]),
        );
      }),
  );

  it.live(
    "D18: classifies X duplicate-content 403 as content_rejected (no disconnect) and YouTube quota 403 as rate_limited (no false unconfirmed)",
    () =>
      Effect.gen(function* () {
        // 1. X duplicate content 403 -> content_rejected, account stays active
        const xDupHttp = PublicHttpFake(() => ({
          body: JSON.stringify({
            detail: "You are not allowed to create a Tweet with duplicate content.",
            status: 403,
            title: "Forbidden",
            type: "about:blank",
          }),
          status: 403,
        }));

        const xErr = yield* Effect.gen(function* () {
          const http = yield* HttpClient.HttpClient;
          return yield* makeXAdapter(http)
            .publish({
              credentials: makeSocialCreds("x_1", "@northwind"),
              media: [],
              targetOptions: { platform: "x" },
              text: "Duplicate tweet",
            })
            .pipe(Effect.result);
        }).pipe(Effect.provide(xDupHttp));

        expect(Result.isFailure(xErr)).toBe(true);
        if (Result.isFailure(xErr)) {
          expect(xErr.failure.kind).toBe("content_rejected");
        }

        const xHarness = makeDispatchHarness({ fakeHttpLayer: xDupHttp });
        yield* Effect.gen(function* () {
          const peal = yield* PealApi.Client;
          const { ownerHeaders, socId, wsId } = yield* setupWorkspaceAndAccount({
            externalAccountId: "x_dup_acct",
            platform: "x",
            socialAccountId: "soc_x_dup",
            workspaceId: "ws_x_dup",
          });

          const { postId } = yield* createAndScheduleDuePost({
            ownerHeaders,
            parts: [{ mediaIds: [], text: "Duplicate tweet copy" }],
            platform: "x",
            postId: "post_x_dup",
            runtime: xHarness.runtime,
            socialAccountId: socId,
            targetId: "tgt_x_dup",
            workspaceId: wsId,
          });

          yield* runPostDispatchOnce(10);
          yield* xHarness.runtime.control.drain;

          const conns = yield* peal.WorkspaceConnections.get(wsId, { headers: ownerHeaders });
          expect(conns?.connections[socId]?.status).toBe("active");
          const posts = yield* peal.WorkspacePosts.get(wsId, { headers: ownerHeaders });
          expect(posts?.posts[postId]?.status).toBe("failed");
        }).pipe(Effect.provide(xHarness.fullLayer));

        // 2. YouTube quotaExceeded 403 -> rate_limited (NOT network_error, NOT auth_expired)
        const ytQuotaHttp = PublicHttpFake((request) =>
          request.method === "GET"
            ? { body: "video-bytes", status: 200 }
            : {
                body: JSON.stringify({
                  error: {
                    code: 403,
                    errors: [{ domain: "youtube.quota", reason: "quotaExceeded" }],
                    message:
                      "The request cannot be completed because you have exceeded your quota.",
                    status: "PERMISSION_DENIED",
                  },
                }),
                status: 403,
              },
        );

        const ytErr = yield* Effect.gen(function* () {
          const http = yield* HttpClient.HttpClient;
          return yield* makeYouTubeAdapter(http)
            .publish({
              credentials: makeSocialCreds("UC_123", "@northwind"),
              media: [
                { byteSize: 11, mimeType: "video/mp4", url: "https://cdn.peal.example/v.mp4" },
              ],
              targetOptions: { platform: "youtube" },
              text: "Quota test video",
            })
            .pipe(Effect.result);
        }).pipe(Effect.provide(ytQuotaHttp));

        expect(Result.isFailure(ytErr)).toBe(true);
        if (Result.isFailure(ytErr)) {
          expect(ytErr.failure.kind).toBe("rate_limited");
        }
      }),
  );

  it.live(
    "D21: TokenHealthWorker persists rotated single-use refresh tokens atomically across shutdown interruption, transient store read errors, and transient save failures",
    () =>
      Effect.gen(function* () {
        const refreshStarted = yield* Deferred.make<void>();
        const allowRefreshResponse = yield* Deferred.make<void>();
        let postRefreshReadFailedOnce = false;
        let saveFailCount = 0;
        let refreshCalls = 0;

        const fakeRefreshHttp = PublicHttpFake((request) => {
          if (request.url.includes("api.x.com/2/oauth2/token")) {
            refreshCalls += 1;
            return Effect.gen(function* () {
              yield* Deferred.succeed(refreshStarted, undefined);
              yield* Deferred.await(allowRefreshResponse);

              return {
                body: JSON.stringify({
                  access_token: "x_access_rotated_new",
                  expires_in: 7200,
                  refresh_token: "x_refresh_single_use_new",
                  scope: "tweet.read tweet.write users.read offline.access",
                  token_type: "bearer",
                }),
                status: 200,
              };
            });
          }
          return { body: "{}", status: 200 };
        });

        const harness = makeDispatchHarness({
          fakeHttpLayer: fakeRefreshHttp,
          wrapStore: (base) => ({
            ...base,
            getEncryptedToken: (accountRefId) => {
              // Fail the first store re-read right after the OAuth provider returned the rotated token
              if (refreshCalls > 0 && !postRefreshReadFailedOnce) {
                postRefreshReadFailedOnce = true;
                return Effect.fail(new OperationalStoreError({ reason: "transient read timeout" }));
              }
              return base.getEncryptedToken(accountRefId);
            },
            replaceEncryptedToken: (record, expected) => {
              // Fail the first 2 save attempts after refresh to exercise bounded persistence retry
              if (refreshCalls > 0 && saveFailCount < 2) {
                saveFailCount += 1;
                return Effect.fail(
                  new OperationalStoreError({ reason: "transient write serialization error" }),
                );
              }
              return base.replaceEncryptedToken(record, expected);
            },
          }),
        });

        yield* Effect.gen(function* () {
          const vault = yield* TokenVault;
          const { socId, wsId } = yield* setupWorkspaceAndAccount({
            externalAccountId: "x_user_refresh",
            platform: "x",
            socialAccountId: "soc_x_refresh_1",
            workspaceId: "ws_x_refresh",
          });

          const nowMs = yield* Clock.currentTimeMillis;
          yield* vault.storeSocialCredential({
            accountRefId: socId,
            credentials: {
              accessToken: Redacted.make("x_access_old"),
              externalAccountId: "x_user_refresh",
              handle: "@northwind",
            },
            expiresAtMs: nowMs + 10 * 60 * 1000,
            platform: "x",
            refreshToken: Redacted.make("x_refresh_single_use_old"),
            scopes: "tweet.read tweet.write users.read offline.access",
            workspaceId: wsId,
            xAnalyticsOptIn: false,
          });

          // Fork token health worker and interrupt it mid-refresh (simulating graceful shutdown)
          const workerFiber = yield* Effect.forkChild(
            runTokenHealthOnce().pipe(Effect.provideService(AccountRefreshLockStore, new Map())),
          );

          yield* Deferred.await(refreshStarted);
          const beforeReleaseMs = yield* Clock.currentTimeMillis;
          const interruptFiber = yield* Effect.forkChild(Fiber.interrupt(workerFiber));
          yield* Effect.yieldNow;
          yield* Deferred.succeed(allowRefreshResponse, undefined);
          yield* Fiber.join(interruptFiber);
          const afterReleaseMs = yield* Clock.currentTimeMillis;

          // Even though shutdown interrupted the worker mid-refresh, AND a post-refresh read failed
          // transiently, AND the first 2 saves failed transiently, the rotated single-use refresh token
          // MUST have been durably saved after backing off (50ms + 150ms)!
          const stored = yield* vault.getSocialCredential(socId, {
            platform: "x",
            workspaceId: wsId,
          });
          expect(Redacted.value(stored.credentials.accessToken)).toBe("x_access_rotated_new");
          expect(stored.refreshToken !== null ? Redacted.value(stored.refreshToken) : null).toBe(
            "x_refresh_single_use_new",
          );
          expect(postRefreshReadFailedOnce).toBe(true);
          expect(saveFailCount).toBe(2);
          expect(afterReleaseMs - beforeReleaseMs).toBeGreaterThanOrEqual(150);
        }).pipe(Effect.provide(harness.fullLayer));

        // Persistent save failure stops after exactly 3 bounded persistence attempts
        let persistentSaveAttempts = 0;
        let persistentRefreshCalls = 0;
        const persistentFailHarness = makeDispatchHarness({
          fakeHttpLayer: PublicHttpFake((request) => {
            if (request.url.includes("api.x.com/2/oauth2/token")) {
              persistentRefreshCalls += 1;
              return {
                body: JSON.stringify({
                  access_token: "x_access_unsaved",
                  expires_in: 7200,
                  refresh_token: "x_refresh_unsaved",
                  scope: "tweet.read tweet.write users.read offline.access",
                  token_type: "bearer",
                }),
                status: 200,
              };
            }
            return { body: "{}", status: 200 };
          }),
          wrapStore: (base) => ({
            ...base,
            replaceEncryptedToken: (record, expected) => {
              if (persistentRefreshCalls > 0) {
                persistentSaveAttempts += 1;
                return Effect.fail(new OperationalStoreError({ reason: "persistent write error" }));
              }
              return base.replaceEncryptedToken(record, expected);
            },
          }),
        });

        yield* Effect.gen(function* () {
          const vault = yield* TokenVault;
          const { socId, wsId } = yield* setupWorkspaceAndAccount({
            externalAccountId: "x_user_refresh_cap",
            platform: "x",
            socialAccountId: "soc_x_refresh_cap",
            workspaceId: "ws_x_refresh_cap",
          });
          const nowMs = yield* Clock.currentTimeMillis;
          yield* vault.storeSocialCredential({
            accountRefId: socId,
            credentials: {
              accessToken: Redacted.make("x_access_old_cap"),
              externalAccountId: "x_user_refresh_cap",
              handle: "@northwindcap",
            },
            expiresAtMs: nowMs + 10 * 60 * 1000,
            platform: "x",
            refreshToken: Redacted.make("x_refresh_old_cap"),
            scopes: "tweet.read tweet.write users.read offline.access",
            workspaceId: wsId,
            xAnalyticsOptIn: false,
          });

          yield* runTokenHealthOnce().pipe(
            Effect.provideService(AccountRefreshLockStore, new Map()),
          );
          expect(persistentSaveAttempts).toBe(3);
        }).pipe(Effect.provide(persistentFailHarness.fullLayer));
      }),
  );

  it.live(
    "D7/D9/D3: isPermanentVaultCredentialError, isolateWorkerItemDefect, and LiveVerificationWorker error classification",
    () =>
      Effect.gen(function* () {
        const permanentReasons = [
          "No encrypted social credentials found for soc_1",
          "No encrypted ad credentials found for ad_1",
          "Account soc_1 does not belong to workspace ws_1",
          "Account platform mismatch: x, expected bluesky",
          "Unknown social platform: myspace",
          "Unknown ad network: unknown_ads",
          "AES-256-GCM decrypt failed: invalid tag",
        ] as const;

        for (const reason of permanentReasons) {
          expect(isPermanentVaultCredentialError(new TokenVaultError({ reason }))).toBe(true);
        }
        expect(
          isPermanentVaultCredentialError(
            new TokenVaultError({ reason: "Postgres connection reset by peer" }),
          ),
        ).toBe(false);

        // isolateWorkerItemDefect: propagates pure fiber interruption (graceful shutdown)
        const interruptedExit = yield* Effect.interrupt.pipe(
          isolateWorkerItemDefect({
            entityId: "ent_1",
            fallback: () => "fallback",
            message: "Should not catch interrupt",
            operation: "op",
            worker: "post-dispatch",
            workspaceId: "ws_1",
          }),
          Effect.exit,
        );
        expect(Exit.isFailure(interruptedExit)).toBe(true);
        if (Exit.isFailure(interruptedExit)) {
          expect(Cause.hasInterruptsOnly(interruptedExit.cause)).toBe(true);
        }

        // isolateWorkerItemDefect: logs entityId & workspaceId annotations on defects and returns fallback
        const capturedAnnotations: Array<Readonly<Record<string, string>>> = [];
        const captureLogger = Logger.make(({ fiber }) => {
          const normalized: Record<string, string> = {};
          for (const [key, value] of Object.entries(
            fiber.getRef(References.CurrentLogAnnotations),
          )) {
            normalized[key] = String(value);
          }
          capturedAnnotations.push(normalized);
        });
        const fallbackValue = yield* Effect.die(new Error("boom")).pipe(
          isolateWorkerItemDefect({
            entityId: "ent_defect_1",
            fallback: () => "recovered",
            message: "Isolated defect test",
            operation: "op",
            worker: "post-dispatch",
            workspaceId: "ws_defect_1",
          }),
          Effect.provide(Logger.layer([captureLogger])),
        );
        expect(fallbackValue).toBe("recovered");
        expect(
          capturedAnnotations.some(
            (entry) =>
              entry["entityId"] === "ent_defect_1" && entry["workspaceId"] === "ws_defect_1",
          ),
        ).toBe(true);

        // LiveVerificationWorker: pre_publish_error reschedules, content_rejected completes,
        // and permanent missing vault credential completes without rescheduling
        let verifyFailureKind: "pre_publish_error" | "content_rejected" | "stillProcessing" =
          "pre_publish_error";
        const lvBluesky: SocialPlatformAdapter = {
          fetchNativePosts: () => Effect.succeed([]),
          platform: "bluesky",
          publish: () =>
            Effect.succeed({
              externalPostId: "at://did:plc:lv/post/1",
              liveVerified: true,
              mode: "direct",
              permalink: "https://bsky.app/profile/lv/post/1",
              platform: "bluesky",
              threadIds: ["at://did:plc:lv/post/1"],
              warnings: [],
            }),
          verifyLive: () =>
            verifyFailureKind === "stillProcessing"
              ? Effect.succeed({
                  externalPostId: "at://did:plc:lv/post/1",
                  pendingProcessing: true,
                  platform: "bluesky",
                  publiclyVisible: false,
                  verified: false,
                })
              : Effect.fail(
                  new SocialAdapterError({
                    kind: verifyFailureKind,
                    platform: "bluesky",
                    reason: `simulated ${verifyFailureKind}`,
                  }),
                ),
        };
        const lvHarness = makeDispatchHarness({
          fakeHttpLayer: PublicHttpFake(() => ({ body: "{}", status: 200 })),
          socialAdapters: { bluesky: lvBluesky },
        });

        yield* Effect.gen(function* () {
          const store = yield* OperationalStore;
          const { ownerHeaders, socId, wsId } = yield* setupWorkspaceAndAccount({
            externalAccountId: "did:plc:lv",
            platform: "bluesky",
            socialAccountId: "soc_lv",
            workspaceId: "ws_lv",
          });
          const { postId } = yield* createAndScheduleDuePost({
            ownerHeaders,
            parts: [{ mediaIds: [], text: "Live verification check" }],
            platform: "bluesky",
            postId: "post_lv_1",
            runtime: lvHarness.runtime,
            socialAccountId: socId,
            targetId: "tgt_lv_1",
            workspaceId: wsId,
          });
          yield* lvHarness.runtime.control.drain;
          const nowMs = yield* Clock.currentTimeMillis;

          verifyFailureKind = "pre_publish_error";
          const prePubPayload = yield* Schema.encodeEffect(LiveVerificationPayloadSchema)({
            externalPostId: "at://did:plc:lv/post/1",
            platform: "bluesky",
            postId,
            socialAccountId: socId,
            targetId: "tgt_lv_1",
            workspaceId: wsId,
          });
          const prePubEnqueuedId = "lv_pre_pub";
          yield* store.enqueueJob({
            fingerprint: null,
            id: prePubEnqueuedId,
            kind: "liveVerification",
            maxAttempts: 3,
            payloadJson: prePubPayload,
            runAtMs: nowMs - 1_000,
            targetRef: `${postId}:tgt_lv_1`,
            workspaceId: wsId,
          });
          yield* runLiveVerificationOnce(10);
          const prePubAfter = yield* store.getJob(prePubEnqueuedId);
          expect(prePubAfter?.status).toBe("pending");
          expect((prePubAfter?.runAtMs ?? 0) > nowMs).toBe(true);

          verifyFailureKind = "content_rejected";
          const rejectedEnqueuedId = "lv_rejected";
          yield* store.enqueueJob({
            fingerprint: null,
            id: rejectedEnqueuedId,
            kind: "liveVerification",
            maxAttempts: 3,
            payloadJson: prePubPayload,
            runAtMs: nowMs - 1_000,
            targetRef: `${postId}:tgt_lv_1`,
            workspaceId: wsId,
          });
          yield* runLiveVerificationOnce(10);
          const rejectedAfter = yield* store.getJob(rejectedEnqueuedId);
          expect(rejectedAfter?.status).toBe("completed");

          // A network that gives no reason for the wait still leaves one that names it.
          verifyFailureKind = "stillProcessing";
          const waitingEnqueuedId = "lv_waiting";
          yield* store.enqueueJob({
            fingerprint: null,
            id: waitingEnqueuedId,
            kind: "liveVerification",
            maxAttempts: 3,
            payloadJson: prePubPayload,
            runAtMs: nowMs - 1_000,
            targetRef: `${postId}:tgt_lv_1`,
            workspaceId: wsId,
          });
          yield* runLiveVerificationOnce(10);
          const waitingAfter = yield* store.getJob(waitingEnqueuedId);
          expect(waitingAfter).toMatchObject({
            lastError: "bluesky post is still processing",
            status: "pending",
          });
          verifyFailureKind = "content_rejected";

          const missingCredPayload = yield* Schema.encodeEffect(LiveVerificationPayloadSchema)({
            externalPostId: "at://did:plc:lv/post/missing",
            platform: "bluesky",
            postId,
            socialAccountId: "soc_missing_cred",
            targetId: "tgt_lv_1",
            workspaceId: wsId,
          });
          const missingCredEnqueuedId = "lv_missing_cred";
          yield* store.enqueueJob({
            fingerprint: null,
            id: missingCredEnqueuedId,
            kind: "liveVerification",
            maxAttempts: 3,
            payloadJson: missingCredPayload,
            runAtMs: nowMs - 1_000,
            targetRef: `${postId}:tgt_lv_1`,
            workspaceId: wsId,
          });
          yield* runLiveVerificationOnce(10);
          const missingCredAfter = yield* store.getJob(missingCredEnqueuedId);
          expect(missingCredAfter?.status).toBe("completed");
        }).pipe(Effect.provide(lvHarness.fullLayer));
      }),
  );
});
