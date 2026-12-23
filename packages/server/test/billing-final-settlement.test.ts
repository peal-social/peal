import * as StripeRetry from "@distilled.cloud/stripe/Retry";
import { describe, expect, it } from "@effect/vitest";
import {
  ChangePlanTier,
  CloseBillingAccount,
  InitializeBilling,
  PaymentProvider,
  PealApi,
} from "@peal/domain";
import { WorkspaceId } from "@peal/shared/Ids";
import type { PlanTier } from "@peal/shared/Pricing";
import { RuntimeContext } from "alchemy/RuntimeContext";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import type * as HttpBody from "effect/http/HttpBody";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import type * as Schema from "effect/Schema";
import * as TestClock from "effect/testing/TestClock";
import { AuthService, AuthServiceMemory, SessionLive } from "../src/auth/AuthService.ts";
import { StripePaymentProviderLive } from "../src/billing/StripePaymentProvider.ts";
import { processStripeWebhook, signStripeWebhookPayload } from "../src/billing/StripeWebhook.ts";
import { ServerConfigTest } from "../src/config/ServerConfig.ts";
import { OperationalStore, OperationalStoreMemory } from "../src/db/OperationalStore.ts";
import { MailerMemory, ReconnectAlertsLive } from "../src/mail/Mailer.ts";
import { PublicHttpFake } from "../src/outbound/PublicHttp.ts";
import {
  makeAdExecutorMemory,
  makePealRuntimeInMemory,
  makePublishDispatcherMemory,
} from "../src/runtime/PealRuntime.ts";
import { ErasureNotifierLive, PostHogServiceMemory } from "../src/telemetry/PostHogService.ts";
import { runErasureOnce } from "../src/workers/ErasureWorker.ts";

const CUSTOMER = "cus_settle";
const SUBSCRIPTION = "sub_settle";
const WEBHOOK_SECRET = "whsec_settle";
const wsId = WorkspaceId.make("ws_settle");
const utf8Decoder = new TextDecoder();

const readBody = (body: HttpBody.HttpBody): string =>
  body._tag === "Uint8Array" ? utf8Decoder.decode(body.body) : "";

interface FakeInvoice {
  readonly amount: number;
  readonly id: string;
  readonly metadata: Record<string, string>;
  status: "draft" | "open" | "paid";
  readonly subscription: string | null;
}

/**
 * Small Stripe model: a card, one subscription, pending invoice items and invoices.
 * Ending the subscription drops pending plan-change charges unless `invoice_now` is set, and
 * leaves usage pending on the customer, as Stripe documents.
 */
