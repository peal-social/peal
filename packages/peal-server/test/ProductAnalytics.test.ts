import { assert, describe, it } from "@effect/vitest";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientResponse from "effect/http/HttpClientResponse";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import * as Schedule from "effect/Schedule";
import { PostHogProductAnalytics } from "../src/ProductAnalytics/PostHogProductAnalytics.ts";
import { ProductAnalytics } from "../src/ProductAnalytics/ProductAnalytics.ts";
import { ProductAnalyticsSettings } from "../src/ProductAnalytics/ProductAnalyticsSettings.ts";
import { workspaceSubject } from "../src/ProductAnalytics/ProductEvent.ts";
import { type Answer, fakeHttp, type Received } from "./fakeHttp.ts";

const userId = "8f6c1c1e-0000-4000-8000-000000000001";
const excludedUser = "8f6c1c1e-0000-4000-8000-000000000002";
const otherUser = "8f6c1c1e-0000-4000-8000-000000000003";
const workspaceId = "8f6c1c1e-0000-4000-8000-0000000000aa";
const otherWorkspace = "8f6c1c1e-0000-4000-8000-0000000000bb";

const requiredCaptureHeaders = [
  "posthog-request-id",
  "posthog-request-timestamp",
  "posthog-sdk-info",
  "posthog-attempt",
] as const;

/** PostHog's capture v1 and bulk deletion, as they answer. */
const fakePostHog = (request: Received): Answer => {
  if (request.path === "/i/v1/analytics/events") {
    const missing = requiredCaptureHeaders.filter((name) => !request.headers[name]);
    if (missing.length > 0) {
      return {
        status: 400,
        body: {
          error: "missing_required_headers",
          error_description: `request is missing required headers: ${JSON.stringify(missing)}`,
        },
      };
    }
    const batch = (request.body as { batch: ReadonlyArray<{ uuid: string }> }).batch;
    return {
      status: 200,
      body: { results: Object.fromEntries(batch.map(({ uuid }) => [uuid, { result: "ok" }])) },
    };
  }
  if (request.path === "/api/projects/4242/persons/bulk_delete/") {
    return {
      status: 202,
      body: { deletion_errors: [], persons_found: 1, recordings_queued_for_deletion: true },
    };
  }
  return {
    status: 404,
    body: { type: "invalid_request", code: "not_found", detail: "Not found." },
  };
};

const settingsAt = (url: string, erasure: boolean) => ({
  key: Redacted.make("phc_synthetic"),
  host: url,
  environment: "test",
  excluded: new Set([excludedUser]),
  erasure: erasure
    ? Option.some({
        projectId: "4242",
        personalKey: Redacted.make("phx_synthetic_erasure"),
        appHost: url,
      })
    : Option.none(),
});

const capturedEvents = (received: ReadonlyArray<Received>) =>
  received
    .filter((request) => request.path === "/i/v1/analytics/events")
    .flatMap(
      (request) => (request.body as { batch: ReadonlyArray<Record<string, unknown>> }).batch,
    );

const run = <A, E>(url: string, erasure: boolean, use: Effect.Effect<A, E, ProductAnalytics>) =>
  use.pipe(
    Effect.provide(
      PostHogProductAnalytics(settingsAt(url, erasure)).pipe(Layer.provide(FetchHttpClient.layer)),
    ),
  );

const forgetUser = Effect.gen(function* () {
  const analytics = yield* ProductAnalytics;
  return yield* analytics.forget([userId]);
});

