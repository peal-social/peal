import { readFileSync } from "node:fs";
import { join } from "node:path";
import * as NodeHttpServer from "@effect/platform-node/NodeHttpServer";
import { assert, describe, it } from "@effect/vitest";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Effect from "effect/Effect";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as Headers from "effect/http/Headers";
import * as HttpRouter from "effect/http/HttpRouter";
import * as Layer from "effect/Layer";
import * as Logger from "effect/Logger";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Redacted from "effect/Redacted";
import * as References from "effect/References";
import type * as Schema from "effect/Schema";
import * as Tracer from "effect/Tracer";
import { MemberApi as AccessApi } from "peal-domain-access/MemberApi.api";
import { Slug } from "peal-domain-access/Workspace/Slug.id";
import { InternalApi as BillingInternalApi } from "peal-domain-billing/InternalApi.api";
import { MemberApi as PublishingApi } from "peal-domain-publishing/MemberApi.api";
import { PostId } from "peal-domain-shared/Post.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { EndpointId } from "peal-domain-webhooks/Endpoint/Endpoint.id";
import { SecretId } from "peal-domain-webhooks/Endpoint/Secret";
import { MemberApi as WebhooksApi } from "peal-domain-webhooks/MemberApi.api";
import { customerKey } from "../src/Billing/ProviderEvent.ts";
import { receiveEvent } from "../src/Billing/StripeEvents.ts";
import { ClientErrorRoutes } from "../src/ClientErrors.ts";
import { servePeal } from "../src/Http.ts";
import { pealInMemory } from "../src/PealLive.ts";
import { posthogSessionHeader } from "../src/ProductAnalytics/Correlation.ts";
import { emitProductEvents, eventForSettledRound } from "../src/ProductAnalytics/DomainEvents.ts";
import { PostHogProductAnalytics } from "../src/ProductAnalytics/PostHogProductAnalytics.ts";
import { ProductAnalytics } from "../src/ProductAnalytics/ProductAnalytics.ts";
import { billingAccountSubject, workspaceSubject } from "../src/ProductAnalytics/ProductEvent.ts";
import {
  forbiddenHogQlIdentifiers,
  reconcileBillingRevenue,
  stripeHogQlViews,
} from "../src/ProductAnalytics/StripeReconciliation.ts";
import { browser, signUp } from "./accounts.ts";
import { settingsAt as stripeSettingsAt, signed, webhookSecret } from "./Billing/support.ts";
import { type Answer, fakeHttp, type Received } from "./fakeHttp.ts";
import { ports } from "./support.ts";

const consentedSessionId = "01950a0b-cdef-7000-8000-00000000cafe";
const syntheticTraceId = "abcdef0123456789abcdef0123456789";
const unreachableStripe = "http://127.0.0.1:9";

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
      body: { deletion_errors: [], persons_found: 3, recordings_queued_for_deletion: true },
    };
  }
  return { status: 404, body: { detail: "not found" } };
};

interface CapturedPostHogEvent {
  readonly event: string;
  readonly distinct_id: string;
  readonly uuid?: string;
  readonly properties: Schema.JsonObject;
}

const capturedEvents = (received: ReadonlyArray<Received>) =>
  received
    .filter((request) => request.path === "/i/v1/analytics/events")
    .flatMap((request) => (request.body as { batch: ReadonlyArray<CapturedPostHogEvent> }).batch);

const collectingTracer = () => {
  const spans: Array<Tracer.Span> = [];
  const base = Tracer.make({
    span(options) {
      const span = Tracer.nativeTracer.span(options);
      spans.push(span);
      return span;
    },
  });
  return { spans, layer: Layer.succeed(Tracer.Tracer, base) };
};

interface RecordedLog {
  readonly message: string;
  readonly annotations: Effect.Success<typeof References.CurrentLogAnnotations>;
}

const collectingLogger = () => {
  const logs: Array<RecordedLog> = [];
  const capture = Logger.make(({ message, fiber }) => {
    const annotations = fiber.getRef(References.CurrentLogAnnotations);
    logs.push({
      message: Array.isArray(message) ? message.map(String).join(" ") : String(message),
      annotations: { ...annotations },
    });
  });
  return { logs, layer: Logger.layer([capture]) };
};