const makeFakeStripe = () => {
  const state = {
    cardDeclined: false,
    cards: ["pm_settle"],
    collectedCents: 0,
    invoices: [] as FakeInvoice[],
    /** Answers `503` for the requests it matches. */
    outage: (_request: string): boolean => false,
    pendingProrationCents: 0,
    pendingUsageCents: 0,
    priceId: "price_pro",
    requests: [] as string[],
    subscriptionStatus: "active",
  };
  const idempotent = new Map<string, FakeInvoice>();

  const reply = (value: Schema.Json, status = 200) => ({ body: JSON.stringify(value), status });
  const refuse = (status: number, error: Record<string, string>) => reply({ error }, status);
  const listOf = (data: readonly Schema.Json[]) =>
    reply({ data, has_more: false, object: "list", url: "/v1/list" });
  const toJson = (invoice: FakeInvoice) => ({
    customer: CUSTOMER,
    id: invoice.id,
    metadata: invoice.metadata,
    object: "invoice",
    parent:
      invoice.subscription === null
        ? null
        : { subscription_details: { subscription: invoice.subscription } },
    status: invoice.status,
  });
  const addDraft = (amount: number, subscription: string | null, metadata = {}): FakeInvoice => {
    const invoice: FakeInvoice = {
      amount,
      id: `in_${String(state.invoices.length + 1)}`,
      metadata,
      status: "draft",
      subscription,
    };
    state.invoices.push(invoice);

    return invoice;
  };
  const subscriptionJson = () => ({
    cancel_at_period_end: false,
    customer: CUSTOMER,
    id: SUBSCRIPTION,
    items: { data: [{ id: "si_1", price: { id: state.priceId } }] },
    object: "subscription",
    status: state.subscriptionStatus,
  });

  const layer = PublicHttpFake((req) => {
    const url = new URL(req.url);
    const params = new URLSearchParams([
      ...url.searchParams,
      ...new URLSearchParams(readBody(req.body)),
    ]);
    const route = `${req.method} ${url.pathname}`;
    state.requests.push(route);

    if (state.outage(route)) {
      return refuse(503, { message: "Stripe temporarily unavailable" });
    }

    if (url.pathname === `/v1/subscriptions/${SUBSCRIPTION}`) {
      if (req.method === "GET") {
        return reply(subscriptionJson());
      }
      if (state.subscriptionStatus === "canceled") {
        return refuse(404, {
          code: "resource_missing",
          message: `No such subscription: ${SUBSCRIPTION}`,
          type: "invalid_request_error",
        });
      }
      state.subscriptionStatus = "canceled";
      if (params.get("invoice_now") === "true" && state.pendingProrationCents > 0) {
        addDraft(state.pendingProrationCents, SUBSCRIPTION);
      }
      state.pendingProrationCents = 0;

      return reply(subscriptionJson());
    }

    if (route === "GET /v1/invoiceitems") {
      return listOf(
        state.pendingUsageCents > 0
          ? [{ amount: state.pendingUsageCents, id: `ii_${String(state.invoices.length)}` }]
          : [],
      );
    }

    if (route === "GET /v1/invoices") {
      return listOf(
        state.invoices.filter((item) => item.status === params.get("status")).map(toJson),
      );
    }

    if (route === "POST /v1/invoices") {
      const key = req.headers["idempotency-key"] ?? "";
      const invoice =
        idempotent.get(key) ??
        addDraft(
          state.pendingUsageCents,
          null,
          Object.fromEntries(
            [...params].flatMap(([name, value]) => {
              const field = /^metadata\[(.+)\]$/u.exec(name)?.[1];

              return field === undefined ? [] : [[field, value]];
            }),
          ),
        );
      idempotent.set(key, invoice);
      state.pendingUsageCents = 0;

      return reply(toJson(invoice));
    }

    const [, invoiceId, action] =
      /^\/v1\/invoices\/([^/]+)\/(finalize|pay)$/u.exec(url.pathname) ?? [];
    const invoice = state.invoices.find((item) => item.id === invoiceId);
    if (invoice !== undefined && action === "finalize") {
      invoice.status = "open";

      return reply(toJson(invoice));
    }
    if (invoice !== undefined && action === "pay") {
      if (invoice.status === "paid") {
        return refuse(400, { message: "Invoice is already paid", type: "invalid_request_error" });
      }
      if (state.cardDeclined || state.cards.length === 0) {
        return refuse(402, { code: "card_declined", message: "Declined", type: "card_error" });
      }
      invoice.status = "paid";
      state.collectedCents += invoice.amount;

      return reply(toJson(invoice));
    }

    if (route === `GET /v1/customers/${CUSTOMER}/payment_methods`) {
      return listOf(state.cards.map((id) => ({ id, object: "payment_method" })));
    }

    if (route === "POST /v1/payment_methods/pm_settle/detach") {
      state.cards = [];

      return reply({ id: "pm_settle", object: "payment_method" });
    }

    return reply({});
  });

  return { layer, state };
};

const makeHarness = () => {
  const stripe = makeFakeStripe();
  const runtime = makePealRuntimeInMemory({ manual: true });
  const infra = Layer.mergeAll(
    ServerConfigTest({
      billingEnabled: true,
      stripeApiKey: Option.some(Redacted.make("sk_test_synthetic_settle")),
      stripePriceAgency: Option.some("price_agency"),
      stripePricePro: Option.some("price_pro"),
      stripePriceScale: Option.some("price_scale"),
      stripeWebhookSecret: Option.some(Redacted.make(WEBHOOK_SECRET)),
    }),
    AuthServiceMemory,
    MailerMemory,
    OperationalStoreMemory,
    PostHogServiceMemory,
    stripe.layer,
    Layer.succeed(RuntimeContext, {
      Type: "Peal.TestRuntimeContext",
      env: {},
      get: <T>() => Effect.succeed<T | undefined>(undefined),
      id: "test-billing-settlement",
      set: (key: string) => Effect.succeed(key),
    }),
  );
  const externals = Layer.mergeAll(
    SessionLive,
    ErasureNotifierLive,
    ReconnectAlertsLive,
    StripePaymentProviderLive,
    makePublishDispatcherMemory().layer,
    makeAdExecutorMemory().layer,
  ).pipe(Layer.provide(infra));

  return {
    ...stripe,
    drain: runtime.control.drain,
    layer: Layer.mergeAll(infra, externals, runtime.layer.pipe(Layer.provide(externals))),
  };
};

