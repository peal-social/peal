import {
  BadGateway,
  BadRequest,
  Conflict,
  Forbidden,
  GatewayTimeout,
  InternalServerError,
  Locked,
  NotFound,
  ServiceUnavailable,
  TooManyRequests,
  Unauthorized,
  UnprocessableEntity,
} from "@distilled.cloud/core/errors";
import { describe, expect, it } from "@effect/vitest";
import { CreateWorkspace, PealApi } from "@peal/domain";
import { UserId, WorkspaceId } from "@peal/shared/Ids";
import { TimeZone } from "@peal/shared/TimeZone";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as Headers from "effect/http/Headers";
import type * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as HttpRouter from "effect/http/HttpRouter";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import * as TestClock from "effect/testing/TestClock";
import { AdAdapterRegistry } from "../src/adapters/ads/AdAdapter.ts";
import {
  AdAdapterRegistryLive,
  AdExecutorLive,
  SocialAdapterRegistryLive,
} from "../src/adapters/Registry.ts";
import {
  SocialAdapterError,
  SocialAdapterRegistry,
  classifyDistilledError,
  pollUntilReady,
} from "../src/adapters/social/SocialAdapter.ts";
import { AuthService, AuthServiceLive, SessionLive } from "../src/auth/AuthService.ts";
import { PealBetterAuthLive } from "../src/auth/EnterpriseAuth.ts";
import { AdCredentialStoreVaultLive, TokenVault, TokenVaultLive } from "../src/auth/TokenVault.ts";
import { makePaymentProviderMemory } from "../src/billing/StripePaymentProvider.ts";
import { ServerConfigTest } from "../src/config/ServerConfig.ts";
import { OperationalStore, OperationalStoreMemory } from "../src/db/OperationalStore.ts";
import {
  OAuthProfileLookupError,
  formatOAuthStateSetCookie,
  parseOAuthTokenResponse,
  resolveAdAccountProfiles,
  resolveSocialProfiles,
} from "../src/http/OAuthConnectRoutes.ts";
import { PealFullServerRoutes } from "../src/http/PealHttpServer.ts";
import { MailerMemory, ReconnectAlertsLive } from "../src/mail/Mailer.ts";
import { MediaStorageMemory } from "../src/media/MediaStorage.ts";
import { PublicHttp, PublicHttpFake } from "../src/outbound/PublicHttp.ts";
import { makePealRuntimeInMemory } from "../src/runtime/PealRuntime.ts";
import { PostHogServiceMemory } from "../src/telemetry/PostHogService.ts";
import { ErasureCascadeLive } from "../src/workers/ErasureWorker.ts";
import { PublishDispatcherLive } from "../src/workers/PostDispatchWorker.ts";
import { matchesRoute, matchesRoutePrefix } from "./mock-url.ts";

const makeTestCreds = (externalAccountId: string, handle: string) => ({
  accessToken: Redacted.make("tok_synthetic_hardening"),
  externalAccountId,
  handle,
});

const decodeRequestBody = (request: HttpClientRequest.HttpClientRequest): string =>
  request.body._tag === "Uint8Array" ? new TextDecoder().decode(request.body.body) : "";

const advancePollingClock = (steps: number) =>
  Effect.gen(function* () {
    for (let index = 0; index < steps; index += 1) {
      yield* TestClock.adjust(Duration.seconds(5));
    }
  });

describe("classifyDistilledError structured @distilled.cloud error classification", () => {
  it("classifies real @distilled.cloud/core/errors instances by structured _tag", () => {
    expect(classifyDistilledError("x", new Unauthorized({ message: "bad token" })).kind).toBe(
      "auth_expired",
    );
    expect(classifyDistilledError("x", new Forbidden({ message: "denied" })).kind).toBe(
      "auth_expired",
    );
    expect(classifyDistilledError("instagram", new TooManyRequests({ message: "slow" })).kind).toBe(
      "rate_limited",
    );
    expect(classifyDistilledError("threads", new BadRequest({ message: "nope" })).kind).toBe(
      "content_rejected",
    );
    expect(
      classifyDistilledError("linkedin", new UnprocessableEntity({ message: "schema" })).kind,
    ).toBe("content_rejected");
    expect(classifyDistilledError("facebook", new Conflict({ message: "dup" })).kind).toBe(
      "content_rejected",
    );
    expect(classifyDistilledError("youtube", new NotFound({ message: "gone" })).kind).toBe(
      "content_rejected",
    );
  });

  it("classifies structured status objects and new string fallbacks", () => {
    expect(classifyDistilledError("x", { message: "err", status: 403 }).kind).toBe("auth_expired");
    expect(classifyDistilledError("x", { message: "err", status: 429 }).kind).toBe("rate_limited");
    expect(classifyDistilledError("x", { message: "err", status: 422 }).kind).toBe(
      "content_rejected",
    );
    expect(classifyDistilledError("x", "TooManyRequests from upstream").kind).toBe("rate_limited");
    expect(classifyDistilledError("x", "Forbidden by policy").kind).toBe("auth_expired");
    expect(classifyDistilledError("x", "BadRequest payload").kind).toBe("content_rejected");
    expect(classifyDistilledError("x", "Unprocessable entity").kind).toBe("content_rejected");
  });

  it("maps retryable 5xx/locked @distilled.cloud tags to network_error and checks rate limits before oauth", () => {
    expect(classifyDistilledError("x", new Locked({ message: "Invalid upload lock" })).kind).toBe(
      "network_error",
    );
    expect(
      classifyDistilledError(
        "instagram",
        new InternalServerError({ message: "Invalid upstream response" }),
      ).kind,
    ).toBe("network_error");
    expect(
      classifyDistilledError("linkedin", new BadGateway({ message: "OAuth upstream error" })).kind,
    ).toBe("network_error");
    expect(
      classifyDistilledError(
        "threads",
        new ServiceUnavailable({ message: "Access token service busy" }),
      ).kind,
    ).toBe("network_error");
    expect(
      classifyDistilledError("youtube", new GatewayTimeout({ message: "OAuth gateway timeout" }))
        .kind,
    ).toBe("network_error");

    expect(classifyDistilledError("x", "OAuth rate limit exceeded").kind).toBe("rate_limited");
    expect(classifyDistilledError("x", "429 Too Many Requests for OAuth access token").kind).toBe(
      "rate_limited",
    );
    expect(classifyDistilledError("x", "OAuth TooManyRequests").kind).toBe("rate_limited");
  });
});

