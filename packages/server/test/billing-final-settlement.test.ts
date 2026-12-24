import * as StripeRetry from "@distilled.cloud/stripe/Retry";
import { describe, expect, it } from "@effect/vitest";
import {
  ChangePlanTier,
  CloseBillingAccount,
  CreateWorkspace,
  InitializeBilling,
  PaymentProvider,
  PealApi,
} from "@peal/domain";
import { UserId, WorkspaceId } from "@peal/shared/Ids";
import type { PlanTier } from "@peal/shared/Pricing";
import { TimeZone } from "@peal/shared/TimeZone";
import { RuntimeContext } from "alchemy/RuntimeContext";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Headers from "effect/http/Headers";
import type * as HttpBody from "effect/http/HttpBody";
import type * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as HttpRouter from "effect/http/HttpRouter";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import type * as Schema from "effect/Schema";
import * as TestClock from "effect/testing/TestClock";
import { AuthService, AuthServiceMemory, SessionLive } from "../src/auth/AuthService.ts";
import { StripePaymentProviderLive } from "../src/billing/StripePaymentProvider.ts";
import { REFUNDED_AS_EXTRA } from "../src/billing/StripeSettlement.ts";
import { processStripeWebhook, signStripeWebhookPayload } from "../src/billing/StripeWebhook.ts";
import type { ServerConfig } from "../src/config/ServerConfig.ts";
import { ServerConfigTest } from "../src/config/ServerConfig.ts";
import { OperationalStore, OperationalStoreMemory } from "../src/db/OperationalStore.ts";
import { OperationalStoreError } from "../src/db/OperationalStoreTypes.ts";
import { BillingRoutes } from "../src/http/BillingRoutes.ts";
import { MailerMemory, ReconnectAlertsLive } from "../src/mail/Mailer.ts";
import type { PublicHttp } from "../src/outbound/PublicHttp.ts";
import { PublicHttpFake } from "../src/outbound/PublicHttp.ts";
import {
  makeAdExecutorMemory,
  makePealRuntimeInMemory,
  makePublishDispatcherMemory,
} from "../src/runtime/PealRuntime.ts";
import type { PostHogService } from "../src/telemetry/PostHogService.ts";
import { ErasureNotifierLive, PostHogServiceMemory } from "../src/telemetry/PostHogService.ts";
import { runErasureOnce } from "../src/workers/ErasureWorker.ts";

const CUSTOMER = "cus_settle";
const SUBSCRIPTION = "sub_settle";
const WEBHOOK_SECRET = "whsec_settle";
const wsId = WorkspaceId.make("ws_settle");
const utf8Decoder = new TextDecoder();

const routeOf = (req: HttpClientRequest.HttpClientRequest): string =>
  `${req.method} ${new URL(req.url).pathname}`;

const readBody = (body: HttpBody.HttpBody): string =>
  body._tag === "Uint8Array" ? utf8Decoder.decode(body.body) : "";

interface FakeInvoice {
  readonly amount: number;
  readonly billing_reason: string;
  readonly created: number;
  /** The part of `amount` that a Stripe credit pays. */
  readonly creditCents: number;
  /** The card set on the invoice itself. */
  readonly defaultCard: string | null;
  readonly id: string;
  readonly metadata: Record<string, string>;
  status: "draft" | "open" | "paid" | "void";
  readonly subscription: string | null;
  /** The part of `amount` that bills X usage. */
  readonly usageCents: number;
}

/** A change to the customer's balance. A negative amount is credit for later invoices. */
interface FakeBalanceChange {
  readonly amount: number;
  readonly checkout_session: null | { readonly id: string; readonly subscription: string };
  readonly created: number;
  readonly currency: "usd";
  readonly id: string;
  readonly invoice: string | null;
  readonly metadata: Record<string, string>;
}

/** A subscription next to the one the workspace is on. */
interface FakeOtherSubscription {
  comment: string | null;
  readonly customer: string;
  readonly id: string;
  status: string;
}

interface FakeCheckout {
  readonly id: string;
  status: "complete" | "expired" | "open";
  subscription: string | null;
}

interface FakeReply {
  readonly body: string;
  readonly status: number;
}

const MAX_ITEMS_PER_INVOICE = 250;

/**
 * Small Stripe model: saved cards, one subscription, pending invoice items and invoices.
 * One invoice takes at most 250 pending items, oldest first, and any answer to an idempotency key,
 * server errors included, is replayed for that key. A key sent again with another body is refused.
 * Ending the subscription drops pending plan-change charges unless `invoice_now` is set, and
 * leaves usage pending on the customer, as Stripe documents.
 */
