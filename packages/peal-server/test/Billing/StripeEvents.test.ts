import { afterAll, assert, beforeAll, describe, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Logger from "effect/Logger";
import * as Option from "effect/Option";
import * as References from "effect/References";
import { catalogueLookupKeysOf } from "peal-contract/rate-card";
import { InternalApi } from "peal-domain-billing/InternalApi.api";
import { member } from "peal-domain-shared/Actor";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { MemoryPayments } from "../../src/Billing/MemoryPayments.ts";
import { planOf, receiveEvent, receiveThinEvent } from "../../src/Billing/StripeEvents.ts";
import { fakeProvider } from "./fakeProvider.ts";
import {
  billingWorld,
  eventually,
  memberClient,
  meterWebhookSecret,
  ready,
  settingsAt,
  signed,
  startStripeMock,
  webhookSecret,
} from "./support.ts";

const ws = WorkspaceId.make("ws-billing-synthetic");
const reader = member(ws, ["billing:read"]);

const subscriptionEvent = (
  id: string,
  options: {
    readonly status?: string;
    readonly created?: number;
    readonly metadata?: Record<string, string>;
    readonly lookupKey?: string;
  } = {},
) =>
  JSON.stringify({
    id,
    object: "event",
    type:
      options.status === "canceled"
        ? "customer.subscription.deleted"
        : "customer.subscription.updated",
    created: options.created ?? 1_795_000_000,
    data: {
      object: {
        id: "sub_synthetic_1",
        object: "subscription",
        customer: "cus_synthetic_1",
        status: options.status ?? "active",
        start_date: 1_794_000_000,
        metadata: options.metadata ?? { peal_customer: ws },
        items: { data: [{ price: { lookup_key: options.lookupKey ?? "peal_accounts" } }] },
      },
    },
  });

const invoicePaid = JSON.stringify({
  id: "evt_synthetic_invoice",
  object: "event",
  type: "invoice.paid",
  created: 1_795_000_100,
  data: {
    object: {
      id: "in_synthetic_1",
      customer: "cus_synthetic_1",
      total: 1_200,
      amount_paid: 1_200,
      parent: { subscription_details: { metadata: { peal_customer: ws } } },
    },
  },
});

const refundFailed = JSON.stringify({
  id: "evt_synthetic_refund",
  object: "event",
  type: "refund.failed",
  created: 1_795_000_200,
  data: {
    object: {
      id: "re_synthetic_1",
      amount: 500,
      currency: "usd",
      failure_reason: "expired_or_canceled_card",
    },
  },
});

const deliver = (url: string, payload: string, secret = webhookSecret) =>
  receiveEvent(settingsAt(url), payload, signed(payload, secret));

const enrolled = Effect.gen(function* () {
  const billing = yield* InternalApi.Client;
  yield* billing.AddWorkspace(
    { workspaceId: ws, customerId: ws },
    { commandId: `enrol:${ws}`, consistency: "strong" },
  );
});

const standing = Effect.gen(function* () {
  const client = yield* memberClient(reader);
  return yield* client.Standing.get(ws);
});

const run = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
  effect.pipe(Effect.scoped, Effect.provide(billingWorld(MemoryPayments)));

// The mock is only reached when an event names no customer: its own record is read back.
const unreachable = "http://127.0.0.1:9";

describe("the payment provider's events", () => {
  it.effect(
    "a subscription event, verified, records the subscription under the event's id; delivered again, once",
    () =>
      run(
        Effect.gen(function* () {
          yield* enrolled;
          const first = yield* deliver(unreachable, subscriptionEvent("evt_synthetic_1"));
          assert.deepStrictEqual(first, { status: 200, outcome: "subscription" });
          const again = yield* deliver(unreachable, subscriptionEvent("evt_synthetic_1"));
          assert.strictEqual(again.status, 200);
          const view = yield* eventually(standing, (v) => v?.plan === "payAsYouGo");
          assert.strictEqual(view?.standing, "payAsYouGo");
          assert.deepStrictEqual(Object.keys(view?.subscriptions ?? {}), ["sub_synthetic_1"]);
        }),
      ),
  );

  it.effect("an event older than what the customer holds changes nothing", () =>
    run(
      Effect.gen(function* () {
        yield* enrolled;
        yield* deliver(
          unreachable,
          subscriptionEvent("evt_synthetic_new", { created: 1_795_000_500 }),
        );
        yield* deliver(
          unreachable,
          subscriptionEvent("evt_synthetic_old", { status: "canceled", created: 1_795_000_000 }),
        );
        const view = yield* eventually(standing, (v) => v?.plan === "payAsYouGo");
        assert.strictEqual(view?.subscriptions["sub_synthetic_1"]?.status, "active");
      }),
    ),
  );

  it.effect("a paid invoice records the first payment", () =>
    run(
      Effect.gen(function* () {
        yield* enrolled;
        yield* deliver(unreachable, subscriptionEvent("evt_synthetic_1"));
        const answered = yield* deliver(unreachable, invoicePaid);
        assert.deepStrictEqual(answered, { status: 200, outcome: "payment" });
        const view = yield* eventually(standing, (v) => v?.paid === true);
        assert.isTrue(view?.paid);
      }),
    ),
  );

  it.effect("a failed refund is recorded as a credit problem", () =>
    run(
      Effect.gen(function* () {
        assert.deepStrictEqual(yield* deliver(unreachable, refundFailed), {
          status: 200,
          outcome: "creditProblem",
        });
      }),
    ),
  );

  it.effect(
    "a delivery whose signature does not hold, or with no secret set, reaches nothing",
    () =>
      run(
        Effect.gen(function* () {
          yield* enrolled;
          const forged = yield* deliver(
            unreachable,
            subscriptionEvent("evt_synthetic_forged"),
            "whsec_synthetic_other",
          );
          assert.deepStrictEqual(forged, { status: 400, outcome: "badSignature" });
          const payload = subscriptionEvent("evt_synthetic_1");
          const unsigned = yield* receiveEvent(
            { ...settingsAt(unreachable), webhookSecret: Option.none() },
            payload,
            signed(payload, webhookSecret),
          );
          assert.deepStrictEqual(unsigned, { status: 400, outcome: "noSecret" });
          const view = yield* standing;
          assert.strictEqual(view?.plan ?? "free", "free");
        }),
      ),
  );

  it.effect(
    "a setup checkout completion saves the payment method, creates the metered subscription, and records payAsYouGo",
    () =>
      run(
        Effect.acquireUseRelease(
          Effect.promise(() =>
            fakeProvider({ lookupKeys: Object.values(catalogueLookupKeysOf("peal")) }),
          ),
          (provider) =>
            Effect.gen(function* () {
              yield* enrolled;
              const payload = JSON.stringify({
                id: "evt_synthetic_setup_1",
                object: "event",
                type: "checkout.session.completed",
                created: Math.floor(Date.parse("2026-11-20T09:20:00Z") / 1000),
                data: {
                  object: {
                    id: "cs_synthetic_1",
                    object: "checkout.session",
                    mode: "setup",
                    customer: "cus_synthetic_1",
                    setup_intent: "seti_synthetic_1",
                    metadata: { peal_customer: ws, orderId: "order-synthetic-setup" },
                  },
                },
              });
              const answered = yield* deliver(provider.url, payload);
              assert.deepStrictEqual(answered, { status: 200, outcome: "checkoutSetup" });
              assert.isTrue(
                provider.taken.some(
                  (req) =>
                    req.method === "POST" &&
                    req.path === "/v1/customers/cus_synthetic_1" &&
                    req.form.get("invoice_settings[default_payment_method]") === "pm_synthetic_1",
                ),
              );
              const subReq = provider.taken.find(
                (req) => req.method === "POST" && req.path === "/v1/subscriptions",
              );
              assert.isDefined(subReq);
              assert.strictEqual(subReq.idempotencyKey, "subscription-order-synthetic-setup");
              assert.strictEqual(subReq.form.get("default_payment_method"), "pm_synthetic_1");
              assert.strictEqual(subReq.form.get("automatic_tax[enabled]"), "true");
              assert.strictEqual(subReq.form.get("proration_behavior"), "none");
              assert.strictEqual(
                subReq.form.get("billing_cycle_anchor"),
                String(Date.parse("2026-12-01T00:00:00Z") / 1000),
              );
              const view = yield* eventually(standing, (v) => v?.plan === "payAsYouGo");
              assert.strictEqual(view?.standing, "payAsYouGo");
              assert.deepStrictEqual(Object.keys(view?.subscriptions ?? {}), [
                "sub_synthetic_setup",
              ]);
            }),
          (provider) => Effect.promise(() => provider.close()),
        ),
      ),
  );

  it.effect(
    "a setup checkout completion does not create a duplicate subscription when one is already active",
    () =>
      run(
        Effect.acquireUseRelease(
          Effect.promise(() =>
            fakeProvider({
              lookupKeys: Object.values(catalogueLookupKeysOf("peal")),
              existingActiveSubscriptions: [
                { id: "sub_synthetic_existing", lookupKey: "peal_accounts" },
              ],
            }),
          ),
          (provider) =>
            Effect.gen(function* () {
              yield* enrolled;
              const payload = JSON.stringify({
                id: "evt_synthetic_setup_dup",
                object: "event",
                type: "checkout.session.completed",
                created: Math.floor(Date.parse("2026-11-20T09:20:00Z") / 1000),
                data: {
                  object: {
                    id: "cs_synthetic_dup",
                    object: "checkout.session",
                    mode: "setup",
                    customer: "cus_synthetic_1",
                    setup_intent: "seti_synthetic_1",
                    metadata: { peal_customer: ws, orderId: "order-synthetic-dup" },
                  },
                },
              });
              const answered = yield* deliver(provider.url, payload);
              assert.deepStrictEqual(answered, { status: 200, outcome: "checkoutSetup" });
              assert.isFalse(
                provider.taken.some(
                  (req) => req.method === "POST" && req.path === "/v1/subscriptions",
                ),
              );
              const view = yield* eventually(standing, (v) => v?.plan === "payAsYouGo");
              assert.deepStrictEqual(Object.keys(view?.subscriptions ?? {}), [
                "sub_synthetic_existing",
              ]);
            }),
          (provider) => Effect.promise(() => provider.close()),
        ),
      ),
  );

  it.effect("a non-setup checkout completion is ignored", () =>
    run(
      Effect.gen(function* () {
        const payload = JSON.stringify({
          id: "evt_synthetic_sub_checkout",
          object: "event",
          type: "checkout.session.completed",
          created: 1_795_000_000,
          data: {
            object: {
              id: "cs_synthetic_sub",
              object: "checkout.session",
              mode: "subscription",
              customer: "cus_synthetic_1",
              metadata: { peal_customer: ws },
            },
          },
        });
        assert.deepStrictEqual(yield* deliver(unreachable, payload), {
          status: 200,
          outcome: "ignored",
        });
      }),
    ),
  );

  it.effect("a type the server does not read is answered and left alone", () =>
    run(
      Effect.gen(function* () {
        const payload = JSON.stringify({
          id: "evt_synthetic_x",
          object: "event",
          type: "charge.succeeded",
          created: 1,
          data: { object: {} },
        });
        assert.deepStrictEqual(yield* deliver(unreachable, payload), {
          status: 200,
          outcome: "ignored",
        });
      }),
    ),
  );

  it.effect(
    "an event that names no customer, while the provider does not answer the read, is answered 503 to come again",
    () =>
      run(
        Effect.acquireUseRelease(
          Effect.promise(() => fakeProvider({ failWith: 503 })),
          (outage) =>
            Effect.gen(function* () {
              yield* enrolled;
              // Every log line's message and annotations, as text: the provider's words never reach them.
              const logged: Array<string> = [];
              const capture = Logger.make(({ message, fiber }) => {
                logged.push(
                  JSON.stringify({
                    message,
                    annotations: fiber.getRef(References.CurrentLogAnnotations),
                  }),
                );
              });
              const answered = yield* deliver(
                outage.url,
                subscriptionEvent("evt_synthetic_bare", { metadata: {} }),
              ).pipe(Effect.provide(Logger.layer([capture])));
              assert.deepStrictEqual(answered, { status: 503, outcome: "unavailable" });
              assert.strictEqual(outage.taken[0]?.path, "/v1/customers/cus_synthetic_1");
              assert.isTrue(logged.some((line) => line.includes("could not be recorded")));
              assert.isFalse(
                logged.some((line) => line.includes("synthetic outage")),
                logged.join("\n"),
              );
            }),
          (outage) => Effect.promise(() => outage.close()),
        ),
      ),
  );

  it.effect("a read the provider refuses is answered 503, and its words are never logged", () =>
    run(
      Effect.acquireUseRelease(
        Effect.promise(() => fakeProvider({ failWith: 400, code: "parameter_unknown" })),
        (refusing) =>
          Effect.gen(function* () {
            yield* enrolled;
            const logged: Array<string> = [];
            const capture = Logger.make(({ message, fiber }) => {
              logged.push(
                JSON.stringify({
                  message,
                  annotations: fiber.getRef(References.CurrentLogAnnotations),
                }),
              );
            });
            const answered = yield* deliver(
              refusing.url,
              subscriptionEvent("evt_synthetic_refused", { metadata: {} }),
            ).pipe(Effect.provide(Logger.layer([capture])));
            assert.deepStrictEqual(answered, { status: 503, outcome: "unavailable" });
            assert.isTrue(logged.some((line) => line.includes("could not be recorded")));
            assert.isFalse(
              logged.some((line) => line.includes("synthetic refusal")),
              logged.join("\n"),
            );
          }),
        (refusing) => Effect.promise(() => refusing.close()),
      ),
    ),
  );

  it.effect(
    "the meters' errors are verified with their own secret; another thin type is left alone",
    () =>
      run(
        Effect.gen(function* () {
          const payload = JSON.stringify({
            id: "evt_synthetic_thin",
            type: "v2.core.event_destination.ping",
          });
          assert.deepStrictEqual(
            yield* receiveThinEvent(
              settingsAt(unreachable),
              payload,
              signed(payload, meterWebhookSecret),
            ),
            {
              status: 200,
              outcome: "ignored",
            },
          );
          assert.deepStrictEqual(
            yield* receiveThinEvent(
              settingsAt(unreachable),
              payload,
              signed(payload, webhookSecret),
            ),
            {
              status: 400,
              outcome: "badSignature",
            },
          );
        }),
      ),
  );
});

describe("the plan a subscription's prices buy", () => {
  it("per-social-account pricing by the social accounts' price, a legacy plan by its key, else none", () => {
    const settings = settingsAt(unreachable);
    assert.strictEqual(planOf(settings, ["peal_accounts", "peal_x_api"]), "payAsYouGo");
    assert.strictEqual(planOf(settings, ["peal_pro_yearly"]), "pro");
    assert.isNull(planOf(settings, ["other_accounts", null]));
  });
});

const mock = startStripeMock();
afterAll(() => mock.stop());
beforeAll(async () => {
  if (mock.url !== "") await ready(mock.url);
}, 60_000);

describe.skipIf(mock.url === "")(
  "an event that names no customer, against the payment mock",
  () => {
    it.effect(
      "reads the provider's customer back, and leaves alone one of no customer of Peal's",
      () =>
        run(
          Effect.gen(function* () {
            yield* enrolled;
            const answered = yield* deliver(
              mock.url,
              subscriptionEvent("evt_synthetic_bare", { metadata: {} }),
            );
            assert.deepStrictEqual(answered, { status: 200, outcome: "noCustomer" });
          }),
        ),
    );
  },
);
