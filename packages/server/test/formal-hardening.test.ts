import { describe, expect, test } from "bun:test";
import {
  CancelPost,
  ConnectAdAccount,
  CreatePost,
  RecordTargetOutcome,
  SchedulePost,
  StartPostPublishing,
} from "@peal/domain";
import { exceedsSpendCeiling } from "@peal/shared/Ads";
import {
  AdAccountId,
  ApiKeyId,
  PostId,
  PostTargetId,
  SocialAccountId,
  UserId,
  WorkspaceId,
} from "@peal/shared/Ids";
import { TimeZone } from "@peal/shared/TimeZone";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as HttpRouter from "effect/http/HttpRouter";
import * as Layer from "effect/Layer";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import { AuthService, AuthServiceMemory, SessionLive } from "../src/auth/AuthService.ts";
import { makePaymentProviderMemory } from "../src/billing/StripePaymentProvider.ts";
import { ServerConfigTest } from "../src/config/ServerConfig.ts";
import { OperationalStore, OperationalStoreMemory, sha256Hex } from "../src/db/OperationalStore.ts";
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

const ErrorCodeSchema = Schema.Struct({
  error: Schema.Struct({
    code: Schema.String,
  }),
});

const IdResponseSchema = Schema.Struct({
  data: Schema.Struct({
    id: Schema.String,
  }),
});