const makeFakeStripe = () => {
  const state = {
    /** Runs before each answer, so a test can act while a request is on its way. */
    before: (_request: string): Effect.Effect<void> => Effect.void,
    balanceChanges: [] as FakeBalanceChange[],
    cardDeclined: false,
    /** Newest first, as Stripe lists them. */
    cards: ["pm_settle"],
    cancellationReason: null as string | null,
    /** The cards that paid an invoice, in order. */
    chargedCards: [] as string[],
    checkouts: [] as FakeCheckout[],
    collectedCents: 0,
    customerCard: null as string | null,
    declinedCards: [] as string[],
    endedAt: null as number | null,
    invoices: [] as FakeInvoice[],
    nowSec: 1_000,
    otherSubscriptions: [] as FakeOtherSubscription[],
    /** Answers `503` for the requests it matches. */
    outage: (_request: string): boolean => false,
    pendingItems: [] as { readonly amount: number; readonly date: number; readonly id: string }[],
    pendingProrationCents: 0,
    planCard: null as string | null,
    /** The flow each portal session opened with, `null` for the homepage. */
    portalFlows: [] as (string | null)[],
    priceId: "price_pro",
    refundedPayments: [] as (string | null)[],
    requests: [] as string[],
    /** Overrides the answer to the requests it matches. The answer is stored for its key. */
    respond: (_request: string): FakeReply | null => null,
    subscribedAt: 0,
    subscriptionStatus: "active",
  };
  const idempotent = new Map<string, FakeReply>();
  const bodyOfKey = new Map<string, string>();
  let itemCount = 0;

  const changeBalance = (
    change: Pick<FakeBalanceChange, "amount"> & Partial<FakeBalanceChange>,
  ): FakeBalanceChange => {
    const added: FakeBalanceChange = {
      checkout_session: null,
      created: state.nowSec,
      currency: "usd",
      id: `cbtxn_${String(state.balanceChanges.length + 1)}`,
      invoice: null,
      metadata: {},
      ...change,
    };
    state.balanceChanges.push(added);

    return added;
  };
  const addUsage = (amount: number, count = 1) => {
    for (let index = 0; index < count; index += 1) {
      itemCount += 1;
      state.pendingItems.push({ amount, date: state.nowSec, id: `ii_${String(itemCount)}` });
    }
  };
  const reply = (value: Schema.Json, status = 200): FakeReply => ({
    body: JSON.stringify(value),
    status,
  });
  const refuse = (status: number, error: Record<string, string>) => reply({ error }, status);
  const listOf = (data: readonly Schema.Json[]) =>
    reply({ data, has_more: false, object: "list", url: "/v1/list" });
  const toJson = (invoice: FakeInvoice) => ({
    amount_paid: invoice.status === "paid" ? Math.max(0, invoice.amount - invoice.creditCents) : 0,
    billing_reason: invoice.billing_reason,
    created: invoice.created,
    customer: CUSTOMER,
    id: invoice.id,
    lines: {
      data: invoice.amount > 0 ? [{ amount: invoice.amount, id: `il_${invoice.id}` }] : [],
      has_more: false,
    },
    metadata: invoice.metadata,
    object: "invoice",
    parent:
      invoice.subscription === null
        ? null
        : { subscription_details: { subscription: invoice.subscription } },
    status: invoice.status,
    total: invoice.amount,
  });
  const addInvoice = (
    invoice: Pick<FakeInvoice, "amount" | "billing_reason" | "status" | "subscription"> & {
      readonly creditCents?: number;
      readonly defaultCard?: string | null;
      readonly metadata?: Record<string, string>;
      readonly usageCents?: number;
    },
  ): FakeInvoice => {
    state.nowSec += 1;
    const added: FakeInvoice = {
      creditCents: 0,
      defaultCard: null,
      metadata: {},
      usageCents: 0,
      ...invoice,
      created: state.nowSec,
      id: `in_${String(state.invoices.length + 1)}`,
    };
    state.invoices.push(added);
    // Stripe keeps what a smaller plan gives back as credit, and uses credit on later invoices.
    const balanceChange = added.creditCents + Math.min(0, added.amount);
    if (balanceChange !== 0) {
      changeBalance({ amount: balanceChange, invoice: added.id });
    }

    return added;
  };
  const subscriptionJson = () => ({
    cancel_at_period_end: false,
    cancellation_details: { reason: state.cancellationReason },
    created: state.subscribedAt,
    customer: CUSTOMER,
    default_payment_method: state.planCard,
    ended_at: state.endedAt,
    id: SUBSCRIPTION,
    items: { data: [{ id: "si_1", price: { id: state.priceId } }] },
    object: "subscription",
    status: state.subscriptionStatus,
  });

  const answer = (req: HttpClientRequest.HttpClientRequest): FakeReply => {
    const url = new URL(req.url);
    const params = new URLSearchParams([
      ...url.searchParams,
      ...new URLSearchParams(readBody(req.body)),
    ]);
    const route = routeOf(req);
    state.requests.push(route);

    if (state.outage(route)) {
      return refuse(503, { message: "Stripe temporarily unavailable" });
    }

    const key = req.headers["idempotency-key"] ?? "";
    if (key !== "" && (bodyOfKey.get(key) ?? params.toString()) !== params.toString()) {
      return refuse(400, {
        message: "Keys for idempotent requests can only be used with the same parameters",
        type: "idempotency_error",
      });
    }
    bodyOfKey.set(key, params.toString());
    const stored = idempotent.get(key);
    if (stored !== undefined) {
      return stored;
    }
    const override = state.respond(route);
    if (override !== null) {
      idempotent.set(key, override);

      return override;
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
      state.cancellationReason = "cancellation_requested";
      state.nowSec += 1;
      state.endedAt = state.nowSec;
      if (params.get("invoice_now") === "true" && state.pendingProrationCents > 0) {
        addInvoice({
          amount: state.pendingProrationCents,
          billing_reason: "subscription_update",
          status: "draft",
          subscription: SUBSCRIPTION,
        });
      }
      state.pendingProrationCents = 0;

      return reply(subscriptionJson());
    }

    const other = state.otherSubscriptions.find(
      (item) => url.pathname === `/v1/subscriptions/${item.id}`,
    );
    if (other !== undefined) {
      if (req.method === "DELETE") {
        other.status = "canceled";
        other.comment = params.get("cancellation_details[comment]");
      }

      return reply({
        cancellation_details: { comment: other.comment },
        created: state.subscribedAt,
        customer: other.customer,
        id: other.id,
        items: { data: [{ id: "si_other", price: { id: "price_pro" } }] },
        object: "subscription",
        status: other.status,
      });
    }

    if (route === "POST /v1/checkout/sessions") {
      const checkout: FakeCheckout = {
        id: `cs_${String(state.checkouts.length + 1)}`,
        status: "open",
        subscription: null,
      };
      state.checkouts.push(checkout);

      return reply({ ...checkout, url: `https://checkout.stripe.com/${checkout.id}` });
    }

    const [, checkoutId, isExpiry] =
      /^\/v1\/checkout\/sessions\/([^/]+)(\/expire)?$/u.exec(url.pathname) ?? [];
    const checkout = state.checkouts.find((item) => item.id === checkoutId);
    if (checkout !== undefined) {
      if (isExpiry !== undefined && checkout.status !== "open") {
        return refuse(400, { message: "Session is not open", type: "invalid_request_error" });
      }
      if (isExpiry !== undefined) {
        checkout.status = "expired";
      }

      return reply({ ...checkout });
    }

    if (url.pathname === `/v1/customers/${CUSTOMER}/balance_transactions`) {
      if (req.method === "GET") {
        const since = Number(params.get("created[gte]"));
        const start =
          state.balanceChanges.findIndex((item) => item.id === params.get("starting_after")) + 1;
        const changes = state.balanceChanges.filter((item) => item.created >= since);

        // One change a page, so a sum is only right when every page is read.
        return reply({
          data: changes.slice(start, start + 1).map((item) => ({ ...item })),
          has_more: start + 1 < changes.length,
          object: "list",
          url: url.pathname,
        });
      }
      const change = reply({
        ...changeBalance({
          amount: Number(params.get("amount")),
          metadata: {
            pealRefundedSubscription: params.get("metadata[pealRefundedSubscription]") ?? "",
          },
        }),
      });
      idempotent.set(key, change);

      return change;
    }

    if (route === "GET /v1/subscriptions") {
      return listOf([
        ...state.otherSubscriptions.toReversed().map((item) => ({
          cancellation_details: { comment: item.comment, reason: "cancellation_requested" },
          id: item.id,
          object: "subscription",
          status: item.status,
        })),
        subscriptionJson(),
      ]);
    }

    if (route === `GET /v1/customers/${CUSTOMER}`) {
      return reply({
        id: CUSTOMER,
        invoice_settings: { default_payment_method: state.customerCard },
        object: "customer",
      });
    }

    if (route === "POST /v1/invoiceitems") {
      addUsage(Number(params.get("amount")));
      const created = reply({ id: `ii_${String(itemCount)}`, object: "invoiceitem" });
      idempotent.set(key, created);

      return created;
    }

    if (route === "GET /v1/invoiceitems") {
      return listOf(state.pendingItems.toReversed().slice(0, Number(params.get("limit"))));
    }

    const deletedItem = /^DELETE \/v1\/invoiceitems\/(.+)$/u.exec(route)?.[1];
    if (deletedItem !== undefined) {
      state.pendingItems = state.pendingItems.filter((item) => item.id !== deletedItem);

      return reply({ deleted: true, id: deletedItem, object: "invoiceitem" });
    }

    if (route === "GET /v1/invoice_payments") {
      const invoiceId = params.get("invoice");

      return listOf([
        {
          id: `inpay_${String(invoiceId)}`,
          invoice: invoiceId,
          object: "invoice_payment",
          payment: { payment_intent: `pi_${String(invoiceId)}`, type: "payment_intent" },
          status: "paid",
        },
      ]);
    }

    if (route === "POST /v1/refunds") {
      state.refundedPayments.push(params.get("payment_intent"));
      const refund = reply({
        amount: 1_900,
        id: "re_settle",
        object: "refund",
        status: "succeeded",
      });
      idempotent.set(key, refund);

      return refund;
    }

    if (route === "GET /v1/invoices") {
      return listOf(
        state.invoices
          .filter(
            (item) =>
              (!params.has("status") || item.status === params.get("status")) &&
              (!params.has("subscription") || item.subscription === params.get("subscription")),
          )
          .toReversed()
          .map(toJson),
      );
    }

    if (route === "POST /v1/invoices") {
      const taken = state.pendingItems.splice(0, MAX_ITEMS_PER_INVOICE);
      const created = reply(
        toJson(
          addInvoice({
            amount: taken.reduce((sum, item) => sum + item.amount, 0),
            billing_reason: "manual",
            defaultCard: params.get("default_payment_method"),
            metadata: Object.fromEntries(
              [...params].flatMap(([name, value]) => {
                const field = /^metadata\[(.+)\]$/u.exec(name)?.[1];

                return field === undefined ? [] : [[field, value]];
              }),
            ),
            status: "draft",
            subscription: null,
          }),
        ),
      );
      idempotent.set(key, created);

      return created;
    }

    const [, invoiceId, action] =
      /^\/v1\/invoices\/([^/]+)\/(finalize|lines|pay|void)$/u.exec(url.pathname) ?? [];
    const invoice = state.invoices.find((item) => item.id === invoiceId);
    if (invoice !== undefined && action === "lines") {
      // One line a page, so the usage is only found when every page is read.
      const lines = [
        {
          amount: invoice.amount - invoice.usageCents,
          id: "il_plan",
          parent: { invoice_item_details: { proration: true } },
        },
        ...(invoice.usageCents > 0
          ? [
              {
                amount: invoice.usageCents,
                id: "il_usage",
                parent: { invoice_item_details: { proration: false } },
              },
            ]
          : []),
      ];
      const start = lines.findIndex((line) => line.id === params.get("starting_after")) + 1;

      return reply({
        data: lines.slice(start, start + 1),
        has_more: start + 1 < lines.length,
        object: "list",
        url: url.pathname,
      });
    }
    if (invoice !== undefined && action === "void") {
      if (invoice.status !== "open") {
        return refuse(400, { message: "Invoice is not open", type: "invalid_request_error" });
      }
      invoice.status = "void";

      return reply(toJson(invoice));
    }
    if (invoice !== undefined && action === "finalize") {
      invoice.status = "open";

      return reply(toJson(invoice));
    }
    if (invoice !== undefined && action === "pay") {
      if (invoice.status === "paid") {
        return refuse(400, { message: "Invoice is already paid", type: "invalid_request_error" });
      }
      const card =
        params.get("payment_method") ??
        invoice.defaultCard ??
        (invoice.subscription === null ? null : state.planCard) ??
        state.customerCard;
      if (card === null) {
        return refuse(400, { message: "No default card", type: "invalid_request_error" });
      }
      if (state.cardDeclined || !state.cards.includes(card) || state.declinedCards.includes(card)) {
        return refuse(402, { code: "card_declined", message: "Declined", type: "card_error" });
      }
      invoice.status = "paid";
      state.chargedCards.push(card);
      state.collectedCents += invoice.amount;

      return reply(toJson(invoice));
    }

    if (route === `GET /v1/customers/${CUSTOMER}/payment_methods`) {
      return listOf(state.cards.map((id) => ({ id, object: "payment_method" })));
    }

    const detached = /^\/v1\/payment_methods\/([^/]+)\/detach$/u.exec(url.pathname)?.[1];
    if (detached !== undefined) {
      state.cards = state.cards.filter((card) => card !== detached);

      return reply({ id: detached, object: "payment_method" });
    }

    if (route === "POST /v1/billing_portal/sessions") {
      state.portalFlows.push(params.get("flow_data[type]"));

      return reply({
        id: "bps_settle",
        object: "billing_portal.session",
        url: "https://billing.stripe.com/p/session/bps_settle",
      });
    }

    return reply({});
  };

  const layer = PublicHttpFake((req) =>
    Effect.suspend(() => state.before(routeOf(req))).pipe(Effect.map(() => answer(req))),
  );

  const balance = () => state.balanceChanges.reduce((sum, change) => sum + change.amount, 0);

  return { addInvoice, addUsage, balance, changeBalance, layer, state };
};