const seedPlan = (tier: PlanTier) =>
  Effect.gen(function* () {
    const auth = yield* AuthService;
    const peal = yield* PealApi.Client;
    const store = yield* OperationalStore;
    const headers = yield* auth.internalSystemHeaders("billing-settlement-test");
    yield* peal.InitializeBilling(
      new InitializeBilling({ billingEnabled: true, workspaceId: wsId }),
      { headers },
    );
    yield* peal.ChangePlanTier(
      new ChangePlanTier({
        hasPaymentMethod: true,
        stripeCustomerId: CUSTOMER,
        stripeSubscriptionId: SUBSCRIPTION,
        tier,
        workspaceId: wsId,
      }),
      { headers },
    );
    yield* store.upsertWorkspaceBilling({
      billingEnabled: true,
      byoXAppConfigured: false,
      stripeCustomerId: CUSTOMER,
      stripeSubscriptionId: SUBSCRIPTION,
      tier,
      workspaceId: wsId,
    });

    return headers;
  });

const enqueueErasure = Effect.gen(function* () {
  const store = yield* OperationalStore;
  yield* store.enqueueJob({
    fingerprint: null,
    id: `erase_${wsId}`,
    kind: "erasure",
    maxAttempts: 5,
    payloadJson: JSON.stringify({ actorUserId: "usr_settle_owner", workspaceId: wsId }),
    runAtMs: 0,
    targetRef: wsId,
    workspaceId: wsId,
  });
});

const deliverWebhook = (id: string, type: string, object: Schema.Json) =>
  Effect.gen(function* () {
    const rawBody = JSON.stringify({ created: 5000, data: { object }, id, type });
    const nowSec = Math.floor((yield* Clock.currentTimeMillis) / 1000);
    const signatureHeader = yield* signStripeWebhookPayload(rawBody, WEBHOOK_SECRET, nowSec);

    return yield* processStripeWebhook({ rawBody, signatureHeader });
  });

const cancelNow = Effect.gen(function* () {
  const payments = yield* PaymentProvider;

  return yield* payments.cancelSubscription({
    cancelImmediately: true,
    stripeSubscriptionId: SUBSCRIPTION,
    workspaceId: wsId,
  });
});

