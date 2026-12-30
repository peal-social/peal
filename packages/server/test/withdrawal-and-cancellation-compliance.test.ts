import * as StripeRetry from "@distilled.cloud/stripe/Retry";
import { describe, expect, it } from "@effect/vitest";
import {
  CancelSubscription,
  ChangePlanTier,
  CreateWorkspace,
  InitializeBilling,
  PealApi,
} from "@peal/domain";
import { UserId, WorkspaceId } from "@peal/shared/Ids";
import { TimeZone } from "@peal/shared/TimeZone";
import * as Clock from "effect/Clock";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Headers from "effect/http/Headers";
import * as HttpRouter from "effect/http/HttpRouter";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import type * as Schema from "effect/Schema";
import { AuthService, AuthServiceMemory, SessionLive } from "../src/auth/AuthService.ts";
import { makePaymentProviderMemory } from "../src/billing/StripePaymentProvider.ts";
import { formatRefundAmountsForEmail } from "../src/billing/StripeRefund.ts";
import { processStripeWebhook, signStripeWebhookPayload } from "../src/billing/StripeWebhook.ts";
import type { ServerConfig } from "../src/config/ServerConfig.ts";
import { ServerConfigTest } from "../src/config/ServerConfig.ts";
import type { OperationalStoreError } from "../src/db/OperationalStore.ts";
import { OperationalStore, OperationalStoreMemory } from "../src/db/OperationalStore.ts";
import { BillingRoutes } from "../src/http/BillingRoutes.ts";
import { Mailer, MailerMemory, ReconnectAlertsLive } from "../src/mail/Mailer.ts";
import type { PublicHttp } from "../src/outbound/PublicHttp.ts";
import { PublicHttpFake } from "../src/outbound/PublicHttp.ts";
import {
  makeAdExecutorMemory,
  makePealRuntimeInMemory,
  makePublishDispatcherMemory,
} from "../src/runtime/PealRuntime.ts";
import { ErasureNotifierLive, PostHogServiceMemory } from "../src/telemetry/PostHogService.ts";

const WEBHOOK_SECRET = "whsec_withdrawal_cancellation_lrh";

interface StripeScenario {
  readonly balanceMutationError?: {
    readonly code: string;
    readonly message: string;
    readonly status: number;
  };
  readonly cancelAtSec?: number;
  readonly cancelAtPeriodEnd?: boolean;
  readonly chargeLookup?: Readonly<
    Record<string, { readonly customer: string; readonly id: string }>
  >;
  readonly invoiceCurrency: string;
  readonly invoiceAmountPaid: number;
  readonly failGetSubscription?: boolean;
  readonly onGetSubscription?: () => Effect.Effect<void>;
  readonly priceId?: string;
  readonly refundAmount: number;
  readonly refundCurrency: string;
  readonly refundPresentment?: {
    readonly presentment_amount: number;
    readonly presentment_currency: string;
  };
  readonly subscriptionCreatedSec: number;
  readonly subscriptionId: string;
}

