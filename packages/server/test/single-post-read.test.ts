import { describe, expect, it } from "@effect/vitest";
import {
  CancelPost,
  CreatePost,
  CreateWorkspace,
  PealApi,
  PostSummary,
  SchedulePost,
  UpdatePost,
} from "@peal/domain";
import { PostId, PostTargetId, SocialAccountId, UserId, WorkspaceId } from "@peal/shared/Ids";
import { TimeZone } from "@peal/shared/TimeZone";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Headers from "effect/http/Headers";
import * as HttpRouter from "effect/http/HttpRouter";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import { AdAdapterRegistryLive, SocialAdapterRegistryLive } from "../src/adapters/Registry.ts";
import { AuthService, AuthServiceLive, SessionLive } from "../src/auth/AuthService.ts";
import { PealBetterAuthLive } from "../src/auth/EnterpriseAuth.ts";
import { AdCredentialStoreVaultLive, TokenVaultLive } from "../src/auth/TokenVault.ts";
import { makePaymentProviderMemory } from "../src/billing/StripePaymentProvider.ts";
import { ServerConfigTest } from "../src/config/ServerConfig.ts";
import { OperationalStoreMemory } from "../src/db/OperationalStore.ts";
import { PealFullServerRoutes } from "../src/http/PealHttpServer.ts";
import { MailerMemory, ReconnectAlertsLive } from "../src/mail/Mailer.ts";
import { MediaStorageMemory } from "../src/media/MediaStorage.ts";
import { PublicHttpFake } from "../src/outbound/PublicHttp.ts";
import { makeAdExecutorMemory, makePealRuntimeInMemory } from "../src/runtime/PealRuntime.ts";
import { PostHogServiceMemory } from "../src/telemetry/PostHogService.ts";
import { ErasureCascadeLive } from "../src/workers/ErasureWorker.ts";
import { PublishDispatcherLive } from "../src/workers/PostDispatchWorker.ts";

const SinglePostBody = Schema.toCodecJson(
  Schema.Struct({
    post: PostSummary,
  }),
);
const decodeSinglePostBody = Schema.decodeUnknownEffect(SinglePostBody);

const makeTestServerLayer = () => {
  const cfg = ServerConfigTest({
    apiUrl: "https://api.peal.example",
    appUrl: "https://app.peal.example",
    billingEnabled: false,
  });
  const fakeHttp = PublicHttpFake(() => ({ body: "{}", status: 200 }));
  const runtimeHarness = makePealRuntimeInMemory();
  const payments = makePaymentProviderMemory();
  const adExec = makeAdExecutorMemory();

  const baseInfra = Layer.mergeAll(
    cfg,
    fakeHttp,
    OperationalStoreMemory,
    MailerMemory,
    PostHogServiceMemory,
    MediaStorageMemory,
    SocialAdapterRegistryLive.pipe(Layer.provide(fakeHttp)),
    AdAdapterRegistryLive.pipe(Layer.provide(fakeHttp)),
  );
  const authAndVault = Layer.mergeAll(
    PealBetterAuthLive.pipe(Layer.provide(baseInfra)),
    TokenVaultLive.pipe(Layer.provide(baseInfra)),
  );
  const fullInfra = Layer.mergeAll(
    baseInfra,
    authAndVault,
    AuthServiceLive.pipe(Layer.provide(Layer.mergeAll(baseInfra, authAndVault))),
    AdCredentialStoreVaultLive.pipe(Layer.provide(authAndVault)),
  );
  const externals = Layer.mergeAll(
    SessionLive,
    ErasureCascadeLive,
    ReconnectAlertsLive,
    payments.layer,
    PublishDispatcherLive,
    adExec.layer,
  ).pipe(Layer.provide(fullInfra));

  return Layer.mergeAll(fullInfra, externals, runtimeHarness.layer.pipe(Layer.provide(externals)));
};

