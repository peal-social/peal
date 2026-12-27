import * as StripeRetry from "@distilled.cloud/stripe/Retry";
import { describe, expect, it } from "@effect/vitest";
import { ChangePlanTier, CreateWorkspace, PealApi, StripeId } from "@peal/domain";
import { UserId, WorkspaceId } from "@peal/shared/Ids";
import { TimeZone } from "@peal/shared/TimeZone";
import * as Clock from "effect/Clock";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Headers from "effect/http/Headers";
import * as HttpRouter from "effect/http/HttpRouter";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import * as Ref from "effect/Ref";
import * as Schema from "effect/Schema";
import * as TestClock from "effect/testing/TestClock";
import { AuthService, AuthServiceMemory, SessionLive } from "../src/auth/AuthService.ts";
import { makePaymentProviderMemory } from "../src/billing/StripePaymentProvider.ts";
import { processStripeWebhook, signStripeWebhookPayload } from "../src/billing/StripeWebhook.ts";
import type { ServerConfig } from "../src/config/ServerConfig.ts";
import { ServerConfigTest } from "../src/config/ServerConfig.ts";
import { OperationalStore, OperationalStoreMemory } from "../src/db/OperationalStore.ts";
import { BillingRoutes } from "../src/http/BillingRoutes.ts";
import {
  MailDeliveryError,
  Mailer,
  MailerMemory,
  ReconnectAlertsLive,
} from "../src/mail/Mailer.ts";
import type { PublicHttp } from "../src/outbound/PublicHttp.ts";
import { PublicHttpFake } from "../src/outbound/PublicHttp.ts";
import {
  makeAdExecutorMemory,
  makePealRuntimeInMemory,
  makePublishDispatcherMemory,
} from "../src/runtime/PealRuntime.ts";
import { ErasureNotifierLive, PostHogServiceMemory } from "../src/telemetry/PostHogService.ts";
import {
  contractConfirmationEmailRetryJobId,
  withdrawalEmailRetryJobId,
} from "../src/workers/JobIds.ts";
import { runWithdrawalEmailRetryOnce } from "../src/workers/WithdrawalEmailWorker.ts";

const SECRET = "whsec_contract_confirmation_test";

const makeSwitchableMailerLayer = (failCountRef: Ref.Ref<number>) =>
  Layer.effect(
    Mailer,
    Effect.gen(function* () {
      const inner = yield* Mailer;

      return {
        getSentEmails: inner.getSentEmails,
        send: (input) =>
          Effect.gen(function* () {
            const remaining = yield* Ref.get(failCountRef);
            if (remaining > 0) {
              yield* Ref.update(failCountRef, (count) => count - 1);

              return yield* new MailDeliveryError({
                reason: "Simulated transient Resend 503 outage",
              });
            }

            return yield* inner.send(input);
          }),
      };
    }),
  ).pipe(Layer.provide(MailerMemory));

const makeStripeWebhookHarness = (options?: {
  readonly billingEnabled?: boolean;
  readonly mailerLayer?: Layer.Layer<Mailer>;
}) => {
  const runtime = makePealRuntimeInMemory({ manual: true });
  const infra = Layer.mergeAll(
    ServerConfigTest({
      apiUrl: "https://api.peal.example",
      appUrl: "https://app.peal.example",
      billingEnabled: options?.billingEnabled ?? true,
      stripeWebhookSecret: Option.some(Redacted.make(SECRET)),
    }),
    AuthServiceMemory,
    OperationalStoreMemory,
    options?.mailerLayer ?? MailerMemory,
    PostHogServiceMemory,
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
    layer: Layer.mergeAll(infra, externals, runtime.layer.pipe(Layer.provide(externals))),
    runtime,
  };
};