/** Calls a billing route as the owner of the workspace, and returns its status. */
const postAsOwner = (path: string, body: Schema.Json) =>
  Effect.gen(function* () {
    const auth = yield* AuthService;
    const token = "settle_owner_tok";
    yield* auth.registerSession({
      role: "owner",
      secondFactor: true,
      token,
      userId: UserId.make("usr_settle_owner"),
      workspaceId: wsId,
    });
    const services = yield* Effect.context<
      AuthService | OperationalStore | PublicHttp | ServerConfig
    >();
    const { handler } = yield* Effect.acquireRelease(
      Effect.sync(() =>
        HttpRouter.toWebHandler(BillingRoutes.pipe(Layer.provide(Layer.succeedContext(services)))),
      ),
      (route) => Effect.promise(() => route.dispose()),
    );
    const response = yield* Effect.promise(() =>
      handler(
        new Request(`https://api.peal.example/api/billing/${wsId}/${path}`, {
          body: JSON.stringify(body),
          headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
          method: "POST",
        }),
      ),
    );

    return response.status;
  }).pipe(Effect.scoped);

/** `isSynced: false` leaves out the work Peal does after a command, such as opening billing. */
const makeHarness = ({ isSynced = true } = {}) => {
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
    SessionLive.pipe(Layer.provide(isSynced ? infra : AuthServiceMemory)),
    Layer.mergeAll(
      ErasureNotifierLive,
      ReconnectAlertsLive,
      StripePaymentProviderLive,
      makePublishDispatcherMemory().layer,
      makeAdExecutorMemory().layer,
    ).pipe(Layer.provide(infra)),
  );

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

const proBilling = {
  billingEnabled: true,
  byoXAppConfigured: false,
  stripeCustomerId: CUSTOMER,
  stripeSubscriptionId: SUBSCRIPTION,
  tier: "pro",
  workspaceId: wsId,
} as const;

