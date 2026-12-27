import * as S3Credentials from "@distilled.cloud/s3/Credentials";
import * as S3Endpoint from "@distilled.cloud/s3/Endpoint";
import * as S3Presign from "@distilled.cloud/s3/Presign";
import * as S3Region from "@distilled.cloud/s3/Region";
import { describe, expect, it } from "@effect/vitest";
import {
  ApproveAdChange,
  BillingAccount,
  CancelSubscription,
  ChangePlanTier,
  ConfigureAdAccountWrites,
  ConnectAdAccount,
  ConnectSocialAccount,
  CreateWorkspace,
  CurrentActor,
  EraseWorkspace,
  InitializeBilling,
  MarkTokenExpiringSoon,
  PealApi,
  ProposeAdChange,
  RemovePaymentMethod,
  system,
} from "@peal/domain";
import {
  AdAccountId,
  AdChangeProposalId,
  ApiKeyId,
  MediaAssetId,
  SocialAccountId,
  UserId,
  WorkspaceId,
} from "@peal/shared/Ids";
import { TimeZone } from "@peal/shared/TimeZone";
import * as Array from "effect/Array";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import { pipe } from "effect/Function";
import * as Headers from "effect/http/Headers";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import * as Ref from "effect/Ref";
import * as Result from "effect/Result";
import { AuthService, AuthServiceMemory, SessionLive } from "../src/auth/AuthService.ts";
import {
  StripePaymentProviderLive,
  makePaymentProviderMemory,
} from "../src/billing/StripePaymentProvider.ts";
import { ServerConfigTest, makeTestServerConfig } from "../src/config/ServerConfig.ts";
import { Mailer, MailerLive, MailerMemory, ReconnectAlertsLive } from "../src/mail/Mailer.ts";
import {
  MediaStorage,
  MediaStorageLive,
  MediaStorageMemory,
  isSafeMediaObjectKey,
} from "../src/media/MediaStorage.ts";
import { PublicHttp, PublicHttpFake, validateOutboundUrl } from "../src/outbound/PublicHttp.ts";
import {
  handleHealthCheck,
  makeAdExecutorMemory,
  makePealRuntimeInMemory,
  makePublishDispatcherMemory,
} from "../src/runtime/PealRuntime.ts";
import {
  ErasureNotifierLive,
  PostHogService,
  PostHogServiceLive,
  PostHogServiceMemory,
} from "../src/telemetry/PostHogService.ts";
import { syncIdleAdAccount } from "./support/adBudget.ts";

describe("PublicHttp SSRF & response guardrails", () => {
  it.effect(
    "blocks loopback, private RFC1918, cloud metadata, numeric shorthand, and non-HTTPS URLs",
    () =>
      Effect.gen(function* () {
        const blockedUrls = [
          "http://example.com/webhook",
          "https://localhost/internal",
          "https://127.0.0.1/admin",
          "https://[::1]/secret",
          "https://[::ffff:127.0.0.1]/secret",
          "https://[::ffff:7f00:1]/secret",
          "https://10.0.0.1/internal",
          "https://172.16.4.2/internal",
          "https://192.168.1.10/router",
          "https://169.254.169.254/latest/meta-data/",
          "https://metadata.google.internal/computeMetadata/v1/",
          "https://2130706433/loopback",
          "https://user:pass@api.example.com/resource",
        ];

        for (const candidate of blockedUrls) {
          const exit = yield* Effect.exit(validateOutboundUrl(candidate));
          expect(Exit.isFailure(exit)).toBe(true);
        }

        const ok = yield* validateOutboundUrl("https://api.linkedin.com/v2/ugcPosts");
        expect(ok.hostname).toBe("api.linkedin.com");
      }),
  );

  it.effect("blocks redirects targeting cloud metadata and rejects oversized responses", () =>
    Effect.gen(function* () {
      const http = yield* PublicHttp;

      const redirectExit = yield* Effect.exit(
        http.execute(HttpClientRequest.get("https://hooks.example.com/redirect-to-meta")),
      );
      expect(Exit.isFailure(redirectExit)).toBe(true);

      const largeExit = yield* Effect.exit(
        http.execute(HttpClientRequest.get("https://hooks.example.com/too-large")),
      );
      expect(Exit.isFailure(largeExit)).toBe(true);

      const ok = yield* http.execute(HttpClientRequest.get("https://hooks.example.com/ok"));
      expect(ok.status).toBe(200);
    }).pipe(
      Effect.provide(
        PublicHttpFake(
          (request) => {
            if (request.url.endsWith("/redirect-to-meta")) {
              return {
                headers: { location: "https://169.254.169.254/latest/meta-data/" },
                status: 302,
              };
            }

            if (request.url.endsWith("/too-large")) {
              return {
                headers: { "content-length": "999999" },
                status: 200,
              };
            }

            return { body: '{"ok":true}', status: 200 };
          },
          { maxBytes: 1024 },
        ),
      ),
    ),
  );
});

