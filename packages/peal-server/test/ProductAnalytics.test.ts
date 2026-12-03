import { assert, describe, it } from "@effect/vitest";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Effect from "effect/Effect";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import { PostHogProductAnalytics } from "../src/ProductAnalytics/PostHogProductAnalytics.ts";
import { ProductAnalytics } from "../src/ProductAnalytics/ProductAnalytics.ts";
import { ProductAnalyticsSettings } from "../src/ProductAnalytics/ProductAnalyticsSettings.ts";
import { type Answer, fakeHttp, type Received } from "./fakeHttp.ts";

const userId = "8f6c1c1e-0000-4000-8000-000000000001";
const excludedUser = "8f6c1c1e-0000-4000-8000-000000000002";
const workspaceId = "8f6c1c1e-0000-4000-8000-0000000000aa";

/** PostHog's capture v1 and bulk deletion, as they answer. */
const fakePostHog = (request: Received): Answer => {
  if (request.path === "/i/v1/analytics/events") {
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
        });
        const request = api.received.find((each) => each.path === "/i/v1/analytics/events");
        assert.strictEqual(request?.headers.authorization, "Bearer phc_synthetic");
        assert.strictEqual(request?.headers["posthog-sdk-info"], "peal-server/2.0.0");
        assert.isUndefined(request?.headers["traceparent"]);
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