describe("PostHogProductAnalytics", () => {
  it.live(
    "sends ids, enums and counts, and leaves out what may not leave or whom it may not name",
    () =>
      Effect.gen(function* () {
        const api = yield* fakeHttp(fakePostHog);
        yield* run(
          api.url,
          false,
          Effect.gen(function* () {
            const analytics = yield* ProductAnalytics;
            yield* analytics.capture({
              distinctId: userId,
              name: "post_published",
              properties: { platform: "bluesky", round: 1, reconnected: false },
              groups: { workspace: workspaceId },
            });
            // A property naming an address: left out whole.
            yield* analytics.capture({
              distinctId: userId,
              name: "user_signed_up",
              properties: { email: "a@b.example" },
            });
            // A value that is a sentence: left out whole.
            yield* analytics.capture({
              distinctId: userId,
              name: "post_failed",
              properties: { reason: "it broke, sorry" },
            });
            // Someone the operator excluded.
            yield* analytics.capture({
              distinctId: excludedUser,
              name: "post_published",
              properties: {},
            });
          }),
        );
        // The layer is released: what waited went out.
        const events = capturedEvents(api.received);
        assert.strictEqual(events.length, 1);
        const [event] = events;
        assert.strictEqual(event?.["event"], "post_published");
        assert.strictEqual(event?.["distinct_id"], userId);
        assert.deepStrictEqual(event?.["properties"], {
          platform: "bluesky",
          round: 1,
          reconnected: false,
          $groups: { workspace: workspaceId },
          workspace_id: workspaceId,
          $geoip_disable: true,
          environment: "test",
          service: "peal-server",
        });
        const request = api.received.find((each) => each.path === "/i/v1/analytics/events");
        assert.strictEqual(request?.headers.authorization, "Bearer phc_synthetic");
        assert.strictEqual(request?.headers["posthog-sdk-info"], "peal-server/2.0.0");
        assert.strictEqual(request?.headers["posthog-attempt"], "1");
        assert.isDefined(request?.headers["posthog-request-id"]);
        assert.isDefined(request?.headers["posthog-request-timestamp"]);
        assert.isUndefined(request?.headers["traceparent"]);
      }).pipe(Effect.scoped),
  );

  it.live(
    "hashes long or #-delimited domain eventIds into deterministic UUIDs without dropping the event or leaking eventId",
    () =>
      Effect.gen(function* () {
        const api = yield* fakeHttp(fakePostHog);
        const longDomainKey = `fact:Inbox/MessageDelivery/acc_synthetic_01/${"aWdfZAG06synthetic".repeat(8)}#2/end/1`;
        yield* run(
          api.url,
          false,
          Effect.gen(function* () {
            const analytics = yield* ProductAnalytics;
            yield* analytics.capture({
              distinctId: workspaceSubject(workspaceId),
              name: "inbox_reply_sent",
              eventId: longDomainKey,
              groups: { workspace: workspaceId },
              properties: { kind: "message_sent" },
            });
            yield* analytics.capture({
              distinctId: workspaceSubject(workspaceId),
              name: "inbox_reply_sent",
              eventId: longDomainKey,
              groups: { workspace: workspaceId },
              properties: { kind: "message_sent" },
            });
          }),
        );
        const events = capturedEvents(api.received);
        assert.strictEqual(events.length, 2);
        assert.strictEqual(events[0]?.["event"], "inbox_reply_sent");
        assert.strictEqual(events[0]?.["uuid"], events[1]?.["uuid"]);
        assert.isFalse(JSON.stringify(events).includes("aWdfZAG06synthetic"));
      }).pipe(Effect.scoped),
  );

  it.live(
    "forgets an erasure's persons: nothing more of them is sent, and PostHog deletes them",
    () =>
      Effect.gen(function* () {
        const api = yield* fakeHttp(fakePostHog);
        const outcome = yield* run(
          api.url,
          true,
          Effect.gen(function* () {
            const analytics = yield* ProductAnalytics;
            yield* analytics.capture({
              distinctId: userId,
              name: "post_scheduled",
              properties: { target_count: 2 },
            });
            const forgotten = yield* analytics.forget([userId]);
            yield* analytics.capture({
              distinctId: userId,
              name: "post_scheduled",
              properties: { target_count: 3 },
            });
            return forgotten;
          }),
        );
        assert.strictEqual(outcome, "deleted");
        const deletion = api.received.find((each) => each.path.endsWith("/persons/bulk_delete/"));
        assert.strictEqual(deletion?.headers.authorization, "Bearer phx_synthetic_erasure");
        assert.deepStrictEqual(deletion?.body, {
          distinct_ids: [userId],
          delete_events: true,
          delete_recordings: true,
        });
        // The first event may have left before the erasure; the one after it never does.
        assert.isFalse(
          capturedEvents(api.received).some(
            (event) => (event["properties"] as Record<string, unknown>)["target_count"] === 3,
          ),
        );
      }).pipe(Effect.scoped),
  );

  it.live("leaves an erasure to the operator without a personal key", () =>
    Effect.gen(function* () {
      const api = yield* fakeHttp(fakePostHog);
      const outcome = yield* run(api.url, false, forgetUser);
      assert.strictEqual(outcome, "manual");
      assert.isFalse(api.received.some((each) => each.path.endsWith("/bulk_delete/")));
    }).pipe(Effect.scoped),
  );

  it.live("fails an erasure PostHog refuses, typed, for it to be tried again", () =>
    Effect.gen(function* () {
      const api = yield* fakeHttp(() => ({
        status: 403,
        body: { type: "authentication_error", code: "permission_denied", detail: "No." },
      }));
      const failure = yield* run(api.url, true, forgetUser).pipe(Effect.flip);
      assert.strictEqual(failure._tag, "ProductAnalyticsErasureFailed");
      assert.strictEqual((failure.cause as { _tag: string })._tag, "Forbidden");
    }).pipe(Effect.scoped),
  );

  it.live(
    "purges queued workspace:<id> and workspace-grouped events and never posts them after forget([workspaceId])",
    () =>
      Effect.gen(function* () {
        const api = yield* fakeHttp(fakePostHog);
        const outcome = yield* run(
          api.url,
          true,
          Effect.gen(function* () {
            const analytics = yield* ProductAnalytics;
            // Send one unrelated seed event and wait for it to leave so the sender enters sendPause (2s).
            yield* analytics.capture({
              distinctId: otherUser,
              name: "post_published",
              properties: { marker: "seed" },
              groups: { workspace: otherWorkspace },
            });
            yield* Effect.sync(() => capturedEvents(api.received).length > 0).pipe(
              Effect.repeat({
                schedule: Schedule.spaced("10 millis"),
                until: (ready) => ready,
                times: 200,
              }),
            );
            // Queue workspace service-identity event, user event grouped to the workspace, and an unrelated event.
            yield* analytics.capture({
              distinctId: workspaceSubject(workspaceId),
              name: "post_published",
              properties: { marker: "ws_service" },
            });
            yield* analytics.capture({
              distinctId: userId,
              name: "post_published",
              properties: { marker: "ws_grouped" },
              groups: { workspace: workspaceId },
            });
            yield* analytics.capture({
              distinctId: otherUser,
              name: "post_published",
              properties: { marker: "kept" },
              groups: { workspace: otherWorkspace },
            });
            return yield* analytics.forget([workspaceId]);
          }),
        );
        assert.strictEqual(outcome, "deleted");
        const markers = capturedEvents(api.received).map(
          (event) => (event["properties"] as Record<string, unknown>)["marker"],
        );
        assert.include(markers, "seed");
        assert.include(markers, "kept");
        assert.notInclude(markers, "ws_service");
        assert.notInclude(markers, "ws_grouped");
      }).pipe(Effect.scoped),
  );

  it.live(
    "forgetting workspace:<id> also purges and blocks user events grouped to that workspace",
    () =>
      Effect.gen(function* () {
        const api = yield* fakeHttp(fakePostHog);
        const outcome = yield* run(
          api.url,
          true,
          Effect.gen(function* () {
            const analytics = yield* ProductAnalytics;
            yield* analytics.capture({
              distinctId: otherUser,
              name: "post_published",
              properties: { marker: "seed" },
              groups: { workspace: otherWorkspace },
            });
            yield* Effect.sync(() => capturedEvents(api.received).length > 0).pipe(
              Effect.repeat({
                schedule: Schedule.spaced("10 millis"),
                until: (ready) => ready,
                times: 200,
              }),
            );
            yield* analytics.capture({
              distinctId: userId,
              name: "post_published",
              properties: { marker: "grouped_before" },
              groups: { workspace: workspaceId },
            });
            const result = yield* analytics.forget([workspaceSubject(workspaceId)]);
            yield* analytics.capture({
              distinctId: userId,
              name: "post_published",
              properties: { marker: "grouped_after" },
              groups: { workspace: workspaceId },
            });
            return result;
          }),
        );
        assert.strictEqual(outcome, "deleted");
        const markers = capturedEvents(api.received).map(
          (event) => (event["properties"] as Record<string, unknown>)["marker"],
        );
        assert.include(markers, "seed");
        assert.notInclude(markers, "grouped_before");
        assert.notInclude(markers, "grouped_after");
      }).pipe(Effect.scoped),
  );

  it.live(
    "drops workspace-grouped events even when capture() races forget() while a prior post() is in flight",
    () =>
      Effect.gen(function* () {
        const sentBatches: Array<ReadonlyArray<Record<string, unknown>>> = [];
        const deletedIds: Array<ReadonlyArray<string>> = [];
        const firstBatchStarted = yield* Deferred.make<void>();
        const releaseFirstBatch = yield* Deferred.make<void>();
        let captureCalls = 0;

        const client = HttpClient.make((request) =>
          Effect.gen(function* () {
            const url = new URL(request.url);
            const raw = request.body._tag === "Uint8Array" ? request.body.body : new Uint8Array();
            const parsed = JSON.parse(new TextDecoder().decode(raw)) as Record<string, unknown>;
            if (url.pathname === "/i/v1/analytics/events") {
              captureCalls += 1;
              const batch = parsed["batch"] as ReadonlyArray<Record<string, unknown>>;
              if (captureCalls === 1) {
                yield* Deferred.succeed(firstBatchStarted, undefined);
                yield* Deferred.await(releaseFirstBatch);
              }
              sentBatches.push(batch);
              return HttpClientResponse.fromWeb(
                request,
                new Response(
                  JSON.stringify({
                    results: Object.fromEntries(
                      batch.map((item) => [String(item["uuid"]), { result: "ok" }]),
                    ),
                  }),
                  { status: 200, headers: { "content-type": "application/json" } },
                ),
              );
            }
            if (url.pathname === "/api/projects/4242/persons/bulk_delete/") {
              deletedIds.push(parsed["distinct_ids"] as ReadonlyArray<string>);
              return HttpClientResponse.fromWeb(
                request,
                new Response(
                  JSON.stringify({
                    deletion_errors: [],
                    persons_found: 1,
                    recordings_queued_for_deletion: true,
                  }),
                  { status: 202, headers: { "content-type": "application/json" } },
                ),
              );
            }
            return HttpClientResponse.fromWeb(request, new Response("{}", { status: 404 }));
          }),
        );

        yield* Effect.gen(function* () {
          const analytics = yield* ProductAnalytics;
          // Occupy post() with an unrelated seed event.
          yield* analytics.capture({
            distinctId: otherUser,
            name: "post_published",
            properties: { marker: "in_flight_seed" },
            groups: { workspace: otherWorkspace },
          });
          yield* Deferred.await(firstBatchStarted);

          // Race concurrent captures for workspaceId (both workspace:<id> and grouped user events) against forget([workspaceId]).
          const racingCaptures = Array.from({ length: 20 }, (_, i) =>
            i % 2 === 0
              ? analytics.capture({
                  distinctId: workspaceSubject(workspaceId),
                  name: "post_published",
                  properties: { marker: `race_service_${i}` },
                })
              : analytics.capture({
                  distinctId: userId,
                  name: "post_published",
                  properties: { marker: `race_grouped_${i}` },
                  groups: { workspace: workspaceId },
                }),
          );
          const keptCapture = analytics.capture({
            distinctId: otherUser,
            name: "post_published",
            properties: { marker: "race_kept" },
            groups: { workspace: otherWorkspace },
          });

          const forgetFiber = yield* Effect.forkChild(analytics.forget([workspaceId]));
          yield* Effect.all([...racingCaptures, keptCapture], {
            concurrency: "unbounded",
            discard: true,
          });
          // Release the in-flight seed batch so purge() completes and shutdown flushes remaining queued events.
          yield* Deferred.succeed(releaseFirstBatch, undefined);
          const outcome = yield* Fiber.join(forgetFiber);
          assert.strictEqual(outcome, "deleted");
        }).pipe(
          Effect.provide(
            PostHogProductAnalytics(settingsAt("http://127.0.0.1:19999", true)).pipe(
              Layer.provide(Layer.succeed(HttpClient.HttpClient, client)),
            ),
          ),
        );

        const allSent = sentBatches.flat();
        const markers = allSent.map(
          (event) => (event["properties"] as Record<string, unknown>)["marker"],
        );
        assert.include(markers, "in_flight_seed");
        assert.include(markers, "race_kept");
        assert.isFalse(
          allSent.some((event) => {
            const props = event["properties"] as Record<string, unknown>;
            const groups = props["$groups"] as { readonly workspace?: string } | undefined;
            return (
              event["distinct_id"] === workspaceSubject(workspaceId) ||
              event["distinct_id"] === workspaceId ||
              groups?.workspace === workspaceId
            );
          }),
          "no forgotten workspace event may ever be posted",
        );
        assert.deepStrictEqual(deletedIds, [[workspaceId]]);
      }).pipe(Effect.scoped),
  );
});

