import { assert, describe, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as Headers from "effect/http/Headers";
import * as HttpRouter from "effect/http/HttpRouter";
import * as HttpServerRequest from "effect/http/HttpServerRequest";
import * as HttpServerResponse from "effect/http/HttpServerResponse";
import * as Layer from "effect/Layer";
import * as Logger from "effect/Logger";
import * as Metric from "effect/Metric";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import * as References from "effect/References";
import * as Schema from "effect/Schema";
import * as Tracer from "effect/Tracer";
import { ClientErrorRoutes } from "../src/ClientErrors.ts";
import { answering } from "../src/Docker/Answers.ts";
import {
  billingAccountGroupIdentify,
  catalogueEventNames,
  catalogueEventNameSet,
  makeEvent,
  safeToken,
  workspaceEnvelope,
  workspaceGroupIdentify,
} from "../src/ProductAnalytics/Catalogue.ts";
import {
  CurrentCorrelation,
  deterministicEventUuid,
  parsePostHogSessionId,
  posthogSessionHeader,
  productAnalyticsCorrelation,
  productSurfaceOf,
  telemetryAttributesOf,
  withCorrelation,
} from "../src/ProductAnalytics/Correlation.ts";
import {
  PostHogProductAnalytics,
  productAnalyticsEvents,
} from "../src/ProductAnalytics/PostHogProductAnalytics.ts";
import { ProductAnalytics } from "../src/ProductAnalytics/ProductAnalytics.ts";
import {
  GroupIdentifyEvent,
  ProductEvent,
  refusedKeyWords,
  workspaceSubject,
} from "../src/ProductAnalytics/ProductEvent.ts";
import { type Answer, fakeHttp, type Received } from "./fakeHttp.ts";

const userId = "8f6c1c1e-0000-4000-8000-000000000011";
const workspaceId = "8f6c1c1e-0000-4000-8000-0000000000aa";
const billingAccountId = "8f6c1c1e-0000-4000-8000-0000000000bb";
const consentedSessionId = "0194b8c0-1234-7abc-8def-0123456789ab";

const fakePostHog = (request: Received): Answer => {
  if (request.path === "/i/v1/analytics/events") {
    const batch = (request.body as { batch: ReadonlyArray<{ uuid: string }> }).batch;
    return {
      status: 200,
      body: { results: Object.fromEntries(batch.map(({ uuid }) => [uuid, { result: "ok" }])) },
    };
  }
  return { status: 404, body: { detail: "not found" } };
};

const capturedEvents = (received: ReadonlyArray<Received>) =>
  received
    .filter((request) => request.path === "/i/v1/analytics/events")
    .flatMap(
      (request) => (request.body as { batch: ReadonlyArray<Record<string, unknown>> }).batch,
    );

const settingsAt = (url: string) => ({
  key: Redacted.make("phc_synthetic"),
  host: url,
  environment: "sandbox",
  service: "peal-api",
  excluded: new Set<string>(),
  erasure: Option.none(),
});

const runWithAnalytics = <A, E>(url: string, use: Effect.Effect<A, E, ProductAnalytics>) =>
  use.pipe(
    Effect.provide(
      PostHogProductAnalytics(settingsAt(url)).pipe(Layer.provide(FetchHttpClient.layer)),
    ),
  );

describe("ProductAnalytics correlation spine", () => {
  it("generates deterministic RFC 4122 UUIDs from event seeds for deduplication", () => {
    const a = deterministicEventUuid("stripe:evt_123");
    const b = deterministicEventUuid("stripe:evt_123");
    const c = deterministicEventUuid("stripe:evt_456");
    assert.strictEqual(a, b);
    assert.notStrictEqual(a, c);
    assert.match(a, /^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u);
  });

  it("validates x-posthog-session-id strictly and rejects unconsented or malformed headers", () => {
    const valid = parsePostHogSessionId(
      Headers.fromInput({ [posthogSessionHeader]: consentedSessionId }),
    );
    assert.isTrue(Option.isSome(valid));
    if (Option.isSome(valid)) {
      assert.strictEqual(valid.value, consentedSessionId);
    }

    const rejected = [
      undefined,
      "",
      "   ",
      "short",
      "user@example.com",
      "https://evil.example/?q=1",
      "session with spaces",
      "has?query=1",
      "a".repeat(121),
    ];
    for (const bad of rejected) {
      const headers =
        bad === undefined ? Headers.empty : Headers.fromInput({ [posthogSessionHeader]: bad });
      assert.isTrue(
        Option.isNone(parsePostHogSessionId(headers)),
        `expected ${JSON.stringify(bad)} to be rejected`,
      );
    }
  });

  it("classifies transport surfaces into bounded ProductSurface values", () => {
    assert.strictEqual(productSurfaceOf("mcp"), "mcp");
    assert.strictEqual(productSurfaceOf("api"), "api");
    assert.strictEqual(productSurfaceOf("api", { userAgent: "n8n/1.90.0" }), "n8n");
    assert.strictEqual(productSurfaceOf("rpc", { hasSessionCookie: true }), "web");
    assert.strictEqual(productSurfaceOf("rpc", { userAgent: "peal-cli/2.0.0" }), "cli");
    assert.strictEqual(productSurfaceOf("webhook"), "webhook");
    assert.strictEqual(productSurfaceOf("cron"), "cron");
    assert.strictEqual(productSurfaceOf(undefined), "internal");
  });

  it.live(
    "attaches trace_id, command_id, surface, service, groups, deterministic uuid, and consented $session_id",
    () =>
      Effect.gen(function* () {
        const api = yield* fakeHttp(fakePostHog);
        const capturedTraceId: { value?: string } = {};

        yield* runWithAnalytics(
          api.url,
          Effect.gen(function* () {
            const analytics = yield* ProductAnalytics;
            const span = yield* Effect.currentSpan;
            capturedTraceId.value = span.traceId;

            const event = makeEvent(
              "post_published",
              workspaceEnvelope({
                distinctId: userId,
                workspaceId,
                billingAccountId,
                eventId: "pub:evt_001",
                commandId: "cmd_001",
              }),
              { platform: "bluesky", round: 1 },
            );

            // Emit twice with the same eventId (simulating retry/replay).
            yield* analytics.capture(event);
            yield* analytics.capture(event);
          }).pipe(
            withCorrelation({ sessionId: consentedSessionId, surface: "web", plan: "payAsYouGo" }),
            Effect.withSpan("Peal.Test.publish"),
          ),
        );

        const events = capturedEvents(api.received);
        assert.strictEqual(events.length, 2);
        const [first, second] = events;
        assert.strictEqual(first?.["uuid"], second?.["uuid"]);
        assert.strictEqual(first?.["uuid"], deterministicEventUuid("pub:evt_001"));

        const props = first?.["properties"] as Record<string, unknown>;
        assert.strictEqual(props["$session_id"], consentedSessionId);
        assert.strictEqual(props["trace_id"], capturedTraceId.value);
        assert.strictEqual(props["command_id"], "cmd_001");
        assert.strictEqual(props["surface"], "web");
        assert.strictEqual(props["service"], "peal-api");
        assert.strictEqual(props["plan"], "payAsYouGo");
        assert.strictEqual(props["workspace_id"], workspaceId);
        assert.strictEqual(props["billing_account_id"], billingAccountId);
        assert.strictEqual(props["$geoip_disable"], true);
        assert.strictEqual(props["environment"], "sandbox");
        assert.deepStrictEqual(props["$groups"], {
          workspace: workspaceId,
          billing_account: billingAccountId,
        });
      }),
  );

  it.live("omits $session_id when no consented session header is in context", () =>
    Effect.gen(function* () {
      const api = yield* fakeHttp(fakePostHog);
      yield* runWithAnalytics(
        api.url,
        Effect.gen(function* () {
          const analytics = yield* ProductAnalytics;
          yield* analytics.capture(
            makeEvent(
              "workspace_created",
              workspaceEnvelope({ distinctId: userId, workspaceId }),
              {},
            ),
          );
        }).pipe(Effect.withSpan("Peal.Test.unconsented")),
      );

      const events = capturedEvents(api.received);
      assert.strictEqual(events.length, 1);
      const props = events[0]?.["properties"] as Record<string, unknown>;
      assert.strictEqual("$session_id" in props, false);
      assert.strictEqual(typeof props["trace_id"], "string");
    }),
  );

  it.live("emits non-PII $groupidentify updates and rejects PII in group properties", () =>
    Effect.gen(function* () {
      const api = yield* fakeHttp(fakePostHog);
      yield* runWithAnalytics(
        api.url,
        Effect.gen(function* () {
          const analytics = yield* ProductAnalytics;
          yield* analytics.identifyGroup(
            workspaceGroupIdentify({
              workspaceId,
              billingAccountId,
              plan: "payAsYouGo",
              billingStanding: "active",
              activeSocialAccounts: 4,
              seatCount: 2,
              eventId: "ws-state-1",
            }),
          );
          yield* analytics.identifyGroup(
            billingAccountGroupIdentify({
              billingAccountId,
              stripeCustomerId: "cus_synthetic_123",
              stripeSubscriptionId: "sub_synthetic_456",
              plan: "payAsYouGo",
              subscriptionStatus: "active",
              paid: true,
              eventId: "bill-state-1",
            }),
          );
          // Intentional PII violation in group properties: must be dropped!
          yield* analytics.identifyGroup({
            groupType: "workspace",
            groupKey: workspaceId,
            properties: { workspace_name: "Secret Corp" },
          });
        }).pipe(Effect.withSpan("Peal.Test.groupIdentify")),
      );

      const events = capturedEvents(api.received);
      assert.strictEqual(events.length, 2);
      const ws = events[0];
      const bill = events[1];
      assert.strictEqual(ws?.["event"], "$groupidentify");
      assert.strictEqual(ws?.["distinct_id"], workspaceSubject(workspaceId));
      const wsProps = ws?.["properties"] as Record<string, unknown>;
      assert.strictEqual(wsProps["$group_type"], "workspace");
      assert.strictEqual(wsProps["$group_key"], workspaceId);
      assert.deepStrictEqual(wsProps["$group_set"], {
        billing_account_id: billingAccountId,
        plan: "payAsYouGo",
        billing_standing: "active",
        active_social_accounts: 4,
        seat_count: 2,
      });

      const billProps = bill?.["properties"] as Record<string, unknown>;
      assert.strictEqual(billProps["$group_type"], "billing_account");
      assert.strictEqual(billProps["$group_key"], billingAccountId);
      assert.deepStrictEqual(billProps["$group_set"], {
        stripe_customer_id: "cus_synthetic_123",
        stripe_subscription_id: "sub_synthetic_456",
        plan: "payAsYouGo",
        subscription_status: "active",
        paid: true,
      });
    }),
  );

  it.live("purges queued $groupidentify events when a workspace is forgotten", () =>
    Effect.gen(function* () {
      const api = yield* fakeHttp(fakePostHog);
      yield* runWithAnalytics(
        api.url,
        Effect.gen(function* () {
          const analytics = yield* ProductAnalytics;
          yield* analytics.identifyGroup(
            workspaceGroupIdentify({ workspaceId, plan: "free", eventId: "ws-erase-1" }),
          );
          yield* analytics.forget([workspaceId, workspaceSubject(workspaceId)]);
        }),
      );
      const events = capturedEvents(api.received);
      assert.strictEqual(events.length, 0);
    }),
  );

  it("blocks every forbidden property word and PII-shaped value across ProductEvent and GroupIdentifyEvent", () => {
    const decodeEvent = Schema.decodeUnknownOption(ProductEvent);
    const decodeGroup = Schema.decodeUnknownOption(GroupIdentifyEvent);

    // Every refused key word must fail validation.
    for (const word of refusedKeyWords) {
      for (const key of [word, `user_${word}`, `${word}_value`]) {
        assert.isTrue(
          Option.isNone(
            decodeEvent({
              distinctId: userId,
              name: "post_published",
              properties: { [key]: "safe_token" },
            }),
          ),
          `expected forbidden key "${key}" to fail ProductEvent`,
        );
        assert.isTrue(
          Option.isNone(
            decodeGroup({
              groupType: "workspace",
              groupKey: workspaceId,
              properties: { [key]: "safe_token" },
            }),
          ),
          `expected forbidden key "${key}" to fail GroupIdentifyEvent`,
        );
      }
    }

    // PII-shaped values must fail even under allowed keys.
    const forbiddenValues = [
      "alice@example.com",
      "https://peal.social/posts?token=abc",
      "Hello world post body",
      "Bearer synthetic_secret",
      "foo#fragment",
      "key=val&other=1",
      "",
      "a".repeat(121),
    ];
    for (const value of forbiddenValues) {
      assert.isTrue(
        Option.isNone(
          decodeEvent({
            distinctId: userId,
            name: "post_published",
            properties: { reason: value },
          }),
        ),
        `expected value ${JSON.stringify(value)} to fail ProductEvent`,
      );
      assert.strictEqual(safeToken(value), "other");
    }

    // Dollar-prefixed keys cannot be injected via free-form properties.
    assert.isTrue(
      Option.isNone(
        decodeEvent({
          distinctId: userId,
          name: "post_published",
          properties: { $session_id: consentedSessionId },
        }),
      ),
    );
    assert.isTrue(
      Option.isNone(
        decodeEvent({
          distinctId: userId,
          name: "$pageview",
          properties: {},
        }),
      ),
    );

    // Every event in the canonical catalogue passes EventName validation.
    assert.isTrue(catalogueEventNames.length >= 40);
    for (const name of catalogueEventNames) {
      assert.isTrue(catalogueEventNameSet.has(name));
      assert.isTrue(
        Option.isSome(
          decodeEvent({
            distinctId: userId,
            name,
            properties: {},
          }),
        ),
        `catalogue event "${name}" must satisfy ProductEvent`,
      );
    }
  });

  it.live(
    "propagates consented x-posthog-session-id in answering() and keeps untraced paths dark",
    () =>
      Effect.gen(function* () {
        const logged: Array<{
          readonly message: unknown;
          readonly annotations: Record<string, unknown>;
        }> = [];
        const captureLogger = Logger.make((options) => {
          logged.push({
            message: options.message,
            annotations: options.fiber.getRef(References.CurrentLogAnnotations),
          });
        });

        const recordedSpanAttrs: Record<string, unknown> = {};
        const request = HttpServerRequest.fromWeb(
          new Request("https://app.peal.example/api/rpc/publishing", {
            method: "POST",
            headers: { [posthogSessionHeader]: consentedSessionId },
          }),
        );

        let seenCorrelation: { readonly sessionId?: string; readonly surface?: string } = {};

        yield* answering(
          Effect.gen(function* () {
            seenCorrelation = yield* CurrentCorrelation;
            const span = yield* Effect.currentSpan;
            for (const [k, v] of span.attributes) recordedSpanAttrs[k] = v;
            return HttpServerResponse.empty({ status: 200 });
          }),
        ).pipe(
          Effect.provideService(HttpServerRequest.HttpServerRequest, request),
          Effect.provideService(Logger.CurrentLoggers, new Set([captureLogger])),
          Effect.withSpan("http.server"),
        );

        assert.strictEqual(seenCorrelation.sessionId, consentedSessionId);
        assert.strictEqual(seenCorrelation.surface, "web");
        assert.strictEqual(recordedSpanAttrs["posthog.session_id"], consentedSessionId);
        const answeredLog = logged.find(
          (entry) =>
            entry.message === "answered" ||
            (Array.isArray(entry.message) && entry.message[0] === "answered"),
        );
        assert.isDefined(answeredLog);
        assert.strictEqual(answeredLog?.annotations["posthog.session_id"], consentedSessionId);

        // Untraced paths must emit ZERO logs and ZERO span attributes even with session header.
        logged.length = 0;
        for (const path of [
          "/l/abc123",
          "/api/health",
          "/api/ready",
          "/api/notifications/weekly-digest/unsubscribe/secret-tok",
        ]) {
          const darkRequest = HttpServerRequest.fromWeb(
            new Request(`https://app.peal.example${path}`, {
              method: "GET",
              headers: { [posthogSessionHeader]: consentedSessionId },
            }),
          );
          let tracerEnabled = true;
          yield* answering(
            Effect.gen(function* () {
              tracerEnabled = yield* Effect.serviceOption(Tracer.Tracer).pipe(
                Effect.andThen(Effect.currentSpan.pipe(Effect.option)),
                Effect.map(Option.isSome),
              );
              return HttpServerResponse.empty({ status: 204 });
            }),
          ).pipe(
            Effect.provideService(HttpServerRequest.HttpServerRequest, darkRequest),
            Effect.provideService(Logger.CurrentLoggers, new Set([captureLogger])),
          );
          assert.strictEqual(tracerEnabled, false);
          assert.strictEqual(logged.length, 0, `expected no logs for untraced path ${path}`);
        }
      }),
  );

  it("builds non-PII telemetry attributes with exact OTel/Axiom attribute names", () => {
    assert.deepStrictEqual(
      telemetryAttributesOf({
        workspaceId,
        billingAccountId,
        surface: "web",
        plan: "payAsYouGo",
        sessionId: consentedSessionId,
        stripeEventId: "evt_synthetic_1",
        stripeCustomerId: "cus_synthetic_1",
        stripeSubscriptionId: "sub_synthetic_1",
      }),
      {
        "peal.workspace_id": workspaceId,
        "peal.billing_account_id": billingAccountId,
        "peal.surface": "web",
        "peal.plan": "payAsYouGo",
        "posthog.session_id": consentedSessionId,
        "stripe.event_id": "evt_synthetic_1",
        "stripe.customer_id": "cus_synthetic_1",
        "stripe.subscription_id": "sub_synthetic_1",
      },
    );
  });

  it.live(
    "logs consented posthog.session_id on /api/client-errors and omits it when unconsented or malformed",
    () =>
      Effect.gen(function* () {
        const logged: Array<{ readonly annotations: Record<string, unknown> }> = [];
        const captureLogger = Logger.make((options) => {
          logged.push({
            annotations: options.fiber.getRef(References.CurrentLogAnnotations),
          });
        });

        const app = yield* HttpRouter.toHttpEffect(ClientErrorRoutes);
        const body = JSON.stringify({
          digest: null,
          kind: "uncaught",
          message: "Synthetic render error",
          path: "/en/app/ws_123456/posts",
          release: "abc1234",
          route: "/[locale]/app/[workspaceId]/posts",
          stack: null,
          traceId: "0123456789abcdef0123456789abcdef",
          userAgent: "SyntheticBrowser/1.0",
        });

        const consentedReq = HttpServerRequest.fromWeb(
          new Request("https://app.peal.example/api/client-errors", {
            method: "POST",
            headers: {
              "content-type": "application/json",
              [posthogSessionHeader]: consentedSessionId,
            },
            body,
          }),
        );
        const res1 = yield* app.pipe(
          Effect.provideService(HttpServerRequest.HttpServerRequest, consentedReq),
          Effect.provideService(Logger.CurrentLoggers, new Set([captureLogger])),
        );
        assert.strictEqual(res1.status, 204);
        assert.strictEqual(logged.at(-1)?.annotations["posthog.session_id"], consentedSessionId);
        assert.strictEqual(
          logged.at(-1)?.annotations["peal.client_error.trace_id"],
          "0123456789abcdef0123456789abcdef",
        );

        // Unconsented (no header) and malformed header must omit posthog.session_id.
        for (const badHeader of [undefined, "bad session with spaces"]) {
          const req = HttpServerRequest.fromWeb(
            new Request("https://app.peal.example/api/client-errors", {
              method: "POST",
              headers: {
                "content-type": "application/json",
                ...(badHeader === undefined ? {} : { [posthogSessionHeader]: badHeader }),
              },
              body,
            }),
          );
          const res = yield* app.pipe(
            Effect.provideService(HttpServerRequest.HttpServerRequest, req),
            Effect.provideService(Logger.CurrentLoggers, new Set([captureLogger])),
          );
          assert.strictEqual(res.status, 204);
          assert.strictEqual("posthog.session_id" in (logged.at(-1)?.annotations ?? {}), false);
        }
      }),
  );

  it.live(
    "intentional breakage: stripping trace_id or injecting forbidden keys trips correlation and invalid metrics",
    () =>
      Effect.gen(function* () {
        const api = yield* fakeHttp(fakePostHog);
        const beforeMissing = (yield* Metric.value(
          Metric.withAttributes(productAnalyticsCorrelation, { status: "missing_trace" }),
        )).count;
        const beforeInvalid = (yield* Metric.value(
          Metric.withAttributes(productAnalyticsEvents, { outcome: "invalid" }),
        )).count;

        yield* runWithAnalytics(
          api.url,
          Effect.gen(function* () {
            const analytics = yield* ProductAnalytics;
            // Intentionally emit outside any active span (no trace_id).
            yield* analytics.capture(
              makeEvent("post_created", workspaceEnvelope({ distinctId: userId, workspaceId }), {}),
            );
            // Intentionally inject forbidden email key.
            yield* analytics.capture({
              distinctId: userId,
              name: "post_created",
              properties: { email: "leak@example.com" },
            });
          }),
        );

        const afterMissing = (yield* Metric.value(
          Metric.withAttributes(productAnalyticsCorrelation, { status: "missing_trace" }),
        )).count;
        const afterInvalid = (yield* Metric.value(
          Metric.withAttributes(productAnalyticsEvents, { outcome: "invalid" }),
        )).count;
        assert.strictEqual(afterMissing - beforeMissing, 1);
        assert.strictEqual(afterInvalid - beforeInvalid, 1);
      }),
  );
});