describe("Final Stripe settlement", () => {
  it.effect("charges pending usage and plan changes when a subscription ends immediately", () => {
    const { layer, state } = makeHarness();

    return Effect.gen(function* () {
      state.pendingUsageCents = 640;
      state.pendingProrationCents = 7000;

      yield* cancelNow;

      expect(state.subscriptionStatus).toBe("canceled");
      expect(state.collectedCents).toBe(7640);
      expect(state.pendingUsageCents).toBe(0);
    }).pipe(Effect.provide(layer), StripeRetry.none);
  });

  it.effect("creates no invoice when nothing is pending", () => {
    const { layer, state } = makeHarness();

    return Effect.gen(function* () {
      yield* cancelNow;

      expect(state.subscriptionStatus).toBe("canceled");
      expect(state.invoices).toEqual([]);
    }).pipe(Effect.provide(layer), StripeRetry.none);
  });

  it.effect("finishes an interrupted settlement on retry without charging twice", () => {
    const { layer, state } = makeHarness();

    return Effect.gen(function* () {
      state.pendingUsageCents = 640;
      state.pendingProrationCents = 7000;

      state.outage = (request) => request.endsWith("/finalize");
      expect((yield* Effect.exit(cancelNow))._tag).toBe("Failure");
      state.outage = (request) => request.endsWith("/pay");
      expect((yield* Effect.exit(cancelNow))._tag).toBe("Failure");
      state.outage = () => false;
      yield* cancelNow;
      yield* cancelNow;

      expect(state.collectedCents).toBe(7640);
      expect(state.invoices.map((invoice) => invoice.status)).toEqual(["paid", "paid"]);
    }).pipe(Effect.provide(layer), StripeRetry.none);
  });

  it.effect("leaves the invoice open and still cancels when the card is declined", () => {
    const { layer, state } = makeHarness();

    return Effect.gen(function* () {
      state.pendingUsageCents = 640;
      state.cardDeclined = true;

      expect((yield* cancelNow).canceled).toBe(true);

      expect(state.subscriptionStatus).toBe("canceled");
      expect(state.invoices.map((invoice) => invoice.status)).toEqual(["open"]);
    }).pipe(Effect.provide(layer), StripeRetry.none);
  });

  it.effect("charges pending usage before saved cards are detached", () => {
    const { layer, state } = makeHarness();

    return Effect.gen(function* () {
      const payments = yield* PaymentProvider;
      state.pendingUsageCents = 640;
      state.invoices.push({
        amount: 2900,
        id: "in_unrelated",
        metadata: {},
        status: "open",
        subscription: null,
      });

      yield* payments.detachPaymentMethods({ stripeCustomerId: CUSTOMER, workspaceId: wsId });

      // Only the usage is charged, never an invoice Peal did not create here.
      expect(state.collectedCents).toBe(640);
      expect(state.cards).toEqual([]);
    }).pipe(Effect.provide(layer), StripeRetry.none);
  });

  it.effect("settles before detaching cards when a billing account is closed", () => {
    const { drain, layer, state } = makeHarness();

    return Effect.gen(function* () {
      const peal = yield* PealApi.Client;
      const headers = yield* seedPlan("scale");
      state.pendingUsageCents = 640;
      state.pendingProrationCents = 7000;

      yield* peal.CloseBillingAccount(new CloseBillingAccount({ workspaceId: wsId }), { headers });
      yield* drain;

      expect(state.collectedCents).toBe(7640);
      expect(state.cards).toEqual([]);
      const lastPayment = state.requests.findLastIndex((request) => request.endsWith("/pay"));
      expect(lastPayment).toBeGreaterThan(-1);
      expect(state.requests.findIndex((request) => request.endsWith("/detach"))).toBeGreaterThan(
        lastPayment,
      );
    }).pipe(Effect.provide(layer), StripeRetry.none);
  });

  it.effect("charges usage left pending when a cancelled plan reaches its end", () => {
    const { drain, layer, state } = makeHarness();

    return Effect.gen(function* () {
      yield* seedPlan("pro");
      yield* drain;
      state.pendingUsageCents = 640;
      state.subscriptionStatus = "canceled";

      const ended = {
        customer: CUSTOMER,
        id: SUBSCRIPTION,
        metadata: { workspaceId: wsId },
        status: "canceled",
      };
      state.outage = (request) => request.endsWith("/pay");
      expect(
        (yield* Effect.exit(deliverWebhook("evt_ended", "customer.subscription.deleted", ended)))
          ._tag,
      ).toBe("Failure");
      state.outage = () => false;
      const outcome = yield* deliverWebhook("evt_ended", "customer.subscription.deleted", ended);

      expect(outcome.handled).toBe(true);
      expect(state.collectedCents).toBe(640);
    }).pipe(Effect.provide(layer), StripeRetry.none);
  });
});