describe("MediaStorageLive (@distilled.cloud/s3/Presign)", () => {
  it.effect(
    "generates real SigV4 zero-recompression presigned URLs and rejects unsafe MIME types",
    () =>
      Effect.gen(function* () {
        const storage = yield* MediaStorage;
        const signed = yield* storage.presignUpload({
          byteSize: 2_400_000,
          filename: "launch hero 2026.png",
          mediaAssetId: MediaAssetId.make("med_1"),
          mimeType: "image/png",
          workspaceId: WorkspaceId.make("ws_media"),
        });

        expect(signed.zeroRecompression).toBe(true);
        expect(signed.uploadUrl).toContain("X-Amz-Signature=");
        expect(signed.uploadUrl).toContain("X-Amz-Algorithm=AWS4-HMAC-SHA256");
        expect(signed.objectKey).toBe("workspaces/ws_media/media/med_1/launch-hero-2026.png");

        const rejected = yield* Effect.exit(
          storage.presignUpload({
            byteSize: 100,
            filename: "evil.html",
            mediaAssetId: MediaAssetId.make("med_bad"),
            mimeType: "text/html",
            workspaceId: WorkspaceId.make("ws_media"),
          }),
        );
        expect(Exit.isFailure(rejected)).toBe(true);
      }).pipe(Effect.provide(MediaStorageLive.pipe(Layer.provide(ServerConfigTest())))),
  );

  it.effect(
    "omits duplicate bucket segment on AWS virtual-hosted S3 URLs when S3_ENDPOINT is unset",
    () =>
      Effect.gen(function* () {
        const storage = yield* MediaStorage;
        const signed = yield* storage.presignUpload({
          byteSize: 1024,
          filename: "clip.mp4",
          mediaAssetId: MediaAssetId.make("med_aws"),
          mimeType: "video/mp4",
          workspaceId: WorkspaceId.make("ws_aws"),
        });

        expect(signed.uploadUrl).toContain(
          "https://peal-test-media.s3.us-east-1.amazonaws.com/workspaces/ws_aws/media/med_aws/clip.mp4",
        );
        expect(signed.uploadUrl).not.toContain("/peal-test-media/workspaces/");
      }).pipe(
        Effect.provide(
          MediaStorageLive.pipe(Layer.provide(ServerConfigTest({ s3Endpoint: Option.none() }))),
        ),
      ),
  );

  it.effect(
    "neutralizes dot-segment filenames and preserves bucket segment in custom-endpoint publicUrl (BUG-064)",
    () =>
      Effect.gen(function* () {
        const storage = yield* MediaStorage;
        const signed = yield* storage.presignUpload({
          byteSize: 2048,
          filename: "..",
          mediaAssetId: MediaAssetId.make("med_traversal"),
          mimeType: "image/png",
          workspaceId: WorkspaceId.make("ws_r2"),
        });

        expect(signed.objectKey.endsWith("/asset.bin")).toBe(true);
        expect(signed.objectKey).not.toContain("..");
        expect(signed.publicUrl).toBe(
          "https://s3.eu-central.example/peal-test-media/workspaces/ws_r2/media/med_traversal/asset.bin",
        );
      }).pipe(
        Effect.provide(
          MediaStorageLive.pipe(
            Layer.provide(
              ServerConfigTest({
                s3Endpoint: Option.some("https://s3.eu-central.example"),
                s3PublicBaseUrl: Option.none(),
              }),
            ),
          ),
        ),
      ),
  );

  it.effect(
    "presignDownload enforces strict objectKey path validation, diagnostic sanitization, and RFC 3986 SigV4 parity across MediaStorageLive and MediaStorageMemory",
    () =>
      Effect.gen(function* () {
        const validKey = "workspaces/ws_media/media/med_1/hero.png";
        const validDottedFilenameKey = "workspaces/ws_media/media/med_1/v1.2..draft.png";
        const specialKeys = [
          {
            encodedPath: "workspaces/ws_media/media/med_1/caf%C3%A9%20photo.png",
            key: "workspaces/ws_media/media/med_1/café photo.png",
          },
          {
            encodedPath: "workspaces/ws_media/media/med_1/a%2Bb.png",
            key: "workspaces/ws_media/media/med_1/a+b.png",
          },
          {
            encodedPath: "workspaces/ws_media/media/med_1/foo%2520bar.png",
            key: "workspaces/ws_media/media/med_1/foo%20bar.png",
          },
          {
            encodedPath: "workspaces/ws_media/media/med_1/a%21b%28c%29%2Ad%27e.png",
            key: "workspaces/ws_media/media/med_1/a!b(c)*d'e.png",
          },
        ] as const;
        const rejectedKeys = [
          "./workspaces/ws_media/media/med_1/hero.png",
          "workspaces/ws_media/./media/med_1/hero.png",
          "workspaces/ws_media/media/med_1/.",
          "workspaces/ws_media/../ws_other/media/med_1/hero.png",
          "workspaces/ws_media/media/%2e%2e/ws_other/secret.png",
          "workspaces/ws_media/media/%2E%2E/ws_other/secret.png",
          "workspaces/ws_media/media/.%2e/ws_other/secret.png",
          "workspaces/ws_media/media/%2e/hero.png",
          "workspaces/ws_media/media/%252e%252e/ws_other/secret.png",
          "workspaces/ws_media/media/%25%32%65%25%32%65/ws_other/secret.png",
          "workspaces/ws_media/media/%252525252e%252525252e/ws_other/secret.png",
          "workspaces/ws_media/media/med_1%2fsecret.png",
          "workspaces/ws_media/media/med_1%5csecret.png",
          "workspaces/ws_media/media/med_1/hero.png?response-content-type=text/html",
          "workspaces/ws_media/media/med_1/hero.png%3fresponse-content-type=text/html",
          "workspaces/ws_media/media/med_1/hero.png#fragment",
          "workspaces/ws_media/media/med_1/hero.png%23fragment",
          "workspaces/ws_media\\media\\med_1\\hero.png",
          "workspaces/ws_media/media/med_1\\..\\secret.png",
          "/workspaces/ws_media/media/med_1/hero.png",
          "",
          "   ",
          "workspaces/ws_media//media/med_1/hero.png",
          "workspaces/ws_media/media/med_1/",
          "workspaces//media/med_1/hero.png",
          "workspaces/ws_media/ /hero.png",
          "workspaces/ws_media/%20/hero.png",
          "workspaces/ws_media/%20..%20/hero.png",
          " workspaces/ws_media/media/med_1/hero.png",
          "workspaces/ws_media/media/med_1/hero.png ",
          "workspaces/ws_media/media/med_1/hero.png\u0000",
          "workspaces/ws_media/media/.\t./ws_other/secret.png",
          "workspaces/ws_media/media/med_1/hero.png\r\nFAKE=1\u001b[31m",
          "workspaces/ws_media/media/med_1/hero.png\u007f",
          "workspaces/ws_media/media/med_1/hero.png\u0085",
          "workspaces/ws_media/media/med_1/hero\u009b31m.png",
          "workspaces/ws_media/media/med_1/hero%c2%85.png",
          "workspaces/ws_media/media/med_1/hero%c2%9b.png",
          "workspaces/ws_media/media/..\u0085/secret.png",
          "workspaces/ws_media/media/med_1/hero\u2028.png",
          "workspaces/ws_media/media/med_1/hero\u2029.png",
          "workspaces/ws_media/media/med_1/hero%e2%80%a8.png",
          "workspaces/ws_media/media/med_1/\ud800.png",
          "workspaces/ws_media/media/med_1/\udfff.png",
          "workspaces/ws_media/media/med_1/hero%00.png",
          "workspaces/ws_media/media/med_1/%ZZ.png",
          `workspaces/ws_media/media/med_1/${"a".repeat(1024)}.png`,
          `workspaces/ws_media/media/med_1/${"é".repeat(520)}.png`,
          "backups/db-dump.sql",
          "workspaces/ws_media",
          "workspaces/ws_media/",
          "workspaces/ws bad/media/med_1/hero.png",
        ] as const;

        expect(isSafeMediaObjectKey(validKey)).toBe(true);
        expect(isSafeMediaObjectKey(validKey, "ws_media")).toBe(true);
        expect(isSafeMediaObjectKey(validKey, "ws_other")).toBe(false);
        expect(isSafeMediaObjectKey(validKey, "")).toBe(false);
        expect(isSafeMediaObjectKey(validKey, "../ws_media")).toBe(false);
        expect(isSafeMediaObjectKey(validDottedFilenameKey, "ws_media")).toBe(true);

        const verifySigV4Parity = (input: {
          readonly customEndpoint: Option.Option<string>;
          readonly key: string;
          readonly signedUrl: string;
        }) =>
          Effect.gen(function* () {
            const parsed = new URL(input.signedUrl);
            const datetime = parsed.searchParams.get("X-Amz-Date") ?? "";
            const config = makeTestServerConfig({ s3Endpoint: input.customEndpoint });
            const refLayer = Layer.mergeAll(
              Layer.succeed(
                S3Credentials.Credentials,
                Effect.succeed({
                  accessKeyId: Option.getOrThrow(config.s3AccessKeyId),
                  region: config.s3Region,
                  secretAccessKey: Option.getOrThrow(config.s3SecretAccessKey),
                  sessionToken: undefined,
                }),
              ),
              Layer.succeed(S3Region.Region, Effect.succeed(config.s3Region)),
              Layer.succeed(
                S3Endpoint.Endpoint,
                Effect.succeed(Option.getOrUndefined(input.customEndpoint)),
              ),
            );
            const referenceUrl = yield* S3Presign.presignS3Url({
              bucket: config.s3Bucket,
              datetime,
              expiresIn: 900,
              key: input.key,
              method: "GET",
              region: config.s3Region,
            }).pipe(Effect.provide(refLayer));

            expect(input.signedUrl).toBe(referenceUrl);
          });

        const assertStoragePresignDownload = (
          mode: "live-custom-endpoint" | "live-aws-vhost" | "memory",
        ) =>
          Effect.gen(function* () {
            const storage = yield* MediaStorage;

            const signedUpload = yield* storage.presignUpload({
              byteSize: 1024,
              filename: "launch hero.png",
              mediaAssetId: MediaAssetId.make("med_1"),
              mimeType: "image/png",
              workspaceId: WorkspaceId.make("ws_media"),
            });
            const roundTripUrl = yield* storage.presignDownload(signedUpload.objectKey, 600);
            expect(roundTripUrl).toContain(signedUpload.objectKey);

            const signedUrl = yield* storage.presignDownload(validKey, 900);
            expect(signedUrl).toContain(validKey);
            if (mode !== "memory") {
              expect(signedUrl).toContain("X-Amz-Algorithm=AWS4-HMAC-SHA256");
              expect(signedUrl).toContain("X-Amz-Signature=");
              expect(signedUrl).toContain("X-Amz-Expires=900");
              if (mode === "live-aws-vhost") {
                expect(signedUrl).toContain(
                  `https://peal-test-media.s3.us-east-1.amazonaws.com/${validKey}`,
                );
                expect(signedUrl).not.toContain("/peal-test-media/workspaces/");
              }
            }

            const dottedUrl = yield* storage.presignDownload(validDottedFilenameKey, 900);
            expect(dottedUrl).toContain(validDottedFilenameKey);

            for (const item of specialKeys) {
              expect(isSafeMediaObjectKey(item.key, "ws_media")).toBe(true);
              const specialUrl = yield* storage.presignDownload(item.key, 900);
              const parsed = new URL(specialUrl);
              expect(parsed.pathname.endsWith(`/${item.encodedPath}`)).toBe(true);
              if (mode === "live-custom-endpoint") {
                yield* verifySigV4Parity({
                  customEndpoint: Option.some("https://s3.us-east-1.amazonaws.com"),
                  key: item.key,
                  signedUrl: specialUrl,
                });
              } else if (mode === "live-aws-vhost") {
                yield* verifySigV4Parity({
                  customEndpoint: Option.none(),
                  key: item.key,
                  signedUrl: specialUrl,
                });
              }
            }

            for (const unsafeKey of rejectedKeys) {
              expect(isSafeMediaObjectKey(unsafeKey)).toBe(false);
              const result = yield* storage.presignDownload(unsafeKey).pipe(Effect.result);
              expect(Result.isFailure(result)).toBe(true);
              if (Result.isFailure(result)) {
                expect(result.failure._tag).toBe("MediaStorageError");
                // Error diagnostics must never emit raw control chars, line separators, or unbounded input.
                expect(
                  /[\u0000-\u001f\u007f-\u009f\u2028\u2029]/u.test(result.failure.reason),
                ).toBe(false);
                expect(result.failure.reason.length).toBeLessThanOrEqual(256);
              }
            }
          });

        yield* assertStoragePresignDownload("live-custom-endpoint").pipe(
          Effect.provide(MediaStorageLive.pipe(Layer.provide(ServerConfigTest()))),
        );
        yield* assertStoragePresignDownload("live-aws-vhost").pipe(
          Effect.provide(
            MediaStorageLive.pipe(Layer.provide(ServerConfigTest({ s3Endpoint: Option.none() }))),
          ),
        );
        yield* assertStoragePresignDownload("memory").pipe(Effect.provide(MediaStorageMemory));
      }),
  );
});