describe("pollUntilReady and fail-closed video polling", () => {
  it.effect("propagates terminal auth errors immediately without retrying", () =>
    Effect.gen(function* () {
      let attempts = 0;
      const exit = yield* pollUntilReady({
        label: "test container",
        maxAttempts: 5,
        platform: "instagram",
        poll: () => {
          attempts += 1;
          return Effect.fail(
            new SocialAdapterError({
              kind: "auth_expired",
              platform: "instagram",
              reason: "Forbidden: token expired",
            }),
          );
        },
      }).pipe(Effect.exit);

      expect(Exit.isFailure(exit)).toBe(true);
      expect(attempts).toBe(1);
      if (Exit.isFailure(exit)) {
        const failure = exit.cause.reasons[0];
        expect(failure?._tag === "Fail" && failure.error.kind).toBe("auth_expired");
      }
    }),
  );

  it.effect("retries transient errors and succeeds when ready", () =>
    Effect.gen(function* () {
      let attempts = 0;
      const fiber = yield* Effect.forkChild(
        pollUntilReady({
          label: "transient container",
          maxAttempts: 4,
          platform: "threads",
          poll: () => {
            attempts += 1;
            if (attempts === 1) {
              return Effect.fail(
                new SocialAdapterError({
                  kind: "network_error",
                  platform: "threads",
                  reason: "timeout",
                }),
              );
            }
            if (attempts === 2) {
              return Effect.fail(
                new SocialAdapterError({
                  kind: "rate_limited",
                  platform: "threads",
                  reason: "429",
                }),
              );
            }
            return Effect.succeed({ _tag: "done" as const, value: "ready_id" });
          },
        }),
      );

      yield* advancePollingClock(4);
      const value = yield* Fiber.join(fiber);
      expect(value).toBe("ready_id");
      expect(attempts).toBe(3);
    }),
  );

  it.effect("fails with retryable pre_publish_error when polling exhausts attempts", () =>
    Effect.gen(function* () {
      let attempts = 0;
      const fiber = yield* Effect.forkChild(
        pollUntilReady({
          label: "stuck container",
          maxAttempts: 3,
          platform: "instagram",
          poll: () => {
            attempts += 1;
            return Effect.succeed({ _tag: "pending" as const });
          },
        }),
      );

      yield* advancePollingClock(5);
      const exit = yield* Fiber.await(fiber);
      expect(attempts).toBe(3);
      expect(Exit.isFailure(exit)).toBe(true);
      if (Exit.isFailure(exit)) {
        const failure = exit.cause.reasons[0];
        expect(failure?._tag === "Fail" && failure.error.kind).toBe("pre_publish_error");
      }
    }),
  );

  it.effect(
    "Instagram carousel polls video children BEFORE creating parent CAROUSEL container and never treats undefined status_code as FINISHED",
    () =>
      Effect.gen(function* () {
        const events: string[] = [];
        let igCounter = 0;
        let pollChildCalls = 0;

        const fakeHttp = PublicHttpFake((request) => {
          if (request.url.includes("/media_publish")) {
            events.push("publish");
            return { body: JSON.stringify({ id: "ig_pub_carousel_1" }), status: 200 };
          }
          if (request.url.includes("/media") && request.method === "POST") {
            const body = decodeRequestBody(request);
            igCounter += 1;
            const id = body.includes("CAROUSEL") ? "ig_parent_1" : `ig_child_${String(igCounter)}`;
            events.push(`create:${id}`);
            return { body: JSON.stringify({ id }), status: 200 };
          }
          if (request.url.includes("ig_child_1") && request.method === "GET") {
            pollChildCalls += 1;
            events.push(`poll:ig_child_1:${String(pollChildCalls)}`);
            return {
              body: JSON.stringify({
                id: "ig_child_1",
                status_code: pollChildCalls >= 2 ? "FINISHED" : "IN_PROGRESS",
              }),
              status: 200,
            };
          }
          if (request.url.includes("ig_parent_1") && request.method === "GET") {
            events.push("poll:ig_parent_1");
            return {
              body: JSON.stringify({ id: "ig_parent_1", status_code: "FINISHED" }),
              status: 200,
            };
          }
          return { body: "{}", status: 200 };
        });

        yield* Effect.gen(function* () {
          const registry = yield* SocialAdapterRegistry;
          const ig = registry.get("instagram");
          const fiber = yield* Effect.forkChild(
            ig.publish({
              credentials: makeTestCreds("17841400001", "@northwind"),
              media: [
                {
                  byteSize: 2_000_000,
                  mimeType: "video/mp4",
                  url: "https://cdn.peal.example/clip.mp4",
                },
                {
                  byteSize: 500_000,
                  mimeType: "image/png",
                  url: "https://cdn.peal.example/slide.png",
                },
              ],
              targetOptions: { platform: "instagram" },
              text: "Mixed carousel",
            }),
          );
          yield* advancePollingClock(5);
          const result = yield* Fiber.join(fiber);
          expect(result.externalPostId).toBe("ig_pub_carousel_1");

          const childReadyIdx = events.indexOf("poll:ig_child_1:2");
          const parentCreateIdx = events.indexOf("create:ig_parent_1");
          expect(childReadyIdx).toBeGreaterThan(-1);
          expect(parentCreateIdx).toBeGreaterThan(childReadyIdx);
        }).pipe(Effect.provide(SocialAdapterRegistryLive.pipe(Layer.provideMerge(fakeHttp))));

        // Undefined status_code must NEVER be treated as FINISHED
        const undefinedStatusHttp = PublicHttpFake((request) => {
          if (request.url.includes("/media_publish")) {
            return { body: JSON.stringify({ id: "should_not_publish" }), status: 200 };
          }
          if (request.url.includes("/media") && request.method === "POST") {
            return { body: JSON.stringify({ id: "ig_undef_1" }), status: 200 };
          }
          if (request.url.includes("ig_undef_1") && request.method === "GET") {
            return { body: JSON.stringify({ id: "ig_undef_1" }), status: 200 };
          }
          return { body: "{}", status: 200 };
        });

        yield* Effect.gen(function* () {
          const registry = yield* SocialAdapterRegistry;
          const ig = registry.get("instagram");
          const fiber = yield* Effect.forkChild(
            ig.publish({
              credentials: makeTestCreds("17841400001", "@northwind"),
              media: [
                {
                  byteSize: 2_000_000,
                  mimeType: "video/mp4",
                  url: "https://cdn.peal.example/reel.mp4",
                },
              ],
              targetOptions: { platform: "instagram" },
              text: "Reel without status_code",
            }),
          );
          yield* advancePollingClock(40);
          const exit = yield* Fiber.await(fiber);
          expect(Exit.isFailure(exit)).toBe(true);
          if (Exit.isFailure(exit)) {
            const failure = exit.cause.reasons[0];
            expect(failure?._tag === "Fail" && failure.error.kind).toBe("pre_publish_error");
          }
        }).pipe(
          Effect.provide(SocialAdapterRegistryLive.pipe(Layer.provideMerge(undefinedStatusHttp))),
        );
      }),
  );

  it.effect(
    "Threads carousel polls video children BEFORE creating parent CAROUSEL container and propagates 403 immediately",
    () =>
      Effect.gen(function* () {
        const events: string[] = [];
        let thCounter = 0;

        const fakeHttp = PublicHttpFake((request) => {
          if (request.url.includes("/threads_publish")) {
            events.push("publish");
            return { body: JSON.stringify({ id: "th_pub_1" }), status: 200 };
          }
          if (request.url.includes("/threads") && request.method === "POST") {
            const payload = `${request.url} ${decodeRequestBody(request)}`;
            thCounter += 1;
            const id = payload.includes("CAROUSEL")
              ? "th_parent_1"
              : `th_child_${String(thCounter)}`;
            events.push(`create:${id}`);
            return { body: JSON.stringify({ id }), status: 200 };
          }
          if (request.url.includes("th_child_1") && request.method === "GET") {
            events.push("poll:th_child_1");
            return { body: JSON.stringify({ id: "th_child_1", status: "FINISHED" }), status: 200 };
          }
          if (request.url.includes("th_parent_1") && request.method === "GET") {
            events.push("poll:th_parent_1");
            return { body: JSON.stringify({ id: "th_parent_1", status: "FINISHED" }), status: 200 };
          }
          return { body: "{}", status: 200 };
        });

        yield* Effect.gen(function* () {
          const registry = yield* SocialAdapterRegistry;
          const th = registry.get("threads");
          const fiber = yield* Effect.forkChild(
            th.publish({
              credentials: makeTestCreds("th_user_1", "@northwind"),
              media: [
                {
                  byteSize: 2_000_000,
                  mimeType: "video/mp4",
                  url: "https://cdn.peal.example/clip.mp4",
                },
                {
                  byteSize: 500_000,
                  mimeType: "image/png",
                  url: "https://cdn.peal.example/slide.png",
                },
              ],
              targetOptions: { platform: "threads" },
              text: "Threads mixed carousel",
            }),
          );
          yield* advancePollingClock(5);
          const result = yield* Fiber.join(fiber);
          expect(result.externalPostId).toBe("th_pub_1");
          expect(events.indexOf("poll:th_child_1")).toBeLessThan(
            events.indexOf("create:th_parent_1"),
          );
        }).pipe(Effect.provide(SocialAdapterRegistryLive.pipe(Layer.provideMerge(fakeHttp))));

        let authPollAttempts = 0;
        const forbiddenHttp = PublicHttpFake((request) => {
          if (request.url.includes("/threads") && request.method === "POST") {
            return { body: JSON.stringify({ id: "th_vid_403" }), status: 200 };
          }
          if (request.url.includes("th_vid_403") && request.method === "GET") {
            authPollAttempts += 1;
            return { body: JSON.stringify({ error: { message: "Forbidden" } }), status: 403 };
          }
          return { body: "{}", status: 200 };
        });

        yield* Effect.gen(function* () {
          const registry = yield* SocialAdapterRegistry;
          const th = registry.get("threads");
          const fiber = yield* Effect.forkChild(
            th.publish({
              credentials: makeTestCreds("th_user_1", "@northwind"),
              media: [
                {
                  byteSize: 2_000_000,
                  mimeType: "video/mp4",
                  url: "https://cdn.peal.example/clip.mp4",
                },
              ],
              targetOptions: { platform: "threads" },
              text: "Should abort on 403",
            }),
          );
          yield* advancePollingClock(10);
          const exit = yield* Fiber.await(fiber);
          expect(Exit.isFailure(exit)).toBe(true);
          expect(authPollAttempts).toBe(1);
          if (Exit.isFailure(exit)) {
            const failure = exit.cause.reasons[0];
            expect(failure?._tag === "Fail" && failure.error.kind).toBe("auth_expired");
          }
        }).pipe(Effect.provide(SocialAdapterRegistryLive.pipe(Layer.provideMerge(forbiddenHttp))));
      }),
  );

  it.effect(
    "X chunked video upload fails with retryable pre_publish_error if transcoding never finishes",
    () =>
      Effect.gen(function* () {
        let tweetCalled = false;
        const fakeHttp = PublicHttpFake((request) => {
          if (request.url.startsWith("https://cdn.peal.example/")) {
            return {
              body: "video-bytes",
              headers: { "content-type": "video/mp4" },
              status: 200,
            };
          }
          if (request.url.includes("api.x.com/2/media/upload/initialize")) {
            return { body: JSON.stringify({ data: { id: "x_vid_1" } }), status: 200 };
          }
          if (request.url.includes("append")) {
            return { body: "{}", status: 204 };
          }
          if (request.url.includes("finalize")) {
            return {
              body: JSON.stringify({
                data: { id: "x_vid_1", processing_info: { check_after_secs: 1, state: "pending" } },
              }),
              status: 200,
            };
          }
          if (request.url.includes("api.x.com/2/media/upload") && request.method === "GET") {
            return {
              body: JSON.stringify({
                data: {
                  id: "x_vid_1",
                  processing_info: { check_after_secs: 1, state: "in_progress" },
                },
              }),
              status: 200,
            };
          }
          if (request.url.includes("api.x.com/2/tweets") && request.method === "POST") {
            tweetCalled = true;
            return { body: JSON.stringify({ data: { id: "tw_bad" } }), status: 201 };
          }
          return { body: "{}", status: 200 };
        });

        yield* Effect.gen(function* () {
          const registry = yield* SocialAdapterRegistry;
          const xAdapter = registry.get("x");
          const fiber = yield* Effect.forkChild(
            xAdapter.publish({
              credentials: makeTestCreds("x_user_1", "@northwind"),
              media: [
                {
                  byteSize: 11,
                  mimeType: "video/mp4",
                  url: "https://cdn.peal.example/vid.mp4",
                },
              ],
              targetOptions: { platform: "x" },
              text: "Video still processing",
            }),
          );
          yield* advancePollingClock(20);
          const exit = yield* Fiber.await(fiber);
          expect(Exit.isFailure(exit)).toBe(true);
          expect(tweetCalled).toBe(false);
          if (Exit.isFailure(exit)) {
            const failure = exit.cause.reasons[0];
            expect(failure?._tag === "Fail" && failure.error.kind).toBe("pre_publish_error");
          }
        }).pipe(Effect.provide(SocialAdapterRegistryLive.pipe(Layer.provideMerge(fakeHttp))));
      }),
  );

  it.effect(
    "X chunked video upload succeeds when STATUS omits processing_info with a valid media id, and stays pending when data is omitted",
    () =>
      Effect.gen(function* () {
        let tweetCalled = false;
        const readyHttp = PublicHttpFake((request) => {
          if (request.url.startsWith("https://cdn.peal.example/")) {
            return {
              body: "video-bytes",
              headers: { "content-type": "video/mp4" },
              status: 200,
            };
          }
          if (request.url.includes("api.x.com/2/media/upload/initialize")) {
            return { body: JSON.stringify({ data: { id: "x_vid_ready" } }), status: 200 };
          }
          if (request.url.includes("append")) {
            return { body: "{}", status: 204 };
          }
          if (request.url.includes("finalize")) {
            return {
              body: JSON.stringify({
                data: {
                  id: "x_vid_ready",
                  processing_info: { check_after_secs: 1, state: "pending" },
                },
              }),
              status: 200,
            };
          }
          if (request.url.includes("api.x.com/2/media/upload") && request.method === "GET") {
            return {
              body: JSON.stringify({ data: { id: "x_vid_ready" } }),
              status: 200,
            };
          }
          if (request.url.includes("api.x.com/2/tweets") && request.method === "POST") {
            tweetCalled = true;
            return { body: JSON.stringify({ data: { id: "tw_vid_ok" } }), status: 201 };
          }
          return { body: "{}", status: 200 };
        });

        yield* Effect.gen(function* () {
          const registry = yield* SocialAdapterRegistry;
          const xAdapter = registry.get("x");
          const fiber = yield* Effect.forkChild(
            xAdapter.publish({
              credentials: makeTestCreds("x_user_1", "@northwind"),
              media: [
                {
                  byteSize: 11,
                  mimeType: "video/mp4",
                  url: "https://cdn.peal.example/ready.mp4",
                },
              ],
              targetOptions: { platform: "x" },
              text: "Video finished without processing_info",
            }),
          );
          yield* advancePollingClock(3);
          const result = yield* Fiber.join(fiber);
          expect(tweetCalled).toBe(true);
          expect(result.externalPostId).toBe("tw_vid_ok");
        }).pipe(Effect.provide(SocialAdapterRegistryLive.pipe(Layer.provideMerge(readyHttp))));

        let missingDataTweetCalled = false;
        const missingDataHttp = PublicHttpFake((request) => {
          if (request.url.startsWith("https://cdn.peal.example/")) {
            return {
              body: "video-bytes",
              headers: { "content-type": "video/mp4" },
              status: 200,
            };
          }
          if (request.url.includes("api.x.com/2/media/upload/initialize")) {
            return { body: JSON.stringify({ data: { id: "x_vid_empty" } }), status: 200 };
          }
          if (request.url.includes("append")) {
            return { body: "{}", status: 204 };
          }
          if (request.url.includes("finalize")) {
            return {
              body: JSON.stringify({
                data: {
                  id: "x_vid_empty",
                  processing_info: { check_after_secs: 1, state: "pending" },
                },
              }),
              status: 200,
            };
          }
          if (request.url.includes("api.x.com/2/media/upload") && request.method === "GET") {
            return { body: JSON.stringify({}), status: 200 };
          }
          if (request.url.includes("api.x.com/2/tweets") && request.method === "POST") {
            missingDataTweetCalled = true;
            return { body: JSON.stringify({ data: { id: "tw_bad" } }), status: 201 };
          }
          return { body: "{}", status: 200 };
        });

        yield* Effect.gen(function* () {
          const registry = yield* SocialAdapterRegistry;
          const xAdapter = registry.get("x");
          const fiber = yield* Effect.forkChild(
            xAdapter.publish({
              credentials: makeTestCreds("x_user_1", "@northwind"),
              media: [
                {
                  byteSize: 11,
                  mimeType: "video/mp4",
                  url: "https://cdn.peal.example/empty.mp4",
                },
              ],
              targetOptions: { platform: "x" },
              text: "Video status with no data",
            }),
          );
          yield* advancePollingClock(20);
          const exit = yield* Fiber.await(fiber);
          expect(Exit.isFailure(exit)).toBe(true);
          expect(missingDataTweetCalled).toBe(false);
          if (Exit.isFailure(exit)) {
            const failure = exit.cause.reasons[0];
            expect(failure?._tag === "Fail" && failure.error.kind).toBe("pre_publish_error");
          }
        }).pipe(
          Effect.provide(SocialAdapterRegistryLive.pipe(Layer.provideMerge(missingDataHttp))),
        );
      }),
  );

  it.effect("Bluesky video polling fails with retryable pre_publish_error on timeout", () =>
    Effect.gen(function* () {
      const fakeHttp = PublicHttpFake((request) => {
        if (request.url.startsWith("https://cdn.peal.example/")) {
          return {
            body: "video-bytes",
            headers: { "content-type": "video/mp4" },
            status: 200,
          };
        }
        if (request.url.includes("app.bsky.video.uploadVideo")) {
          return {
            body: JSON.stringify({ jobId: "job_stuck_1", state: "JOB_STATE_CREATED" }),
            status: 200,
          };
        }
        if (request.url.includes("app.bsky.video.getJobStatus")) {
          return {
            body: JSON.stringify({
              jobStatus: { did: "did:plc:nw", jobId: "job_stuck_1", state: "JOB_STATE_CREATED" },
            }),
            status: 200,
          };
        }
        return { body: "{}", status: 200 };
      });

      yield* Effect.gen(function* () {
        const registry = yield* SocialAdapterRegistry;
        const bsky = registry.get("bluesky");
        const fiber = yield* Effect.forkChild(
          bsky.publish({
            credentials: makeTestCreds("did:plc:nw", "nw.bsky.social"),
            media: [
              {
                byteSize: 11,
                mimeType: "video/mp4",
                url: "https://cdn.peal.example/vid.mp4",
              },
            ],
            targetOptions: { platform: "bluesky" },
            text: "Bluesky stuck video",
          }),
        );
        yield* advancePollingClock(40);
        const exit = yield* Fiber.await(fiber);
        expect(Exit.isFailure(exit)).toBe(true);
        if (Exit.isFailure(exit)) {
          const failure = exit.cause.reasons[0];
          expect(failure?._tag === "Fail" && failure.error.kind).toBe("pre_publish_error");
        }
      }).pipe(Effect.provide(SocialAdapterRegistryLive.pipe(Layer.provideMerge(fakeHttp))));
    }),
  );
});