describe("Final Stripe settlement", () => {
  it.effect("charges pending usage and plan changes when a subscription ends immediately", () => {
    const { addUsage, layer, state } = makeHarness();

    return Effect.gen(function* () {
      addUsage(640);
      state.pendingProrationCents = 7000;

      yield* cancelNow;

      expect(state.subscriptionStatus).toBe("canceled");
      expect(state.collectedCents).toBe(7640);
      expect(state.pendingItems).toEqual([]);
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
    const { addUsage, layer, state } = makeHarness();

    return Effect.gen(function* () {
      addUsage(640);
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
    const { addUsage, layer, state } = makeHarness();

    return Effect.gen(function* () {
      addUsage(640);
      state.cardDeclined = true;

      expect((yield* cancelNow).canceled).toBe(true);

      expect(state.subscriptionStatus).toBe("canceled");
      expect(state.invoices.map((invoice) => invoice.status)).toEqual(["open"]);
    }).pipe(Effect.provide(layer), StripeRetry.none);
  });

  it.effect("charges pending usage before saved cards are detached", () => {
    const { addInvoice, addUsage, layer, state } = makeHarness();

    return Effect.gen(function* () {
      const payments = yield* PaymentProvider;
      addUsage(640);
      addInvoice({ amount: 2900, billing_reason: "manual", status: "open", subscription: null });

      yield* payments.detachPaymentMethods({ stripeCustomerId: CUSTOMER, workspaceId: wsId });

      // Only the usage is charged, never an invoice Peal did not create here.
      expect(state.collectedCents).toBe(640);
      expect(state.cards).toEqual([]);
    }).pipe(Effect.provide(layer), StripeRetry.none);
  });

  it.effect("invoices and charges every pending item, however many there are", () => {
    const { addUsage, layer, state } = makeHarness();

    return Effect.gen(function* () {
      const payments = yield* PaymentProvider;
      addUsage(2, 2_000);

      yield* payments.detachPaymentMethods({ stripeCustomerId: CUSTOMER, workspaceId: wsId });

      expect(state.pendingItems).toEqual([]);
      expect(state.collectedCents).toBe(4_000);
      expect(state.cards).toEqual([]);
    }).pipe(Effect.provide(layer), StripeRetry.none);
  });

  it.effect("keeps the card until a very long list of pending items is charged", () => {
    const { addUsage, layer, state } = makeHarness();

    return Effect.gen(function* () {
      const payments = yield* PaymentProvider;
      const detach = payments.detachPaymentMethods({
        stripeCustomerId: CUSTOMER,
        workspaceId: wsId,
      });
      addUsage(2, 6_000);

      expect((yield* Effect.exit(detach))._tag).toBe("Failure");
      expect(state.cards).toEqual(["pm_settle"]);
      expect(state.collectedCents).toBe(10_000);
      yield* TestClock.adjust("1 minute");
      yield* detach;

      expect(state.collectedCents).toBe(12_000);
      expect(state.cards).toEqual([]);
    }).pipe(Effect.provide(layer), StripeRetry.none);
  });

  it.effect("stops when Stripe leaves the pending items off a new invoice", () => {
    const { addUsage, layer, state } = makeHarness();

    return Effect.gen(function* () {
      addUsage(0, 300);

      yield* cancelNow;

      expect(state.invoices).toHaveLength(1);
    }).pipe(Effect.provide(layer), StripeRetry.none);
  });

  for (const { code, status } of [
    { code: "idempotency_key_in_use", status: 409 },
    { code: "lock_timeout", status: 429 },
  ]) {
    it.effect(`retries when another request holds the invoice (${code})`, () => {
      const { addUsage, layer, state } = makeHarness();

      return Effect.gen(function* () {
        const payments = yield* PaymentProvider;
        const detach = payments.detachPaymentMethods({
          stripeCustomerId: CUSTOMER,
          workspaceId: wsId,
        });
        addUsage(640);
        state.respond = (request) =>
          request === "POST /v1/invoices"
            ? {
                body: JSON.stringify({
                  error: { code, message: "Busy", type: "invalid_request_error" },
                }),
                status,
              }
            : null;

        expect((yield* Effect.exit(detach))._tag).toBe("Failure");
        expect(state.cards).toEqual(["pm_settle"]);
        state.respond = () => null;
        yield* TestClock.adjust("1 minute");
        yield* detach;

        expect(state.collectedCents).toBe(640);
      }).pipe(Effect.provide(layer), StripeRetry.none);
    });
  }

  it.effect("charges an unpaid renewal but not an upgrade that was never granted", () => {
    const { addInvoice, addUsage, layer, state } = makeHarness();

    return Effect.gen(function* () {
      const unpaid = { status: "open" as const, subscription: SUBSCRIPTION };
      addInvoice({ ...unpaid, amount: 2_900, billing_reason: "subscription_cycle" });
      addInvoice({ ...unpaid, amount: 7_000, billing_reason: "subscription_update" });
      // A renewal at the price of the plan the workspace never got.
      addInvoice({ ...unpaid, amount: 9_900, billing_reason: "subscription_cycle" });
      addUsage(640);
      state.pendingProrationCents = 100;

      yield* cancelNow;
      yield* cancelNow;

      expect(state.collectedCents).toBe(2_900 + 640 + 100);
      expect(state.invoices.map((invoice) => invoice.status)).toEqual([
        "paid",
        "void",
        "void",
        "paid",
        "paid",
      ]);
    }).pipe(Effect.provide(layer), StripeRetry.none);
  });

  it.effect("charges a renewal owed after the customer paid a period on the higher plan", () => {
    const { addInvoice, layer, state } = makeHarness();

    return Effect.gen(function* () {
      const bill = { subscription: SUBSCRIPTION };
      addInvoice({
        ...bill,
        amount: 7_000,
        billing_reason: "subscription_update",
        status: "open",
      });
      addInvoice({ ...bill, amount: 9_900, billing_reason: "subscription_cycle", status: "paid" });
      addInvoice({ ...bill, amount: 9_900, billing_reason: "subscription_cycle", status: "open" });

      yield* cancelNow;

      expect(state.collectedCents).toBe(9_900);
      expect(state.invoices.map((invoice) => invoice.status)).toEqual(["void", "paid", "paid"]);
    }).pipe(Effect.provide(layer), StripeRetry.none);
  });

  it.effect("charges the usage Stripe put on the invoice of an upgrade nobody got", () => {
    const { addInvoice, layer, state } = makeHarness();

    return Effect.gen(function* () {
      const unpaid = { status: "open" as const, subscription: SUBSCRIPTION };
      addInvoice({
        ...unpaid,
        amount: 7_640,
        billing_reason: "subscription_update",
        usageCents: 640,
      });
      addInvoice({
        ...unpaid,
        amount: 10_000,
        billing_reason: "subscription_cycle",
        status: "draft",
        usageCents: 100,
      });

      // Interrupted after the renewal is released, the retry still knows neither plan was granted.
      let voided = 0;
      state.outage = (request) => {
        voided += request.endsWith("/void") ? 1 : 0;

        return request.endsWith("/void") && voided === 2;
      };
      expect((yield* Effect.exit(cancelNow))._tag).toBe("Failure");
      state.outage = () => false;
      yield* cancelNow;
      yield* cancelNow;

      expect(state.collectedCents).toBe(740);
      expect(state.invoices.map((invoice) => invoice.status)).toEqual(["void", "void", "paid"]);
    }).pipe(Effect.provide(layer), StripeRetry.none);
  });

  it.effect("charges nothing for a first plan that was never paid", () => {
    const { addInvoice, addUsage, layer, state } = makeHarness();

    return Effect.gen(function* () {
      addInvoice({
        amount: 2_900,
        billing_reason: "subscription_create",
        status: "open",
        subscription: SUBSCRIPTION,
      });
      addUsage(640);

      yield* cancelNow;

      expect(state.collectedCents).toBe(640);
      expect(state.invoices.map((invoice) => invoice.status)).toEqual(["void", "paid"]);
    }).pipe(Effect.provide(layer), StripeRetry.none);
  });

  for (const cards of [
    ["pm_frozen", "pm_settle"],
    ["pm_settle", "pm_frozen"],
  ]) {
    it.effect(`charges the card that works before it is detached (${cards.join(", ")})`, () => {
      const { addUsage, layer, state } = makeHarness();

      return Effect.gen(function* () {
        const payments = yield* PaymentProvider;
        addUsage(640);
        state.cards = cards;
        state.declinedCards = ["pm_frozen"];

        yield* payments.detachPaymentMethods({ stripeCustomerId: CUSTOMER, workspaceId: wsId });

        expect(state.collectedCents).toBe(640);
        expect(state.chargedCards).toEqual(["pm_settle"]);
        expect(state.cards).toEqual([]);
      }).pipe(Effect.provide(layer), StripeRetry.none);
    });
  }

  for (const { customerCard, expected, planCard } of [
    { customerCard: "pm_customer", expected: "pm_plan", planCard: "pm_plan" },
    { customerCard: "pm_customer", expected: "pm_customer", planCard: null },
    { customerCard: "pm_removed", expected: "pm_newest", planCard: "pm_removed" },
  ]) {
    it.effect(`charges ${expected} when the defaults are ${planCard} and ${customerCard}`, () => {
      const { addUsage, layer, state } = makeHarness();

      return Effect.gen(function* () {
        const payments = yield* PaymentProvider;
        state.cards = ["pm_newest", "pm_customer", "pm_plan"];
        state.customerCard = customerCard;
        state.planCard = planCard;

        addUsage(640);
        yield* cancelNow;
        addUsage(20);
        yield* payments.detachPaymentMethods({ stripeCustomerId: CUSTOMER, workspaceId: wsId });

        expect(state.chargedCards).toEqual([expected, expected]);
      }).pipe(Effect.provide(layer), StripeRetry.none);
    });
  }

  it.effect("settles before detaching cards when a billing account is closed", () => {
    const { addUsage, drain, layer, state } = makeHarness();

    return Effect.gen(function* () {
      const peal = yield* PealApi.Client;
      const headers = yield* seedPlan("scale");
      addUsage(640);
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
    const { addUsage, drain, layer, state } = makeHarness();

    return Effect.gen(function* () {
      yield* seedPlan("pro");
      yield* drain;
      addUsage(640);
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
    const { addUsage, layer, state } = makeHarness();

    return Effect.gen(function* () {
      const store = yield* OperationalStore;
      yield* seedPlan("scale");
      yield* enqueueErasure;
      addUsage(640);
      state.pendingProrationCents = 7000;

      expect((yield* runErasureOnce()).erasedWorkspaces).toBe(1);

      expect(state.collectedCents).toBe(7640);
      expect(state.cards).toEqual([]);
      const billing = yield* store.getWorkspaceBilling(wsId);
      expect(billing).toBeNull();
    }).pipe(Effect.provide(layer), StripeRetry.none);
  });

  it.effect("collects everything when Stripe reports the end between two attempts", () => {
    const { addInvoice, layer, state } = makeHarness();

    return Effect.gen(function* () {
      const store = yield* OperationalStore;
      yield* seedPlan("scale");
      yield* enqueueErasure;
      addInvoice({
        amount: 9_900,
        billing_reason: "subscription_cycle",
        status: "open",
        subscription: SUBSCRIPTION,
      });
      // Billed on the final invoice of the subscription.
      state.pendingProrationCents = 640;

      state.outage = (request) => request.endsWith("/finalize") || request.endsWith("/pay");
      expect((yield* runErasureOnce()).failedErasures).toBe(1);
      expect(state.subscriptionStatus).toBe("canceled");
      state.outage = () => false;
      const outcome = yield* deliverSubscriptionDeleted("evt_own_end");
      expect(outcome.handled).toBe(true);
      expect((yield* store.getWorkspaceBilling(wsId))?.stripeSubscriptionId).toBeNull();
      expect(state.collectedCents).toBe(0);

      yield* TestClock.adjust("1 hour");
      // The lookup itself can fail too, and the cards stay until it works.
      state.outage = (request) => request === "GET /v1/subscriptions";
      expect((yield* runErasureOnce()).failedErasures).toBe(1);
      expect(state.cards).toEqual(["pm_settle"]);
      state.outage = () => false;
      yield* TestClock.adjust("1 hour");
      expect((yield* runErasureOnce()).erasedWorkspaces).toBe(1);

      expect(state.collectedCents).toBe(10_540);
      expect(state.invoices.map((invoice) => invoice.status)).toEqual(["paid", "paid"]);
      expect(state.cards).toEqual([]);
    }).pipe(Effect.provide(layer), StripeRetry.none);
  });

  it.effect("ends a live subscription the billing row does not name", () => {
    const { layer, state } = makeHarness();

    return Effect.gen(function* () {
      const store = yield* OperationalStore;
      yield* store.upsertWorkspaceBilling({
        ...proBilling,
        stripeSubscriptionId: null,
        tier: "free",
      });
      yield* enqueueErasure;

      expect((yield* runErasureOnce()).erasedWorkspaces).toBe(1);

      expect(state.subscriptionStatus).toBe("canceled");
      expect(state.cards).toEqual([]);
    }).pipe(Effect.provide(layer), StripeRetry.none);
  });

  it.effect("looks past a newer subscription Peal refunded", () => {
    const { layer, state } = makeHarness();

    return Effect.gen(function* () {
      const store = yield* OperationalStore;
      yield* store.upsertWorkspaceBilling({
        ...proBilling,
        stripeSubscriptionId: null,
        tier: "free",
      });
      state.otherSubscriptions.push({
        comment: REFUNDED_AS_EXTRA,
        customer: CUSTOMER,
        id: "sub_refunded",
        status: "canceled",
      });
      yield* enqueueErasure;

      const erased = yield* runErasureOnce();

      expect(erased.erasedWorkspaces).toBe(1);
      expect(state.subscriptionStatus).toBe("canceled");
    }).pipe(Effect.provide(layer), StripeRetry.none);
  });

  it.effect("goes ahead on the last attempt when the subscription cannot be looked up", () => {
    const { layer, state } = makeHarness();

    return Effect.gen(function* () {
      const store = yield* OperationalStore;
      yield* store.upsertWorkspaceBilling({
        ...proBilling,
        stripeSubscriptionId: null,
        tier: "free",
      });
      yield* enqueueErasure;
      state.outage = (request) => request === "GET /v1/subscriptions";

      for (let attempt = 1; attempt < 5; attempt += 1) {
        expect((yield* runErasureOnce()).failedErasures).toBe(1);
        yield* TestClock.adjust("1 hour");
      }
      expect((yield* runErasureOnce()).erasedWorkspaces).toBe(1);

      expect(state.cards).toEqual([]);
    }).pipe(Effect.provide(layer), StripeRetry.none);
  });

  for (const reason of ["payment_failed", "payment_disputed"]) {
    it.effect(`leaves the renewal of a plan Stripe ended alone (${reason})`, () => {
      const { addInvoice, addUsage, layer, state } = makeHarness();

      return Effect.gen(function* () {
        const store = yield* OperationalStore;
        yield* store.upsertWorkspaceBilling({
          ...proBilling,
          stripeSubscriptionId: null,
          tier: "free",
        });
        yield* enqueueErasure;
        addInvoice({
          amount: 2_900,
          billing_reason: "subscription_cycle",
          status: "open",
          subscription: SUBSCRIPTION,
        });
        addUsage(640);
        state.subscriptionStatus = "canceled";
        state.cancellationReason = reason;

        expect((yield* runErasureOnce()).erasedWorkspaces).toBe(1);

        expect(state.collectedCents).toBe(640);
        expect(state.invoices.map((invoice) => invoice.status)).toEqual(["open", "paid"]);
      }).pipe(Effect.provide(layer), StripeRetry.none);
    });
  }

  it.effect("goes ahead when the card is declined", () => {
    const { addUsage, layer, state } = makeHarness();

    return Effect.gen(function* () {
      yield* seedPlan("scale");
      yield* enqueueErasure;
      addUsage(640);
      state.cardDeclined = true;

      expect((yield* runErasureOnce()).erasedWorkspaces).toBe(1);

      expect(state.subscriptionStatus).toBe("canceled");
      expect(state.cards).toEqual([]);
      expect(state.invoices.map((invoice) => invoice.status)).toEqual(["open"]);
    }).pipe(Effect.provide(layer), StripeRetry.none);
  });

  it.effect("retries a failing settlement, then erases without it on the last attempt", () => {
    const { addUsage, layer, state } = makeHarness();

    return Effect.gen(function* () {
      yield* seedPlan("scale");
      yield* enqueueErasure;
      addUsage(640);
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

  it.effect("collects usage after Stripe stored a server error for the first try", () => {
    const { addUsage, layer, state } = makeHarness();

    return Effect.gen(function* () {
      yield* seedPlan("scale");
      yield* enqueueErasure;
      addUsage(640);
      state.respond = (request) =>
        request === "POST /v1/invoices"
          ? {
              body: JSON.stringify({ error: { message: "Server error", type: "api_error" } }),
              status: 500,
            }
          : null;

      expect((yield* runErasureOnce()).failedErasures).toBe(1);
      state.respond = () => null;
      yield* TestClock.adjust("1 minute");
      expect((yield* runErasureOnce()).erasedWorkspaces).toBe(1);

      expect(state.collectedCents).toBe(640);
    }).pipe(Effect.provide(layer), StripeRetry.none);
  });

  it.effect("starts a new round when the worker stops during its last attempt", () => {
    const { layer, state } = makeHarness();

    return Effect.gen(function* () {
      const store = yield* OperationalStore;
      yield* seedPlan("scale");
      yield* enqueueErasure;
      state.outage = () => true;
      for (let attempt = 1; attempt < 5; attempt += 1) {
        expect((yield* runErasureOnce()).failedErasures).toBe(1);
        yield* TestClock.adjust("1 hour");
      }

      // The fifth attempt is claimed, then its worker disappears.
      expect((yield* store.claimDueJobs("erasure", 1))[0]?.attempts).toBe(5);
      state.outage = () => false;
      yield* TestClock.adjust("5 minutes");
      expect((yield* runErasureOnce()).erasedWorkspaces).toBe(0);
      expect((yield* store.getJob(`erase_${wsId}`))?.status).toBe("pending");
      yield* TestClock.adjust("1 hour");
      expect((yield* runErasureOnce()).erasedWorkspaces).toBe(1);

      expect(state.subscriptionStatus).toBe("canceled");
      expect(state.cards).toEqual([]);
    }).pipe(Effect.provide(layer), StripeRetry.none);
  });

  it.effect("stores nothing when the workspace is erased while a webhook settles", () => {
    const { addUsage, layer, state } = makeHarness();

    return Effect.gen(function* () {
      const store = yield* OperationalStore;
      const context = yield* Effect.context<OperationalStore | PostHogService>();
      yield* seedPlan("pro");
      yield* enqueueErasure;
      addUsage(640);

      let erased = 0;
      let started = false;
      state.before = (request) => {
        if (started || request !== "POST /v1/invoices") {
          return Effect.void;
        }
        started = true;

        return runErasureOnce().pipe(
          Effect.map((summary) => {
            erased = summary.erasedWorkspaces;
          }),
          Effect.provideContext(context),
        );
      };
      const outcome = yield* deliverWebhook("evt_race", "customer.subscription.deleted", {
        customer: CUSTOMER,
        id: SUBSCRIPTION,
        metadata: { workspaceId: wsId },
        status: "canceled",
      });

      expect(erased).toBe(1);
      expect(outcome.handled).toBe(false);
      const billing = yield* store.getWorkspaceBilling(wsId);
      const audits = yield* store.listAuditEvents(wsId);
      const logs = yield* store.listDeveloperLogs(wsId);
      expect(billing).toBeNull();
      expect(audits).toEqual([]);
      expect(logs).toEqual([]);
      expect(state.collectedCents).toBe(640);
    }).pipe(Effect.provide(layer), StripeRetry.none);
  });

  it.effect("creates no billing account when a workspace is erased while Stripe answers", () => {
    const { drain, layer, state } = makeHarness();

    return Effect.gen(function* () {
      const auth = yield* AuthService;
      const peal = yield* PealApi.Client;
      const store = yield* OperationalStore;
      yield* store.upsertWorkspaceBilling(proBilling);
      const erased = store.deleteWorkspaceData(wsId).pipe(Effect.ignore);
      state.before = (request) =>
        request === `GET /v1/subscriptions/${SUBSCRIPTION}` ? erased : Effect.void;

      const outcome = yield* deliverSubscriptionUpdate("evt_erased_meanwhile", state);
      yield* drain;

      expect(outcome.handled).toBe(false);
      const headers = yield* auth.internalSystemHeaders("billing-settlement-test");
      const account = yield* peal.WorkspaceEntitlements.get(wsId, { headers });
      expect(account).toBeNull();
      const row = yield* store.getWorkspaceBilling(wsId);
      expect(row).toBeNull();
    }).pipe(Effect.provide(layer), StripeRetry.none);
  });

  it.effect("creates no billing account when erasure has yet to delete the billing row", () => {
    const { drain, layer, state } = makeHarness();

    return Effect.gen(function* () {
      const auth = yield* AuthService;
      const peal = yield* PealApi.Client;
      const store = yield* OperationalStore;
      yield* store.upsertWorkspaceBilling(proBilling);

      const outcome = yield* deliverSubscriptionUpdate("evt_row_left", state);
      yield* drain;

      expect(outcome.handled).toBe(false);
      const headers = yield* auth.internalSystemHeaders("billing-settlement-test");
      const account = yield* peal.WorkspaceEntitlements.get(wsId, { headers });
      expect(account).toBeNull();
    }).pipe(Effect.provide(layer), StripeRetry.none);
  });

  it.effect("creates a missing billing account for a workspace that still exists", () => {
    const { drain, layer, state } = makeHarness({ isSynced: false });

    return Effect.gen(function* () {
      const auth = yield* AuthService;
      const peal = yield* PealApi.Client;
      const store = yield* OperationalStore;
      const headers = yield* auth.internalSystemHeaders("billing-settlement-test");
      const ownerId = UserId.make("usr_settle_owner");
      yield* auth.registerSession({ secondFactor: true, token: "settle_new_tok", userId: ownerId });
      yield* peal.CreateWorkspace(
        new CreateWorkspace({
          name: "Settlement",
          ownerId,
          slug: "settlement",
          timeZone: TimeZone.make("UTC"),
          workspaceId: wsId,
        }),
        { headers: Headers.fromInput({ authorization: "Bearer settle_new_tok" }) },
      );
      yield* drain;
      yield* store.upsertWorkspaceBilling({ ...proBilling, tier: "free" });
      const before = yield* peal.WorkspaceEntitlements.get(wsId, { headers });
      expect(before).toBeNull();

      const outcome = yield* deliverSubscriptionUpdate("evt_no_account", state);
      yield* drain;

      expect(outcome.handled).toBe(true);
      const tier = yield* tierNow;
      expect(tier).toEqual({ account: "pro", row: "pro" });
    }).pipe(Effect.provide(layer), StripeRetry.none);
  });

  it.effect("ignores a late subscription update when no billing exists", () => {
    const { layer, state } = makeHarness();

    return Effect.gen(function* () {
      const store = yield* OperationalStore;
      state.subscriptionStatus = "canceled";

      const outcome = yield* deliverWebhook("evt_late_update", "customer.subscription.updated", {
        customer: CUSTOMER,
        id: SUBSCRIPTION,
        metadata: { workspaceId: wsId },
        status: "active",
      });

      expect(outcome.handled).toBe(false);
      const billing = yield* store.getWorkspaceBilling(wsId);
      expect(billing).toBeNull();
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

/** Delivers `customer.subscription.updated` for the price and status the fake holds now. */
const deliverSubscriptionUpdate = (
  id: string,
  state: { readonly priceId: string; readonly subscriptionStatus: string },
) =>
  deliverWebhook(id, "customer.subscription.updated", {
    customer: CUSTOMER,
    id: SUBSCRIPTION,
    items: { data: [{ id: "si_1", price: { id: state.priceId } }] },
    metadata: { workspaceId: wsId },
    status: state.subscriptionStatus,
  });

const deliverSubscriptionDeleted = (id: string) =>
  deliverWebhook(id, "customer.subscription.deleted", {
    customer: CUSTOMER,
    id: SUBSCRIPTION,
    metadata: { workspaceId: wsId },
    status: "canceled",
  });

const deliverInvoicePaid = (id: string) =>
  deliverWebhook(id, "invoice.paid", {
    customer: CUSTOMER,
    id: "in_paid",
    parent: {
      subscription_details: { metadata: { workspaceId: wsId }, subscription: SUBSCRIPTION },
    },
    status: "paid",
  });

const tierNow = Effect.gen(function* () {
  const auth = yield* AuthService;
  const peal = yield* PealApi.Client;
  const store = yield* OperationalStore;
  const headers = yield* auth.internalSystemHeaders("billing-settlement-test");
  const view = yield* peal.WorkspaceEntitlements.get(wsId, { headers });
  const row = yield* store.getWorkspaceBilling(wsId);

  return { account: view?.tier, row: row?.tier };
});

const requestPlan = (tier: PlanTier) => postAsOwner("checkout", { tier });

describe("A Stripe event whose processing is cut off", () => {
  const gone = () => Effect.fail(new OperationalStoreError({ reason: "connection closed" }));
  /** Loses the database while the event is processed, before or after the billing row is written. */
  const loseDatabase = <A, E, R>(when: "after" | "before", delivery: Effect.Effect<A, E, R>) =>
    Effect.gen(function* () {
      const store = yield* OperationalStore;

      return yield* Effect.exit(
        delivery.pipe(
          Effect.provideService(OperationalStore, {
            ...store,
            recordStripeEvent: gone,
            ...(when === "before" ? { updateWorkspaceBilling: gone } : {}),
          }),
        ),
      );
    });

  it.effect("still ends the plan when Stripe sends the event again", () => {
    const { drain, layer, state } = makeHarness();

    return Effect.gen(function* () {
      yield* seedPlan("scale");
      yield* drain;
      state.subscriptionStatus = "canceled";

      const cutOff = yield* loseDatabase("before", deliverSubscriptionDeleted("evt_cut_off"));
      expect(cutOff._tag).toBe("Failure");
      const again = yield* deliverSubscriptionDeleted("evt_cut_off");
      yield* drain;

      expect(again).toMatchObject({ handled: true });
      const tier = yield* tierNow;
      expect(tier).toEqual({ account: "free", row: "free" });
      const third = yield* deliverSubscriptionDeleted("evt_cut_off");
      expect(third).toMatchObject({ deduplicated: true, handled: false });
    }).pipe(Effect.provide(layer), StripeRetry.none);
  });

  for (const when of ["before", "after"] as const) {
    it.effect(`still grants a paid upgrade (${when} the billing row is written)`, () => {
      const { drain, layer, state } = makeHarness();

      return Effect.gen(function* () {
        yield* seedPlan("pro");
        yield* drain;
        state.priceId = "price_agency";

        const cutOff = yield* loseDatabase(when, deliverInvoicePaid("evt_upgrade_paid"));
        expect(cutOff._tag).toBe("Failure");
        const again = yield* deliverInvoicePaid("evt_upgrade_paid");
        yield* drain;

        expect(again.deduplicated).toBeUndefined();
        expect(again.handled).toBe(true);
        const tier = yield* tierNow;
        expect(tier).toEqual({ account: "agency", row: "agency" });
      }).pipe(Effect.provide(layer), StripeRetry.none);
    });
  }

  it.effect("is processed once when Stripe sends it twice at the same time", () => {
    const { drain, layer } = makeHarness();

    return Effect.gen(function* () {
      yield* seedPlan("pro");
      yield* drain;

      const outcomes = yield* Effect.all(
        [deliverInvoicePaid("evt_twice"), deliverInvoicePaid("evt_twice")],
        { concurrency: 2 },
      );

      expect(outcomes.filter((outcome) => outcome.handled)).toHaveLength(1);
      expect(outcomes.filter((outcome) => outcome.deduplicated === true)).toHaveLength(1);
    }).pipe(Effect.provide(layer), StripeRetry.none);
  });
});

describe("Plan upgrades", () => {
  const upgradeBill = {
    amount: 7_000,
    billing_reason: "subscription_update",
    subscription: SUBSCRIPTION,
  };
  const paidMonth = {
    amount: 2_900,
    billing_reason: "subscription_create",
    status: "paid" as const,
    subscription: SUBSCRIPTION,
  };

  it.effect("grants a higher plan only once its invoice is paid", () => {
    const { addInvoice, drain, layer, state } = makeHarness();

    return Effect.gen(function* () {
      yield* seedPlan("pro");
      yield* drain;
      addInvoice(paidMonth);
      const upgrade = addInvoice({ ...upgradeBill, status: "open" });
      const tierAfter = (id: string, status: string) =>
        Effect.gen(function* () {
          state.priceId = "price_scale";
          state.subscriptionStatus = status;
          yield* deliverSubscriptionUpdate(id, state);
          yield* drain;

          return yield* tierNow;
        });

      // Stripe can report the new price as active before it knows the charge failed.
      const reportedActive = yield* tierAfter("evt_active_upgrade", "active");
      expect(reportedActive).toEqual({ account: "pro", row: "pro" });
      const unpaid = yield* tierAfter("evt_unpaid_upgrade", "past_due");
      expect(unpaid).toEqual({ account: "pro", row: "pro" });
      upgrade.status = "paid";
      const paid = yield* tierAfter("evt_paid_upgrade", "active");
      expect(paid).toEqual({ account: "scale", row: "scale" });
      // A failed renewal keeps the plan the workspace already had while Stripe retries the card.
      addInvoice({ ...paidMonth, billing_reason: "subscription_cycle", status: "open" });
      const failedRenewal = yield* tierAfter("evt_failed_renewal", "past_due");
      expect(failedRenewal).toEqual({ account: "scale", row: "scale" });
    }).pipe(Effect.provide(layer), StripeRetry.none);
  });

  it.effect("charges nothing for an upgrade reported as active that was never paid", () => {
    const { addInvoice, drain, layer, state } = makeHarness();

    return Effect.gen(function* () {
      yield* seedPlan("pro");
      yield* drain;
      addInvoice(paidMonth);
      addInvoice({ ...upgradeBill, status: "open" });
      state.priceId = "price_scale";
      yield* deliverSubscriptionUpdate("evt_active", state);
      state.subscriptionStatus = "past_due";
      yield* deliverSubscriptionUpdate("evt_past_due", state);
      yield* drain;
      const tier = yield* tierNow;
      expect(tier).toEqual({ account: "pro", row: "pro" });

      yield* cancelNow;

      expect(state.collectedCents).toBe(0);
      expect(state.invoices.map((invoice) => invoice.status)).toEqual(["paid", "void"]);
    }).pipe(Effect.provide(layer), StripeRetry.none);
  });

  it.effect("grants the higher plan when a late payment is the only event", () => {
    const { addInvoice, drain, layer, state } = makeHarness();

    return Effect.gen(function* () {
      yield* seedPlan("pro");
      yield* drain;
      addInvoice(paidMonth);
      const upgrade = addInvoice({ ...upgradeBill, status: "open" });
      state.priceId = "price_scale";
      yield* deliverSubscriptionUpdate("evt_debit_started", state);
      yield* drain;
      const started = yield* tierNow;
      expect(started).toEqual({ account: "pro", row: "pro" });

      // Another invoice of the subscription does not pay for the upgrade.
      yield* deliverInvoicePaid("evt_other_invoice");
      yield* drain;
      const other = yield* tierNow;
      expect(other).toEqual({ account: "pro", row: "pro" });

      upgrade.status = "paid";
      yield* deliverInvoicePaid("evt_debit_paid");
      yield* drain;
      const paid = yield* tierNow;
      expect(paid).toEqual({ account: "scale", row: "scale" });
    }).pipe(Effect.provide(layer), StripeRetry.none);
  });

  it.effect("does not take a credit for an unpaid plan as a payment", () => {
    const { addInvoice, drain, layer, state } = makeHarness();

    return Effect.gen(function* () {
      yield* seedPlan("pro");
      yield* drain;
      addInvoice(paidMonth);
      addInvoice({ ...upgradeBill, status: "open" });
      addInvoice({ ...upgradeBill, amount: -5_000, status: "paid" });
      state.priceId = "price_agency";
      yield* deliverSubscriptionUpdate("evt_credit", state);
      yield* drain;
      const credited = yield* tierNow;
      expect(credited).toEqual({ account: "pro", row: "pro" });

      // Paying a whole month of the plan does.
      addInvoice({ ...paidMonth, amount: 4_900, billing_reason: "subscription_cycle" });
      yield* deliverSubscriptionUpdate("evt_renewed", state);
      yield* drain;
      const renewed = yield* tierNow;
      expect(renewed).toEqual({ account: "agency", row: "agency" });
    }).pipe(Effect.provide(layer), StripeRetry.none);
  });

  it.effect("does not take a renewal a credit helped to pay as a paid period", () => {
    const { addInvoice, drain, layer, state } = makeHarness();

    return Effect.gen(function* () {
      yield* seedPlan("pro");
      yield* drain;
      addInvoice(paidMonth);
      const upgrade = addInvoice({ ...upgradeBill, status: "open" });
      addInvoice({ ...upgradeBill, amount: -2_500, status: "paid" });
      addInvoice({
        ...paidMonth,
        amount: 4_900,
        billing_reason: "subscription_cycle",
        creditCents: 2_500,
      });
      state.priceId = "price_agency";
      yield* deliverInvoicePaid("evt_credited_renewal");
      yield* drain;
      const credited = yield* tierNow;
      expect(credited).toEqual({ account: "pro", row: "pro" });

      upgrade.status = "paid";
      yield* deliverInvoicePaid("evt_upgrade_paid");
      yield* drain;
      const paid = yield* tierNow;
      expect(paid).toEqual({ account: "agency", row: "agency" });
    }).pipe(Effect.provide(layer), StripeRetry.none);
  });

  it.effect("grants a plan whose renewal a credit helped to pay when nothing is unpaid", () => {
    const { addInvoice, drain, layer, state } = makeHarness();

    return Effect.gen(function* () {
      yield* seedPlan("pro");
      yield* drain;
      addInvoice(paidMonth);
      addInvoice({
        ...paidMonth,
        amount: 4_900,
        billing_reason: "subscription_cycle",
        creditCents: 1_000,
      });
      state.priceId = "price_agency";
      yield* deliverInvoicePaid("evt_goodwill_credit");
      yield* drain;

      const tier = yield* tierNow;
      expect(tier).toEqual({ account: "agency", row: "agency" });
    }).pipe(Effect.provide(layer), StripeRetry.none);
  });

  it.effect("keeps a new workspace on Free until its first invoice is paid", () => {
    const { addInvoice, drain, layer, state } = makeHarness();

    return Effect.gen(function* () {
      yield* seedPlan("free");
      yield* drain;
      const first = addInvoice({ ...paidMonth, status: "open" });
      yield* deliverSubscriptionUpdate("evt_first_active", state);
      yield* drain;
      const started = yield* tierNow;
      expect(started).toEqual({ account: "free", row: "free" });

      first.status = "paid";
      yield* deliverInvoicePaid("evt_first_paid");
      yield* drain;
      const paid = yield* tierNow;
      expect(paid).toEqual({ account: "pro", row: "pro" });
    }).pipe(Effect.provide(layer), StripeRetry.none);
  });

  for (const { flow, priceId } of [
    { flow: "subscription_update_confirm", priceId: "price_pro" },
    // Nobody paid for Scale, so Stripe would credit money it never received.
    { flow: null, priceId: "price_scale" },
  ]) {
    it.effect(`opens ${flow ?? "the homepage"} after a voided upgrade on ${priceId}`, () => {
      const { addInvoice, layer, state } = makeHarness();

      return Effect.gen(function* () {
        yield* seedPlan("pro");
        addInvoice(paidMonth);
        addInvoice({ ...upgradeBill, status: "void" });
        state.priceId = priceId;

        const status = yield* requestPlan("agency");

        expect(status).toBe(200);
        expect(state.portalFlows).toEqual([flow]);
      }).pipe(Effect.provide(layer), StripeRetry.none);
    });
  }

  for (const status of ["active", "past_due", "unpaid"]) {
    it.effect(`opens the portal homepage while an invoice is unpaid (${status})`, () => {
      const { addInvoice, layer, state } = makeHarness();

      return Effect.gen(function* () {
        yield* seedPlan("pro");
        addInvoice(paidMonth);
        const upgrade = addInvoice({ ...upgradeBill, status: "open" });
        state.priceId = "price_scale";
        state.subscriptionStatus = status;

        const blocked = yield* requestPlan("pro");
        expect(blocked).toBe(200);
        expect(state.portalFlows).toEqual([null]);

        upgrade.status = "paid";
        state.subscriptionStatus = "active";
        const allowed = yield* requestPlan("pro");
        expect(allowed).toBe(200);
        expect(state.portalFlows).toEqual([null, "subscription_update_confirm"]);
      }).pipe(Effect.provide(layer), StripeRetry.none);
    });
  }
});

describe("Withdrawal and Stripe", () => {
  const withdraw = postAsOwner("withdraw", {
    consumerEmail: "claire@example.com",
    consumerName: "Claire Martin",
  });
  const firstMonth = {
    amount: 1_900,
    billing_reason: "subscription_create",
    status: "paid" as const,
    subscription: SUBSCRIPTION,
  };

  /** The route reads the real clock, so the subscription starts yesterday. */
  const subscribeYesterday = (state: { nowSec: number; subscribedAt: number }) => {
    state.nowSec = Math.floor(Date.now() / 1000) - 86_400;
    state.subscribedAt = state.nowSec;
  };

  it.effect("refunds the plan and leaves nothing to charge after it", () => {
    const { addInvoice, addUsage, drain, layer, state } = makeHarness();

    return Effect.gen(function* () {
      const store = yield* OperationalStore;
      yield* seedPlan("pro");
      yield* drain;
      subscribeYesterday(state);
      addInvoice(firstMonth);
      addInvoice({ ...firstMonth, billing_reason: "subscription_update", status: "open" });
      addInvoice({ ...firstMonth, billing_reason: "subscription_update", status: "draft" });
      addUsage(640, 3);

      state.outage = (request) => request.startsWith("DELETE /v1/invoiceitems/");
      const interrupted = yield* withdraw;
      expect(interrupted).toBe(502);
      expect(state.subscriptionStatus).toBe("active");
      state.outage = () => false;
      const status = yield* withdraw;

      expect(status).toBe(200);
      expect(state.subscriptionStatus).toBe("canceled");
      expect(state.refundedPayments).toContain("pi_in_1");
      expect(new Set(state.refundedPayments).size).toBe(1);

      // Everything that settles a balance later finds nothing.
      const outcome = yield* deliverWebhook("evt_withdrawn", "customer.subscription.deleted", {
        customer: CUSTOMER,
        id: SUBSCRIPTION,
        metadata: { workspaceId: wsId },
        status: "canceled",
      });
      expect(outcome.handled).toBe(true);
      yield* enqueueErasure;
      const erased = yield* runErasureOnce();
      expect(erased.erasedWorkspaces).toBe(1);

      expect(state.collectedCents).toBe(0);
      expect(state.pendingItems).toEqual([]);
      expect(state.invoices.map((invoice) => invoice.status)).toEqual(["paid", "void", "void"]);
      const billing = yield* store.getWorkspaceBilling(wsId);
      expect(billing).toBeNull();
    }).pipe(Effect.provide(layer), StripeRetry.none);
  });

  it.effect("keeps what was owed before the subscription started", () => {
    const { addInvoice, addUsage, drain, layer, state } = makeHarness();

    return Effect.gen(function* () {
      yield* seedPlan("pro");
      yield* drain;
      addUsage(640);
      subscribeYesterday(state);
      addInvoice(firstMonth);
      addUsage(20);

      const status = yield* withdraw;

      expect(status).toBe(200);
      expect(state.pendingItems.map((item) => item.amount)).toEqual([640]);
    }).pipe(Effect.provide(layer), StripeRetry.none);
  });

  it.effect("takes back the credit of a move to a smaller plan, once", () => {
    const { addInvoice, balance, changeBalance, drain, layer, state } = makeHarness();

    return Effect.gen(function* () {
      yield* seedPlan("pro");
      yield* drain;
      subscribeYesterday(state);
      changeBalance({ amount: -500, created: state.subscribedAt - 100_000 });
      addInvoice({ ...firstMonth, amount: 9_900 });
      addInvoice({ ...firstMonth, amount: -7_000, billing_reason: "subscription_update" });
      expect(balance()).toBe(-7_500);

      state.outage = (request) => request === `DELETE /v1/subscriptions/${SUBSCRIPTION}`;
      const interrupted = yield* withdraw;
      expect(interrupted).toBe(502);
      state.outage = () => false;
      const status = yield* withdraw;

      expect(status).toBe(200);
      expect(state.subscriptionStatus).toBe("canceled");
      expect(state.refundedPayments).toContain("pi_in_1");
      // The credit from before the subscription is still there.
      expect(balance()).toBe(-500);
    }).pipe(Effect.provide(layer), StripeRetry.none);
  });

  it.effect("gives back the older credit the subscription used", () => {
    const { addInvoice, balance, changeBalance, drain, layer, state } = makeHarness();

    return Effect.gen(function* () {
      yield* seedPlan("pro");
      yield* drain;
      subscribeYesterday(state);
      changeBalance({ amount: -500, created: state.subscribedAt - 100_000 });
      addInvoice({ ...firstMonth, creditCents: 500 });
      expect(balance()).toBe(0);

      const status = yield* withdraw;

      expect(status).toBe(200);
      expect(balance()).toBe(-500);
    }).pipe(Effect.provide(layer), StripeRetry.none);
  });

  it.effect("does not turn a Checkout payment that passed through the balance into credit", () => {
    const { addInvoice, balance, changeBalance, drain, layer, state } = makeHarness();

    return Effect.gen(function* () {
      yield* seedPlan("pro");
      yield* drain;
      subscribeYesterday(state);
      changeBalance({
        amount: -1_900,
        checkout_session: { id: "cs_paid", subscription: SUBSCRIPTION },
        created: state.subscribedAt - 1,
      });
      addInvoice({ ...firstMonth, creditCents: 1_900 });

      const status = yield* withdraw;

      expect(status).toBe(200);
      expect(balance()).toBe(0);
    }).pipe(Effect.provide(layer), StripeRetry.none);
  });

  it.effect("does not store billing again for a workspace erased meanwhile", () => {
    const { addInvoice, drain, layer, state } = makeHarness();

    return Effect.gen(function* () {
      const store = yield* OperationalStore;
      yield* seedPlan("pro");
      yield* drain;
      subscribeYesterday(state);
      addInvoice(firstMonth);
      state.before = (request) =>
        request === `DELETE /v1/subscriptions/${SUBSCRIPTION}`
          ? store.deleteWorkspaceData(wsId).pipe(Effect.orDie, Effect.asVoid)
          : Effect.void;

      yield* withdraw;

      const billing = yield* store.getWorkspaceBilling(wsId);
      expect(billing).toBeNull();
    }).pipe(Effect.provide(layer), StripeRetry.none);
  });
});

describe("A second Stripe subscription", () => {
  const EXTRA = "sub_extra";
  const extraMonth = {
    amount: 2_900,
    billing_reason: "subscription_create",
    status: "paid" as const,
    subscription: EXTRA,
  };
  const deliverPaidCheckout = (id: string) =>
    deliverWebhook(id, "checkout.session.completed", {
      client_reference_id: wsId,
      customer: "cus_extra",
      id: "cs_extra",
      metadata: { planTier: "scale", workspaceId: wsId },
      payment_status: "paid",
      status: "complete",
      subscription: EXTRA,
    });
  const billingNow = Effect.gen(function* () {
    const store = yield* OperationalStore;
    const billing = yield* store.getWorkspaceBilling(wsId);

    return { subscription: billing?.stripeSubscriptionId, tier: billing?.tier };
  });
  const checkOut = postAsOwner("checkout", { tier: "pro" });

  it.effect("is refunded and ended, and the first one stays", () => {
    const { addInvoice, drain, layer, state } = makeHarness();

    return Effect.gen(function* () {
      yield* seedPlan("pro");
      yield* drain;
      state.otherSubscriptions.push({
        comment: null,
        customer: "cus_extra",
        id: EXTRA,
        status: "active",
      });
      addInvoice(extraMonth);

      state.outage = (request) => request === "POST /v1/refunds";
      const failed = yield* Effect.exit(deliverPaidCheckout("evt_extra_paid"));
      expect(failed._tag).toBe("Failure");
      state.outage = () => false;
      yield* deliverPaidCheckout("evt_extra_paid");
      yield* deliverWebhook("evt_extra_created", "customer.subscription.created", {
        customer: "cus_extra",
        id: EXTRA,
        metadata: { planTier: "scale", workspaceId: wsId },
        status: "active",
      });
      yield* drain;

      expect(state.otherSubscriptions[0]?.status).toBe("canceled");
      expect(state.refundedPayments).toEqual(["pi_in_1"]);
      expect(state.subscriptionStatus).toBe("active");
      const billing = yield* billingNow;
      expect(billing).toEqual({ subscription: SUBSCRIPTION, tier: "pro" });
    }).pipe(Effect.provide(layer), StripeRetry.none);
  });

  it.effect("is refunded when its first payment settles after it ended", () => {
    const { addInvoice, drain, layer, state } = makeHarness();

    return Effect.gen(function* () {
      yield* seedPlan("pro");
      yield* drain;
      state.otherSubscriptions.push({
        comment: null,
        customer: "cus_extra",
        id: EXTRA,
        status: "incomplete",
      });
      yield* deliverPaidCheckout("evt_extra_pending");
      expect(state.refundedPayments).toEqual([]);
      expect(state.otherSubscriptions[0]?.status).toBe("canceled");

      addInvoice(extraMonth);
      yield* deliverWebhook("evt_extra_settled", "invoice.paid", {
        customer: "cus_extra",
        id: "in_1",
        parent: {
          subscription_details: { metadata: { workspaceId: wsId }, subscription: EXTRA },
        },
        status: "paid",
      });

      expect(state.refundedPayments).toEqual(["pi_in_1"]);
    }).pipe(Effect.provide(layer), StripeRetry.none);
  });

  it.effect("keeps the payments of an older subscription that ended on its own", () => {
    const { addInvoice, drain, layer, state } = makeHarness();

    return Effect.gen(function* () {
      yield* seedPlan("pro");
      yield* drain;
      state.otherSubscriptions.push({
        comment: null,
        customer: CUSTOMER,
        id: EXTRA,
        status: "canceled",
      });
      addInvoice(extraMonth);

      yield* deliverPaidCheckout("evt_old_again");

      expect(state.refundedPayments).toEqual([]);
      const billing = yield* billingNow;
      expect(billing).toEqual({ subscription: SUBSCRIPTION, tier: "pro" });
    }).pipe(Effect.provide(layer), StripeRetry.none);
  });

  it.effect("takes over from one that ended or was never paid", () => {
    const { addInvoice, drain, layer, state } = makeHarness();

    return Effect.gen(function* () {
      yield* seedPlan("pro");
      yield* drain;
      state.subscriptionStatus = "incomplete";
      state.otherSubscriptions.push({
        comment: null,
        customer: "cus_extra",
        id: EXTRA,
        status: "active",
      });
      addInvoice(extraMonth);

      yield* deliverPaidCheckout("evt_takes_over");
      yield* drain;

      expect(state.refundedPayments).toEqual([]);
      expect(state.subscriptionStatus).toBe("canceled");
      const billing = yield* billingNow;
      expect(billing).toEqual({ subscription: EXTRA, tier: "scale" });
    }).pipe(Effect.provide(layer), StripeRetry.none);
  });

  it.effect("is refunded when its workspace was deleted before the payment", () => {
    const { addInvoice, layer, state } = makeHarness();

    return Effect.gen(function* () {
      state.otherSubscriptions.push({
        comment: null,
        customer: "cus_extra",
        id: EXTRA,
        status: "active",
      });
      addInvoice(extraMonth);

      const outcome = yield* deliverPaidCheckout("evt_no_workspace");

      expect(outcome.handled).toBe(false);
      expect(state.otherSubscriptions[0]?.status).toBe("canceled");
      expect(state.refundedPayments).toEqual(["pi_in_1"]);
      const billing = yield* billingNow;
      expect(billing).toEqual({ subscription: undefined, tier: undefined });
    }).pipe(Effect.provide(layer), StripeRetry.none);
  });

  it.effect("cannot be bought on a second Checkout page", () => {
    const { layer, state } = makeHarness();

    return Effect.gen(function* () {
      const answer1 = yield* checkOut;
      expect(answer1).toBe(200);
      // The clock decides which page is the latest.
      yield* TestClock.adjust("1 second");
      const answer2 = yield* checkOut;
      expect(answer2).toBe(200);
      expect(state.checkouts.map((checkout) => checkout.status)).toEqual(["expired", "open"]);
      yield* TestClock.adjust("1 second");

      // The second page is paid while the owner asks for a third one.
      state.otherSubscriptions.push({
        comment: null,
        customer: "cus_extra",
        id: EXTRA,
        status: "active",
      });
      const pay = Effect.sync(() => {
        const [, page] = state.checkouts;
        if (page !== undefined) {
          page.status = "complete";
          page.subscription = EXTRA;
        }
      });
      state.before = (request) => (request.endsWith("/cs_2/expire") ? pay : Effect.void);
      const answer3 = yield* checkOut;
      expect(answer3).toBe(409);
      const answer4 = yield* checkOut;
      expect(answer4).toBe(409);
      expect(state.checkouts).toHaveLength(2);

      // Once that subscription has ended, the workspace can buy again.
      for (const subscription of state.otherSubscriptions) {
        subscription.status = "canceled";
      }
      const answer5 = yield* checkOut;
      expect(answer5).toBe(200);
    }).pipe(Effect.provide(layer), StripeRetry.none);
  });

  it.effect("is ended by a deletion when the webhook only got to the refund", () => {
    const { addInvoice, drain, layer, state } = makeHarness();

    return Effect.gen(function* () {
      const opened = yield* checkOut;
      expect(opened).toBe(200);
      yield* seedPlan("pro");
      yield* drain;
      state.otherSubscriptions.push({
        comment: null,
        customer: "cus_extra",
        id: EXTRA,
        status: "active",
      });
      addInvoice(extraMonth);
      for (const page of state.checkouts) {
        page.status = "complete";
        page.subscription = EXTRA;
      }

      state.outage = (request) => request === `DELETE /v1/subscriptions/${EXTRA}`;
      const stopped = yield* Effect.exit(deliverPaidCheckout("evt_extra_refund_only"));
      expect(stopped._tag).toBe("Failure");
      expect(state.refundedPayments).toEqual(["pi_in_1"]);
      state.outage = () => false;

      yield* enqueueErasure;
      const erased = yield* runErasureOnce();

      expect(erased.erasedWorkspaces).toBe(1);
      expect(state.otherSubscriptions[0]?.status).toBe("canceled");
      expect(state.refundedPayments).toEqual(["pi_in_1"]);
    }).pipe(Effect.provide(layer), StripeRetry.none);
  });

  for (const isPaid of [false, true]) {
    it.effect(
      `leaves nothing to pay after a deletion (Checkout ${isPaid ? "paid" : "open"})`,
      () => {
        const { addInvoice, layer, state } = makeHarness();

        return Effect.gen(function* () {
          const store = yield* OperationalStore;
          yield* store.upsertWorkspaceBilling({
            ...proBilling,
            stripeCustomerId: null,
            stripeSubscriptionId: null,
            tier: "free",
          });
          const answer6 = yield* checkOut;
          expect(answer6).toBe(200);
          const [page] = state.checkouts;
          if (isPaid && page !== undefined) {
            page.status = "complete";
            page.subscription = EXTRA;
            state.otherSubscriptions.push({
              comment: null,
              customer: "cus_extra",
              id: EXTRA,
              status: "active",
            });
            addInvoice(extraMonth);
          }

          yield* enqueueErasure;
          const erased = yield* runErasureOnce();
          expect(erased.erasedWorkspaces).toBe(1);

          expect(page?.status).toBe(isPaid ? "complete" : "expired");
          expect(state.otherSubscriptions.map((item) => item.status)).toEqual(
            isPaid ? ["canceled"] : [],
          );
          expect(state.refundedPayments).toEqual(isPaid ? ["pi_in_1"] : []);
        }).pipe(Effect.provide(layer), StripeRetry.none);
      },
    );
  }

  it.effect("cannot start from two requests sent at the same time", () => {
    const { layer, state } = makeHarness();

    return Effect.gen(function* () {
      yield* Effect.all([checkOut, checkOut, checkOut], { concurrency: 3 });

      const open = state.checkouts.filter((checkout) => checkout.status === "open");
      expect(open).toHaveLength(1);
    }).pipe(Effect.provide(layer), StripeRetry.none);
  });
});