describe("ProductAnalyticsSettings", () => {
  const read = (env: Record<string, string>) =>
    ProductAnalyticsSettings.pipe(
      Effect.provide(ConfigProvider.layer(ConfigProvider.fromUnknown(env))),
    );

  it.effect("is off without a key, and on PostHog's EU Cloud with one", () =>
    Effect.gen(function* () {
      assert.isTrue(Option.isNone(yield* read({})));
      const on = yield* read({
        PEAL_POSTHOG_KEY: "phc_synthetic",
        PEAL_POSTHOG_EXCLUDED_IDS: `${userId}, ${workspaceId}`,
      });
      assert.isTrue(Option.isSome(on));
      if (Option.isSome(on)) {
        assert.strictEqual(on.value.host, "https://eu.i.posthog.com");
        assert.strictEqual(on.value.environment, "development");
        assert.deepStrictEqual([...on.value.excluded], [userId, workspaceId]);
        assert.isTrue(Option.isNone(on.value.erasure));
      }
    }),
  );

  it.effect(
    "refuses a personal key without the project's id, and a host in plain http elsewhere than here",
    () =>
      Effect.gen(function* () {
        const half = yield* read({
          PEAL_POSTHOG_KEY: "phc_synthetic",
          PEAL_POSTHOG_PERSONAL_API_KEY: "phx_synthetic",
        }).pipe(Effect.flip);
        assert.include(String(half), "PEAL_POSTHOG_PROJECT_ID");
        const plain = yield* read({
          PEAL_POSTHOG_KEY: "phc_synthetic",
          PEAL_POSTHOG_HOST: "http://posthog.example",
        }).pipe(Effect.flip);
        assert.include(String(plain), "PEAL_POSTHOG_HOST");
      }),
  );
});