const makeComplianceHarness = (scenario: StripeScenario) => {
  const stripeCalls: string[] = [];
  let subscriptionCanceled = false;
  const runtime = makePealRuntimeInMemory({ manual: true });
  const infra = Layer.mergeAll(
    ServerConfigTest({
      apiUrl: "https://api.peal.example",
      appUrl: "https://app.peal.example",
      billingEnabled: true,
      stripeApiKey: Option.some(Redacted.make("sk_test_synthetic_lrh_compliance")),
      stripePriceAgency: Option.some("price_agency"),
      stripePricePro: Option.some("price_pro"),
      stripePriceScale: Option.some("price_scale"),
      stripeWebhookSecret: Option.some(Redacted.make(WEBHOOK_SECRET)),
    }),
    AuthServiceMemory,
    OperationalStoreMemory,
    MailerMemory,
    PostHogServiceMemory,
    PublicHttpFake((request) =>
      Effect.gen(function* () {
        const url = new URL(request.url);
        const route = `${request.method} ${url.pathname}`;
        stripeCalls.push(route);

        if (
          request.method === "GET" &&
          url.pathname === `/v1/subscriptions/${scenario.subscriptionId}`
        ) {
          if (scenario.onGetSubscription !== undefined) {
            yield* scenario.onGetSubscription();
          }
          if (scenario.failGetSubscription === true) {
            return {
              body: JSON.stringify({ error: { message: "Stripe temporarily unavailable" } }),
              status: 503,
            };
          }

          return {
            body: JSON.stringify({
              ...(scenario.cancelAtSec !== undefined ? { cancel_at: scenario.cancelAtSec } : {}),
              cancel_at_period_end: scenario.cancelAtPeriodEnd ?? false,
              created: scenario.subscriptionCreatedSec,
              customer: "cus_lrh_1",
              id: scenario.subscriptionId,
              items: {
                data: [
                  {
                    current_period_end:
                      scenario.cancelAtSec ?? scenario.subscriptionCreatedSec + 30 * 86_400,
                    id: "si_lrh_1",
                    price: { id: scenario.priceId ?? "price_pro" },
                  },
                ],
              },
              object: "subscription",
              status: subscriptionCanceled ? "canceled" : "active",
            }),
            status: 200,
          };
        }

        if (request.method === "GET" && url.pathname === "/v1/invoices") {
          const onlyPaid = url.searchParams.get("status") === "paid";

          return {
            body: JSON.stringify({
              data: [
                {
                  amount_paid: scenario.invoiceAmountPaid,
                  currency: scenario.invoiceCurrency,
                  id: "in_lrh_1",
                  object: "invoice",
                  status: "paid",
                },
                ...(onlyPaid
                  ? []
                  : [
                      {
                        amount_paid: 0,
                        currency: scenario.invoiceCurrency,
                        id: "in_lrh_open",
                        object: "invoice",
                        status: "open",
                      },
                    ]),
              ],
              has_more: false,
              object: "list",
              url: "/v1/invoices",
            }),
            status: 200,
          };
        }

        if (request.method === "GET" && url.pathname === "/v1/invoice_payments") {
          return {
            body: JSON.stringify({
              data: [
                {
                  amount_paid: scenario.invoiceAmountPaid,
                  amount_requested: scenario.invoiceAmountPaid,
                  created: scenario.subscriptionCreatedSec,
                  currency: scenario.invoiceCurrency,
                  id: "inpay_lrh_1",
                  invoice: "in_lrh_1",
                  is_default: true,
                  livemode: false,
                  object: "invoice_payment",
                  payment: { payment_intent: "pi_lrh_1", type: "payment_intent" },
                  status: "paid",
                },
              ],
              has_more: false,
              object: "list",
              url: "/v1/invoice_payments",
            }),
            status: 200,
          };
        }

        if (request.method === "POST" && url.pathname === "/v1/refunds") {
          return {
            body: JSON.stringify({
              amount: scenario.refundAmount,
              currency: scenario.refundCurrency,
              id: "re_lrh_1",
              object: "refund",
              ...(scenario.refundPresentment !== undefined
                ? { presentment_details: scenario.refundPresentment }
                : {}),
              status: "succeeded",
            }),
            status: 200,
          };
        }

        if (
          request.method === "DELETE" &&
          url.pathname === `/v1/subscriptions/${scenario.subscriptionId}`
        ) {
          subscriptionCanceled = true;

          return {
            body: JSON.stringify({
              id: scenario.subscriptionId,
              object: "subscription",
              status: "canceled",
            }),
            status: 200,
          };
        }

        if (
          scenario.balanceMutationError !== undefined &&
          (url.pathname.endsWith("/void") ||
            url.pathname === "/v1/invoiceitems" ||
            url.pathname.includes("/balance_transactions"))
        ) {
          return {
            body: JSON.stringify({
              error: {
                code: scenario.balanceMutationError.code,
                message: scenario.balanceMutationError.message,
                type: "invalid_request_error",
              },
            }),
            status: scenario.balanceMutationError.status,
          };
        }

        if (request.method === "GET" && url.pathname.startsWith("/v1/charges/")) {
          const chargeId = url.pathname.slice("/v1/charges/".length);
          const found = scenario.chargeLookup?.[chargeId];
          if (found !== undefined) {
            return {
              body: JSON.stringify({
                customer: found.customer,
                id: found.id,
                metadata: {},
                object: "charge",
              }),
              status: 200,
            };
          }
        }

        if (
          request.method === "GET" &&
          (url.pathname === "/v1/invoiceitems" || url.pathname.includes("/balance_transactions"))
        ) {
          return {
            body: JSON.stringify({ data: [], has_more: false, object: "list", url: url.pathname }),
            status: 200,
          };
        }

        return {
          body: JSON.stringify({ id: "ok", object: "invoice", status: "void" }),
          status: 200,
        };
      }),
    ),
  );
  const externals = Layer.mergeAll(
    SessionLive,
    ErasureNotifierLive,
    ReconnectAlertsLive,
    makePaymentProviderMemory().layer,
    makePublishDispatcherMemory().layer,
    makeAdExecutorMemory().layer,
  ).pipe(Layer.provide(infra));

  return {
    isSubscriptionCanceled: () => subscriptionCanceled,
    layer: Layer.mergeAll(infra, externals, runtime.layer.pipe(Layer.provide(externals))),
    runtime,
    stripeCalls,
  };
};

