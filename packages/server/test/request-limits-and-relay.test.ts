import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { maxValidationDiagnostics } from "@peal/domain";
import { ApiKeyId, UserId, WorkspaceId } from "@peal/shared/Ids";
import { maxMediaPerPost, maxPostParts, maxPostTargets } from "@peal/shared/PostText";
import * as Effect from "effect/Effect";
import * as HttpRouter from "effect/http/HttpRouter";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Scope from "effect/Scope";
import { AdAdapterRegistryLive, SocialAdapterRegistryLive } from "../src/adapters/Registry.ts";
import { AuthService, AuthServiceLive, SessionLive } from "../src/auth/AuthService.ts";
import { PealBetterAuthLive } from "../src/auth/EnterpriseAuth.ts";
import { TokenVaultLive } from "../src/auth/TokenVault.ts";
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

const scope = Scope.makeUnsafe();
let handler: (request: Request) => Promise<Response>;

/** What each path of the synthetic PostHog host answers. */
const upstream = new Map([
  ["/array/phc_other/config.js", { body: "alert(1)", type: "application/javascript" }],
  ["/array/phc_test_key/config", { body: "{}", type: "application/json" }],
  ["/external_surveys/other", { body: "<script>alert(1)</script>", type: "text/html" }],
  ["/s/", { body: '{"status":1}', type: "application/json; charset=utf-8" }],
  ["/shared/image.svg", { body: "<svg/>", type: "image/svg+xml" }],
  ["/static/lazy-recorder.js", { body: "recorder()", type: "text/javascript" }],
]);