describe("GoogleAdsAdapter and MetaAdsAdapter hardening", () => {
  it.effect(
    "GoogleAdsAdapter live-verifies negative keyword criterion, rejects invalid/failed conversion filters, and rejects missing live budget",
    () =>
      Effect.gen(function* () {
        let criterionResponse = {
          keyword: { text: "free trial" },
          negative: true,
          resourceName: "customers/1234567890/campaignCriteria/998877~777",
        };
        let includeBudgetMicros = true;
        let failConvQuery = false;

        const fakeHttp = PublicHttpFake((request) => {
          if (request.url.includes("campaignCriteria:mutate")) {
            return {
              body: JSON.stringify({
                results: [{ resourceName: "customers/1234567890/campaignCriteria/998877~777" }],
              }),
              status: 200,
            };
          }
          if (request.url.includes("googleAds:search")) {
            const body = decodeRequestBody(request);
            if (body.includes("FROM campaign_criterion")) {
              return {
                body: JSON.stringify({ results: [{ campaignCriterion: criterionResponse }] }),
                status: 200,
              };
            }
            if (body.includes("conversion_action_name") && failConvQuery) {
              return { body: JSON.stringify({ error: { message: "GAQL error" } }), status: 500 };
            }
            return {
              body: JSON.stringify({
                results: [
                  {
                    campaign: {
                      id: "998877",
                      name: "Brand",
                      resourceName: "customers/1234567890/campaigns/998877",
                      status: "ENABLED",
                    },
                    campaignBudget: {
                      ...(includeBudgetMicros ? { amountMicros: "50000000" } : {}),
                      resourceName: "customers/1234567890/campaignBudgets/445566",
                    },
                    metrics: {
                      clicks: "10",
                      conversions: 5,
                      conversionsValue: 100,
                      costMicros: "10000000",
                      impressions: "100",
                    },
                  },
                ],
              }),
              status: 200,
            };
          }
          return { body: "{}", status: 200 };
        });

        const googleCreds = {
          accessToken: Redacted.make("tok_google"),
          externalAccountId: "123-456-7890",
        };

        yield* Effect.gen(function* () {
          const google = (yield* AdAdapterRegistry).get("google");

          // Valid negative keyword live verification
          const okNeg = yield* google.applyAndVerify({
            credentials: googleCreds,
            field: "negativeKeyword",
            kind: "addNegativeKeyword",
            proposedValue: "free trial",
            targetRef: "customers/1234567890/campaigns/998877",
          });
          expect(okNeg.liveVerifiedValue).toBe("free trial");

          // Mismatched negative=false fails closed
          criterionResponse = {
            keyword: { text: "free trial" },
            negative: false,
            resourceName: "customers/1234567890/campaignCriteria/998877~777",
          };
          const badNegExit = yield* Effect.exit(
            google.applyAndVerify({
              credentials: googleCreds,
              field: "negativeKeyword",
              kind: "addNegativeKeyword",
              proposedValue: "free trial",
              targetRef: "customers/1234567890/campaigns/998877",
            }),
          );
          expect(Exit.isFailure(badNegExit)).toBe(true);

          // Invalid conversionAction fails closed
          const badFilterExit = yield* Effect.exit(
            google.fetchCampaignSnapshots({
              attributionWindow: "30d_click",
              conversionAction: "Purchase' OR '1'='1",
              credentials: googleCreds,
            }),
          );
          expect(Exit.isFailure(badFilterExit)).toBe(true);

          // Failing conversionAction query fails closed instead of returning unfiltered conversions
          failConvQuery = true;
          const convFailFiber = yield* Effect.forkChild(
            google.fetchCampaignSnapshots({
              attributionWindow: "30d_click",
              conversionAction: "Purchase",
              credentials: googleCreds,
            }),
          );
          yield* advancePollingClock(10);
          const convFailExit = yield* Fiber.await(convFailFiber);
          expect(Exit.isFailure(convFailExit)).toBe(true);

          // Missing live amountMicros fails closed instead of inventing "0"
          includeBudgetMicros = false;
          const missingBudgetExit = yield* Effect.exit(
            google.applyAndVerify({
              credentials: googleCreds,
              field: "dailyBudgetUsd",
              kind: "updateBudget",
              proposedDailyBudgetCents: 7500,
              proposedValue: "$75/day",
              targetRef: "customers/1234567890/campaigns/998877",
            }),
          );
          expect(Exit.isFailure(missingBudgetExit)).toBe(true);
        }).pipe(Effect.provide(AdAdapterRegistryLive.pipe(Layer.provideMerge(fakeHttp))));
      }),
  );

  it.effect(
    "MetaAdsAdapter validates boost budget before creating campaigns, removes a campaign only when Meta refuses the rest of a boost, and rejects missing live daily_budget",
    () =>
      Effect.gen(function* () {
        let createCampaignCalls = 0;
        let deletedCampaignId = "";
        let failVerify = false;
        let refuseAdSet = false;
        let includeDailyBudget = false;

        const fakeHttp = PublicHttpFake((request) => {
          if (request.url.includes("/campaigns") && request.method === "POST") {
            createCampaignCalls += 1;
            return { body: JSON.stringify({ id: "meta_camp_temp_1" }), status: 200 };
          }
          if (request.url.includes("/adsets") && request.method === "POST") {
            if (refuseAdSet) {
              return {
                body: JSON.stringify({ error: { message: "Budget too low" } }),
                status: 400,
              };
            }

            return { body: JSON.stringify({ id: "meta_adset_1" }), status: 200 };
          }
          if (request.url.includes("/adcreatives") && request.method === "POST") {
            return { body: JSON.stringify({ id: "meta_creative_1" }), status: 200 };
          }
          if (request.url.includes("/ads") && request.method === "POST") {
            return { body: JSON.stringify({ id: "meta_ad_1" }), status: 200 };
          }
          if (request.url.includes("/meta_camp_temp_1") && request.method === "POST") {
            const body = decodeRequestBody(request);
            if (body.includes("DELETED")) {
              deletedCampaignId = "meta_camp_temp_1";
            }
            return { body: JSON.stringify({ success: true }), status: 200 };
          }
          if (request.url.includes("/meta_camp_temp_1") && request.method === "GET" && failVerify) {
            return { body: JSON.stringify({ error: { message: "verify failed" } }), status: 500 };
          }
          if (request.url.includes("/meta_camp_no_budget") && request.method === "GET") {
            return {
              body: JSON.stringify({
                account_id: "555001",
                ...(includeDailyBudget ? { daily_budget: "5000" } : {}),
                id: "meta_camp_no_budget",
                status: "ACTIVE",
              }),
              status: 200,
            };
          }
          return { body: "{}", status: 200 };
        });

        const metaCreds = {
          accessToken: Redacted.make("tok_meta"),
          currency: "USD",
          externalAccountId: "act_555001",
        };

        yield* Effect.gen(function* () {
          const meta = (yield* AdAdapterRegistry).get("meta");

          // Invalid budget string must fail BEFORE calling createAdAccountCampaigns
          const preParseExit = yield* Effect.exit(
            meta.applyAndVerify({
              credentials: metaCreds,
              field: "boostDailyBudgetUsd",
              kind: "boostOrganicPost",
              proposedValue: "$50 -> $75",
              targetRef: "12345_67890",
            }),
          );
          expect(Exit.isFailure(preParseExit)).toBe(true);
          expect(createCampaignCalls).toBe(0);

          // A read that fails says nothing about the boost, so what was created stays.
          failVerify = true;
          const verifyFailFiber = yield* Effect.forkChild(
            meta.applyAndVerify({
              credentials: metaCreds,
              field: "boostDailyBudgetUsd",
              kind: "boostOrganicPost",
              proposedDailyBudgetCents: 5000,
              proposedValue: "Boost Fail Verify",
              targetRef: "12345_67890",
            }),
          );
          yield* advancePollingClock(10);
          const verifyFailExit = yield* Fiber.await(verifyFailFiber);
          expect(Exit.isFailure(verifyFailExit)).toBe(true);
          expect(createCampaignCalls).toBe(1);
          expect(deletedCampaignId).toBe("");

          // A refused ad set leaves a campaign that can never run, so that one goes.
          refuseAdSet = true;
          const refusedExit = yield* Effect.exit(
            meta.applyAndVerify({
              credentials: metaCreds,
              field: "boostDailyBudgetUsd",
              kind: "boostOrganicPost",
              proposedDailyBudgetCents: 5000,
              proposedValue: "Boost Refused",
              targetRef: "12345_67890",
            }),
          );
          expect(Exit.isFailure(refusedExit)).toBe(true);
          expect(deletedCampaignId).toBe("meta_camp_temp_1");

          // Missing live daily_budget fails closed instead of inventing "0"
          includeDailyBudget = false;
          const missingBudgetExit = yield* Effect.exit(
            meta.applyAndVerify({
              credentials: metaCreds,
              field: "dailyBudgetUsd",
              kind: "updateBudget",
              proposedDailyBudgetCents: 7500,
              proposedValue: "$75/day",
              targetRef: "meta_camp_no_budget",
            }),
          );
          expect(Exit.isFailure(missingBudgetExit)).toBe(true);
        }).pipe(Effect.provide(AdAdapterRegistryLive.pipe(Layer.provideMerge(fakeHttp))));
      }),
  );
});