describe("AuthService & Session resolution", () => {
  it.effect(
    "resolves sessions, API keys, MCP tokens, visitors, and fails closed on revoked/unknown credentials",
    () =>
      Effect.gen(function* () {
        const auth = yield* AuthService;
        const wsId = WorkspaceId.make("ws_auth");
        const userId = UserId.make("usr_alice");
        const keyId = ApiKeyId.make("key_1");

        yield* auth.registerSession({
          role: "owner",
          secondFactor: true,
          token: "sess_tok_1",
          userId,
          workspaceId: wsId,
        });
        yield* auth.registerApiKey({
          apiKeyId: keyId,
          revoked: false,
          role: "editor",
          scopes: ["workspace:write"],
          secret: "peal_sk_test_1",
          userId,
          workspaceId: wsId,
        });
        yield* auth.registerMcpToken({
          clientId: "claude-desktop",
          revoked: false,
          role: "editor",
          scopes: ["workspace:read", "ads:propose"],
          token: "peal_mcp_test_1",
          userId,
          workspaceId: wsId,
        });
        yield* auth.registerVisitorToken({
          digest: "sha256_review_1",
          rawToken: "rev_capability_1",
        });

        const fromCookie = yield* auth.resolveHeaders(
          Headers.fromInput({ cookie: "better-auth.session_token=sess_tok_1" }),
        );
        expect(fromCookie._tag).toBe("Member");

        const fromApiKey = yield* auth.resolveHeaders(
          Headers.fromInput({ authorization: "Bearer peal_sk_test_1" }),
        );
        expect(fromApiKey._tag).toBe("Member");
        if (fromApiKey._tag === "Member") {
          expect(fromApiKey.via._tag).toBe("ApiKey");
        }

        const fromMcp = yield* auth.resolveHeaders(
          Headers.fromInput({ authorization: "Bearer peal_mcp_test_1" }),
        );
        expect(fromMcp._tag).toBe("Member");
        if (fromMcp._tag === "Member") {
          expect(fromMcp.via._tag).toBe("OAuthMcp");
        }

        const fromVisitor = yield* auth.resolveHeaders(
          Headers.fromInput({ "x-peal-review-token": "rev_capability_1" }),
        );
        expect(fromVisitor._tag).toBe("Visitor");

        // Cross-workspace revoke does not affect another workspace's API key
        yield* auth.revokeApiKey(WorkspaceId.make("ws_unrelated"), keyId);
        const stillActive = yield* auth.resolveHeaders(
          Headers.fromInput({ authorization: "Bearer peal_sk_test_1" }),
        );
        expect(stillActive._tag).toBe("Member");

        // Revoking the API key in its owning workspace immediately blocks subsequent requests
        yield* auth.revokeApiKey(wsId, keyId);
        const revokedExit = yield* Effect.exit(
          auth.resolveHeaders(Headers.fromInput({ authorization: "Bearer peal_sk_test_1" })),
        );
        expect(Exit.isFailure(revokedExit)).toBe(true);

        // Missing headers fail closed
        const unauthExit = yield* Effect.exit(auth.resolveHeaders(Headers.empty));
        expect(Exit.isFailure(unauthExit)).toBe(true);
      }).pipe(Effect.provide(AuthServiceMemory)),
  );
});