describe("GET /api/posts/:workspaceId/:postId (committed single-post read)", () => {
  it.live(
    "returns the committed post immediately after CreatePost, UpdatePost, SchedulePost, and CancelPost without draining views, and enforces strict workspace isolation",
    () =>
      Effect.gen(function* () {
        const appLayer = makeTestServerLayer();
        const sharedContext = yield* Layer.build(appLayer);
        const sharedLayer = Layer.succeedContext(sharedContext);
        const httpLayer = PealFullServerRoutes.pipe(Layer.provide(sharedLayer));
        const { dispose, handler } = HttpRouter.toWebHandler(httpLayer, {
          disableLogger: true,
        });
        yield* Effect.addFinalizer(() => Effect.promise(dispose));

        yield* Effect.gen(function* () {
          const auth = yield* AuthService;
          const peal = yield* PealApi.Client;

          const wsA = WorkspaceId.make("ws_single_a");
          const wsB = WorkspaceId.make("ws_single_b");
          const ownerA = UserId.make("usr_single_a");
          const ownerB = UserId.make("usr_single_b");
          const tokenA = "tok_single_owner_a";
          const tokenB = "tok_single_owner_b";

          yield* auth.registerSession({
            role: "owner",
            secondFactor: true,
            token: tokenA,
            userId: ownerA,
            workspaceId: wsA,
          });
          yield* auth.registerSession({
            role: "owner",
            secondFactor: true,
            token: tokenB,
            userId: ownerB,
            workspaceId: wsB,
          });

          const headersA = Headers.fromInput({
            authorization: `Bearer ${tokenA}`,
            "x-peal-workspace-id": wsA,
          });
          const headersB = Headers.fromInput({
            authorization: `Bearer ${tokenB}`,
            "x-peal-workspace-id": wsB,
          });

          yield* peal.CreateWorkspace(
            new CreateWorkspace({
              name: "Alpha Studio",
              ownerId: ownerA,
              slug: "alpha-studio",
              timeZone: TimeZone.make("Europe/Paris"),
              workspaceId: wsA,
            }),
            { headers: headersA },
          );
          yield* peal.CreateWorkspace(
            new CreateWorkspace({
              name: "Beta Studio",
              ownerId: ownerB,
              slug: "beta-studio",
              timeZone: TimeZone.make("America/New_York"),
              workspaceId: wsB,
            }),
            { headers: headersB },
          );

          const postId = PostId.make("post_immediate_1");
          const targetId = PostTargetId.make("tgt_li_1");
          const socialAccountId = SocialAccountId.make("soc_li_1");

          // 1. CreatePost commits directly to Post aggregate — NO control.drain() before GET!
          yield* peal.CreatePost(
            new CreatePost({
              idempotencyKey: "idem_single_1",
              parts: [{ mediaIds: [], text: "Committed draft body" }],
              postId,
              targets: [{ platform: "linkedin", socialAccountId, targetId }],
              title: "Committed Draft",
              workspaceId: wsA,
            }),
            { headers: headersA },
          );

          const createdRes = yield* Effect.promise(() =>
            handler(
              new Request(`https://api.peal.example/api/posts/${wsA}/${postId}`, {
                headers: { authorization: `Bearer ${tokenA}` },
                method: "GET",
              }),
            ),
          );
          expect(createdRes.status).toBe(200);
          expect(createdRes.headers.get("cache-control")).toBe("no-store");
          const createdJson: unknown = yield* Effect.promise(() => createdRes.json());
          const createdDecoded = yield* decodeSinglePostBody(createdJson);
          expect(createdDecoded.post.status).toBe("draft");
          expect(createdDecoded.post.revision).toBe(0);
          expect(createdDecoded.post.title).toBe("Committed Draft");
          expect(createdDecoded.post.parts?.[0]?.text).toBe("Committed draft body");
          expect(createdDecoded.post.targets?.[0]?.status).toBe("pending");

          // 2. UpdatePost + SchedulePost are reflected immediately on the next GET.
          yield* peal.UpdatePost(
            new UpdatePost({
              parts: [{ mediaIds: [], text: "Edited committed copy" }],
              postId,
              targets: [{ platform: "linkedin", socialAccountId, targetId }],
              title: "Edited Draft",
              workspaceId: wsA,
            }),
            { headers: headersA },
          );
          const scheduledAt = DateTime.makeUnsafe("2027-06-15T10:30:00.000Z");
          yield* peal.SchedulePost(
            new SchedulePost({
              postId,
              revision: 1,
              scheduledAt,
              timeZone: TimeZone.make("Europe/Paris"),
              workspaceId: wsA,
            }),
            { headers: headersA },
          );

          const scheduledRes = yield* Effect.promise(() =>
            handler(
              new Request(`https://api.peal.example/api/posts/${wsA}/${postId}`, {
                headers: { authorization: `Bearer ${tokenA}` },
                method: "GET",
              }),
            ),
          );
          expect(scheduledRes.status).toBe(200);
          const scheduledJson: unknown = yield* Effect.promise(() => scheduledRes.json());
          const scheduledDecoded = yield* decodeSinglePostBody(scheduledJson);
          expect(scheduledDecoded.post.status).toBe("scheduled");
          expect(scheduledDecoded.post.revision).toBe(1);
          expect(scheduledDecoded.post.title).toBe("Edited Draft");
          expect(scheduledDecoded.post.timeZone).toBe("Europe/Paris");
          expect(scheduledDecoded.post.scheduledAt).not.toBeNull();

          // 3. Cross-workspace security:
          //    - Owner B requesting wsA's URL is rejected with 403.
          const crossWsRes = yield* Effect.promise(() =>
            handler(
              new Request(`https://api.peal.example/api/posts/${wsA}/${postId}`, {
                headers: { authorization: `Bearer ${tokenB}` },
                method: "GET",
              }),
            ),
          );
          expect(crossWsRes.status).toBe(403);

          //    - Owner B passing their own wsB with wsA's postId gets 404 (no cross-tenant leakage).
          const spoofedWsRes = yield* Effect.promise(() =>
            handler(
              new Request(`https://api.peal.example/api/posts/${wsB}/${postId}`, {
                headers: { authorization: `Bearer ${tokenB}` },
                method: "GET",
              }),
            ),
          );
          expect(spoofedWsRes.status).toBe(404);

          //    - Unauthenticated request is rejected with 401/403.
          const unauthRes = yield* Effect.promise(() =>
            handler(
              new Request(`https://api.peal.example/api/posts/${wsA}/${postId}`, {
                method: "GET",
              }),
            ),
          );
          expect([401, 403]).toContain(unauthRes.status);

          //    - Missing post in own workspace returns 404.
          const missingRes = yield* Effect.promise(() =>
            handler(
              new Request(`https://api.peal.example/api/posts/${wsA}/post_does_not_exist`, {
                headers: { authorization: `Bearer ${tokenA}` },
                method: "GET",
              }),
            ),
          );
          expect(missingRes.status).toBe(404);

          // 4. CancelPost is reflected immediately with status "cancelled".
          yield* peal.CancelPost(new CancelPost({ postId, workspaceId: wsA }), {
            headers: headersA,
          });
          const cancelledRes = yield* Effect.promise(() =>
            handler(
              new Request(`https://api.peal.example/api/posts/${wsA}/${postId}`, {
                headers: { authorization: `Bearer ${tokenA}` },
                method: "GET",
              }),
            ),
          );
          expect(cancelledRes.status).toBe(200);
          const cancelledJson: unknown = yield* Effect.promise(() => cancelledRes.json());
          const cancelledDecoded = yield* decodeSinglePostBody(cancelledJson);
          expect(cancelledDecoded.post.status).toBe("cancelled");
        }).pipe(Effect.provide(sharedLayer));
      }),
  );
});