describe("Workspace erasure and Stripe", () => {
  it.effect("settles what is owed before it detaches cards", () => {
    const { layer, state } = makeHarness();

    return Effect.gen(function* () {
      const store = yield* OperationalStore;
      yield* seedPlan("scale");
      yield* enqueueErasure;
      state.pendingUsageCents = 640;
      state.pendingProrationCents = 7000;

      expect((yield* runErasureOnce()).erasedWorkspaces).toBe(1);

      expect(state.collectedCents).toBe(7640);
      expect(state.cards).toEqual([]);
      const billing = yield* store.getWorkspaceBilling(wsId);
      expect(billing).toBeNull();
    }).pipe(Effect.provide(layer), StripeRetry.none);
  });

  it.effect("goes ahead when the card is declined", () => {
    const { layer, state } = makeHarness();

    return Effect.gen(function* () {
      yield* seedPlan("scale");
      yield* enqueueErasure;
      state.pendingUsageCents = 640;
      state.cardDeclined = true;

      expect((yield* runErasureOnce()).erasedWorkspaces).toBe(1);

      expect(state.subscriptionStatus).toBe("canceled");
      expect(state.cards).toEqual([]);
      expect(state.invoices.map((invoice) => invoice.status)).toEqual(["open"]);
    }).pipe(Effect.provide(layer), StripeRetry.none);
  });

  it.effect("retries a failing settlement, then erases without it on the last attempt", () => {
    const { layer, state } = makeHarness();

    return Effect.gen(function* () {
      yield* seedPlan("scale");
      yield* enqueueErasure;
      state.pendingUsageCents = 640;
      state.outage = (request) => request.includes("/v1/invoice");

      for (let attempt = 1; attempt < 5; attempt += 1) {
        expect((yield* runErasureOnce()).failedErasures).toBe(1);
        expect(state.cards).toEqual(["pm_settle"]);
        yield* TestClock.adjust("1 hour");
      }
      expect((yield* runErasureOnce()).erasedWorkspaces).toBe(1);

      expect(state.subscriptionStatus).toBe("canceled");
      expect(state.cards).toEqual([]);
    }).pipe(Effect.provide(layer), StripeRetry.none);
  });

  it.effect("keeps retrying while the subscription cannot be cancelled", () => {
    const { layer, state } = makeHarness();

    return Effect.gen(function* () {
      const store = yield* OperationalStore;
      yield* seedPlan("scale");
      yield* enqueueErasure;
      state.outage = () => true;

      for (let attempt = 1; attempt <= 6; attempt += 1) {
        expect((yield* runErasureOnce()).failedErasures).toBe(1);
        expect((yield* store.getWorkspaceBilling(wsId))?.stripeSubscriptionId).toBe(SUBSCRIPTION);
        yield* TestClock.adjust("1 hour");
      }
      const job = yield* store.getJob(`erase_${wsId}`);
      expect(job?.payloadJson).toContain("usr_settle_owner");
      state.outage = () => false;
      expect((yield* runErasureOnce()).erasedWorkspaces).toBe(1);

      expect(state.subscriptionStatus).toBe("canceled");
    }).pipe(Effect.provide(layer), StripeRetry.none);
  });

  it.effect("asks Stripe for nothing when the workspace never had a customer", () => {
    const { layer, state } = makeHarness();

    return Effect.gen(function* () {
      const store = yield* OperationalStore;
      yield* store.upsertWorkspaceBilling({
        billingEnabled: true,
        byoXAppConfigured: false,
        stripeCustomerId: null,
        stripeSubscriptionId: null,
        tier: "free",
        workspaceId: wsId,
      });
      yield* enqueueErasure;

      expect((yield* runErasureOnce()).erasedWorkspaces).toBe(1);

      expect(state.requests).toEqual([]);
    }).pipe(Effect.provide(layer), StripeRetry.none);
  });

  it.effect("ignores late invoice events for a workspace that was erased", () => {
    const { drain, layer } = makeHarness();

    return Effect.gen(function* () {
      const peal = yield* PealApi.Client;
      const store = yield* OperationalStore;
      const headers = yield* seedPlan("scale");
      yield* peal.CloseBillingAccount(new CloseBillingAccount({ workspaceId: wsId }), { headers });
      yield* drain;
      yield* enqueueErasure;
      expect((yield* runErasureOnce()).erasedWorkspaces).toBe(1);

      for (const type of ["invoice.paid", "invoice.payment_failed"]) {
        const outcome = yield* deliverWebhook(`evt_late_${type}`, type, {
          customer: CUSTOMER,
          id: "in_late",
          metadata: { workspaceId: wsId },
        });
        expect(outcome.handled).toBe(false);
      }

      const audits = yield* store.listAuditEvents(wsId);
      const logs = yield* store.listDeveloperLogs(wsId);
      expect(audits).toEqual([]);
      expect(logs).toEqual([]);
    }).pipe(Effect.provide(layer), StripeRetry.none);
  });
});

describe("Plan upgrades", () => {
  it.effect("grants a higher plan only once its invoice is paid", () => {
    const { drain, layer, state } = makeHarness();

    return Effect.gen(function* () {
      const peal = yield* PealApi.Client;
      const headers = yield* seedPlan("pro");
      yield* drain;
      const upgraded = {
        customer: CUSTOMER,
        id: SUBSCRIPTION,
        items: { data: [{ id: "si_1", price: { id: "price_scale" } }] },
        metadata: { workspaceId: wsId },
      };
      const tierAfter = (id: string, status: string) =>
        Effect.gen(function* () {
          state.priceId = "price_scale";
          state.subscriptionStatus = status;
          yield* deliverWebhook(id, "customer.subscription.updated", { ...upgraded, status });
          yield* drain;

          return (yield* peal.WorkspaceEntitlements.get(wsId, { headers }))?.tier;
        });

      const unpaid = yield* tierAfter("evt_unpaid_upgrade", "past_due");
      expect(unpaid).toBe("pro");
      const paid = yield* tierAfter("evt_paid_upgrade", "active");
      expect(paid).toBe("scale");
      // A failed renewal keeps the plan the workspace already had while Stripe retries the card.
      const failedRenewal = yield* tierAfter("evt_failed_renewal", "past_due");
      expect(failedRenewal).toBe("scale");
    }).pipe(Effect.provide(layer), StripeRetry.none);
  });
});