describe("Distilled Mailer (Resend), PostHog telemetry, and Stripe PaymentProvider", () => {
  it.effect(
    "delivers emails via @distilled.cloud/resend, erases PostHog persons, and executes Stripe cancel/detach via BillingApi",
    () =>
      Effect.gen(function* () {
        const callsRef = yield* Ref.make<readonly string[]>([]);

        const fakeHttp = PublicHttpFake((request) =>
          Effect.gen(function* () {
            yield* Ref.update(callsRef, (items) => [...items, `${request.method} ${request.url}`]);

            if (request.url.includes("api.resend.com/emails")) {
              return { body: '{"id":"re_synthetic_1"}', status: 200 };
            }

            if (request.url.includes("/persons/bulk_delete")) {
              return { body: "{}", status: 200 };
            }

            if (request.url.includes("api.stripe.com/v1/subscriptions/sub_1")) {
              return {
                body: JSON.stringify({
                  cancel_at_period_end: true,
                  id: "sub_1",
                  object: "subscription",
                  status: "active",
                }),
                status: 200,
              };
            }

            if (request.url.includes("api.stripe.com/v1/customers/cus_1/payment_methods")) {
              return {
                body: JSON.stringify({
                  data: [{ id: "pm_1", object: "payment_method", type: "card" }],
                  has_more: false,
                  object: "list",
                  url: "/v1/customers/cus_1/payment_methods",
                }),
                status: 200,
              };
            }

            if (request.url.includes("api.stripe.com/v1/payment_methods/pm_1/detach")) {
              return {
                body: JSON.stringify({ id: "pm_1", object: "payment_method", type: "card" }),
                status: 200,
              };
            }

            return { body: '{"status":1}', status: 200 };
          }),
        );

        const config = ServerConfigTest({
          billingEnabled: true,
          posthogApiKey: Option.some(Redacted.make("phx_test_personal_key")),
          posthogProjectId: Option.some("12345"),
          posthogPublicKey: Option.some("phc_test_public_key"),
          resendApiKey: Option.some(Redacted.make("re_test_key")),
          stripeApiKey: Option.some(Redacted.make("sk_test_key")),
        });

        const baseInfra = Layer.mergeAll(AuthServiceMemory, config, fakeHttp);
        const liveServices = Layer.mergeAll(MailerLive, PostHogServiceLive).pipe(
          Layer.provide(baseInfra),
        );

        const publishMem = makePublishDispatcherMemory();
        const adExecMem = makeAdExecutorMemory();
        const runtime = makePealRuntimeInMemory({ manual: true });
        const externals = Layer.mergeAll(
          SessionLive,
          ErasureNotifierLive,
          ReconnectAlertsLive,
          StripePaymentProviderLive,
          publishMem.layer,
          adExecMem.layer,
        ).pipe(Layer.provide(Layer.mergeAll(baseInfra, liveServices)));

        const fullLayer = Layer.mergeAll(
          baseInfra,
          liveServices,
          runtime.layer.pipe(Layer.provide(externals)),
        );

        yield* Effect.gen(function* () {
          const auth = yield* AuthService;
          const mailer = yield* Mailer;
          const posthog = yield* PostHogService;
          const billing = yield* PealApi.Client;
          const billingAggregate = yield* BillingAccount;

          const wsId = WorkspaceId.make("ws_stripe_1");
          const ownerId = UserId.make("usr_alice");

          yield* auth.registerSession({
            role: "owner",
            secondFactor: true,
            token: "stripe_owner",
            userId: ownerId,
            workspaceId: wsId,
          });
          const ownerHeaders = Headers.fromInput({ authorization: "Bearer stripe_owner" });

          const sent = yield* mailer.send({
            email: {
              batchTitle: "Week of Dec 16",
              kind: "reviewBatchReady",
              postCount: 4,
              reviewUrl: "https://app.peal.example/review/tok_1",
              workspaceName: "Northwind",
            },
            to: "client@northwind.example",
          });
          expect(sent.id).toBe("re_synthetic_1");

          yield* posthog.capture({
            distinctId: "usr_alice",
            event: "review_batch_shared",
            posthogSessionId: "ph_sess_42",
            workspaceId: wsId,
          });

          const erased = yield* posthog.erasePerson("usr_alice");
          expect(erased).toBe(true);

          // System billing lifecycle initializes & applies verified Stripe plan tier,
          // then human owner executes 1-click cancel & card removal via PealApi!
          yield* billingAggregate
            .send(new InitializeBilling({ billingEnabled: true, workspaceId: wsId }))
            .pipe(Effect.provideService(CurrentActor, system("workspace-init")));
          yield* billingAggregate
            .send(
              new ChangePlanTier({
                hasPaymentMethod: true,
                stripeCustomerId: "cus_1",
                stripeSubscriptionId: "sub_1",
                tier: "pro",
                workspaceId: wsId,
              }),
            )
            .pipe(Effect.provideService(CurrentActor, system("stripe-webhook")));
          yield* billing.CancelSubscription(
            new CancelSubscription({ cancelImmediately: false, workspaceId: wsId }),
            { headers: ownerHeaders },
          );
          yield* billing.RemovePaymentMethod(new RemovePaymentMethod({ workspaceId: wsId }), {
            headers: ownerHeaders,
          });
          yield* runtime.control.drain;
        }).pipe(Effect.provide(fullLayer));

        const calls = yield* Ref.get(callsRef);
        expect(calls.some((call) => call.includes("api.resend.com/emails"))).toBe(true);
        expect(calls.some((call) => call.includes("/capture/"))).toBe(true);
        expect(calls.some((call) => call.includes("/persons/bulk_delete"))).toBe(true);
        expect(calls.some((call) => call.includes("/v1/subscriptions/sub_1"))).toBe(true);
        expect(calls.some((call) => call.includes("/v1/payment_methods/pm_1/detach"))).toBe(true);
      }),
  );
});