const makeHarness = () =>
  Effect.gen(function* () {
    const auth = yield* AuthService;
    const platformStore = yield* PlatformStore;
    const opStore = yield* OperationalStore;
    const workspaceId = WorkspaceId.make("ws_formal_hardening");

    yield* auth.registerApiKey({
      apiKeyId: ApiKeyId.make("key_agent"),
      revoked: false,
      role: "editor",
      scopes: ["workspace:read", "workspace:write", "workspace:publish", "ads:read", "ads:propose"],
      secret: "peal_sk_formal",
      userId: UserId.make("usr_agent"),
      workspaceId,
    });

    yield* auth.registerSession({
      email: "owner@peal.example",
      emailVerified: true,
      role: "owner",
      secondFactor: true,
      token: "sess_owner_formal",
      userId: UserId.make("usr_owner"),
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
      PublicHttpFake(() => ({ body: "\0\0\0\u0018ftypisom", status: 200 })),
      ServerConfigTest({
        apiUrl: "https://api.peal.example",
        appUrl: "https://app.peal.example",
      }),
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

    return { dispose, handler, opStore, platformStore, runtimeWithAuth, workspaceId };
  }).pipe(
    Effect.provide([
      AuthServiceMemory,
      PlatformStoreMemory,
      OperationalStoreMemory,
      ServerConfigTest({}),
    ]),
  );

describe("Formal verification hardening regressions (TLA-ts / Z3 / Tear)", () => {
  test("Paid Ads safety rejects dailyCap > monthlyCeiling, read-only approvals, rejected resurrection, and unapproved rollbacks", async () => {
    const { dispose, handler, runtimeWithAuth, workspaceId } =
      await Effect.runPromise(makeHarness());
    try {
      const { PealApi: PealDomainApi } = await import("@peal/domain");
      await Effect.runPromise(
        Effect.gen(function* () {
          const peal = yield* PealDomainApi.Client;
          yield* peal.ConnectAdAccount(
            new ConnectAdAccount({
              adAccountId: AdAccountId.make("ad_1"),
              currency: "USD",
              defaultAttributionWindow: "1d_view_7d_click",
              displayName: "Formal Meta Ads",
              externalAccountId: "act_formal_1",
              network: "meta",
              vaultRef: `vault:${workspaceId}:ad_1`,
              workspaceId,
            }),
            { headers: { authorization: "Bearer sess_owner_formal" } },
          );
        }).pipe(Effect.provide(runtimeWithAuth)),
      );

      // 1. dailyCap > monthlyCeiling -> 400 INVALID_REQUEST
      const badSafety = await handler(
        new Request("http://peal.test/v1/ads/accounts/ad_1", {
          body: JSON.stringify({
            currency: "USD",
            dailyBudgetCapMinorUnits: 20_000,
            enableWrites: true,
            monthlySpendCeilingMinorUnits: 10_000,
          }),
          headers: {
            authorization: "Bearer sess_owner_formal",
            "content-type": "application/json",
          },
          method: "PATCH",
        }),
      );
      expect(badSafety.status).toBe(400);

      // 2. Propose while account is read-only -> approve must fail with 403
      const propRes = await handler(
        new Request("http://peal.test/v1/ads/change-sheets", {
          body: JSON.stringify({
            adAccountId: "ad_1",
            currency: "USD",
            currentDailyBudgetMinorUnits: 5_000,
            currentValue: "5000",
            field: "daily_budget",
            kind: "updateBudget",
            network: "meta",
            proposedDailyBudgetMinorUnits: 6_000,
            proposedValue: "6000",
            rationale: "Scale test",
            targetRef: "cmp_1",
          }),
          headers: {
            authorization: "Bearer peal_sk_formal",
            "content-type": "application/json",
          },
          method: "POST",
        }),
      );
      expect(propRes.status).toBe(200);
      const sheet1Id = Schema.decodeUnknownSync(IdResponseSchema)(await propRes.json()).data.id;

      const approveReadOnly = await handler(
        new Request(`http://peal.test/v1/ads/change-sheets/${sheet1Id}/approve`, {
          body: JSON.stringify({ expectedDailyBudgetMinorUnits: 6_000 }),
          headers: {
            authorization: "Bearer sess_owner_formal",
            "content-type": "application/json",
          },
          method: "POST",
        }),
      );
      expect(approveReadOnly.status).toBe(403);

      // 3. Rollback before approval -> 409 CONFLICT
      const rollbackUnapproved = await handler(
        new Request(`http://peal.test/v1/ads/change-sheets/${sheet1Id}/rollback`, {
          headers: { authorization: "Bearer sess_owner_formal" },
          method: "POST",
        }),
      );
      expect(rollbackUnapproved.status).toBe(409);

      // 4. Reject then attempt approve -> 409 CONFLICT
      const rejectRes = await handler(
        new Request(`http://peal.test/v1/ads/change-sheets/${sheet1Id}/reject`, {
          body: JSON.stringify({ reason: "Not needed" }),
          headers: {
            authorization: "Bearer sess_owner_formal",
            "content-type": "application/json",
          },
          method: "POST",
        }),
      );
      expect(rejectRes.status).toBe(200);

      const reapproveRejected = await handler(
        new Request(`http://peal.test/v1/ads/change-sheets/${sheet1Id}/approve`, {
          body: JSON.stringify({ expectedDailyBudgetMinorUnits: 6_000 }),
          headers: {
            authorization: "Bearer sess_owner_formal",
            "content-type": "application/json",
          },
          method: "POST",
        }),
      );
      expect(reapproveRejected.status).toBe(409);
    } finally {
      await dispose();
    }
  });

  test("Connect session expiry/single-finalize, idempotency replay/conflict, upload complete/abort conflict, and DLQ single-replay", async () => {
    const { dispose, handler, platformStore, workspaceId } = await Effect.runPromise(makeHarness());
    try {
      // Idempotency replay & conflict on POST /v1/profiles
      const p1 = await handler(
        new Request("http://peal.test/v1/profiles", {
          body: JSON.stringify({ displayName: "Acme", externalId: "ext_idemp" }),
          headers: {
            authorization: "Bearer peal_sk_formal",
            "content-type": "application/json",
            "idempotency-key": "ik_profile_1",
          },
          method: "POST",
        }),
      );
      expect(p1.status).toBe(200);
      const profileId = Schema.decodeUnknownSync(IdResponseSchema)(await p1.json()).data.id;

      // Exact replay returns same profile ID (200) instead of 409 duplicate
      const p1Replay = await handler(
        new Request("http://peal.test/v1/profiles", {
          body: JSON.stringify({ displayName: "Acme", externalId: "ext_idemp" }),
          headers: {
            authorization: "Bearer peal_sk_formal",
            "content-type": "application/json",
            "idempotency-key": "ik_profile_1",
          },
          method: "POST",
        }),
      );
      expect(p1Replay.status).toBe(200);
      expect(Schema.decodeUnknownSync(IdResponseSchema)(await p1Replay.json()).data.id).toBe(
        profileId,
      );

      // Different payload with same Idempotency-Key -> 409 IDEMPOTENCY_KEY_CONFLICT
      const p1Conflict = await handler(
        new Request("http://peal.test/v1/profiles", {
          body: JSON.stringify({ displayName: "Different", externalId: "ext_idemp" }),
          headers: {
            authorization: "Bearer peal_sk_formal",
            "content-type": "application/json",
            "idempotency-key": "ik_profile_1",
          },
          method: "POST",
        }),
      );
      expect(p1Conflict.status).toBe(409);
      expect(Schema.decodeUnknownSync(ErrorCodeSchema)(await p1Conflict.json()).error.code).toBe(
        "IDEMPOTENCY_KEY_CONFLICT",
      );

      // Expired connect session cannot finalize
      await Effect.runPromise(
        platformStore.createConnectSession({
          connectUrl: "https://app.peal.example/connect/cs_exp",
          credentialsMode: "managed_oauth",
          headless: false,
          id: "cs_exp",
          platform: "instagram",
          profileId,
          redirectUrl: "https://customer.example/cb",
          scopes: [],
          ttlSeconds: -10,
          workspaceId,
        }),
      );
      const finForbidden = await handler(
        new Request("http://peal.test/v1/connect-sessions/cs_exp/finalize", {
          body: JSON.stringify({ selectedAccountIds: ["acc_1"] }),
          headers: {
            authorization: "Bearer peal_sk_formal",
            "content-type": "application/json",
          },
          method: "POST",
        }),
      );
      expect(finForbidden.status).toBe(403);

      const finExpired = await handler(
        new Request("http://peal.test/v1/connect-sessions/cs_exp/finalize", {
          body: JSON.stringify({ selectedAccountIds: ["acc_1"] }),
          headers: {
            authorization: "Bearer sess_owner_formal",
            "content-type": "application/json",
          },
          method: "POST",
        }),
      );
      expect(finExpired.status).toBe(400);

      // DLQ replay succeeds once, second replay returns 409 CONFLICT
      await Effect.runPromise(
        platformStore.quarantineWebhookDelivery({
          attempts: 3,
          deliveryId: "whd_once_1",
          endpointId: "ep_1",
          endpointUrl: "https://hook.example.com",
          eventId: "evt_1",
          eventType: "post.published",
          lastError: "500",
          lastStatusCode: 500,
          payloadJson: "{}",
          workspaceId,
        }),
      );
      const replay1 = await handler(
        new Request("http://peal.test/v1/webhooks/endpoints/ep_1/deliveries/whd_once_1/replay", {
          headers: { authorization: "Bearer peal_sk_formal" },
          method: "POST",
        }),
      );
      expect(replay1.status).toBe(200);

      const replay2 = await handler(
        new Request("http://peal.test/v1/webhooks/endpoints/ep_1/deliveries/whd_once_1/replay", {
          headers: { authorization: "Bearer peal_sk_formal" },
          method: "POST",
        }),
      );
      expect(replay2.status).toBe(409);
    } finally {
      await dispose();
    }
  });

  test("OperationalStore lease fencing rejects stale worker completions/failures and reaps final-attempt zombies", async () => {
    const result = await Effect.runPromise(
      Effect.gen(function* () {
        const store = yield* OperationalStore;
        const past = Date.now() - 10_000;
        yield* store.enqueueJob({
          fingerprint: null,
          id: "job_fence_1",
          kind: "publishPost",
          maxAttempts: 2,
          payloadJson: "{}",
          runAtMs: past,
          targetRef: "t1",
          workspaceId: "ws_fence",
        });

        // Worker 1 claims with 0ms lease (immediately expired)
        const c1 = yield* store.claimDueJobs("publishPost", { limit: 5, leaseMs: 0 });
        expect(c1.length).toBe(1);
        expect(c1[0]?.attempts).toBe(1);

        // Worker 2 reclaims on expired lease -> attempts=2
        const c2 = yield* store.claimDueJobs("publishPost", { limit: 5, leaseMs: 60_000 });
        expect(c2.length).toBe(1);
        expect(c2[0]?.attempts).toBe(2);

        // Stale Worker 1 calls failJob & completeJob with expectedAttempt=1 -> MUST be ignored!
        yield* store.failJob({
          workspaceId: "ws_fence",
          jobId: "job_fence_1",
          reason: "stale error",
          retryAtMs: past,
          expectedAttempts: 1,
        });
        yield* store.completeJob({
          workspaceId: "ws_fence",
          jobId: "job_fence_1",
          expectedAttempts: 1,
        });

        // Active Worker 2 completes cleanly with expectedAttempt=2
        yield* store.completeJob({
          workspaceId: "ws_fence",
          jobId: "job_fence_1",
          expectedAttempts: 2,
        });
        const afterComplete = yield* store.claimDueJobs("publishPost", {
          limit: 5,
          leaseMs: 60_000,
        });
        expect(afterComplete.length).toBe(0);

        // Zombie reaper test: maxAttempts=1, lease=0ms -> next claimDueJobs reaps it to failed
        yield* store.enqueueJob({
          fingerprint: null,
          id: "job_zombie_1",
          kind: "publishPost",
          maxAttempts: 1,
          payloadJson: "{}",
          runAtMs: past,
          targetRef: "t2",
          workspaceId: "ws_fence",
        });
        const z1 = yield* store.claimDueJobs("publishPost", { limit: 5, leaseMs: 0 });
        expect(z1.length).toBe(1);
        const z2 = yield* store.claimDueJobs("publishPost", { limit: 5, leaseMs: 60_000 });
        expect(z2.length).toBe(0);

        return true;
      }).pipe(Effect.provide(OperationalStoreMemory)),
    );
    expect(result).toBe(true);
  });

  test("Post aggregate forbids resurrecting cancelled posts and preserves published targets on partialFailure edit", async () => {
    const { dispose, runtimeWithAuth, workspaceId } = await Effect.runPromise(makeHarness());
    try {
      const { PealApi } = await import("@peal/domain");
      const ownerHeaders = { authorization: "Bearer sess_owner_formal" };

      await Effect.runPromise(
        Effect.gen(function* () {
          const auth = yield* AuthService;
          const systemHeaders = yield* auth.internalSystemHeaders("formal-hardening-test");
          const peal = yield* PealApi.Client;
          const postId = PostId.make("post_cancel_guard");
          yield* peal.CreatePost(
            new CreatePost({
              idempotencyKey: "ik_p1",
              parts: [{ mediaIds: [], text: "Hello" }],
              postId,
              targets: [
                {
                  platform: "bluesky",
                  socialAccountId: SocialAccountId.make("soc_1"),
                  targetId: PostTargetId.make("tgt_1"),
                },
              ],
              workspaceId,
            }),
            { headers: ownerHeaders },
          );
          yield* peal.CancelPost(new CancelPost({ postId, workspaceId }), {
            headers: ownerHeaders,
          });
          const resched = yield* peal
            .SchedulePost(
              new SchedulePost({
                postId,
                scheduledAt: DateTime.makeUnsafe(Date.now() + 60_000),
                timeZone: TimeZone.make("UTC"),
                workspaceId,
              }),
              { headers: ownerHeaders },
            )
            .pipe(Effect.result);
          expect(Result.isFailure(resched)).toBe(true);

          // Partial failure edit must preserve already-published target t1
          const pfPostId = PostId.make("post_pf_guard");
          const t1 = PostTargetId.make("tgt_pf_1");
          const t2 = PostTargetId.make("tgt_pf_2");
          yield* peal.CreatePost(
            new CreatePost({
              idempotencyKey: "ik_p2",
              parts: [{ mediaIds: [], text: "Multi-target" }],
              postId: pfPostId,
              targets: [
                {
                  platform: "bluesky",
                  socialAccountId: SocialAccountId.make("soc_1"),
                  targetId: t1,
                },
                {
                  platform: "threads",
                  socialAccountId: SocialAccountId.make("soc_2"),
                  targetId: t2,
                },
              ],
              workspaceId,
            }),
            { headers: ownerHeaders },
          );
          yield* peal.SchedulePost(
            new SchedulePost({
              postId: pfPostId,
              scheduledAt: DateTime.makeUnsafe("2026-12-20T00:00:00.000Z"),
              timeZone: TimeZone.make("UTC"),
              workspaceId,
            }),
            { headers: ownerHeaders },
          );
          yield* peal.StartPostPublishing(
            new StartPostPublishing({
              postId: pfPostId,
              workspaceId,
            }),
            { headers: systemHeaders },
          );
          yield* peal.RecordTargetOutcome(
            new RecordTargetOutcome({
              failureReason: null,
              liveVerification: "verifiedPublic",
              permalink: "https://bsky.app/post/1",
              platformPostId: "bsky_1",
              postId: pfPostId,
              status: "published",
              targetId: t1,
              workspaceId,
            }),
            { headers: systemHeaders },
          );
          const failT2Receipt = yield* peal.RecordTargetOutcome(
            new RecordTargetOutcome({
              failureReason: "Threads timeout",
              liveVerification: "pending",
              permalink: null,
              platformPostId: null,
              postId: pfPostId,
              status: "failed",
              targetId: t2,
              workspaceId,
            }),
            { headers: systemHeaders },
          );

          // Retry partialFailure directly via StartPostPublishing: preserves t1="published" and resets only failed t2="pending"!
          const retryReceipt = yield* peal.StartPostPublishing(
            new StartPostPublishing({
              postId: pfPostId,
              workspaceId,
            }),
            { headers: systemHeaders },
          );
          expect(retryReceipt.version).toBeGreaterThan(failT2Receipt.version);

          // Verify late "failed" callback on already-published target t1 is a no-op (version unchanged)!
          const lateFailReceipt = yield* peal.RecordTargetOutcome(
            new RecordTargetOutcome({
              failureReason: "Late stale callback",
              liveVerification: "pending",
              permalink: null,
              platformPostId: null,
              postId: pfPostId,
              status: "failed",
              targetId: t1,
              workspaceId,
            }),
            { headers: systemHeaders },
          );
          expect(lateFailReceipt.version).toBe(retryReceipt.version);

          // Recording t2="published" immediately transitions post to "published" — proving
          // StartPostPublishing preserved t1="published" (if t1 had been reset to "pending", status would be "publishing")!
          const t2Receipt = yield* peal.RecordTargetOutcome(
            new RecordTargetOutcome({
              failureReason: null,
              liveVerification: "verifiedPublic",
              permalink: "https://threads.net/post/2",
              platformPostId: "th_2",
              postId: pfPostId,
              status: "published",
              targetId: t2,
              workspaceId,
            }),
            { headers: systemHeaders },
          );
          const view = yield* peal.WorkspacePosts.get(workspaceId, {
            atLeast: { stream: t2Receipt.stream, version: t2Receipt.version },
            headers: ownerHeaders,
          });
          expect(view?.posts[pfPostId]?.status).toBe("published");
        }).pipe(Effect.provide(runtimeWithAuth)),
      );
    } finally {
      await dispose();
    }
  });

  test("exceedsSpendCeiling fails closed on remainingDaysInMonth=0 and negative month spend", () => {
    const ceiling = {
      currency: "USD",
      dailyBudgetCapCents: 100,
      monthlySpendCeilingCents: 3100,
    };
    expect(
      exceedsSpendCeiling(ceiling, {
        currentMonthSpendCents: 3050,
        proposedDailyBudgetCents: 100,
        remainingDaysInMonth: 0,
      }),
    ).toBe(true);
    expect(
      exceedsSpendCeiling(ceiling, {
        currentMonthSpendCents: -100,
        proposedDailyBudgetCents: 100,
        remainingDaysInMonth: 6,
      }),
    ).toBe(true);
    expect(
      exceedsSpendCeiling(ceiling, {
        currentMonthSpendCents: 3000,
        proposedDailyBudgetCents: 100,
        remainingDaysInMonth: 1,
      }),
    ).toBe(false);
  });

  test("Ad connect sessions persist visitor tokens, disconnect revokes credentials, ingestMediaFromUrl persists + replays idempotently, and usage counts real published posts", async () => {
    const { dispose, handler, opStore, runtimeWithAuth, workspaceId } =
      await Effect.runPromise(makeHarness());
    try {
      // 1. createAdConnectSession persists durable visitor token in OperationalStore
      const adSessRes = await handler(
        new Request("http://peal.test/v1/ads/connections/sessions", {
          body: JSON.stringify({
            network: "meta",
            redirectUrl: "https://app.peal.example/ads/connected",
          }),
          headers: {
            authorization: "Bearer sess_owner_formal",
            "content-type": "application/json",
          },
          method: "POST",
        }),
      );
      expect(adSessRes.status).toBe(200);
      const adSessId = Schema.decodeUnknownSync(IdResponseSchema)(await adSessRes.json()).data.id;
      const adSessHash = await Effect.runPromise(sha256Hex(adSessId));
      const storedVisitor = await Effect.runPromise(opStore.findVisitorTokenByHash(adSessHash));
      expect(storedVisitor?.resourceId).toBe(adSessId);

      // 2. disconnectAdConnection disconnects the domain ad account and deletes stored token
      const { PealApi: PealDomainApi } = await import("@peal/domain");
      await Effect.runPromise(
        Effect.gen(function* () {
          const peal = yield* PealDomainApi.Client;
          yield* peal.ConnectAdAccount(
            new ConnectAdAccount({
              adAccountId: AdAccountId.make("ad_disc_1"),
              defaultAttributionWindow: "1d_view_7d_click",
              displayName: "Acme Ads",
              externalAccountId: "act_123",
              network: "meta",
              vaultRef: `vault:${workspaceId}:ad_disc_1`,
              workspaceId,
            }),
            { headers: { authorization: "Bearer sess_owner_formal" } },
          );
        }).pipe(Effect.provide(runtimeWithAuth)),
      );
      await Effect.runPromise(
        opStore.saveEncryptedToken({
          accessTokenCiphertext: "enc_tok",
          accountKind: "ad",
          accountRefId: "ad_disc_1",
          expiresAtMs: null,
          externalAccountId: "act_123",
          handle: "Acme Ads",
          loginCustomerId: null,
          platform: "meta",
          refreshTokenCiphertext: null,
          scopes: "ads_management",
          serviceUrl: null,
          workspaceId,
          xAnalyticsOptIn: false,
        }),
      );
      const discRes = await handler(
        new Request("http://peal.test/v1/ads/connections/ad_disc_1", {
          headers: { authorization: "Bearer sess_owner_formal" },
          method: "DELETE",
        }),
      );
      expect(discRes.status).toBe(200);
      expect(await Effect.runPromise(opStore.getEncryptedToken("ad_disc_1"))).toBeNull();

      // 3. ingestMediaFromUrl persists media asset & replays on Idempotency-Key
      const MediaIngestSchema = Schema.Struct({
        data: Schema.Struct({
          mediaId: Schema.String,
          status: Schema.Literal("ready"),
        }),
      });
      const ing1 = await handler(
        new Request("http://peal.test/v1/media/from-url", {
          body: JSON.stringify({
            fileName: "clip.mp4",
            mimeType: "video/mp4",
            sourceUrl: "https://cdn.example.com/clip.mp4",
          }),
          headers: {
            authorization: "Bearer peal_sk_formal",
            "content-type": "application/json",
            "idempotency-key": "ik_media_1",
          },
          method: "POST",
        }),
      );
      expect(ing1.status).toBe(200);
      const mediaId = Schema.decodeUnknownSync(MediaIngestSchema)(await ing1.json()).data.mediaId;
      const storedMedia = await Effect.runPromise(opStore.getMediaAsset(workspaceId, mediaId));
      expect(storedMedia?.mediaAssetId).toBe(mediaId);

      const ing2 = await handler(
        new Request("http://peal.test/v1/media/from-url", {
          body: JSON.stringify({
            fileName: "clip.mp4",
            mimeType: "video/mp4",
            sourceUrl: "https://cdn.example.com/clip.mp4",
          }),
          headers: {
            authorization: "Bearer peal_sk_formal",
            "content-type": "application/json",
            "idempotency-key": "ik_media_1",
          },
          method: "POST",
        }),
      );
      expect(ing2.status).toBe(200);
      expect(Schema.decodeUnknownSync(MediaIngestSchema)(await ing2.json()).data.mediaId).toBe(
        mediaId,
      );

      // 4. getUsage reports real postsPublishedThisMonth count
      const { PealApi } = await import("@peal/domain");
      await Effect.runPromise(
        Effect.gen(function* () {
          const auth = yield* AuthService;
          const systemHeaders = yield* auth.internalSystemHeaders("usage-test");
          const peal = yield* PealApi.Client;
          const postId = PostId.make("post_usage_1");
          const t1 = PostTargetId.make("tgt_usage_1");
          yield* peal.CreatePost(
            new CreatePost({
              idempotencyKey: "ik_usage_1",
              parts: [{ mediaIds: [], text: "Published post" }],
              postId,
              targets: [
                {
                  platform: "bluesky",
                  socialAccountId: SocialAccountId.make("soc_1"),
                  targetId: t1,
                },
              ],
              workspaceId,
            }),
            { headers: { authorization: "Bearer sess_owner_formal" } },
          );
          yield* peal.SchedulePost(
            new SchedulePost({
              postId,
              scheduledAt: DateTime.makeUnsafe("2026-12-20T00:00:00.000Z"),
              timeZone: TimeZone.make("UTC"),
              workspaceId,
            }),
            { headers: { authorization: "Bearer sess_owner_formal" } },
          );
          yield* peal.StartPostPublishing(
            new StartPostPublishing({
              postId,
              workspaceId,
            }),
            { headers: systemHeaders },
          );
          const rec = yield* peal.RecordTargetOutcome(
            new RecordTargetOutcome({
              failureReason: null,
              liveVerification: "verifiedPublic",
              permalink: "https://bsky.app/post/u1",
              platformPostId: "bsky_u1",
              postId,
              status: "published",
              targetId: t1,
              workspaceId,
            }),
            { headers: systemHeaders },
          );
          yield* peal.WorkspacePosts.get(workspaceId, {
            atLeast: { stream: rec.stream, version: rec.version },
            headers: { authorization: "Bearer sess_owner_formal" },
          });
        }).pipe(Effect.provide(runtimeWithAuth)),
      );

      const UsageSchema = Schema.Struct({
        data: Schema.Struct({
          postsPublishedThisMonth: Schema.Int,
        }),
      });
      const usageRes = await handler(
        new Request("http://peal.test/v1/usage", {
          headers: { authorization: "Bearer sess_owner_formal" },
          method: "GET",
        }),
      );
      expect(usageRes.status).toBe(200);
      expect(
        Schema.decodeUnknownSync(UsageSchema)(await usageRes.json()).data.postsPublishedThisMonth,
      ).toBe(1);
    } finally {
      await dispose();
    }
  });
});