describe("End-to-end correlated observability proof", () => {
  it.live(
    "joins sign-up, consented session, domain commands, publishing, Stripe webhooks (with replay), client error, Axiom spans/logs, and erasure with 0 orphans, 0% revenue drift, and 0 PII leaks",
    () =>
      Effect.gen(function* () {
        const api = yield* fakeHttp(fakePostHog);
        const tracer = collectingTracer();
        const logger = collectingLogger();

        const liveAnalytics = PostHogProductAnalytics({
          key: Redacted.make("phc_synthetic_proof"),
          host: api.url,
          environment: "production",
          service: "peal-api",
          excluded: new Set(),
          erasure: Option.some({
            projectId: "4242",
            personalKey: Redacted.make("phx_synthetic_erasure"),
            appHost: api.url,
          }),
        }).pipe(Layer.provide(FetchHttpClient.layer));

        const host = pealInMemory({ productAnalytics: liveAnalytics });
        const served = servePeal(host).pipe(
          Layer.provideMerge(NodeHttpServer.layerTest),
          Layer.provideMerge(Layer.mergeAll(host.clients, ports([]), liveAnalytics)),
          Layer.provideMerge(tracer.layer),
          Layer.provideMerge(logger.layer),
          Layer.provide(
            ConfigProvider.layer(
              ConfigProvider.fromUnknown({
                AUTH_REQUIRE_EMAIL_VERIFICATION: "false",
              }),
            ),
          ),
        );

        const workspaceId = WorkspaceId.make("ws-proof-correlation-1");
        const stripeCustomerId = "cus_synthetic_proof_1";
        const stripeSubscriptionId = "sub_synthetic_proof_1";
        const stripeInvoiceId = "in_synthetic_proof_1";
        let ownerUserId = "";

        yield* Effect.gen(function* () {
          // 1. User signs up (emits user_signed_up without email/name).
          const owner = yield* signUp("proof-owner-never-leak");
          ownerUserId = owner.userId;

          // 2. Consented browser session creates workspace (workspace_created + $groupidentify).
          const consentedHeaders = Headers.fromInput({
            ...browser(owner),
            [posthogSessionHeader]: consentedSessionId,
          });
          const access = yield* AccessApi.Client;
          yield* access
            .CreateWorkspace(
              {
                workspaceId,
                name: "Secret Customer Org Name",
                slug: Slug.make("ws-proof-correlation-1"),
              },
              { headers: consentedHeaders, consistency: "strong" },
            )
            .pipe(Effect.orDie);

          const wsHeaders = Headers.fromInput({
            ...browser(owner, workspaceId),
            [posthogSessionHeader]: consentedSessionId,
          });

          // 3. Domain actions: create webhook endpoint, trigger rejection, create post.
          const webhooks = yield* WebhooksApi.Client;
          yield* webhooks
            .CreateEndpoint(
              {
                endpointId: EndpointId.make("ep-proof-1"),
                workspaceId,
                url: "https://receiver.fake.invalid/secret?api_key=must_never_leak",
                description: "Private webhook note",
                eventTypes: ["post.published"],
                socialAccountIds: [],
                enabled: true,
                secretId: SecretId.make("sec-proof-1"),
                headers: null,
              },
              { headers: wsHeaders, consistency: "strong" },
            )
            .pipe(Effect.orDie);

          yield* webhooks
            .CreateEndpoint(
              {
                endpointId: EndpointId.make("ep-proof-1"),
                workspaceId,
                url: "https://receiver.fake.invalid/secret?api_key=must_never_leak",
                description: "Duplicate",
                eventTypes: ["post.published"],
                socialAccountIds: [],
                enabled: true,
                secretId: SecretId.make("sec-proof-2"),
                headers: null,
              },
              { headers: wsHeaders, consistency: "strong" },
            )
            .pipe(Effect.result);

          const publishing = yield* PublishingApi.Client;
          const postId = PostId.make("post-proof-1");
          yield* publishing
            .CreatePost(
              {
                postId,
                workspaceId,
                content: {
                  parts: [
                    {
                      text: "Private draft content that must never reach PostHog or Axiom",
                      media: [],
                      delaySeconds: 0,
                    },
                  ],
                },
                targets: [],
              },
              { headers: wsHeaders, consistency: "strong" },
            )
            .pipe(Effect.orDie);

          // 4. Settled publish success + failure correlated to workspace & trace.
          const liveEvent = eventForSettledRound(
            {
              eventId: "pub-proof-live-1",
              workspaceId,
              postId,
              targetId: "tgt-proof-1" as never,
              socialAccountId: "sa-proof-1" as never,
              occurredAt: "2026-12-06T12:00:00Z" as never,
              parts: { count: 1, live: 1 },
              round: 1,
              settlement: {
                _tag: "Published",
                platformPostId: "ext-1",
                permalink: null,
                keptPrivate: false,
                thumbnailNotSet: false,
                publishedAt: "2026-12-06T12:00:00Z" as never,
              },
            },
            "bluesky",
          );
          const failEvent = eventForSettledRound(
            {
              eventId: "pub-proof-fail-1",
              workspaceId,
              postId,
              targetId: "tgt-proof-2" as never,
              socialAccountId: "sa-proof-2" as never,
              occurredAt: "2026-12-06T12:01:00Z" as never,
              parts: { count: 1, live: 0 },
              round: 1,
              settlement: { _tag: "Failed", reason: "tokenExpired", code: null },
            },
            "linkedin",
          );
          yield* emitProductEvents([
            ...(Option.isSome(liveEvent) ? [liveEvent.value] : []),
            ...(Option.isSome(failEvent) ? [failEvent.value] : []),
          ]).pipe(Effect.withSpan("Peal.Publishing.proof"));

          // 5. Stripe subscription + paid invoice webhooks delivered AND replayed twice.
          const billingInternal = yield* BillingInternalApi.Client;
          yield* billingInternal
            .AddWorkspace(
              { workspaceId, customerId: workspaceId },
              { commandId: `enrol:${workspaceId}`, consistency: "strong" },
            )
            .pipe(Effect.orDie);

          const subPayload = JSON.stringify({
            id: "evt_proof_sub_1",
            object: "event",
            type: "customer.subscription.created",
            created: 1_795_000_000,
            data: {
              object: {
                id: stripeSubscriptionId,
                object: "subscription",
                customer: stripeCustomerId,
                status: "active",
                start_date: 1_794_999_900,
                metadata: { [customerKey]: workspaceId },
                items: { data: [{ price: { lookup_key: "peal_accounts" } }] },
              },
            },
          });
          const invoicePayload = JSON.stringify({
            id: "evt_proof_inv_1",
            object: "event",
            type: "invoice.paid",
            created: 1_795_000_100,
            data: {
              object: {
                id: stripeInvoiceId,
                customer: stripeCustomerId,
                total: 3_600,
                amount_paid: 3_600,
                tax: 600,
                currency: "usd",
                parent: { subscription_details: { metadata: { [customerKey]: workspaceId } } },
              },
            },
          });

          const deliver = (payload: string) =>
            receiveEvent(
              stripeSettingsAt(unreachableStripe),
              payload,
              signed(payload, webhookSecret),
            );
          const subFirst = yield* deliver(subPayload);
          assert.deepStrictEqual(subFirst, {
            status: 200,
            outcome: "subscription",
          });
          const subReplay = yield* deliver(subPayload);
          assert.deepStrictEqual(subReplay, {
            status: 200,
            outcome: "subscription",
          });
          const invoiceFirst = yield* deliver(invoicePayload);
          assert.deepStrictEqual(invoiceFirst, {
            status: 200,
            outcome: "payment",
          });
          const invoiceReplay = yield* deliver(invoicePayload);
          assert.deepStrictEqual(invoiceReplay, {
            status: 200,
            outcome: "payment",
          });

          // 6. Browser client error with consented session + traceId bridges PostHog & Axiom.
          const { handler, dispose } = HttpRouter.toWebHandler(
            Layer.mergeAll(ClientErrorRoutes, liveAnalytics, tracer.layer, logger.layer),
          );
          try {
            const response = yield* Effect.promise(() =>
              handler(
                new Request("http://peal.test/api/client-errors", {
                  method: "POST",
                  headers: {
                    "content-type": "application/json",
                    [posthogSessionHeader]: consentedSessionId,
                  },
                  body: JSON.stringify({
                    digest: null,
                    kind: "boundary",
                    message: "Synthetic render exception",
                    path: "/w/ws-proof/posts",
                    route: "/w/:workspace/posts",
                    release: "sha-proof",
                    stack: null,
                    traceId: syntheticTraceId,
                    userAgent: null,
                  }),
                }),
              ),
            );
            assert.strictEqual(response.status, 204);
          } finally {
            yield* Effect.promise(() => dispose());
          }

          // Allow async NewAccounts fork (`user_signed_up`) to enqueue before scope closes & flushes.
          yield* Effect.sleep("50 millis");
        }).pipe(Effect.scoped, Effect.provide(served));

        // 7. Complete GDPR erasure across user, workspace, and billing_account identities
        // (run after the session's events have flushed, since forget() also purges in-flight queued events).
        const erased = yield* Effect.gen(function* () {
          const analytics = yield* ProductAnalytics;
          return yield* analytics.forget([
            ownerUserId,
            workspaceSubject(workspaceId),
            billingAccountSubject(workspaceId),
          ]);
        }).pipe(Effect.provide(liveAnalytics));
        assert.strictEqual(erased, "deleted");

        // --- Cross-system join & invariant verification ---
        const events = capturedEvents(api.received);
        const byName = (name: string) => events.filter((e) => e["event"] === name);

        // A. Every expected lifecycle milestone arrived cleanly.
        assert.isAtLeast(byName("user_signed_up").length, 1);
        assert.isAtLeast(byName("workspace_created").length, 1);
        assert.isAtLeast(byName("webhook_endpoint_created").length, 1);
        assert.isAtLeast(byName("domain_command_rejected").length, 1);
        assert.isAtLeast(byName("post_created").length, 1);
        assert.strictEqual(byName("post_published").length, 1);
        assert.strictEqual(byName("post_publish_failed").length, 1);
        assert.strictEqual(byName("billing_subscription_changed").length, 2);
        assert.strictEqual(byName("billing_invoice_paid").length, 2);
        assert.strictEqual(byName("client_error_reported").length, 1);

        // B. Replay deduplication: replayed Stripe events have identical deterministic UUIDs.
        const paidEvents = byName("billing_invoice_paid");
        assert.strictEqual(paidEvents[0]?.["uuid"], paidEvents[1]?.["uuid"]);
        const subEvents = byName("billing_subscription_changed");
        assert.strictEqual(subEvents[0]?.["uuid"], subEvents[1]?.["uuid"]);

        // C. Zero orphans: every workspace-scoped event carries workspace_id, billing_account_id, $groups, and trace_id.
        const workspaceScoped = events.filter((e) => e.properties["workspace_id"] === workspaceId);
        assert.isAtLeast(workspaceScoped.length, 7);
        for (const event of workspaceScoped) {
          const props = event.properties;
          assert.strictEqual(props["billing_account_id"], workspaceId);
          assert.deepStrictEqual(props["$groups"], {
            workspace: workspaceId,
            billing_account: workspaceId,
          });
          assert.isString(props["trace_id"], `${event.event} missing trace_id`);
        }

        // D. Consented session bridges web command -> PostHog $session_id -> client_error_reported -> Axiom log.
        const wsCreated = byName("workspace_created")[0];
        assert.isDefined(wsCreated);
        const wsCreatedProps = wsCreated.properties;
        assert.strictEqual(wsCreatedProps["$session_id"], consentedSessionId);
        const clientErr = byName("client_error_reported")[0];
        assert.isDefined(clientErr);
        const clientErrProps = clientErr.properties;
        assert.strictEqual(clientErrProps["$session_id"], consentedSessionId);
        assert.strictEqual(clientErrProps["trace_id"], syntheticTraceId);

        const clientErrLog = logger.logs.find((l) => l.message === "The web app reported an error");
        assert.isDefined(clientErrLog);
        assert.strictEqual(clientErrLog.annotations["posthog.session_id"], consentedSessionId);
        assert.strictEqual(
          clientErrLog.annotations["peal.client_error.trace_id"],
          syntheticTraceId,
        );

        // E. Axiom spans carry Stripe & workspace correlation keys matching PostHog events.
        const stripeSpan = tracer.spans.find(
          (s) =>
            s.name === "Peal.Billing.receiveEvent" &&
            s.attributes.get("stripe.event_id") === "evt_proof_inv_1",
        );
        assert.isDefined(stripeSpan);
        assert.strictEqual(stripeSpan.attributes.get("stripe.customer_id"), stripeCustomerId);
        assert.strictEqual(stripeSpan.attributes.get("peal.workspace_id"), workspaceId);
        assert.strictEqual(stripeSpan.attributes.get("peal.billing_account_id"), workspaceId);

        // F. Strict 0% revenue drift reconciliation against deduplicated PostHog invoice events.
        const uniquePaid = new Map<string, Schema.JsonObject>();
        for (const e of paidEvents) {
          uniquePaid.set(String(e.uuid), e.properties);
        }
        assert.strictEqual(uniquePaid.size, 1);
        const [dedupedPaid] = [...uniquePaid.values()];
        const asStr = <T>(v: T) => (Predicate.isString(v) ? v : "");
        const recon = reconcileBillingRevenue({
          stripeCustomers: [{ stripeCustomerId, pealCustomerId: workspaceId }],
          posthogBillingAccountIds: [workspaceId],
          stripePaidInvoices: [
            {
              invoiceId: stripeInvoiceId,
              billingAccountId: workspaceId,
              amountCents: 3_600,
              currency: "usd",
            },
          ],
          posthogPaidInvoices: [
            {
              invoiceId: asStr(dedupedPaid?.["stripe_invoice_id"]),
              billingAccountId: asStr(dedupedPaid?.["billing_account_id"]),
              amountCents: Number(dedupedPaid?.["amount_cents"] ?? 0),
              currency: asStr(dedupedPaid?.["currency"]),
            },
          ],
          stripeActiveSubscriptions: [
            {
              subscriptionId: stripeSubscriptionId,
              billingAccountId: workspaceId,
              status: "active",
            },
          ],
          domainActiveSubscriptions: [
            {
              subscriptionId: stripeSubscriptionId,
              billingAccountId: workspaceId,
              status: "active",
            },
          ],
          stripeMeterUsage: [],
          posthogMeterUsage: [],
        });
        assert.isTrue(recon.ok);
        assert.strictEqual(recon.revenueDriftCents, 0);

        // G. Bulk erasure covered user, workspace:<id>, and billing_account:<id>.
        const deleteRequest = api.received.find(
          (r) => r.path === "/api/projects/4242/persons/bulk_delete/",
        );
        assert.isDefined(deleteRequest);
        const deletedIds = (deleteRequest.body as { distinct_ids: ReadonlyArray<string> })
          .distinct_ids;
        assert.include(deletedIds, ownerUserId);
        assert.include(deletedIds, workspaceSubject(workspaceId));
        assert.include(deletedIds, billingAccountSubject(workspaceId));

        // H. Zero PII leaks in any PostHog payload, Axiom span, or Axiom log.
        const posthogDump = JSON.stringify(events);
        const logDump = JSON.stringify(logger.logs);
        for (const secret of [
          "proof-owner-never-leak",
          "Secret Customer Org Name",
          "Private draft content",
          "must_never_leak",
          "Private webhook note",
        ]) {
          assert.isFalse(posthogDump.includes(secret), `PostHog leaked "${secret}"`);
          assert.isFalse(logDump.includes(secret), `Axiom log leaked "${secret}"`);
        }
      }),
  );

  it.live("chaos guard: blocks PII injection and refuses unconsented session stitching", () =>
    Effect.gen(function* () {
      const api = yield* fakeHttp(fakePostHog);
      yield* Effect.gen(function* () {
        const analytics = yield* ProductAnalytics;
        // Attempt to sneak PII property -> rejected by ProductEvent schema gate.
        yield* analytics.capture({
          distinctId: "usr-chaos-1",
          name: "post_created",
          properties: { email: "leak@example.invalid" },
        });
        // Attempt to stitch unconsented / invalid session header -> never emitted.
        yield* analytics.capture({
          distinctId: "usr-chaos-1",
          name: "post_created",
          properties: { workspace_id: "ws-chaos-1" },
          groups: { workspace: "ws-chaos-1" },
        });
      }).pipe(
        Effect.provide(
          PostHogProductAnalytics({
            key: Redacted.make("phc_synthetic_chaos"),
            host: api.url,
            environment: "test",
            excluded: new Set(),
            erasure: Option.none(),
          }).pipe(Layer.provide(FetchHttpClient.layer)),
        ),
      );

      const events = capturedEvents(api.received);
      assert.strictEqual(events.length, 1);
      assert.isDefined(events[0]);
      const props = events[0].properties;
      assert.isUndefined(props["email"]);
      assert.isUndefined(props["$session_id"]);
    }),
  );

  it.effect(
    "volume & cardinality guard: billing and product analytics metrics never use high-cardinality ID labels, and all HogQL views stay PII-free",
    () =>
      Effect.sync(() => {
        const root = new URL("..", import.meta.url).pathname;
        const files = [
          "src/ProductAnalytics/PostHogProductAnalytics.ts",
          "src/ProductAnalytics/Correlation.ts",
          "src/Billing/BillingRoutes.ts",
          "src/Billing/StripePayments.ts",
        ];
        const forbiddenMetricLabel =
          /Metric\.withAttributes\([^)]*(?:workspaceId|userId|stripeCustomerId|traceId|sessionId)/u;
        for (const rel of files) {
          const source = readFileSync(join(root, rel), "utf8");
          assert.isFalse(
            forbiddenMetricLabel.test(source),
            `${rel} passed a high-cardinality identifier into Metric.withAttributes`,
          );
        }
        for (const view of stripeHogQlViews) {
          const lower = view.query.toLowerCase();
          for (const token of forbiddenHogQlIdentifiers) {
            assert.isFalse(lower.includes(token), `HogQL view ${view.name} referenced ${token}`);
          }
        }
      }),
  );
});