beforeAll(async () => {
  const wsId = WorkspaceId.make("ws_limits");
  const userId = UserId.make("usr_limits");
  const fakeHttp = PublicHttpFake((request) => {
    const reply = upstream.get(new URL(request.url).pathname);

    return reply === undefined
      ? { body: "{}", status: 404 }
      : { body: reply.body, headers: { "content-type": reply.type }, status: 200 };
  });
  const baseInfra = Layer.mergeAll(
    ServerConfigTest({
      apiUrl: "https://api.peal.example",
      appUrl: "https://app.peal.example",
      posthogPublicKey: Option.some("phc_test_key"),
    }),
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
  const infra = Layer.mergeAll(
    baseInfra,
    authAndVault,
    AuthServiceLive.pipe(Layer.provide(Layer.mergeAll(baseInfra, authAndVault))),
  );
  const externals = Layer.mergeAll(
    SessionLive,
    ErasureCascadeLive,
    ReconnectAlertsLive,
    makePaymentProviderMemory().layer,
    PublishDispatcherLive,
    makeAdExecutorMemory().layer,
  ).pipe(Layer.provide(infra));
  const appLayer = makePealRuntimeInMemory().layer.pipe(
    Layer.provideMerge(externals),
    Layer.provideMerge(infra),
  );

  await Effect.runPromise(
    Effect.gen(function* () {
      const services = yield* Layer.build(appLayer);
      const context = Layer.succeedContext(services);
      const auth = yield* Effect.provide(AuthService, context);
      yield* auth.registerApiKey({
        apiKeyId: ApiKeyId.make("key_limits"),
        revoked: false,
        role: "editor",
        scopes: ["workspace:read"],
        secret: "peal_sk_limits",
        userId,
        workspaceId: wsId,
      });
      const web = HttpRouter.toWebHandler(PealFullServerRoutes.pipe(Layer.provide(context)), {
        disableLogger: true,
      });
      yield* Scope.addFinalizer(
        scope,
        Effect.promise(() => web.dispose()),
      );
      handler = (request) => web.handler(request);
    }).pipe(Scope.provide(scope)),
  );
});

afterAll(() => Effect.runPromise(Scope.close(scope, Effect.runSync(Effect.exit(Effect.void)))));

const send = (
  method: string,
  path: string,
  body?: string,
  headers: Readonly<Record<string, string>> = {},
): Promise<Response> =>
  handler(
    new Request(`https://api.peal.example${path}`, {
      ...(body !== undefined ? { body } : {}),
      headers: {
        authorization: "Bearer peal_sk_limits",
        "content-type": "application/json",
        ...headers,
      },
      method,
    }),
  );

const ValidationSchema = Schema.Struct({
  data: Schema.Struct({
    issues: Schema.Array(Schema.Struct({ code: Schema.String })),
    valid: Schema.Boolean,
  }),
});

describe("post validation of the largest posts", () => {
  it("returns a bounded report, and lets other work run meanwhile", async () => {
    let ticks = 0;
    const timer = setInterval(() => {
      ticks += 1;
    }, 1);
    const media = { byteSize: 1, contentType: "application/pdf" };
    const response = await send(
      "POST",
      "/v1/posts/validate",
      JSON.stringify({
        parts: Array.from({ length: maxPostParts }, () => ({
          media: Array.from({ length: maxMediaPerPost }, () => media),
          text: "é".repeat(20_000),
        })),
        targets: Array.from({ length: maxPostTargets }, (_, index) => ({
          platform: "threads",
          targetId: `tgt_${String(index)}`,
        })),
      }),
    );
    clearInterval(timer);

    expect(response.status).toBe(200);
    const report = Schema.decodeUnknownSync(ValidationSchema)(await response.json());
    expect(report.data.valid).toBe(false);
    expect(report.data.issues).toHaveLength(maxValidationDiagnostics);
    expect(ticks).toBeGreaterThan(5);
  });

  it("reports every account when a few share the same rules", async () => {
    const response = await send(
      "POST",
      "/v1/posts/validate",
      JSON.stringify({
        parts: [{ text: "Synthetic post" }],
        targets: [
          { platform: "instagram", targetId: "ig_1" },
          { platform: "instagram", targetId: "ig_2" },
          { platform: "linkedin", targetId: "li_1" },
        ],
      }),
    );

    expect(await response.json()).toMatchObject({
      data: {
        issues: [
          { code: "media_required", partIndex: 0, platform: "instagram", targetId: "ig_1" },
          { code: "media_required", partIndex: 0, platform: "instagram", targetId: "ig_2" },
        ],
        valid: false,
      },
    });
  });

  it("refuses more parts than a post can have", async () => {
    const response = await send(
      "POST",
      "/v1/posts/validate",
      JSON.stringify({
        parts: Array.from({ length: maxPostParts + 1 }, () => ({ text: "" })),
        targets: [{ platform: "x", targetId: "x_1" }],
      }),
    );

    expect(response.status).toBe(400);
  });
});

describe("REST body limit", () => {
  const oversized = JSON.stringify({ displayName: "a".repeat(2 * 1024 * 1024) });

  it.each([
    ["POST", "/v1/profiles"],
    ["PUT", "/v1/profiles/by-external/ext_1"],
    ["PATCH", "/v1/ads/accounts/ad_1"],
    ["DELETE", "/v1/media/uploads/med_1"],
  ])("refuses an oversized %s body", async (method, path) => {
    expect((await send(method, path, oversized)).status).toBe(413);
  });

  it("still reads the body of a PUT and of a DELETE without one", async () => {
    // Both reach their own scope check, so the limit let them through.
    expect(
      (await send("PUT", "/v1/profiles/by-external/ext_1", '{"displayName":"Synthetic"}')).status,
    ).toBe(403);
    expect((await send("DELETE", "/v1/media/uploads/med_1")).status).toBe(403);
  });
});

describe("PostHog relay", () => {
  it.each([
    ["/external_surveys/other", "application/octet-stream"],
    ["/shared/image.svg", "application/octet-stream"],
    ["/array/phc_other/config.js", "application/octet-stream"],
    ["/static/lazy-recorder.js", "text/javascript"],
    ["/array/phc_test_key/config", "application/json"],
  ])("serves %s as %s that no page can run as its own document", async (path, contentType) => {
    const response = await send("GET", `/pulse/site/e${path}`);

    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe(contentType);
    expect(response.headers.get("x-content-type-options")).toBe("nosniff");
    expect(response.headers.get("content-security-policy")).toBe("default-src 'none'; sandbox");
    expect(await response.text()).toBe(upstream.get(path)?.body ?? "");
  });

  it("keeps recording uploads working", async () => {
    const response = await send("POST", "/pulse/site/e/s/", "{}");

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ status: 1 });
  });
});