describe("Withdrawal currency formatting", () => {
  it("formats USD, two-decimal non-USD, zero-decimal (JPY/KRW), and three-decimal (KWD) deterministically", () => {
    expect(formatRefundAmountsForEmail([])).toBe("$0.00 USD");
    expect(formatRefundAmountsForEmail([{ amount: 2900, currency: "usd" }])).toBe("$29.00 USD");
    expect(formatRefundAmountsForEmail([{ amount: 3480, currency: "eur" }])).toBe("EUR 34.80");
    expect(formatRefundAmountsForEmail([{ amount: 4500, currency: "jpy" }])).toBe("JPY 4500");
    expect(formatRefundAmountsForEmail([{ amount: 45_000, currency: "KRW" }])).toBe("KRW 45000");
    expect(formatRefundAmountsForEmail([{ amount: 12_500, currency: "KWD" }])).toBe("KWD 12.500");
    expect(
      formatRefundAmountsForEmail([
        { amount: 3480, currency: "EUR" },
        { amount: 2900, currency: "USD" },
      ]),
    ).toBe("EUR 34.80 + $29.00 USD");
  });
});

describe("Withdrawal receipt currency, ordering, locking, and audit hygiene", () => {
  const runWithdrawalScenario = (
    scenario: StripeScenario,
    drain: Effect.Effect<void>,
    earlier: (
      store: OperationalStore["Service"],
      workspaceId: string,
    ) => Effect.Effect<void, OperationalStoreError> = () => Effect.void,
  ) =>
    Effect.scoped(
      Effect.gen(function* () {
        const auth = yield* AuthService;
        const peal = yield* PealApi.Client;
        const store = yield* OperationalStore;
        const mailer = yield* Mailer;
        const wsId = WorkspaceId.make("ws_lrh_receipt");
        const ownerId = UserId.make("usr_lrh_owner");
        const token = "tok_lrh_owner";

        yield* auth.registerSession({ secondFactor: true, token, userId: ownerId });
        yield* peal.CreateWorkspace(
          new CreateWorkspace({
            name: "Atelier Lumiere",
            ownerId,
            slug: "atelier-lumiere",
            timeZone: TimeZone.make("Europe/Paris"),
            workspaceId: wsId,
          }),
          { headers: Headers.fromInput({ authorization: `Bearer ${token}` }) },
        );
        yield* drain;
        yield* auth.registerSession({
          role: "owner",
          secondFactor: true,
          token,
          userId: ownerId,
          workspaceId: wsId,
        });
        yield* store.upsertWorkspaceBilling({
          billingEnabled: true,
          byoXAppConfigured: false,
          stripeCustomerId: "cus_lrh_1",
          stripeSubscriptionId: scenario.subscriptionId,
          tier: "pro",
          workspaceId: wsId,
        });
        yield* earlier(store, wsId);

        const services = yield* Effect.context<
          | AuthService
          | Mailer
          | OperationalStore
          | typeof PealApi.Client.Identifier
          | PublicHttp
          | ServerConfig
        >();
        const { handler } = yield* Effect.acquireRelease(
          Effect.sync(() =>
            HttpRouter.toWebHandler(
              BillingRoutes.pipe(Layer.provide(Layer.succeedContext(services))),
            ),
          ),
          (route) => Effect.promise(() => route.dispose()),
        );

        const response = yield* Effect.promise(() =>
          handler(
            new Request(`https://api.peal.example/api/billing/${wsId}/withdraw`, {
              body: JSON.stringify({
                consumerEmail: "camille@example.com",
                consumerName: "Camille Laurent",
              }),
              headers: {
                authorization: `Bearer ${token}`,
                "content-type": "application/json",
              },
              method: "POST",
            }),
          ),
        );
        const bodyText = yield* Effect.promise(() => response.text());
        const sentEmails = yield* mailer.getSentEmails;
        const audits = yield* store.listAuditEvents(wsId, 20);

        return { audits, bodyText, sentEmails, status: response.status, wsId };
      }),
    );

  it.effect(
    "uses presentment EUR currency, workspace display name, and subscriptionId in statutory withdrawal receipt",
    () => {
      const nowSec = Math.floor(Date.now() / 1000);
      const scenario: StripeScenario = {
        invoiceAmountPaid: 3800,
        invoiceCurrency: "usd",
        refundAmount: 3800,
        refundCurrency: "usd",
        refundPresentment: {
          presentment_amount: 3480,
          presentment_currency: "eur",
        },
        subscriptionCreatedSec: nowSec - 2 * 86_400,
        subscriptionId: "sub_eur_presentment",
      };
      const harness = makeComplianceHarness(scenario);

      return runWithdrawalScenario(scenario, harness.runtime.control.drain).pipe(
        Effect.tap(({ bodyText, sentEmails, status }) =>
          Effect.sync(() => {
            expect(status).toBe(200);
            expect(bodyText).toContain('"refundedAmountFormatted":"EUR 34.80"');
            expect(sentEmails).toHaveLength(1);
            const receipt = sentEmails[0];
            expect(receipt?.email.kind).toBe("contractWithdrawalAcknowledged");
            expect(receipt?.rendered.text).toContain("EUR 34.80");
            expect(receipt?.rendered.text).not.toContain("$34.80 USD");
            expect(receipt?.rendered.text).not.toContain("$38.00 USD");
            expect(receipt?.rendered.text).toContain("Atelier Lumiere");
            expect(receipt?.rendered.text).not.toContain("Workspace: ws_lrh_receipt");
            expect(receipt?.rendered.text).toContain("sub_eur_presentment");
          }),
        ),
        Effect.provide(harness.layer),
        StripeRetry.none,
      );
    },
  );

  it.effect("formats zero-decimal JPY presentment refund as JPY 4500 (never $45.00 USD)", () => {
    const nowSec = Math.floor(Date.now() / 1000);
    const scenario: StripeScenario = {
      invoiceAmountPaid: 2900,
      invoiceCurrency: "usd",
      refundAmount: 2900,
      refundCurrency: "usd",
      refundPresentment: {
        presentment_amount: 4500,
        presentment_currency: "jpy",
      },
      subscriptionCreatedSec: nowSec - 86_400,
      subscriptionId: "sub_jpy_presentment",
    };
    const harness = makeComplianceHarness(scenario);

    return runWithdrawalScenario(scenario, harness.runtime.control.drain).pipe(
      Effect.tap(({ bodyText, sentEmails, status }) =>
        Effect.sync(() => {
          expect(status).toBe(200);
          expect(bodyText).toContain('"refundedAmountFormatted":"JPY 4500"');
          expect(sentEmails[0]?.rendered.text).toContain("JPY 4500");
          expect(sentEmails[0]?.rendered.text).not.toContain("$45.00 USD");
          expect(sentEmails[0]?.rendered.text).not.toContain("$29.00 USD");
        }),
      ),
      Effect.provide(harness.layer),
      StripeRetry.none,
    );
  });

  it.effect(
    "cancels subscription BEFORE dropStripeBalance and completes withdrawal when Managed Payments rejects balance mutation",
    () => {
      const nowSec = Math.floor(Date.now() / 1000);
      const scenario: StripeScenario = {
        balanceMutationError: {
          code: "invalid_request_error",
          message: "Managed Payments invoices cannot be voided directly",
          status: 400,
        },
        invoiceAmountPaid: 3480,
        invoiceCurrency: "eur",
        refundAmount: 3480,
        refundCurrency: "eur",
        subscriptionCreatedSec: nowSec - 86_400,
        subscriptionId: "sub_managed_payments",
      };
      const harness = makeComplianceHarness(scenario);

      return runWithdrawalScenario(scenario, harness.runtime.control.drain).pipe(
        Effect.tap(({ sentEmails, status }) =>
          Effect.sync(() => {
            expect(status).toBe(200);
            expect(harness.isSubscriptionCanceled()).toBe(true);
            expect(sentEmails).toHaveLength(1);
            expect(sentEmails[0]?.rendered.text).toContain("EUR 34.80");

            const deleteIdx = harness.stripeCalls.indexOf(
              "DELETE /v1/subscriptions/sub_managed_payments",
            );
            const voidIdx = harness.stripeCalls.indexOf("POST /v1/invoices/in_lrh_open/void");
            expect(deleteIdx).toBeGreaterThan(-1);
            expect(voidIdx).toBeGreaterThan(deleteIdx);
          }),
        ),
        Effect.provide(harness.layer),
        StripeRetry.none,
      );
    },
  );

  it.effect(
    "persists billing.contract_withdrawal_requested before calling Stripe so Day-14 Stripe outages keep durable proof, while still rejecting expired windows with 422",
    () => {
      const nowSec = Math.floor(Date.now() / 1000);
      const scenario: StripeScenario = {
        invoiceAmountPaid: 2900,
        invoiceCurrency: "usd",
        refundAmount: 2900,
        refundCurrency: "usd",
        subscriptionCreatedSec: nowSec - 20 * 86_400,
        subscriptionId: "sub_expired_window",
      };
      const harness = makeComplianceHarness(scenario);

      return runWithdrawalScenario(scenario, harness.runtime.control.drain).pipe(
        Effect.tap(({ audits, sentEmails, status }) =>
          Effect.sync(() => {
            expect(status).toBe(422);
            expect(harness.isSubscriptionCanceled()).toBe(false);
            expect(sentEmails).toHaveLength(0);
            expect(
              audits.some((event) => event.action === "billing.contract_withdrawal_requested"),
            ).toBe(true);
          }),
        ),
        Effect.provide(harness.layer),
        StripeRetry.none,
      );
    },
  );

  it.effect(
    "persists durable withdrawal declaration before Stripe GetSubscription so a 502 outage preserves proof of timely dispatch",
    () => {
      const nowSec = Math.floor(Date.now() / 1000);
      const scenario: StripeScenario = {
        failGetSubscription: true,
        invoiceAmountPaid: 2900,
        invoiceCurrency: "usd",
        refundAmount: 2900,
        refundCurrency: "usd",
        subscriptionCreatedSec: nowSec - 13 * 86_400,
        subscriptionId: "sub_day14_outage",
      };
      const harness = makeComplianceHarness(scenario);

      return runWithdrawalScenario(scenario, harness.runtime.control.drain).pipe(
        Effect.tap(({ audits, sentEmails, status }) =>
          Effect.sync(() => {
            expect(status).toBe(502);
            expect(harness.isSubscriptionCanceled()).toBe(false);
            expect(sentEmails).toHaveLength(0);
            expect(
              audits.some((event) => event.action === "billing.contract_withdrawal_requested"),
            ).toBe(true);
          }),
        ),
        Effect.provide(harness.layer),
        StripeRetry.none,
      );
    },
  );

  it.effect("finds a declaration made in time however much happened in the workspace since", () => {
    const daySec = 86_400;
    const nowSec = Math.floor(Date.now() / 1000);
    const requestedAtSec = nowSec - 20 * daySec;
    const isoAt = (seconds: number) => new Date(seconds * 1000).toISOString();
    const scenario: StripeScenario = {
      invoiceAmountPaid: 2900,
      invoiceCurrency: "usd",
      refundAmount: 2900,
      refundCurrency: "usd",
      subscriptionCreatedSec: nowSec - 25 * daySec,
      subscriptionId: "sub_declared_in_time",
    };
    const withdraw = (declared: boolean) => {
      const harness = makeComplianceHarness(scenario);
      const recordEvent = (
        store: OperationalStore["Service"],
        event: {
          readonly action: string;
          readonly atSec: number;
          readonly id: string;
          readonly metadataJson: string;
        },
      ) =>
        store.recordAuditEvent({
          action: event.action,
          actorId: "usr_lrh_owner",
          actorKind: "human",
          actorLabel: "Camille Laurent",
          category: "workspace",
          createdAtIso: isoAt(event.atSec),
          id: event.id,
          ipAddress: "workspace-session",
          metadataJson: event.metadataJson,
          targetId: "ws_lrh_receipt",
          workspaceId: "ws_lrh_receipt",
        });

      return runWithdrawalScenario(scenario, harness.runtime.control.drain, (store) =>
        Effect.gen(function* () {
          if (declared) {
            yield* recordEvent(store, {
              action: "billing.contract_withdrawal_requested",
              atSec: requestedAtSec,
              id: "aud_declared",
              metadataJson: JSON.stringify({
                planTier: "pro",
                referenceId: "wdr_synthetic",
                requestedAtIso: isoAt(requestedAtSec),
                subscriptionId: scenario.subscriptionId,
              }),
            });
          }
          for (let index = 0; index < 60; index += 1) {
            yield* recordEvent(store, {
              action: "post.scheduled",
              atSec: nowSec - daySec + index,
              id: `aud_later_${String(index)}`,
              metadataJson: "{}",
            });
          }
        }),
      ).pipe(Effect.provide(harness.layer), StripeRetry.none);
    };

    return Effect.gen(function* () {
      const inTime = yield* withdraw(true);
      expect(inTime.status).toBe(200);
      expect(inTime.bodyText).toContain(isoAt(requestedAtSec));
      // Without it, day 25 is too late.
      const tooLate = yield* withdraw(false);
      expect(tooLate.status).toBe(422);
    });
  });

  it.effect(
    "serializes withdrawal with concurrent Stripe webhooks via withWorkspaceStripeLock",
    () =>
      Effect.scoped(
        Effect.gen(function* () {
          const withdrawEntered = yield* Deferred.make<void>();
          const releaseWithdraw = yield* Deferred.make<void>();
          const nowSec = Math.floor(Date.now() / 1000);
          const scenario: StripeScenario = {
            invoiceAmountPaid: 2900,
            invoiceCurrency: "usd",
            onGetSubscription: () =>
              Deferred.succeed(withdrawEntered, undefined).pipe(
                Effect.andThen(Deferred.await(releaseWithdraw)),
              ),
            refundAmount: 2900,
            refundCurrency: "usd",
            subscriptionCreatedSec: nowSec - 86_400,
            subscriptionId: "sub_lock_race",
          };
          const harness = makeComplianceHarness(scenario);

          return yield* Effect.gen(function* () {
            const auth = yield* AuthService;
            const peal = yield* PealApi.Client;
            const store = yield* OperationalStore;
            const wsId = WorkspaceId.make("ws_lrh_lock");
            const ownerId = UserId.make("usr_lrh_lock");
            const token = "tok_lrh_lock";
            yield* auth.registerSession({
              role: "owner",
              secondFactor: true,
              token,
              userId: ownerId,
              workspaceId: wsId,
            });
            const systemHeaders = yield* auth.internalSystemHeaders("lrh-lock-test");
            yield* peal.InitializeBilling(
              new InitializeBilling({ billingEnabled: true, workspaceId: wsId }),
              { headers: systemHeaders },
            );
            yield* peal.ChangePlanTier(
              new ChangePlanTier({
                hasPaymentMethod: true,
                stripeCustomerId: "cus_lrh_1",
                stripeSubscriptionId: "sub_lock_race",
                tier: "pro",
                workspaceId: wsId,
              }),
              { headers: systemHeaders },
            );
            yield* store.upsertWorkspaceBilling({
              billingEnabled: true,
              byoXAppConfigured: false,
              stripeCustomerId: "cus_lrh_1",
              stripeSubscriptionId: "sub_lock_race",
              tier: "pro",
              workspaceId: wsId,
            });

            const services = yield* Effect.context<
              | AuthService
              | Mailer
              | OperationalStore
              | typeof PealApi.Client.Identifier
              | PublicHttp
              | ServerConfig
            >();
            const { handler } = yield* Effect.acquireRelease(
              Effect.sync(() =>
                HttpRouter.toWebHandler(
                  BillingRoutes.pipe(Layer.provide(Layer.succeedContext(services))),
                ),
              ),
              (route) => Effect.promise(() => route.dispose()),
            );

            const withdrawFiber = yield* Effect.forkChild(
              Effect.promise(() =>
                handler(
                  new Request(`https://api.peal.example/api/billing/${wsId}/withdraw`, {
                    body: JSON.stringify({
                      consumerEmail: "camille@example.com",
                      consumerName: "Camille Laurent",
                    }),
                    headers: {
                      authorization: `Bearer ${token}`,
                      "content-type": "application/json",
                    },
                    method: "POST",
                  }),
                ),
              ),
            );

            yield* Deferred.await(withdrawEntered);

            const webhookRaw = JSON.stringify({
              created: nowSec,
              data: {
                object: {
                  customer: "cus_lrh_1",
                  id: "sub_lock_race",
                  metadata: { planTier: "pro", workspaceId: wsId },
                  status: "active",
                },
              },
              id: "evt_concurrent_active",
              type: "customer.subscription.updated",
            });
            const sigNow = Math.floor((yield* Clock.currentTimeMillis) / 1000);
            const sig = yield* signStripeWebhookPayload(webhookRaw, {
              secret: WEBHOOK_SECRET,
              timestampSeconds: sigNow,
            });
            const webhookFiber = yield* Effect.forkChild(
              processStripeWebhook({ rawBody: webhookRaw, signatureHeader: sig }),
            );

            // Let the webhook reach the lock wait before releasing withdrawal.
            yield* Effect.yieldNow;
            yield* Effect.yieldNow;
            expect(webhookFiber.pollUnsafe()).toBeUndefined();

            yield* Deferred.succeed(releaseWithdraw, undefined);
            const withdrawRes = yield* Fiber.join(withdrawFiber);
            expect(withdrawRes.status).toBe(200);
            yield* Fiber.join(webhookFiber);

            // Because the webhook ran AFTER withdrawal released the lock and read live canceled status,
            // the workspace remains on Free and was NOT reverted to Pro.
            expect((yield* store.getWorkspaceBilling(wsId))?.tier).toBe("free");
          }).pipe(Effect.provide(harness.layer), StripeRetry.none);
        }),
      ),
  );
});