describe("Art. L221-13 contract confirmation email & durable withdrawal email retry", () => {
  it.effect(
    "sends Art. L221-13 contract confirmation once on checkout.session.completed and is idempotent on duplicate delivery",
    () => {
      const { layer, runtime } = makeStripeWebhookHarness();
      const workspaceId = WorkspaceId.make("ws_contract_confirm");
      const ownerId = UserId.make("usr_contract_owner");
      const ownerHeaders = { authorization: "Bearer contract_owner_tok" };

      return Effect.gen(function* () {
        const auth = yield* AuthService;
        const peal = yield* PealApi.Client;
        const mailer = yield* Mailer;

        yield* auth.registerSession({
          secondFactor: true,
          token: "contract_owner_tok",
          userId: ownerId,
        });
        yield* peal.CreateWorkspace(
          new CreateWorkspace({
            name: "Northstar Studio",
            ownerId,
            slug: "northstar-studio",
            timeZone: TimeZone.make("UTC"),
            workspaceId,
          }),
          { headers: Headers.fromInput(ownerHeaders) },
        );
        yield* runtime.control.drain;

        const eventCreated = 1_798_200_000;
        const rawBody = JSON.stringify({
          created: eventCreated,
          data: {
            object: {
              customer: "cus_contract_1",
              customer_details: {
                email: "buyer@northstar.example",
                tax_ids: [],
              },
              id: "cs_contract_1",
              metadata: { planTier: "pro", workspaceId },
              payment_status: "paid",
              status: "complete",
              subscription: "sub_contract_1",
            },
          },
          id: "evt_contract_confirm_1",
          type: "checkout.session.completed",
        });
        const nowSec = Math.floor((yield* Clock.currentTimeMillis) / 1000);
        const signatureHeader = yield* signStripeWebhookPayload(rawBody, {
          secret: SECRET,
          timestampSeconds: nowSec,
        });

        const first = yield* processStripeWebhook({ rawBody, signatureHeader });
        expect(first.handled).toBe(true);
        yield* runtime.control.drain;

        const sentAfterFirst = yield* mailer.getSentEmails;
        expect(sentAfterFirst).toHaveLength(1);
        const mail = sentAfterFirst[0];
        expect(mail?.to).toBe("buyer@northstar.example");
        expect(mail?.idempotencyKey).toBe("contract-confirmed:sub_contract_1");
        expect(mail?.email.kind).toBe("subscriptionContractConfirmed");
        expect(mail?.rendered.text).toContain("Northstar Studio");
        expect(mail?.rendered.text).toContain("$29.00 USD/month");
        expect(mail?.rendered.text).toContain("sub_contract_1");
        expect(mail?.rendered.text).toContain("Article L221-13");
        expect(mail?.rendered.text).toContain("Model withdrawal form");
        expect(mail?.rendered.text).toContain("SAS Médiation Solution");

        // Duplicate webhook delivery must be deduplicated and send zero extra emails.
        const duplicate = yield* processStripeWebhook({ rawBody, signatureHeader });
        expect(duplicate.deduplicated).toBe(true);
        const sentAfterDuplicate = yield* mailer.getSentEmails;
        expect(sentAfterDuplicate).toHaveLength(1);
      }).pipe(Effect.provide(layer));
    },
  );

  it.effect(
    "falls back to workspace owner email when checkout customer email is absent, and never fails the webhook when Mailer fails",
    () =>
      Effect.gen(function* () {
        const failCountRef = yield* Ref.make(1);
        const { layer, runtime } = makeStripeWebhookHarness({
          mailerLayer: makeSwitchableMailerLayer(failCountRef),
        });
        const workspaceId = WorkspaceId.make("ws_contract_fallback");
        const ownerId = UserId.make("usr_fallback_owner");
        const ownerHeaders = { authorization: "Bearer fallback_owner_tok" };

        yield* Effect.gen(function* () {
          const auth = yield* AuthService;
          const peal = yield* PealApi.Client;
          const store = yield* OperationalStore;
          const mailer = yield* Mailer;

          yield* auth.registerSession({
            secondFactor: true,
            token: "fallback_owner_tok",
            userId: ownerId,
          });
          yield* peal.CreateWorkspace(
            new CreateWorkspace({
              name: "Harbor Agency",
              ownerId,
              slug: "harbor-agency",
              timeZone: TimeZone.make("UTC"),
              workspaceId,
            }),
            { headers: Headers.fromInput(ownerHeaders) },
          );
          yield* store.upsertMembership({
            email: "owner@harbor.example",
            mfaEnabled: true,
            name: "Owner",
            role: "owner",
            userId: ownerId,
            workspaceId,
          });
          yield* runtime.control.drain;

          const nowSec = Math.floor((yield* Clock.currentTimeMillis) / 1000);

          // First checkout: Mailer fails -> webhook MUST still succeed and persist billing!
          const failingBody = JSON.stringify({
            created: 1_798_200_100,
            data: {
              object: {
                customer: "cus_fallback_1",
                id: "cs_fallback_1",
                metadata: { planTier: "scale", workspaceId },
                payment_status: "paid",
                status: "complete",
                subscription: "sub_fallback_1",
              },
            },
            id: "evt_fallback_1",
            type: "checkout.session.completed",
          });
          const failingSig = yield* signStripeWebhookPayload(failingBody, {
            secret: SECRET,
            timestampSeconds: nowSec,
          });
          const firstOutcome = yield* processStripeWebhook({
            rawBody: failingBody,
            signatureHeader: failingSig,
          });
          expect(firstOutcome.handled).toBe(true);
          const billingAfterFail = yield* store.getWorkspaceBilling(workspaceId);
          expect(billingAfterFail?.tier).toBe("scale");
          const sentAfterFail = yield* mailer.getSentEmails;
          expect(sentAfterFail).toHaveLength(0);

          // Unpaid checkout does not send a confirmation email.
          const unpaidBody = JSON.stringify({
            created: 1_798_200_200,
            data: {
              object: {
                customer: "cus_fallback_1",
                customer_email: "buyer@harbor.example",
                id: "cs_fallback_unpaid",
                metadata: { planTier: "pro", workspaceId },
                payment_status: "unpaid",
                status: "complete",
                subscription: "sub_fallback_unpaid",
              },
            },
            id: "evt_fallback_unpaid",
            type: "checkout.session.completed",
          });
          const unpaidSig = yield* signStripeWebhookPayload(unpaidBody, {
            secret: SECRET,
            timestampSeconds: nowSec,
          });
          yield* processStripeWebhook({ rawBody: unpaidBody, signatureHeader: unpaidSig });
          yield* runtime.control.drain;
          const sentAfterUnpaid = yield* mailer.getSentEmails;
          expect(sentAfterUnpaid).toHaveLength(0);

          // Next paid checkout with no checkout email -> falls back to owner email and delivers Scale details.
          const okBody = JSON.stringify({
            created: 1_798_200_300,
            data: {
              object: {
                customer: "cus_fallback_1",
                id: "cs_fallback_2",
                metadata: { planTier: "scale", workspaceId },
                payment_status: "paid",
                status: "complete",
                subscription: "sub_fallback_2",
              },
            },
            id: "evt_fallback_2",
            type: "checkout.session.completed",
          });
          const okSig = yield* signStripeWebhookPayload(okBody, {
            secret: SECRET,
            timestampSeconds: nowSec,
          });
          const secondOutcome = yield* processStripeWebhook({
            rawBody: okBody,
            signatureHeader: okSig,
          });
          expect(secondOutcome.handled).toBe(true);

          const sent = yield* mailer.getSentEmails;
          expect(sent).toHaveLength(1);
          expect(sent[0]?.to).toBe("owner@harbor.example");
          expect(sent[0]?.idempotencyKey).toBe("contract-confirmed:sub_fallback_2");
          expect(sent[0]?.rendered.text).toContain("$99.00 USD/month");
          expect(sent[0]?.rendered.text).toContain("above 100");
        }).pipe(Effect.provide(layer));
      }),
  );

  it.effect(
    "enqueues a durable withdrawalEmailRetry job when withdrawal acknowledgment fails and delivers it once Mailer recovers",
    () =>
      Effect.gen(function* () {
        // Fail 3 immediate attempts inside BillingRoutes + 1 first worker retry -> succeed on 2nd worker retry.
        const failCountRef = yield* Ref.make(4);
        const workspaceId = WorkspaceId.make("ws_withdraw_retry");
        const ownerId = UserId.make("usr_withdraw_retry_owner");
        const ownerHeaders = { authorization: "Bearer withdraw_retry_tok" };

        const infra = Layer.mergeAll(
          ServerConfigTest({
            apiUrl: "https://api.peal.example",
            appUrl: "https://app.peal.example",
            billingEnabled: true,
            stripeApiKey: Option.some(Redacted.make("sk_test_synthetic_withdraw_retry")),
          }),
          AuthServiceMemory,
          OperationalStoreMemory,
          makeSwitchableMailerLayer(failCountRef),
          PublicHttpFake((request) =>
            Effect.gen(function* () {
              const nowSec = Math.floor((yield* Clock.currentTimeMillis) / 1000);
              if (request.url.includes("/v1/subscriptions/sub_retry_1")) {
                return {
                  body: JSON.stringify({
                    created: nowSec - 86_400,
                    customer: "cus_retry_1",
                    id: "sub_retry_1",
                    object: "subscription",
                    status: "active",
                  }),
                  status: 200,
                };
              }
              if (request.url.includes("/v1/invoices")) {
                return {
                  body: JSON.stringify({
                    data: [
                      {
                        amount_paid: 2900,
                        created: nowSec - 86_400,
                        id: "in_retry_1",
                        object: "invoice",
                        status: "paid",
                      },
                    ],
                    has_more: false,
                    object: "list",
                    url: "/v1/invoices",
                  }),
                  status: 200,
                };
              }
              if (request.url.includes("/v1/invoice_payments")) {
                return {
                  body: JSON.stringify({
                    data: [
                      {
                        amount_paid: 2900,
                        amount_requested: 2900,
                        created: nowSec - 86_400,
                        currency: "usd",
                        id: "inpay_retry_1",
                        invoice: "in_retry_1",
                        is_default: true,
                        livemode: false,
                        object: "invoice_payment",
                        payment: {
                          payment_intent: "pi_retry_1",
                          type: "payment_intent",
                        },
                        status: "paid",
                        status_transitions: { canceled_at: null, paid_at: nowSec - 86_400 },
                      },
                    ],
                    has_more: false,
                    object: "list",
                    url: "/v1/invoice_payments",
                  }),
                  status: 200,
                };
              }
              if (request.url.includes("/v1/refunds")) {
                return {
                  body: JSON.stringify({
                    amount: 2900,
                    currency: "usd",
                    id: "re_retry_1",
                    object: "refund",
                    status: "succeeded",
                  }),
                  status: 200,
                };
              }

              return {
                body: JSON.stringify({ data: [], has_more: false, object: "list" }),
                status: 200,
              };
            }),
          ),
        );

        yield* Effect.gen(function* () {
          const auth = yield* AuthService;
          const store = yield* OperationalStore;
          const mailer = yield* Mailer;

          yield* auth.registerSession({
            role: "owner",
            secondFactor: true,
            token: "withdraw_retry_tok",
            userId: ownerId,
            workspaceId,
          });
          yield* store.upsertWorkspaceBilling({
            billingEnabled: true,
            byoXAppConfigured: false,
            stripeCustomerId: "cus_retry_1",
            stripeSubscriptionId: "sub_retry_1",
            tier: "pro",
            workspaceId,
          });

          const services = yield* Effect.context<
            AuthService | OperationalStore | PublicHttp | ServerConfig | Mailer
          >();
          const { dispose, handler } = HttpRouter.toWebHandler(
            BillingRoutes.pipe(Layer.provide(Layer.succeedContext(services))),
          );

          try {
            const response = yield* Effect.promise(async () => {
              const withdrawalResponse = await handler(
                new Request(`https://api.peal.example/api/billing/${workspaceId}/withdraw`, {
                  body: JSON.stringify({
                    consumerEmail: "claire@example.com",
                    consumerName: "Claire Martin",
                  }),
                  headers: { ...ownerHeaders, "content-type": "application/json" },
                  method: "POST",
                }),
              );

              return { body: await withdrawalResponse.json(), status: withdrawalResponse.status };
            });

            expect(response.status).toBe(200);
            const decoded = Schema.decodeUnknownSync(
              Schema.Struct({
                emailDelivered: Schema.Boolean,
                referenceId: Schema.String,
              }),
            )(response.body);
            expect(decoded.emailDelivered).toBe(false);
            const sentInitially = yield* mailer.getSentEmails;
            expect(sentInitially).toHaveLength(0);

            // Verify durable retry job was enqueued in peal_scheduled_jobs.
            const jobId = withdrawalEmailRetryJobId(workspaceId, decoded.referenceId);
            const queuedJob = yield* store.getJob(jobId);
            expect(queuedJob).not.toBeNull();
            expect(queuedJob?.kind).toBe("withdrawalEmailRetry");
            expect(queuedJob?.status).toBe("pending");

            // Verify audit event marks retryScheduled=true and preserves #1289's refundedAmount + subscriptionId.
            const auditsBeforeRetry = yield* store.listAuditEvents(workspaceId, 20);
            const failedAudit = auditsBeforeRetry.find(
              (ev) => ev.action === "billing.contract_withdrawal_email_failed",
            );
            expect(failedAudit?.metadataJson).toContain('"retryScheduled":"true"');
            expect(failedAudit?.metadataJson).toContain('"refundedAmount":"$29.00 USD"');
            expect(failedAudit?.metadataJson).toContain('"subscriptionId":"sub_retry_1"');

            // Advance clock to job's due time -> first worker retry still fails (Resend outage continues), reschedules.
            yield* TestClock.setTime((queuedJob?.runAtMs ?? 0) + 1_000);
            const firstRun = yield* runWithdrawalEmailRetryOnce();
            expect(firstRun).toEqual({ delivered: 0, failed: 0, retried: 1 });
            const sentAfterFirstRetry = yield* mailer.getSentEmails;
            expect(sentAfterFirstRetry).toHaveLength(0);
            const jobAfterFirstRetry = yield* store.getJob(jobId);
            expect(jobAfterFirstRetry?.status).toBe("pending");

            // Advance clock past backoff -> Resend recovered -> email delivered & job completed!
            yield* TestClock.adjust(Duration.minutes(5));
            const secondRun = yield* runWithdrawalEmailRetryOnce();
            expect(secondRun).toEqual({ delivered: 1, failed: 0, retried: 0 });
            const jobAfterSecondRetry = yield* store.getJob(jobId);
            expect(jobAfterSecondRetry?.status).toBe("completed");

            const sent = yield* mailer.getSentEmails;
            expect(sent).toHaveLength(1);
            expect(sent[0]?.to).toBe("claire@example.com");
            expect(sent[0]?.email.kind).toBe("contractWithdrawalAcknowledged");
            expect(sent[0]?.idempotencyKey).toBe(`withdraw-ack:${workspaceId}:sub_retry_1`);
            expect(sent[0]?.rendered.text).toContain(decoded.referenceId);
            expect(sent[0]?.rendered.text).toContain("$29.00 USD");

            const auditsAfterRetry = yield* store.listAuditEvents(workspaceId, 20);
            expect(
              auditsAfterRetry.some(
                (ev) => ev.action === "billing.contract_withdrawal_email_delivered",
              ),
            ).toBe(true);
          } finally {
            yield* Effect.promise(() => dispose());
          }
        }).pipe(Effect.provide(infra), StripeRetry.none);
      }),
  );

  it.effect(
    "permanently fails malformed withdrawalEmailRetry payloads and jobs that exhaust maxAttempts",
    () =>
      Effect.gen(function* () {
        const failCountRef = yield* Ref.make(10);
        const workspaceId = WorkspaceId.make("ws_withdraw_terminal");
        const layer = Layer.mergeAll(
          OperationalStoreMemory,
          makeSwitchableMailerLayer(failCountRef),
        );

        yield* Effect.gen(function* () {
          const store = yield* OperationalStore;
          const nowMs = yield* Clock.currentTimeMillis;

          // 1. Malformed payload fails permanently without crashing the worker.
          const malformedJobId = withdrawalEmailRetryJobId(workspaceId, "wdr_malformed");
          yield* store.enqueueJob({
            fingerprint: "withdraw-ack:malformed",
            id: malformedJobId,
            kind: "withdrawalEmailRetry",
            maxAttempts: 3,
            payloadJson: "{invalid-json",
            runAtMs: nowMs,
            targetRef: "wdr_malformed",
            workspaceId,
          });

          const malformedSummary = yield* runWithdrawalEmailRetryOnce();
          expect(malformedSummary).toEqual({ delivered: 0, failed: 1, retried: 0 });
          const malformedJob = yield* store.getJob(malformedJobId);
          expect(malformedJob?.status).toBe("failed");

          // 2. Valid payload that fails on its final attempt transitions to terminal "failed" (not retried).
          const exhaustedJobId = withdrawalEmailRetryJobId(workspaceId, "wdr_exhausted");
          yield* store.enqueueJob({
            fingerprint: "withdraw-ack:exhausted",
            id: exhaustedJobId,
            kind: "withdrawalEmailRetry",
            maxAttempts: 1,
            payloadJson: JSON.stringify({
              consumerEmail: "claire@example.com",
              consumerName: "Claire Martin",
              idempotencyKey: "withdraw-ack:exhausted",
              planTier: "pro",
              referenceId: "wdr_exhausted",
              refundedUsd: "$29.00 USD",
              settingsUrl: "https://app.peal.example/ws_withdraw_terminal/settings/billing",
              subscriptionId: "sub_exhausted",
              userId: "usr_exhausted",
              withdrawnAtIso: "2026-12-25T10:00:00.000Z",
              workspaceName: workspaceId,
            }),
            runAtMs: nowMs,
            targetRef: "wdr_exhausted",
            workspaceId,
          });

          const exhaustedSummary = yield* runWithdrawalEmailRetryOnce();
          expect(exhaustedSummary).toEqual({ delivered: 0, failed: 1, retried: 0 });
          const exhaustedJob = yield* store.getJob(exhaustedJobId);
          expect(exhaustedJob?.status).toBe("failed");

          const exhaustedAudits = yield* store.listAuditEvents(workspaceId, 20);
          expect(
            exhaustedAudits.some(
              (ev) =>
                ev.action === "billing.contract_withdrawal_email_failed" &&
                ev.metadataJson.includes('"terminal":true'),
            ),
          ).toBe(true);

          // 3. Withdrawal receipt missing refundedAmount/refundedUsd fails as malformed instead of fabricating $0.00.
          const missingAmountJobId = withdrawalEmailRetryJobId(workspaceId, "wdr_missing_amt");
          yield* store.enqueueJob({
            fingerprint: "withdraw-ack:missing-amt",
            id: missingAmountJobId,
            kind: "withdrawalEmailRetry",
            maxAttempts: 3,
            payloadJson: JSON.stringify({
              consumerEmail: "claire@example.com",
              consumerName: "Claire Martin",
              idempotencyKey: "withdraw-ack:missing-amt",
              planTier: "pro",
              referenceId: "wdr_missing_amt",
              settingsUrl: "https://app.peal.example/ws_withdraw_terminal/settings/billing",
              subscriptionId: "sub_missing_amt",
              userId: "usr_missing_amt",
              withdrawnAtIso: "2026-12-25T10:00:00.000Z",
              workspaceName: workspaceId,
            }),
            runAtMs: nowMs,
            targetRef: "wdr_missing_amt",
            workspaceId,
          });
          const missingAmtSummary = yield* runWithdrawalEmailRetryOnce();
          expect(missingAmtSummary).toEqual({ delivered: 0, failed: 1, retried: 0 });
          const missingAmtJob = yield* store.getJob(missingAmountJobId);
          expect(missingAmtJob?.status).toBe("failed");
        }).pipe(Effect.provide(layer));
      }),
  );

  it.effect(
    "enqueues a durable withdrawalEmailRetry job when Art. L221-13 contract confirmation fails and redelivers it when Mailer recovers",
    () =>
      Effect.gen(function* () {
        // Fail initial webhook send + 1st worker retry -> succeed on 2nd worker retry.
        const failCountRef = yield* Ref.make(2);
        const { layer, runtime } = makeStripeWebhookHarness({
          mailerLayer: makeSwitchableMailerLayer(failCountRef),
        });
        const workspaceId = WorkspaceId.make("ws_contract_retry");
        const ownerId = UserId.make("usr_contract_retry_owner");
        const ownerHeaders = { authorization: "Bearer contract_retry_owner_tok" };

        yield* Effect.gen(function* () {
          const auth = yield* AuthService;
          const peal = yield* PealApi.Client;
          const store = yield* OperationalStore;
          const mailer = yield* Mailer;

          yield* auth.registerSession({
            secondFactor: true,
            token: "contract_retry_owner_tok",
            userId: ownerId,
          });
          yield* peal.CreateWorkspace(
            new CreateWorkspace({
              name: "Solstice Media",
              ownerId,
              slug: "solstice-media",
              timeZone: TimeZone.make("UTC"),
              workspaceId,
            }),
            { headers: Headers.fromInput(ownerHeaders) },
          );
          yield* runtime.control.drain;

          const nowSec = Math.floor((yield* Clock.currentTimeMillis) / 1000);
          const rawBody = JSON.stringify({
            created: 1_798_200_500,
            data: {
              object: {
                customer: "cus_contract_retry_1",
                customer_details: {
                  email: "buyer@solstice.example",
                  tax_ids: [],
                },
                id: "cs_contract_retry_1",
                metadata: { planTier: "pro", workspaceId },
                payment_status: "paid",
                status: "complete",
                subscription: "sub_contract_retry_1",
              },
            },
            id: "evt_contract_retry_1",
            type: "checkout.session.completed",
          });
          const signatureHeader = yield* signStripeWebhookPayload(rawBody, {
            secret: SECRET,
            timestampSeconds: nowSec,
          });
          const outcome = yield* processStripeWebhook({ rawBody, signatureHeader });
          expect(outcome.handled).toBe(true);

          const sentInitial = yield* mailer.getSentEmails;
          expect(sentInitial).toHaveLength(0);

          const jobId = contractConfirmationEmailRetryJobId(workspaceId, "sub_contract_retry_1");
          const queuedJob = yield* store.getJob(jobId);
          expect(queuedJob).not.toBeNull();
          expect(queuedJob?.kind).toBe("withdrawalEmailRetry");
          expect(queuedJob?.status).toBe("pending");

          // 1st worker attempt still fails during Resend outage and reschedules.
          yield* TestClock.setTime((queuedJob?.runAtMs ?? 0) + 1_000);
          const firstRetry = yield* runWithdrawalEmailRetryOnce();
          expect(firstRetry).toEqual({ delivered: 0, failed: 0, retried: 1 });
          const jobAfterFirst = yield* store.getJob(jobId);
          expect(jobAfterFirst?.status).toBe("pending");

          // 2nd worker attempt delivers the Art. L221-13 contract confirmation with original idempotency key.
          yield* TestClock.adjust(Duration.minutes(5));
          const secondRetry = yield* runWithdrawalEmailRetryOnce();
          expect(secondRetry).toEqual({ delivered: 1, failed: 0, retried: 0 });
          const jobAfterSecond = yield* store.getJob(jobId);
          expect(jobAfterSecond?.status).toBe("completed");

          const sent = yield* mailer.getSentEmails;
          expect(sent).toHaveLength(1);
          expect(sent[0]?.to).toBe("buyer@solstice.example");
          expect(sent[0]?.email.kind).toBe("subscriptionContractConfirmed");
          expect(sent[0]?.idempotencyKey).toBe("contract-confirmed:sub_contract_retry_1");
          expect(sent[0]?.rendered.text).toContain("Solstice Media");
          expect(sent[0]?.rendered.text).toContain("Article L221-13");

          const audits = yield* store.listAuditEvents(workspaceId, 20);
          expect(
            audits.some((ev) => ev.action === "billing.contract_confirmation_email_delivered"),
          ).toBe(true);
        }).pipe(Effect.provide(layer));
      }),
  );

  it.effect(
    "delivers Art. L221-13 contract confirmation even when checkout.session.completed arrives out-of-order after a newer subscription event",
    () => {
      const { layer, runtime } = makeStripeWebhookHarness();
      const workspaceId = WorkspaceId.make("ws_contract_ooo");
      const ownerId = UserId.make("usr_contract_ooo_owner");
      const ownerHeaders = { authorization: "Bearer contract_ooo_tok" };

      return Effect.gen(function* () {
        const auth = yield* AuthService;
        const peal = yield* PealApi.Client;
        const store = yield* OperationalStore;
        const mailer = yield* Mailer;

        yield* auth.registerSession({
          secondFactor: true,
          token: "contract_ooo_tok",
          userId: ownerId,
        });
        yield* peal.CreateWorkspace(
          new CreateWorkspace({
            name: "Out Of Order Studio",
            ownerId,
            slug: "ooo-studio",
            timeZone: TimeZone.make("UTC"),
            workspaceId,
          }),
          { headers: Headers.fromInput(ownerHeaders) },
        );
        yield* runtime.control.drain;

        // Newer event watermark already persisted (e.g. customer.subscription.updated arrived first).
        yield* store.upsertWorkspaceBilling({
          billingEnabled: true,
          byoXAppConfigured: false,
          lastStripeEventCreated: 1_798_201_000,
          stripeCustomerId: "cus_ooo_1",
          stripeSubscriptionId: "sub_ooo_1",
          tier: "pro",
          workspaceId,
        });

        const rawBody = JSON.stringify({
          created: 1_798_200_900,
          data: {
            object: {
              customer: "cus_ooo_1",
              customer_details: {
                email: "buyer@ooo.example",
                tax_ids: [],
              },
              id: "cs_ooo_1",
              metadata: { planTier: "pro", workspaceId },
              payment_status: "paid",
              status: "complete",
              subscription: "sub_ooo_1",
            },
          },
          id: "evt_ooo_checkout_1",
          type: "checkout.session.completed",
        });
        const nowSec = Math.floor((yield* Clock.currentTimeMillis) / 1000);
        const signatureHeader = yield* signStripeWebhookPayload(rawBody, {
          secret: SECRET,
          timestampSeconds: nowSec,
        });

        const outcome = yield* processStripeWebhook({ rawBody, signatureHeader });
        expect(outcome.handled).toBe(false);

        const sent = yield* mailer.getSentEmails;
        expect(sent).toHaveLength(1);
        expect(sent[0]?.to).toBe("buyer@ooo.example");
        expect(sent[0]?.email.kind).toBe("subscriptionContractConfirmed");
        expect(sent[0]?.idempotencyKey).toBe("contract-confirmed:sub_ooo_1");
      }).pipe(Effect.provide(layer));
    },
  );

  it.effect(
    "sends Art. L221-13 confirmation once on delayed invoice.paid grant and deduplicates a subsequent checkout.session.completed without queuing a retry",
    () =>
      Effect.gen(function* () {
        const workspaceId = WorkspaceId.make("ws_contract_delayed");
        const ownerId = UserId.make("usr_contract_delayed_owner");
        const ownerHeaders = { authorization: "Bearer contract_delayed_tok" };
        const runtime = makePealRuntimeInMemory({ manual: true });
        const seenKeys = new Map<string, string>();
        const strictMailerLayer = Layer.effect(
          Mailer,
          Effect.gen(function* () {
            const inner = yield* Mailer;

            return {
              getSentEmails: inner.getSentEmails,
              send: (input) =>
                Effect.gen(function* () {
                  const key = input.idempotencyKey ?? "";
                  const fingerprint = `${input.to}|${JSON.stringify(input.email)}`;
                  const prior = seenKeys.get(key);
                  if (key.length > 0 && prior !== undefined && prior !== fingerprint) {
                    return yield* new MailDeliveryError({
                      reason: "409 idempotency_key reused with different payload",
                    });
                  }
                  if (key.length > 0) {
                    seenKeys.set(key, fingerprint);
                  }

                  return yield* inner.send(input);
                }),
            };
          }),
        ).pipe(Layer.provide(MailerMemory));

        const infra = Layer.mergeAll(
          ServerConfigTest({
            apiUrl: "https://api.peal.example",
            appUrl: "https://app.peal.example",
            billingEnabled: true,
            stripeApiKey: Option.some(Redacted.make("sk_test_delayed_contract")),
            stripePricePro: Option.some("price_pro_delayed"),
            stripeWebhookSecret: Option.some(Redacted.make(SECRET)),
          }),
          AuthServiceMemory,
          OperationalStoreMemory,
          strictMailerLayer,
          PostHogServiceMemory,
          PublicHttpFake((request) => {
            if (request.url.includes("/v1/subscriptions/sub_delayed_1")) {
              return Effect.succeed({
                body: JSON.stringify({
                  cancel_at_period_end: false,
                  created: 1_798_202_000,
                  customer: "cus_delayed_1",
                  id: "sub_delayed_1",
                  items: {
                    data: [{ id: "si_delayed_1", price: { id: "price_pro_delayed" } }],
                    has_more: false,
                    object: "list",
                    url: "/v1/subscription_items",
                  },
                  object: "subscription",
                  status: "active",
                }),
                status: 200,
              });
            }
            if (request.url.includes("/v1/invoices")) {
              return Effect.succeed({
                body: JSON.stringify({
                  data: [
                    {
                      amount_due: 2900,
                      amount_paid: 2900,
                      billing_reason: "subscription_create",
                      created: 1_798_202_000,
                      customer: "cus_delayed_1",
                      id: "in_delayed_1",
                      lines: { data: [{ amount: 2900, id: "il_delayed_1" }], has_more: false },
                      object: "invoice",
                      parent: { subscription_details: { subscription: "sub_delayed_1" } },
                      status: "paid",
                      total: 2900,
                    },
                  ],
                  has_more: false,
                  object: "list",
                  url: "/v1/invoices",
                }),
                status: 200,
              });
            }

            return Effect.succeed({
              body: JSON.stringify({ data: [], has_more: false, object: "list" }),
              status: 200,
            });
          }),
        );
        const externals = Layer.mergeAll(
          SessionLive,
          ErasureNotifierLive,
          ReconnectAlertsLive,
          makePaymentProviderMemory().layer,
          makePublishDispatcherMemory().layer,
          makeAdExecutorMemory().layer,
        ).pipe(Layer.provide(infra));
        const layer = Layer.mergeAll(
          infra,
          externals,
          runtime.layer.pipe(Layer.provide(externals)),
        );

        yield* Effect.gen(function* () {
          const auth = yield* AuthService;
          const peal = yield* PealApi.Client;
          const store = yield* OperationalStore;
          const mailer = yield* Mailer;

          yield* auth.registerSession({
            secondFactor: true,
            token: "contract_delayed_tok",
            userId: ownerId,
          });
          yield* peal.CreateWorkspace(
            new CreateWorkspace({
              name: "Delayed Debit Co",
              ownerId,
              slug: "delayed-debit-co",
              timeZone: TimeZone.make("UTC"),
              workspaceId,
            }),
            { headers: Headers.fromInput(ownerHeaders) },
          );
          yield* store.upsertMembership({
            email: "owner@delayed.example",
            mfaEnabled: true,
            name: "Delayed Owner",
            role: "owner",
            userId: ownerId,
            workspaceId,
          });
          yield* runtime.control.drain;

          const nowSec = Math.floor((yield* Clock.currentTimeMillis) / 1000);

          // 1. Unpaid checkout leaves workspace on Free and sends zero emails.
          const unpaidBody = JSON.stringify({
            created: 1_798_202_000,
            data: {
              object: {
                customer: "cus_delayed_1",
                id: "cs_delayed_1",
                metadata: { planTier: "pro", workspaceId },
                payment_status: "unpaid",
                status: "complete",
                subscription: "sub_delayed_1",
              },
            },
            id: "evt_delayed_unpaid_1",
            type: "checkout.session.completed",
          });
          const unpaidSig = yield* signStripeWebhookPayload(unpaidBody, {
            secret: SECRET,
            timestampSeconds: nowSec,
          });
          yield* processStripeWebhook({ rawBody: unpaidBody, signatureHeader: unpaidSig });
          yield* runtime.control.drain;
          const sentAfterUnpaid = yield* mailer.getSentEmails;
          expect(sentAfterUnpaid).toHaveLength(0);

          // 2. Delayed invoice.paid settles the debit, grants Pro, and sends the L221-13 confirmation once.
          const invoiceBody = JSON.stringify({
            created: 1_798_202_500,
            data: {
              object: {
                customer: "cus_delayed_1",
                id: "in_delayed_1",
                parent: {
                  subscription_details: {
                    metadata: { workspaceId },
                    subscription: "sub_delayed_1",
                  },
                },
                status: "paid",
                subscription: "sub_delayed_1",
              },
            },
            id: "evt_delayed_invoice_paid_1",
            type: "invoice.paid",
          });
          const invoiceSig = yield* signStripeWebhookPayload(invoiceBody, {
            secret: SECRET,
            timestampSeconds: nowSec,
          });
          yield* processStripeWebhook({ rawBody: invoiceBody, signatureHeader: invoiceSig });
          yield* runtime.control.drain;

          const sentAfterInvoice = yield* mailer.getSentEmails;
          expect(sentAfterInvoice).toHaveLength(1);
          expect(sentAfterInvoice[0]?.to).toBe("owner@delayed.example");
          expect(sentAfterInvoice[0]?.idempotencyKey).toBe("contract-confirmed:sub_delayed_1");

          // 3. Subsequent checkout.session.completed with different created timestamp & email is skipped cleanly (no 409, no retry job).
          const lateCheckoutBody = JSON.stringify({
            created: 1_798_202_100,
            data: {
              object: {
                customer: "cus_delayed_1",
                customer_details: { email: "buyer@delayed.example", tax_ids: [] },
                id: "cs_delayed_1",
                metadata: { planTier: "pro", workspaceId },
                payment_status: "paid",
                status: "complete",
                subscription: "sub_delayed_1",
              },
            },
            id: "evt_delayed_late_checkout_1",
            type: "checkout.session.completed",
          });
          const lateCheckoutSig = yield* signStripeWebhookPayload(lateCheckoutBody, {
            secret: SECRET,
            timestampSeconds: nowSec,
          });
          yield* processStripeWebhook({
            rawBody: lateCheckoutBody,
            signatureHeader: lateCheckoutSig,
          });

          const sentAfterLateCheckout = yield* mailer.getSentEmails;
          expect(sentAfterLateCheckout).toHaveLength(1);
          const retryJob = yield* store.getJob(
            contractConfirmationEmailRetryJobId(workspaceId, "sub_delayed_1"),
          );
          expect(retryJob).toBeNull();
        }).pipe(Effect.provide(layer), StripeRetry.none);
      }),
  );

  it.effect(
    "does not send a new-contract confirmation email when invoice.paid grants a held Pro-to-Scale upgrade",
    () =>
      Effect.gen(function* () {
        const workspaceId = WorkspaceId.make("ws_contract_upgrade");
        const ownerId = UserId.make("usr_contract_upgrade_owner");
        const ownerHeaders = { authorization: "Bearer contract_upgrade_tok" };
        const runtime = makePealRuntimeInMemory({ manual: true });
        const infra = Layer.mergeAll(
          ServerConfigTest({
            apiUrl: "https://api.peal.example",
            appUrl: "https://app.peal.example",
            billingEnabled: true,
            stripeApiKey: Option.some(Redacted.make("sk_test_upgrade_contract")),
            stripePricePro: Option.some("price_pro_upg"),
            stripePriceScale: Option.some("price_scale_upg"),
            stripeWebhookSecret: Option.some(Redacted.make(SECRET)),
          }),
          AuthServiceMemory,
          OperationalStoreMemory,
          MailerMemory,
          PostHogServiceMemory,
          PublicHttpFake((request) => {
            if (request.url.includes("/v1/subscriptions/sub_upg_1")) {
              return Effect.succeed({
                body: JSON.stringify({
                  cancel_at_period_end: false,
                  created: 1_795_000_000,
                  customer: "cus_upg_1",
                  id: "sub_upg_1",
                  items: {
                    data: [{ id: "si_upg_1", price: { id: "price_scale_upg" } }],
                    has_more: false,
                    object: "list",
                    url: "/v1/subscription_items",
                  },
                  object: "subscription",
                  status: "active",
                }),
                status: 200,
              });
            }
            if (request.url.includes("/v1/invoices")) {
              return Effect.succeed({
                body: JSON.stringify({
                  data: [
                    {
                      amount_due: 7000,
                      amount_paid: 7000,
                      billing_reason: "subscription_update",
                      created: 1_798_203_000,
                      customer: "cus_upg_1",
                      id: "in_upg_1",
                      lines: { data: [{ amount: 7000, id: "il_upg_1" }], has_more: false },
                      object: "invoice",
                      parent: { subscription_details: { subscription: "sub_upg_1" } },
                      status: "paid",
                      total: 7000,
                    },
                  ],
                  has_more: false,
                  object: "list",
                  url: "/v1/invoices",
                }),
                status: 200,
              });
            }

            return Effect.succeed({
              body: JSON.stringify({ data: [], has_more: false, object: "list" }),
              status: 200,
            });
          }),
        );
        const externals = Layer.mergeAll(
          SessionLive,
          ErasureNotifierLive,
          ReconnectAlertsLive,
          makePaymentProviderMemory().layer,
          makePublishDispatcherMemory().layer,
          makeAdExecutorMemory().layer,
        ).pipe(Layer.provide(infra));
        const layer = Layer.mergeAll(
          infra,
          externals,
          runtime.layer.pipe(Layer.provide(externals)),
        );

        yield* Effect.gen(function* () {
          const auth = yield* AuthService;
          const peal = yield* PealApi.Client;
          const store = yield* OperationalStore;
          const mailer = yield* Mailer;

          yield* auth.registerSession({
            secondFactor: true,
            token: "contract_upgrade_tok",
            userId: ownerId,
          });
          yield* peal.CreateWorkspace(
            new CreateWorkspace({
              name: "Upgrade Studio",
              ownerId,
              slug: "upgrade-studio",
              timeZone: TimeZone.make("UTC"),
              workspaceId,
            }),
            { headers: Headers.fromInput(ownerHeaders) },
          );
          yield* store.upsertMembership({
            email: "owner@upgrade.example",
            mfaEnabled: true,
            name: "Upgrade Owner",
            role: "owner",
            userId: ownerId,
            workspaceId,
          });
          yield* runtime.control.drain;

          // Existing Pro workspace with NO prior confirmation audit (e.g. subscribed before this release).
          const nowSec = Math.floor((yield* Clock.currentTimeMillis) / 1000);
          yield* store.upsertWorkspaceBilling({
            billingEnabled: true,
            byoXAppConfigured: false,
            lastStripeEventCreated: 1_795_000_000,
            stripeCustomerId: "cus_upg_1",
            stripeSubscriptionId: "sub_upg_1",
            tier: "pro",
            workspaceId,
          });

          const sysHeaders = yield* auth.internalSystemHeaders("upgrade-test");
          yield* peal.ChangePlanTier(
            new ChangePlanTier({
              cancelAtPeriodEnd: false,
              hasPaymentMethod: true,
              stripeCustomerId: StripeId.make("cus_upg_1"),
              stripeSubscriptionId: StripeId.make("sub_upg_1"),
              tier: "pro",
              workspaceId,
            }),
            { headers: sysHeaders },
          );
          yield* runtime.control.drain;

          // Held upgrade settles via invoice.paid -> upgrades to Scale, sends 0 new-contract emails & 0 retry jobs.
          const invoiceBody = JSON.stringify({
            created: 1_798_203_000,
            data: {
              object: {
                customer: "cus_upg_1",
                id: "in_upg_1",
                parent: {
                  subscription_details: {
                    metadata: { workspaceId },
                    subscription: "sub_upg_1",
                  },
                },
                status: "paid",
                subscription: "sub_upg_1",
              },
            },
            id: "evt_upg_invoice_paid",
            type: "invoice.paid",
          });
          const invoiceSig = yield* signStripeWebhookPayload(invoiceBody, {
            secret: SECRET,
            timestampSeconds: nowSec,
          });
          const outcome = yield* processStripeWebhook({
            rawBody: invoiceBody,
            signatureHeader: invoiceSig,
          });
          expect(outcome.handled).toBe(true);
          yield* runtime.control.drain;

          const updatedBilling = yield* store.getWorkspaceBilling(workspaceId);
          expect(updatedBilling?.tier).toBe("scale");

          const sent = yield* mailer.getSentEmails;
          expect(sent).toHaveLength(0);
          const retryJob = yield* store.getJob(
            contractConfirmationEmailRetryJobId(workspaceId, "sub_upg_1"),
          );
          expect(retryJob).toBeNull();
        }).pipe(Effect.provide(layer), StripeRetry.none);
      }),
  );
});