describe("OAuth profile lookup, token parser, and state-binding CSRF cookie", () => {
  it("formats peal_oauth_state SameSite/Secure attributes based on appUrl/apiUrl origins", () => {
    const crossSite = formatOAuthStateSetCookie("ost_abc", {
      appUrl: "https://app.peal-web.example",
      apiUrl: "https://api.peal-cloud.example",
      maxAgeSec: 600,
    });
    expect(crossSite).toContain("SameSite=None");
    expect(crossSite).toContain("Secure");
    expect(crossSite).toContain("HttpOnly");
    expect(crossSite).toContain("Path=/api/oauth");

    const crossSiteClear = formatOAuthStateSetCookie("", {
      appUrl: "https://app.peal-web.example",
      apiUrl: "https://api.peal-cloud.example",
      maxAgeSec: 0,
    });
    expect(crossSiteClear).toContain("Max-Age=0");
    expect(crossSiteClear).toContain("SameSite=None");
    expect(crossSiteClear).toContain("Secure");

    const sameSite = formatOAuthStateSetCookie("ost_abc", {
      appUrl: "https://app.peal.example",
      apiUrl: "https://api.peal.example",
      maxAgeSec: 600,
    });
    expect(sameSite).toContain("SameSite=Lax");
    expect(sameSite).toContain("Secure");
    expect(sameSite).not.toContain("SameSite=None");

    const localHttp = formatOAuthStateSetCookie("ost_abc", {
      appUrl: "http://localhost:3000",
      apiUrl: "http://localhost:3001",
      maxAgeSec: 600,
    });
    expect(localHttp).toContain("SameSite=Lax");
    expect(localHttp).not.toContain("Secure");
  });
  it.effect(
    "resolveSocialProfiles and resolveAdAccountProfiles fail closed without fabricating IDs",
    () =>
      Effect.gen(function* () {
        const fakeHttp = PublicHttpFake((request) => {
          if (request.url.includes("api.linkedin.com/v2/userinfo")) {
            return { body: "{}", status: 500 };
          }
          if (request.url.includes("graph.facebook.com/v27.0/me/accounts")) {
            return { body: JSON.stringify({ data: [] }), status: 200 };
          }
          if (request.url.includes("api.x.com/2/users/me")) {
            return { body: "not-json", status: 200 };
          }
          if (request.url.includes("graph.facebook.com/v27.0/me/adaccounts")) {
            return { body: JSON.stringify({ data: [] }), status: 200 };
          }
          if (
            request.url.includes("googleads.googleapis.com/v26/customers:listAccessibleCustomers")
          ) {
            return { body: JSON.stringify({ resourceNames: [] }), status: 200 };
          }
          return { body: "{}", status: 500 };
        });

        yield* Effect.gen(function* () {
          const publicHttp = yield* PublicHttp;

          const liErr = yield* resolveSocialProfiles(publicHttp, "linkedin", "tok", {}).pipe(
            Effect.flip,
          );
          expect(liErr).toBeInstanceOf(OAuthProfileLookupError);
          expect(liErr.code).toBe("profile_lookup_failed");

          const igErr = yield* resolveSocialProfiles(publicHttp, "instagram", "tok", {}).pipe(
            Effect.flip,
          );
          expect(igErr.code).toBe("no_instagram_business_account");

          const fbErr = yield* resolveSocialProfiles(publicHttp, "facebook", "tok", {}).pipe(
            Effect.flip,
          );
          expect(fbErr.code).toBe("no_facebook_page");

          const xErr = yield* resolveSocialProfiles(publicHttp, "x", "tok", {}).pipe(Effect.flip);
          expect(xErr.code).toBe("invalid_profile_response");

          // Bluesky null-lookup path requires an actual ID from tokenMeta
          const bskyMissing = yield* resolveSocialProfiles(publicHttp, "bluesky", "tok", {}).pipe(
            Effect.flip,
          );
          expect(bskyMissing.code).toBe("profile_lookup_failed");
          const [bskyOk] = yield* resolveSocialProfiles(publicHttp, "bluesky", "tok", {
            sub: "did:plc:real123",
          });
          expect(bskyOk.externalAccountId).toBe("did:plc:real123");

          const metaAdErr = yield* resolveAdAccountProfiles(
            publicHttp,
            "meta",
            "tok",
            Option.none(),
          ).pipe(Effect.flip);
          expect(metaAdErr.code).toBe("no_accessible_ad_account");

          const googleAdErr = yield* resolveAdAccountProfiles(
            publicHttp,
            "google",
            "tok",
            Option.some(Redacted.make("dev_tok")),
          ).pipe(Effect.flip);
          expect(googleAdErr.code).toBe("no_accessible_ad_account");

          // parseOAuthTokenResponse validates access_token, error envelopes, and expires_in
          const parsedOk = yield* parseOAuthTokenResponse({
            nowMs: 1_000_000,
            providerLabel: "meta",
            rawText: JSON.stringify({ access_token: "tok_ll", expires_in: "5184000" }),
          });
          expect(parsedOk.accessToken).toBe("tok_ll");
          expect(parsedOk.isLongLived).toBe(true);
          expect(parsedOk.expiresAtMs).toBe(1_000_000 + 5_184_000_000);

          const parsedBad = yield* parseOAuthTokenResponse({
            nowMs: 1_000_000,
            providerLabel: "meta",
            rawText: JSON.stringify({ access_token: "tok_ll", expires_in: -1 }),
          }).pipe(Effect.flip);
          expect(parsedBad.code).toBe("invalid_expires_in");
        }).pipe(Effect.provide(fakeHttp));
      }),
  );

  it.live(
    "enforces HttpOnly state-binding cookie on owner OAuth start/callback, checks provider match on ?error=, and aborts before storing credentials on profile lookup failure",
    () =>
      Effect.scoped(
        Effect.gen(function* () {
          const wsId = WorkspaceId.make("ws_oauth_hard");
          const ownerId = UserId.make("usr_oauth_hard");
          let igHasBusinessAccount = false;

          const fakeHttp = PublicHttpFake((request) => {
            const parsedUrl = new URL(request.url);
            if (request.url === "https://www.linkedin.com/oauth/v2/accessToken") {
              return {
                body: JSON.stringify({ access_token: "li_tok", expires_in: 3600 }),
                status: 200,
              };
            }
            if (request.url === "https://api.linkedin.com/v2/userinfo") {
              return {
                body: JSON.stringify({ name: "Hard Owner", sub: "li_real_1" }),
                status: 200,
              };
            }
            if (
              matchesRoute(parsedUrl, {
                host: "graph.facebook.com",
                pathFragment: "/oauth/access_token",
              })
            ) {
              return {
                body: JSON.stringify({ access_token: "meta_user_tok", expires_in: 3600 }),
                status: 200,
              };
            }
            if (
              matchesRoutePrefix(parsedUrl, {
                host: "graph.facebook.com",
                pathPrefix: "/v27.0/me/accounts",
              })
            ) {
              return {
                body: JSON.stringify({
                  data: igHasBusinessAccount
                    ? [
                        {
                          access_token: "page_tok",
                          id: "page_1",
                          instagram_business_account: { id: "ig_1", username: "hard_ig" },
                          name: "Page 1",
                        },
                      ]
                    : [{ access_token: "page_tok", id: "page_1", name: "Page 1" }],
                }),
                status: 200,
              };
            }
            return { body: "{}", status: 200 };
          });

          const config = ServerConfigTest({
            apiUrl: "https://api.peal.example",
            appUrl: "https://app.peal.example",
            linkedinClientId: Option.some("li_cid"),
            linkedinClientSecret: Option.some(Redacted.make("li_sec")),
            metaAppId: Option.some("meta_cid"),
            metaAppSecret: Option.some(Redacted.make("meta_sec")),
          });

          const runtime = makePealRuntimeInMemory({ manual: true });
          const payments = makePaymentProviderMemory();
          const baseInfra = Layer.mergeAll(
            config,
            fakeHttp,
            OperationalStoreMemory,
            MailerMemory,
            PostHogServiceMemory,
            MediaStorageMemory,
            SocialAdapterRegistryLive.pipe(Layer.provide(fakeHttp)),
            AdAdapterRegistryLive.pipe(Layer.provide(Layer.mergeAll(fakeHttp, config))),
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
            AdExecutorLive,
          ).pipe(Layer.provide(fullInfra));
          const appLayer = Layer.mergeAll(
            fullInfra,
            externals,
            runtime.layer.pipe(Layer.provide(externals)),
          );

          const sharedCtx = yield* Layer.build(appLayer);
          const sharedLayer = Layer.succeedContext(sharedCtx);
          const httpLayer = PealFullServerRoutes.pipe(Layer.provide(sharedLayer));
          const { dispose, handler } = HttpRouter.toWebHandler(httpLayer, { disableLogger: true });
          yield* Effect.addFinalizer(() => Effect.promise(dispose));

          const request = (path: string, init?: RequestInit) =>
            Effect.promise(() => handler(new Request(`https://api.peal.example${path}`, init)));

          yield* Effect.gen(function* () {
            const auth = yield* AuthService;
            const store = yield* OperationalStore;
            const vault = yield* TokenVault;
            const peal = yield* PealApi.Client;

            yield* store.upsertMembership({
              email: "owner@hard.example",
              mfaEnabled: true,
              name: "Hard Owner",
              role: "owner",
              userId: ownerId,
              workspaceId: wsId,
            });
            yield* auth.registerSession({
              secondFactor: true,
              token: "tok_hard_person",
              userId: ownerId,
            });
            yield* auth.registerSession({
              role: "owner",
              secondFactor: true,
              token: "tok_hard_owner",
              userId: ownerId,
              workspaceId: wsId,
            });
            yield* peal.CreateWorkspace(
              new CreateWorkspace({
                name: "Hard WS",
                ownerId,
                slug: "hard-ws",
                timeZone: TimeZone.make("UTC"),
                workspaceId: wsId,
              }),
              { headers: Headers.fromInput({ authorization: "Bearer tok_hard_person" }) },
            );
            yield* runtime.control.drain;

            const StateRespSchema = Schema.Struct({ state: Schema.String });
            const readState = (response: Response) =>
              Effect.promise(() => response.json()).pipe(
                Effect.map((raw) => Schema.decodeUnknownSync(StateRespSchema)(raw).state),
              );

            // 1. /start sets HttpOnly; SameSite=Lax; Secure state-binding cookie
            const liStartRes = yield* request(`/api/oauth/${wsId}/social/linkedin/start`, {
              headers: { authorization: "Bearer tok_hard_owner" },
              method: "POST",
            });
            expect(liStartRes.status).toBe(200);
            const setCookie = liStartRes.headers.get("set-cookie") ?? "";
            expect(setCookie).toContain("peal_oauth_state=");
            expect(setCookie).toContain("HttpOnly");
            expect(setCookie).toContain("SameSite=Lax");
            expect(setCookie).toContain("Secure");
            const liCookiePair = setCookie.split(";")[0] ?? "";
            const liState = yield* readState(liStartRes);

            // Missing or wrong state cookie is rejected with 400 WITHOUT burning victim's OAuth state
            const missingCookieCb = yield* request(
              `/api/oauth/social/linkedin/callback?code=c1&state=${encodeURIComponent(liState)}`,
            );
            expect(missingCookieCb.status).toBe(400);

            const wrongCookieCb = yield* request(
              `/api/oauth/social/linkedin/callback?code=c1&state=${encodeURIComponent(liState)}`,
              { headers: { cookie: "peal_oauth_state=ost_wrong_attacker_cookie" } },
            );
            expect(wrongCookieCb.status).toBe(400);
            expect(wrongCookieCb.headers.get("set-cookie")).toBeNull();

            const wrongCookieErrCb = yield* request(
              `/api/oauth/social/linkedin/callback?error=access_denied&state=${encodeURIComponent(liState)}`,
              { headers: { cookie: "peal_oauth_state=ost_wrong_attacker_cookie" } },
            );
            expect(wrongCookieErrCb.status).toBe(400);
            expect(wrongCookieErrCb.headers.get("set-cookie")).toBeNull();

            const missingCookieErrCb = yield* request(
              `/api/oauth/social/linkedin/callback?error=access_denied&state=${encodeURIComponent(liState)}`,
            );
            expect(missingCookieErrCb.status).toBe(400);
            expect(missingCookieErrCb.headers.get("set-cookie")).toBeNull();

            // Victim's state survived all forged callbacks and still succeeds with the real cookie
            const survivedCb = yield* request(
              `/api/oauth/social/linkedin/callback?code=c_real&state=${encodeURIComponent(liState)}`,
              { headers: { cookie: liCookiePair } },
            );
            expect(survivedCb.status).toBe(302);
            expect(survivedCb.headers.get("location") ?? "").toContain("accountId=soc_linkedin_");
            expect(survivedCb.headers.get("set-cookie") ?? "").toContain("Max-Age=0");

            // Second flow issues a distinct state cookie and clears cookie on completion
            const liStart2Res = yield* request(`/api/oauth/${wsId}/social/linkedin/start`, {
              headers: { authorization: "Bearer tok_hard_owner" },
              method: "POST",
            });
            const liCookie2 = (liStart2Res.headers.get("set-cookie") ?? "").split(";")[0] ?? "";
            const liState2 = yield* readState(liStart2Res);
            const okCb = yield* request(
              `/api/oauth/social/linkedin/callback?code=c2&state=${encodeURIComponent(liState2)}`,
              { headers: { cookie: liCookie2 } },
            );
            expect(okCb.status).toBe(302);
            expect(okCb.headers.get("set-cookie") ?? "").toContain("Max-Age=0");
            expect(liCookiePair).not.toBe(liCookie2);

            // 2. ?error=, ?code=, and cross-kind callbacks with mismatched provider return 400 and preserve the state row
            const mismatchStart = yield* request(`/api/oauth/${wsId}/social/linkedin/start`, {
              headers: { authorization: "Bearer tok_hard_owner" },
              method: "POST",
            });
            const mismatchCookie =
              (mismatchStart.headers.get("set-cookie") ?? "").split(";")[0] ?? "";
            const mismatchState = yield* readState(mismatchStart);
            const mismatchErrCb = yield* request(
              `/api/oauth/social/x/callback?error=access_denied&state=${encodeURIComponent(mismatchState)}`,
              { headers: { cookie: mismatchCookie } },
            );
            expect(mismatchErrCb.status).toBe(400);
            const afterMismatchErr = yield* store.peekOAuthState(mismatchState);
            expect(afterMismatchErr).not.toBeNull();

            const mismatchCodeCb = yield* request(
              `/api/oauth/social/x/callback?code=c_wrong&state=${encodeURIComponent(mismatchState)}`,
              { headers: { cookie: mismatchCookie } },
            );
            expect(mismatchCodeCb.status).toBe(400);
            const afterMismatchCode = yield* store.peekOAuthState(mismatchState);
            expect(afterMismatchCode).not.toBeNull();

            const crossKindCodeCb = yield* request(
              `/api/oauth/ads/meta/callback?code=c_wrong_kind&state=${encodeURIComponent(mismatchState)}`,
              { headers: { cookie: mismatchCookie } },
            );
            expect(crossKindCodeCb.status).toBe(400);
            const afterCrossKind = yield* store.peekOAuthState(mismatchState);
            expect(afterCrossKind).not.toBeNull();

            // Original LinkedIn state still survives and completes after mismatched provider/kind callbacks
            const survivedMismatchCb = yield* request(
              `/api/oauth/social/linkedin/callback?error=access_denied&state=${encodeURIComponent(mismatchState)}`,
              { headers: { cookie: mismatchCookie } },
            );
            expect(survivedMismatchCb.status).toBe(302);
            expect(survivedMismatchCb.headers.get("location") ?? "").toContain(
              "oauth_error=access_denied",
            );
            const afterSurvived = yield* store.peekOAuthState(mismatchState);
            expect(afterSurvived).toBeNull();

            // 3. Instagram callback with no linked IG Business Account redirects with oauth_error and stores NO credential
            igHasBusinessAccount = false;
            const igStart = yield* request(`/api/oauth/${wsId}/social/instagram/start`, {
              headers: { authorization: "Bearer tok_hard_owner" },
              method: "POST",
            });
            const igCookie = (igStart.headers.get("set-cookie") ?? "").split(";")[0] ?? "";
            const igState = yield* readState(igStart);
            const igFailCb = yield* request(
              `/api/oauth/social/instagram/callback?code=ig1&state=${encodeURIComponent(igState)}`,
              { headers: { cookie: igCookie } },
            );
            expect(igFailCb.status).toBe(302);
            expect(igFailCb.headers.get("location") ?? "").toContain(
              "oauth_error=no_instagram_business_account",
            );
            const storedAfterFail = yield* vault.listWorkspaceSocialCredentials(wsId);
            expect(storedAfterFail.some((stored) => stored.platform === "instagram")).toBe(false);
          }).pipe(Effect.provide(sharedLayer));
        }),
      ),
  );

  it.live(
    "emits SameSite=None; Secure on cross-site HTTPS deploys and enforces state cookie on public Connect Link flows",
    () =>
      Effect.scoped(
        Effect.gen(function* () {
          const wsId = WorkspaceId.make("ws_oauth_xsite");
          const ownerId = UserId.make("usr_oauth_xsite");

          const fakeHttp = PublicHttpFake((request) => {
            if (request.url === "https://www.linkedin.com/oauth/v2/accessToken") {
              return {
                body: JSON.stringify({ access_token: "li_xsite_tok", expires_in: 3600 }),
                status: 200,
              };
            }
            if (request.url === "https://api.linkedin.com/v2/userinfo") {
              return {
                body: JSON.stringify({ name: "XSite Client", sub: "li_xsite_1" }),
                status: 200,
              };
            }
            return { body: "{}", status: 200 };
          });

          const config = ServerConfigTest({
            apiUrl: "https://api.peal-host.example",
            appUrl: "https://app.tenant-ui.example",
            billingEnabled: false,
            linkedinClientId: Option.some("li_cid"),
            linkedinClientSecret: Option.some(Redacted.make("li_sec")),
            metaAppId: Option.some("meta_cid"),
            metaAppSecret: Option.some(Redacted.make("meta_sec")),
          });

          const runtime = makePealRuntimeInMemory({ manual: true });
          const payments = makePaymentProviderMemory();
          const baseInfra = Layer.mergeAll(
            config,
            fakeHttp,
            OperationalStoreMemory,
            MailerMemory,
            PostHogServiceMemory,
            MediaStorageMemory,
            SocialAdapterRegistryLive.pipe(Layer.provide(fakeHttp)),
            AdAdapterRegistryLive.pipe(Layer.provide(Layer.mergeAll(fakeHttp, config))),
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
            AdExecutorLive,
          ).pipe(Layer.provide(fullInfra));
          const appLayer = Layer.mergeAll(
            fullInfra,
            externals,
            runtime.layer.pipe(Layer.provide(externals)),
          );

          const sharedCtx = yield* Layer.build(appLayer);
          const sharedLayer = Layer.succeedContext(sharedCtx);
          const httpLayer = PealFullServerRoutes.pipe(Layer.provide(sharedLayer));
          const { dispose, handler } = HttpRouter.toWebHandler(httpLayer, { disableLogger: true });
          yield* Effect.addFinalizer(() => Effect.promise(dispose));

          const request = (path: string, init?: RequestInit) =>
            Effect.promise(() =>
              handler(new Request(`https://api.peal-host.example${path}`, init)),
            );

          yield* Effect.gen(function* () {
            const auth = yield* AuthService;
            const store = yield* OperationalStore;
            const peal = yield* PealApi.Client;

            yield* store.upsertMembership({
              email: "owner@xsite.example",
              mfaEnabled: true,
              name: "XSite Owner",
              role: "owner",
              userId: ownerId,
              workspaceId: wsId,
            });
            yield* auth.registerSession({
              secondFactor: true,
              token: "tok_xsite_person",
              userId: ownerId,
            });
            yield* auth.registerSession({
              role: "owner",
              secondFactor: true,
              token: "tok_xsite_owner",
              userId: ownerId,
              workspaceId: wsId,
            });
            yield* peal.CreateWorkspace(
              new CreateWorkspace({
                name: "XSite WS",
                ownerId,
                slug: "xsite-ws",
                timeZone: TimeZone.make("UTC"),
                workspaceId: wsId,
              }),
              { headers: Headers.fromInput({ authorization: "Bearer tok_xsite_person" }) },
            );
            yield* runtime.control.drain;

            const StateRespSchema = Schema.Struct({ state: Schema.String });
            const readState = (response: Response) =>
              Effect.promise(() => response.json()).pipe(
                Effect.map((raw) => Schema.decodeUnknownSync(StateRespSchema)(raw).state),
              );

            // Owner /start emits SameSite=None; Secure on cross-site HTTPS
            const ownerStart = yield* request(`/api/oauth/${wsId}/social/linkedin/start`, {
              headers: { authorization: "Bearer tok_xsite_owner" },
              method: "POST",
            });
            expect(ownerStart.status).toBe(200);
            const ownerSetCookie = ownerStart.headers.get("set-cookie") ?? "";
            expect(ownerSetCookie).toContain("SameSite=None");
            expect(ownerSetCookie).toContain("Secure");

            // Create Connect Link and verify social + ads /start set SameSite=None; Secure cookie
            const clCreate = yield* request(`/api/workspaces/${wsId}/connect-links`, {
              body: JSON.stringify({
                allowedAdNetworks: ["meta"],
                allowedPlatforms: ["linkedin"],
                label: "Cross-site Connect",
                maxUses: 2,
              }),
              headers: {
                authorization: "Bearer tok_xsite_owner",
                "content-type": "application/json",
              },
              method: "POST",
            });
            expect(clCreate.status).toBe(201);
            const clRaw = yield* Effect.promise(() => clCreate.json());
            const clToken = Schema.decodeUnknownSync(Schema.Struct({ token: Schema.String }))(
              clRaw,
            ).token;

            const visSocialStart = yield* request(
              `/api/public/connect/${clToken}/social/linkedin/start`,
              { method: "POST" },
            );
            expect(visSocialStart.status).toBe(200);
            const visSocialSetCookie = visSocialStart.headers.get("set-cookie") ?? "";
            expect(visSocialSetCookie).toContain("peal_oauth_state=");
            expect(visSocialSetCookie).toContain("SameSite=None");
            expect(visSocialSetCookie).toContain("Secure");
            const visSocialCookie = visSocialSetCookie.split(";")[0] ?? "";
            const visSocialState = yield* readState(visSocialStart);

            // Visitor callback without cookie fails 400 and preserves state
            const visForgedCb = yield* request(
              `/api/oauth/social/linkedin/callback?code=c_vis&state=${encodeURIComponent(visSocialState)}`,
            );
            expect(visForgedCb.status).toBe(400);

            const visOkCb = yield* request(
              `/api/oauth/social/linkedin/callback?code=c_vis&state=${encodeURIComponent(visSocialState)}`,
              { headers: { cookie: visSocialCookie } },
            );
            expect(visOkCb.status).toBe(302);
            expect(visOkCb.headers.get("location") ?? "").toContain("accountId=soc_linkedin_");
            const visClearCookie = visOkCb.headers.get("set-cookie") ?? "";
            expect(visClearCookie).toContain("Max-Age=0");
            expect(visClearCookie).toContain("SameSite=None");
            expect(visClearCookie).toContain("Secure");

            // Public Connect Link ads /start also emits SameSite=None; Secure cookie and enforces CSRF on callback
            const visAdStart = yield* request(`/api/public/connect/${clToken}/ads/meta/start`, {
              method: "POST",
            });
            expect(visAdStart.status).toBe(200);
            const visAdSetCookie = visAdStart.headers.get("set-cookie") ?? "";
            expect(visAdSetCookie).toContain("peal_oauth_state=");
            expect(visAdSetCookie).toContain("SameSite=None");
            expect(visAdSetCookie).toContain("Secure");
            const visAdCookie = visAdSetCookie.split(";")[0] ?? "";
            const visAdState = yield* readState(visAdStart);

            const visAdForgedCb = yield* request(
              `/api/oauth/ads/meta/callback?error=access_denied&state=${encodeURIComponent(visAdState)}`,
            );
            expect(visAdForgedCb.status).toBe(400);
            expect(visAdForgedCb.headers.get("set-cookie")).toBeNull();

            const visAdWrongCookieCb = yield* request(
              `/api/oauth/ads/meta/callback?code=c_ad_wrong&state=${encodeURIComponent(visAdState)}`,
              { headers: { cookie: "peal_oauth_state=oad_wrong_attacker_cookie" } },
            );
            expect(visAdWrongCookieCb.status).toBe(400);
            expect(visAdWrongCookieCb.headers.get("set-cookie")).toBeNull();

            const visAdWrongProviderCb = yield* request(
              `/api/oauth/ads/google/callback?error=access_denied&state=${encodeURIComponent(visAdState)}`,
              { headers: { cookie: visAdCookie } },
            );
            expect(visAdWrongProviderCb.status).toBe(400);
            const afterAdWrongErr = yield* store.peekOAuthState(visAdState);
            expect(afterAdWrongErr).not.toBeNull();

            const visAdWrongProviderCodeCb = yield* request(
              `/api/oauth/ads/google/callback?code=c_ad_wrong_provider&state=${encodeURIComponent(visAdState)}`,
              { headers: { cookie: visAdCookie } },
            );
            expect(visAdWrongProviderCodeCb.status).toBe(400);
            const afterAdWrongCode = yield* store.peekOAuthState(visAdState);
            expect(afterAdWrongCode).not.toBeNull();

            const visAdErrCb = yield* request(
              `/api/oauth/ads/meta/callback?error=access_denied&state=${encodeURIComponent(visAdState)}`,
              { headers: { cookie: visAdCookie } },
            );
            expect(visAdErrCb.status).toBe(302);
            expect(visAdErrCb.headers.get("location") ?? "").toContain("oauth_error=access_denied");
            expect(visAdErrCb.headers.get("set-cookie") ?? "").toContain("Max-Age=0");
          }).pipe(Effect.provide(sharedLayer));
        }),
      ),
  );
});