describe("Art. L215-1-1 cancellation confirmation email & Stripe customer-ID webhook fallback", () => {
  it.effect(
    "emails workspace owner durable cancellation confirmation once when cancel_at_period_end transitions to true (including after CancelSubscription command)",
    () => {
      const nowSec = Math.floor(Date.now() / 1000);
      const periodEndSec = nowSec + 20 * 86_400;
      const harness = makeComplianceHarness({
        cancelAtPeriodEnd: true,
        cancelAtSec: periodEndSec,
        invoiceAmountPaid: 4900,
        invoiceCurrency: "usd",
        priceId: "price_agency",
        refundAmount: 4900,
        refundCurrency: "usd",
        subscriptionCreatedSec: nowSec - 10 * 86_400,
        subscriptionId: "sub_cancel_confirm_1",
      });

      return Effect.gen(function* () {
        const auth = yield* AuthService;
        const peal = yield* PealApi.Client;
        const store = yield* OperationalStore;
        const mailer = yield* Mailer;
        const wsId = WorkspaceId.make("ws_cancel_confirm");
        const ownerId = UserId.make("usr_cancel_owner");
        const token = "tok_cancel_owner";

        yield* auth.registerSession({ secondFactor: true, token, userId: ownerId });
        yield* peal.CreateWorkspace(
          new CreateWorkspace({
            name: "Studio Montmartre",
            ownerId,
            slug: "studio-montmartre",
            timeZone: TimeZone.make("Europe/Paris"),
            workspaceId: wsId,
          }),
          { headers: Headers.fromInput({ authorization: `Bearer ${token}` }) },
        );
        yield* auth.registerSession({
          role: "owner",
          secondFactor: true,
          token,
          userId: ownerId,
          workspaceId: wsId,
        });
        yield* store.upsertMembership({
          email: "owner@montmartre.example",
          mfaEnabled: true,
          name: "Lucie Moreau",
          role: "owner",
          userId: ownerId,
          workspaceId: wsId,
        });
        yield* harness.runtime.control.drain;

        const systemHeaders = yield* auth.internalSystemHeaders("cancel-confirm-test");
        yield* peal.ChangePlanTier(
          new ChangePlanTier({
            cancelAtPeriodEnd: false,
            hasPaymentMethod: true,
            stripeCustomerId: "cus_cancel_1",
            stripeSubscriptionId: "sub_cancel_confirm_1",
            tier: "agency",
            workspaceId: wsId,
          }),
          { headers: systemHeaders },
        );
        yield* store.upsertWorkspaceBilling({
          billingEnabled: true,
          byoXAppConfigured: false,
          stripeCustomerId: "cus_cancel_1",
          stripeSubscriptionId: "sub_cancel_confirm_1",
          tier: "agency",
          workspaceId: wsId,
        });
        yield* harness.runtime.control.drain;

        // Owner initiates cancellation in-app first (sets domain cancelAtPeriodEnd=true immediately).
        yield* peal.CancelSubscription(
          new CancelSubscription({ cancelImmediately: false, workspaceId: wsId }),
          { headers: Headers.fromInput({ authorization: `Bearer ${token}` }) },
        );
        yield* harness.runtime.control.drain;

        const sendWebhook = (payload: Schema.Json) =>
          Effect.gen(function* () {
            const rawBody = JSON.stringify(payload);
            const now = Math.floor((yield* Clock.currentTimeMillis) / 1000);
            const sig = yield* signStripeWebhookPayload(rawBody, {
              secret: WEBHOOK_SECRET,
              timestampSeconds: now,
            });

            return yield* processStripeWebhook({ rawBody, signatureHeader: sig });
          });

        // Stripe webhook confirms cancel_at_period_end transition (previous_attributes: false -> true).
        const firstOutcome = yield* sendWebhook({
          created: nowSec + 5,
          data: {
            object: {
              cancel_at: periodEndSec,
              cancel_at_period_end: true,
              customer: "cus_cancel_1",
              id: "sub_cancel_confirm_1",
              items: {
                data: [
                  {
                    current_period_end: periodEndSec,
                    id: "si_cancel_1",
                    price: { id: "price_agency" },
                  },
                ],
              },
              metadata: { planTier: "agency", workspaceId: wsId },
              status: "active",
            },
            previous_attributes: {
              cancel_at_period_end: false,
            },
          },
          id: "evt_cancel_confirm_1",
          type: "customer.subscription.updated",
        });
        expect(firstOutcome.handled).toBe(true);

        const afterFirst = yield* mailer.getSentEmails;
        expect(afterFirst).toHaveLength(1);
        expect(afterFirst[0]?.to).toBe("owner@montmartre.example");
        expect(afterFirst[0]?.email.kind).toBe("subscriptionCancellationConfirmed");
        expect(afterFirst[0]?.rendered.text).toContain("Studio Montmartre");
        expect(afterFirst[0]?.rendered.text).toContain("Agency");
        expect(afterFirst[0]?.rendered.text).toContain("sub_cancel_confirm_1");
        expect(afterFirst[0]?.email).toMatchObject({
          effectiveEndAtIso: new Date(periodEndSec * 1000).toISOString(),
        });
        expect(afterFirst[0]?.rendered.text).toContain("Free plan");

        // A later subscription.updated while ALREADY cancel_at_period_end=true does NOT resend.
        const secondOutcome = yield* sendWebhook({
          created: nowSec + 10,
          data: {
            object: {
              cancel_at: periodEndSec,
              cancel_at_period_end: true,
              customer: "cus_cancel_1",
              id: "sub_cancel_confirm_1",
              items: {
                data: [
                  {
                    current_period_end: periodEndSec,
                    id: "si_cancel_1",
                    price: { id: "price_agency" },
                  },
                ],
              },
              metadata: { planTier: "agency", workspaceId: wsId },
              status: "active",
            },
          },
          id: "evt_cancel_confirm_2",
          type: "customer.subscription.updated",
        });
        expect(secondOutcome.handled).toBe(true);
        const afterSecond = yield* mailer.getSentEmails;
        expect(afterSecond).toHaveLength(1);
      }).pipe(Effect.provide(harness.layer), StripeRetry.none);
    },
  );

  it.effect(
    "resolves workspaceId by Stripe customer ID on metadata-less charge.refunded and charge.dispute.created webhooks",
    () => {
      const nowSec = Math.floor(Date.now() / 1000);
      const harness = makeComplianceHarness({
        chargeLookup: {
          ch_link_dispute_1: { customer: "cus_link_lookup_1", id: "ch_link_dispute_1" },
        },
        invoiceAmountPaid: 2900,
        invoiceCurrency: "usd",
        refundAmount: 2900,
        refundCurrency: "usd",
        subscriptionCreatedSec: nowSec - 86_400,
        subscriptionId: "sub_link_lookup_1",
      });

      return Effect.gen(function* () {
        const store = yield* OperationalStore;
        const wsId = WorkspaceId.make("ws_link_refund_lookup");
        yield* store.upsertWorkspaceBilling({
          billingEnabled: true,
          byoXAppConfigured: false,
          stripeCustomerId: "cus_link_lookup_1",
          stripeSubscriptionId: "sub_link_lookup_1",
          tier: "pro",
          workspaceId: wsId,
        });

        const foundByCustomer = yield* store.findWorkspaceBillingByCustomerId("cus_link_lookup_1");
        expect(foundByCustomer?.workspaceId).toBe(wsId);
        const unknownCustomer = yield* store.findWorkspaceBillingByCustomerId("cus_unknown");
        expect(unknownCustomer).toBeNull();

        const sendWebhook = (payload: Schema.Json) =>
          Effect.gen(function* () {
            const rawBody = JSON.stringify(payload);
            const now = Math.floor((yield* Clock.currentTimeMillis) / 1000);
            const sig = yield* signStripeWebhookPayload(rawBody, {
              secret: WEBHOOK_SECRET,
              timestampSeconds: now,
            });

            return yield* processStripeWebhook({ rawBody, signatureHeader: sig });
          });

        // 1. Link-issued charge.refunded with NO metadata.workspaceId, only customer
        const refundOutcome = yield* sendWebhook({
          created: nowSec,
          data: {
            object: {
              amount: 3480,
              amount_refunded: 3480,
              currency: "eur",
              customer: "cus_link_lookup_1",
              id: "ch_link_refund_1",
              metadata: {},
            },
          },
          id: "evt_link_refund_1",
          type: "charge.refunded",
        });
        expect(refundOutcome.handled).toBe(true);
        expect(refundOutcome.workspaceId).toBe(wsId);

        // 2. charge.dispute.created with NO metadata.workspaceId and NO top-level customer (charge lookup -> customer -> billing row)
        const disputeOutcome = yield* sendWebhook({
          created: nowSec + 1,
          data: {
            object: {
              amount: 3480,
              charge: "ch_link_dispute_1",
              currency: "eur",
              id: "dp_link_dispute_1",
              metadata: {},
              reason: "fraudulent",
            },
          },
          id: "evt_link_dispute_1",
          type: "charge.dispute.created",
        });
        expect(disputeOutcome.handled).toBe(true);
        expect(disputeOutcome.workspaceId).toBe(wsId);

        const audits = yield* store.listAuditEvents(wsId, 20);
        expect(audits.some((event) => event.action === "billing.stripe.charge.refunded")).toBe(
          true,
        );
        expect(
          audits.some((event) => event.action === "billing.stripe.charge.dispute.created"),
        ).toBe(true);
        const devLogs = yield* store.listDeveloperLogs(wsId, 20);
        expect(devLogs.some((log) => log.requestSummary.includes("charge.refunded"))).toBe(true);
        expect(devLogs.some((log) => log.requestSummary.includes("charge.dispute.created"))).toBe(
          true,
        );
      }).pipe(Effect.provide(harness.layer), StripeRetry.none);
    },
  );
});