describe("Full 7-model PealRuntimeMemory integration", () => {
  it.effect(
    "runs Access, Accounts, Ads, health correlation, reconnect alerts, and GDPR erasure end to end",
    () => {
      const paymentsMem = makePaymentProviderMemory();
      const publishMem = makePublishDispatcherMemory();
      const adExecMem = makeAdExecutorMemory();
      const runtime = makePealRuntimeInMemory({ manual: true });

      const infraLayer = Layer.mergeAll(
        AuthServiceMemory,
        MailerMemory,
        PostHogServiceMemory,
        ServerConfigTest(),
      );

      const externalsLayer = Layer.mergeAll(
        SessionLive,
        ErasureNotifierLive,
        ReconnectAlertsLive,
        paymentsMem.layer,
        publishMem.layer,
        adExecMem.layer,
      ).pipe(Layer.provide(infraLayer));

      const runtimeLayer = Layer.mergeAll(
        infraLayer,
        runtime.layer.pipe(Layer.provide(externalsLayer)),
      );

      return Effect.gen(function* () {
        const auth = yield* AuthService;
        const mailer = yield* Mailer;
        const posthog = yield* PostHogService;
        const peal = yield* PealApi.Client;
        const access = peal;
        const accounts = peal;
        const ads = peal;

        const wsId = WorkspaceId.make("ws_e2e_1");
        const ownerId = UserId.make("usr_owner_1");
        const socialId = SocialAccountId.make("soc_li_1");
        const adAccId = AdAccountId.make("ad_meta_1");
        const propId = AdChangeProposalId.make("prop_1");

        yield* auth.registerSession({
          secondFactor: true,
          token: "person_sess",
          userId: ownerId,
        });
        yield* auth.registerSession({
          role: "owner",
          secondFactor: true,
          token: "owner_sess",
          userId: ownerId,
          workspaceId: wsId,
        });

        const personHeaders = Headers.fromInput({ authorization: "Bearer person_sess" });
        const ownerHeaders = Headers.fromInput({
          authorization: "Bearer owner_sess",
          "x-posthog-session-id": "ph_sess_live_99",
        });

        const health = yield* handleHealthCheck(ownerHeaders);
        expect(health.ok).toBe(true);
        expect(health.models.length).toBe(7);
        expect(health.posthogSessionId).toBe("ph_sess_live_99");

        // 1. Access: create workspace via human Person session
        const created = yield* access.CreateWorkspace(
          new CreateWorkspace({
            name: "Northwind Studio",
            ownerId,
            slug: "northwind-studio",
            timeZone: TimeZone.make("America/New_York"),
            workspaceId: wsId,
          }),
          { headers: personHeaders },
        );
        expect(created.reply.workspaceId).toBe(wsId);

        // 2. Accounts: connect social account and trigger expiring-token reconnect email
        yield* accounts.ConnectSocialAccount(
          new ConnectSocialAccount({
            displayName: "Northwind LinkedIn",
            externalAccountId: "urn:li:organization:1001",
            handle: "@northwind",
            loginKind: null,
            platform: "linkedin",
            socialAccountId: socialId,
            tokenExpiresAt: DateTime.makeUnsafe("2026-12-17T00:00:00Z"),
            vaultRef: "vault/li/1",
            workspaceId: wsId,
          }),
          { headers: ownerHeaders },
        );

        yield* accounts.MarkTokenExpiringSoon(
          new MarkTokenExpiringSoon({
            expiresAt: DateTime.makeUnsafe("2026-12-17T00:00:00Z"),
            socialAccountId: socialId,
            workspaceId: wsId,
          }),
          { headers: ownerHeaders },
        );
        yield* runtime.control.drain;

        const connectionsView = yield* accounts.WorkspaceConnections.get(wsId, {
          headers: ownerHeaders,
        });
        expect(connectionsView?.connections[socialId]?.status).toBe("expiringSoon");

        const sentEmails = yield* mailer.getSentEmails;
        expect(sentEmails.some((sent) => sent.email.kind === "accountReconnectRequired")).toBe(
          true,
        );
        // Owners read what they called the workspace, not its ID.
        expect(
          pipe(
            sentEmails,
            Array.map(({ email }) => email),
            Array.filter((email) => email.kind === "accountReconnectRequired"),
            Array.map((email) => email.workspaceName),
          ),
        ).not.toContain(String(wsId));

        // 3. Ads: connect ad account, enable human-approved writes with cap, propose & approve change
        yield* ads.ConnectAdAccount(
          new ConnectAdAccount({
            adAccountId: adAccId,
            currency: "USD",
            defaultAttributionWindow: "1d_view_7d_click",
            displayName: "Northwind Meta Ads",
            externalAccountId: "act_123456",
            network: "meta",
            vaultRef: "vault/meta/1",
            workspaceId: wsId,
          }),
          { headers: ownerHeaders },
        );
        yield* syncIdleAdAccount(wsId, adAccId);
        yield* ads.ConfigureAdAccountWrites(
          new ConfigureAdAccountWrites({
            adAccountId: adAccId,
            dailyBudgetCapCents: 20_000,
            enableWrites: true,
            monthlySpendCeilingCents: 300_000,
            workspaceId: wsId,
          }),
          { headers: ownerHeaders },
        );
        yield* ads.ProposeAdChange(
          new ProposeAdChange({
            adAccountId: adAccId,
            campaignId: null,
            currentValue: "$50/day",
            estimatedDailySpendDeltaCents: 2_500,
            field: "daily_budget",
            kind: "updateBudget",
            linkedPostId: null,
            network: "meta",
            proposalId: propId,
            proposedDailyBudgetCents: 7_500,
            proposedValue: "$75/day",
            rationale: "ROAS above 3.2x for 7 days",
            targetRef: "camp_101",
            workspaceId: wsId,
          }),
          { headers: ownerHeaders },
        );
        yield* runtime.control.drain;
        yield* ads.ApproveAdChange(
          new ApproveAdChange({
            adAccountId: adAccId,
            expectedDailyBudgetCents: 7_500,
            proposalId: propId,
            remainingDaysInMonth: 15,
            workspaceId: wsId,
          }),
          { headers: ownerHeaders },
        );
        yield* runtime.control.drain;

        const adExecs = yield* adExecMem.getExecutions();
        expect(
          adExecs.some(
            (execution) => execution.proposalId === propId && execution.kind === "applyAndVerify",
          ),
        ).toBe(true);

        // 4. GDPR Workspace Erasure triggers PostHog person deletion via ErasureNotifierLive
        yield* access.EraseWorkspace(
          new EraseWorkspace({
            workspaceId: wsId,
          }),
          { headers: ownerHeaders },
        );
        yield* runtime.control.drain;
        const wsView = yield* access.WorkspaceMembers.get(wsId, {
          headers: ownerHeaders,
        });
        expect(wsView?.erased).toBe(true);

        const erasures = yield* posthog.getErasures;
        expect(erasures).toContain(ownerId);
      }).pipe(Effect.provide(runtimeLayer));
    },
  );
});
