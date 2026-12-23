import type { StripeOpError } from "@distilled.cloud/stripe";
import * as StripeCredentials from "@distilled.cloud/stripe/Credentials";
import type {
  CreateBillingPortalSessionRequestFlowData,
  InvoicePayment,
} from "@distilled.cloud/stripe/stripe";
import {
  CreateBillingPortalSession,
  CreateCheckoutSession,
  CreateRefund,
  DeleteSubscription,
  GetInvoicePayments,
  GetInvoices,
  GetSubscription,
} from "@distilled.cloud/stripe/stripe";
import { ChangePlanTier, PealApi, StripeId } from "@peal/domain";
import { WorkspaceId } from "@peal/shared/Ids";
import * as Clock from "effect/Clock";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpRouter from "effect/http/HttpRouter";
import * as HttpServerResponse from "effect/http/HttpServerResponse";
import type * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { AuthService } from "../auth/AuthService.ts";
import { isStripeAlreadyGoneError } from "../billing/StripePaymentProvider.ts";
import type { ServerConfigValues } from "../config/ServerConfig.ts";
import { ServerConfig } from "../config/ServerConfig.ts";
import type { WorkspaceBillingSnapshot } from "../db/OperationalStore.ts";
import { OperationalStore } from "../db/OperationalStore.ts";
import { Mailer } from "../mail/Mailer.ts";
import { PublicHttp } from "../outbound/PublicHttp.ts";
import {
  randomTokenHex,
  readBoundedJsonBody,
  recordOwnerAudit,
  requireHumanOwnerActor,
  resolveSafeAppRedirectUrl,
} from "./HttpHelpers.ts";

const PaidPlanTierSchema = Schema.Literals(["pro", "agency", "scale"]);
type PaidPlanTier = typeof PaidPlanTierSchema.Type;

const CheckoutRequestSchema = Schema.Struct({
  cancelUrl: Schema.optional(Schema.String),
  successUrl: Schema.optional(Schema.String),
  tier: PaidPlanTierSchema,
});

const PortalRequestSchema = Schema.Struct({
  returnUrl: Schema.optional(Schema.String),
});

const WithdrawRequestSchema = Schema.Struct({
  consumerEmail: Schema.String,
  consumerName: Schema.String,
});

const WITHDRAWAL_WINDOW_MS = 14 * 24 * 60 * 60 * 1000;
const SIMPLE_EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/u;

const isStripeAlreadyRefundedError = (error: StripeOpError): boolean => {
  if (error._tag === "InvalidRequestError" && error.code === "charge_already_refunded") {
    return true;
  }

  return String(error).toLowerCase().includes("already been refunded");
};

const extractStripeObjectId = (
  value: string | { readonly id: string } | null | undefined,
): string | null => {
  if (value === undefined || value === null) {
    return null;
  }
  if (Schema.is(Schema.String)(value)) {
    return value.length > 0 ? value : null;
  }

  return value.id.length > 0 ? value.id : null;
};

const extractRefundTargets = (
  payments: readonly InvoicePayment[],
): readonly { readonly kind: "charge" | "payment_intent"; readonly ref: string }[] => {
  const seen = new Set<string>();
  const targets: { readonly kind: "charge" | "payment_intent"; readonly ref: string }[] = [];

  for (const item of payments) {
    if (item.status !== "paid") {
      continue;
    }

    const pi = extractStripeObjectId(item.payment.payment_intent);
    if (pi !== null) {
      if (!seen.has(`pi:${pi}`)) {
        seen.add(`pi:${pi}`);
        targets.push({ kind: "payment_intent", ref: pi });
      }
      continue;
    }

    const ch = extractStripeObjectId(item.payment.charge);
    if (ch !== null && !seen.has(`ch:${ch}`)) {
      seen.add(`ch:${ch}`);
      targets.push({ kind: "charge", ref: ch });
    }
  }

  return targets;
};

const formatUsdCentsForEmail = (cents: number): string => `$${(cents / 100).toFixed(2)} USD`;

const requireStripeBillingOwner = (input: {
  readonly config: ServerConfigValues;
  readonly headers: Parameters<typeof requireHumanOwnerActor>[0];
  readonly stripeCredsLayer: Layer.Layer<StripeCredentials.Credentials> | null;
  readonly workspaceId: string;
}) =>
  Effect.gen(function* () {
    const owner = yield* requireHumanOwnerActor(input.headers, input.workspaceId);

    if (!input.config.billingEnabled) {
      return yield* Effect.fail(
        HttpServerResponse.jsonUnsafe(
          { error: "Billing is disabled on this self-hosted Peal instance" },
          { status: 400 },
        ),
      );
    }

    if (input.stripeCredsLayer === null) {
      return yield* Effect.fail(
        HttpServerResponse.jsonUnsafe(
          { error: "Stripe API key is not configured on this server" },
          { status: 503 },
        ),
      );
    }

    return { owner, stripeCredsLayer: input.stripeCredsLayer };
  });

const parseWithdrawalInput = (
  request: Parameters<typeof readBoundedJsonBody>[0],
): Effect.Effect<
  { readonly consumerEmail: string; readonly consumerName: string },
  HttpServerResponse.HttpServerResponse
> =>
  Effect.gen(function* () {
    const body = yield* readBoundedJsonBody(request, WithdrawRequestSchema);
    const consumerName = body.consumerName.trim();
    const consumerEmail = body.consumerEmail.trim();

    if (consumerName.length === 0 || consumerName.length > 200) {
      return yield* Effect.fail(
        HttpServerResponse.jsonUnsafe(
          { error: "Provide your full name (1–200 characters) to confirm withdrawal" },
          { status: 400 },
        ),
      );
    }

    if (
      consumerEmail.length === 0 ||
      consumerEmail.length > 254 ||
      !SIMPLE_EMAIL_RE.test(consumerEmail)
    ) {
      return yield* Effect.fail(
        HttpServerResponse.jsonUnsafe(
          { error: "Provide a valid email address to receive your withdrawal acknowledgment" },
          { status: 400 },
        ),
      );
    }

    return { consumerEmail, consumerName };
  });

const resolvePaidSubscriptionForWithdrawal = (
  billing: WorkspaceBillingSnapshot | null,
): {
  readonly billing: WorkspaceBillingSnapshot;
  readonly currentPlanTier: string;
  readonly existingSubscriptionId: string;
} | null => {
  const existingSubscriptionId = nonEmptyOrNull(billing?.stripeSubscriptionId);
  if (
    billing === null ||
    billing.tier === "free" ||
    billing.tier === "selfHosted" ||
    existingSubscriptionId === null
  ) {
    return null;
  }

  return { billing, currentPlanTier: billing.tier, existingSubscriptionId };
};

const verifyEligibleWithdrawalSubscription = (input: {
  readonly nowMs: number;
  readonly publicHttp: PublicHttp["Service"];
  readonly store: OperationalStore["Service"];
  readonly stripeCredsLayer: Layer.Layer<StripeCredentials.Credentials>;
  readonly workspaceId: string;
}) =>
  Effect.gen(function* () {
    const rawBilling = yield* loadWorkspaceBillingOr500(input.store, input.workspaceId);
    const active = resolvePaidSubscriptionForWithdrawal(rawBilling);

    if (active === null) {
      return yield* Effect.fail(
        HttpServerResponse.jsonUnsafe(
          { error: "No active paid subscription exists for this workspace" },
          { status: 400 },
        ),
      );
    }

    const { billing, currentPlanTier, existingSubscriptionId } = active;

    const existingSub = yield* GetSubscription({
      subscription_exposed_id: existingSubscriptionId,
    }).pipe(
      Effect.provide(input.stripeCredsLayer),
      Effect.provideService(HttpClient.HttpClient, input.publicHttp.client),
      Effect.catchIf(isStripeAlreadyGoneError, () => Effect.succeed(null)),
      Effect.mapError((err) =>
        HttpServerResponse.jsonUnsafe(
          { error: `Failed to verify Stripe subscription for withdrawal: ${String(err)}` },
          { status: 502 },
        ),
      ),
    );

    if (existingSub === null || isTerminalSubscriptionStatus(existingSub.status)) {
      return yield* Effect.fail(
        HttpServerResponse.jsonUnsafe(
          { error: "This subscription has already ended" },
          { status: 409 },
        ),
      );
    }

    const subscribedAtMs = existingSub.created * 1000;
    if (input.nowMs - subscribedAtMs > WITHDRAWAL_WINDOW_MS) {
      const startedDate = DateTime.formatIso(DateTime.makeUnsafe(subscribedAtMs)).slice(0, 10);

      return yield* Effect.fail(
        HttpServerResponse.jsonUnsafe(
          {
            error: `The 14-day statutory withdrawal window has expired for this subscription (started on ${startedDate}). Use Cancel plan to stop future renewals, or email legal@peal.social if you believe this is an error.`,
          },
          { status: 422 },
        ),
      );
    }

    return { billing, currentPlanTier, existingSubscriptionId };
  });

const syncDowngradedBillingDomain = (input: {
  readonly auth: AuthService["Service"];
  readonly maybePeal: Option.Option<typeof PealApi.Client.Service>;
  readonly stripeCustomerId: string | null;
  readonly workspaceId: string;
}) =>
  Effect.gen(function* () {
    if (Option.isNone(input.maybePeal)) {
      return;
    }

    const systemHeaders = yield* input.auth.internalSystemHeaders("billing-withdrawal");
    const effectiveCustomerId = nonEmptyOrNull(input.stripeCustomerId);
    const currentEntitlements = yield* input.maybePeal.value.WorkspaceEntitlements.get(
      WorkspaceId.make(input.workspaceId),
      { headers: systemHeaders },
    ).pipe(Effect.orElseSucceed(() => null));

    yield* input.maybePeal.value
      .ChangePlanTier(
        new ChangePlanTier({
          cancelAtPeriodEnd: false,
          hasPaymentMethod: currentEntitlements?.hasPaymentMethod ?? effectiveCustomerId !== null,
          stripeCustomerId:
            effectiveCustomerId !== null ? StripeId.make(effectiveCustomerId) : null,
          stripeSubscriptionId: null,
          tier: "free",
          workspaceId: WorkspaceId.make(input.workspaceId),
        }),
        { headers: systemHeaders },
      )
      .pipe(
        Effect.catchTag("BillingNotActive", () => Effect.void),
        Effect.catch((err) =>
          Effect.logWarning("Domain billing downgrade after withdrawal failed").pipe(
            Effect.annotateLogs({ error: String(err), workspaceId: input.workspaceId }),
          ),
        ),
      );
  });

const sendWithdrawalAcknowledgmentEmail = (input: {
  readonly config: ServerConfigValues;
  readonly consumerEmail: string;
  readonly consumerName: string;
  readonly currentPlanTier: string;
  readonly maybeMailer: Option.Option<Mailer["Service"]>;
  readonly referenceId: string;
  readonly refundedCents: number;
  readonly subscriptionId: string;
  readonly withdrawnAtIso: string;
  readonly workspaceId: string;
}): Effect.Effect<boolean> => {
  if (Option.isNone(input.maybeMailer)) {
    return Effect.succeed(false);
  }

  const appOrigin = input.config.appUrl.replace(/\/+$/u, "");

  return input.maybeMailer.value
    .send({
      email: {
        consumerEmail: input.consumerEmail,
        consumerName: input.consumerName,
        kind: "contractWithdrawalAcknowledged",
        planTier: input.currentPlanTier,
        referenceId: input.referenceId,
        refundedUsd: formatUsdCentsForEmail(input.refundedCents),
        settingsUrl: `${appOrigin}/${encodeURIComponent(input.workspaceId)}/settings/billing`,
        withdrawnAtIso: input.withdrawnAtIso,
        workspaceName: input.workspaceId,
      },
      idempotencyKey: `withdraw-ack:${input.workspaceId}:${input.subscriptionId}`,
      to: input.consumerEmail,
    })
    .pipe(
      Effect.as(true),
      Effect.catch((err) =>
        Effect.logWarning("Failed to deliver withdrawal acknowledgment email").pipe(
          Effect.annotateLogs({
            error: err.reason,
            referenceId: input.referenceId,
            workspaceId: input.workspaceId,
          }),
          Effect.as(false),
        ),
      ),
    );
};

const refundSubscriptionPaidInvoices = (input: {
  readonly publicHttp: PublicHttp["Service"];
  readonly referenceId: string;
  readonly stripeCredsLayer: Layer.Layer<StripeCredentials.Credentials>;
  readonly subscriptionId: string;
  readonly workspaceId: string;
}): Effect.Effect<
  { readonly refundedCents: number; readonly refundIds: readonly string[] },
  HttpServerResponse.HttpServerResponse
> =>
  Effect.gen(function* () {
    const invoices = yield* GetInvoices({
      limit: 100,
      status: "paid",
      subscription: input.subscriptionId,
    }).pipe(
      Effect.provide(input.stripeCredsLayer),
      Effect.provideService(HttpClient.HttpClient, input.publicHttp.client),
      Effect.mapError((err) =>
        HttpServerResponse.jsonUnsafe(
          { error: `Failed to list Stripe invoices for withdrawal refund: ${String(err)}` },
          { status: 502 },
        ),
      ),
    );

    let refundedCents = 0;
    const refundIds: string[] = [];

    for (const invoice of invoices.data) {
      if (invoice.amount_paid <= 0) {
        continue;
      }

      const invoicePayments = yield* GetInvoicePayments({
        invoice: invoice.id,
        limit: 100,
        status: "paid",
      }).pipe(
        Effect.provide(input.stripeCredsLayer),
        Effect.provideService(HttpClient.HttpClient, input.publicHttp.client),
        Effect.map((res) => res.data),
        Effect.catchIf(isStripeAlreadyGoneError, () => Effect.succeed([] as InvoicePayment[])),
        Effect.mapError((err) =>
          HttpServerResponse.jsonUnsafe(
            { error: `Failed to inspect Stripe invoice payments for refund: ${String(err)}` },
            { status: 502 },
          ),
        ),
      );

      const payments =
        invoicePayments.length > 0 ? invoicePayments : (invoice.payments?.data ?? []);
      const targets = extractRefundTargets(payments);

      for (const target of targets) {
        const refund = yield* CreateRefund({
          ...(target.kind === "payment_intent"
            ? { payment_intent: target.ref }
            : { charge: target.ref }),
          idempotencyKey: `withdraw:${input.workspaceId}:${input.subscriptionId}:${target.ref}`,
          metadata: {
            reason: "eu_14_day_withdrawal",
            referenceId: input.referenceId,
            workspaceId: input.workspaceId,
          },
          reason: "requested_by_customer",
        }).pipe(
          Effect.provide(input.stripeCredsLayer),
          Effect.provideService(HttpClient.HttpClient, input.publicHttp.client),
          Effect.catchIf(isStripeAlreadyRefundedError, () => Effect.succeed(null)),
          Effect.mapError((err) =>
            HttpServerResponse.jsonUnsafe(
              { error: `Stripe withdrawal refund failed: ${String(err)}` },
              { status: 502 },
            ),
          ),
        );

        if (refund !== null) {
          refundedCents += refund.amount;
          refundIds.push(refund.id);
        }
      }
    }

    return { refundedCents, refundIds };
  });

const isTerminalSubscriptionStatus = (status: string | undefined): boolean =>
  status === "canceled" || status === "incomplete_expired";

const nonEmptyOrNull = (value: string | null | undefined): string | null =>
  value !== undefined && value !== null && value.length > 0 ? value : null;

const resolveStripePriceId = (
  config: ServerConfigValues,
  tier: PaidPlanTier,
): Option.Option<string> => {
  if (tier === "pro") {
    return config.stripePricePro;
  }

  if (tier === "agency") {
    return config.stripePriceAgency;
  }

  return config.stripePriceScale;
};

const resolvePlanSwitchPortalConfiguration = (
  config: ServerConfigValues,
  tier: PaidPlanTier,
): Option.Option<string> => {
  if (tier === "pro") {
    return Option.orElse(
      config.stripePortalSwitchPro,
      () => config.stripeBillingPortalConfiguration,
    );
  }

  if (tier === "agency") {
    return Option.orElse(
      config.stripePortalSwitchAgency,
      () => config.stripeBillingPortalConfiguration,
    );
  }

  return Option.orElse(
    config.stripePortalSwitchScale,
    () => config.stripeBillingPortalConfiguration,
  );
};

const loadWorkspaceBillingOr500 = (store: OperationalStore["Service"], workspaceId: string) =>
  store
    .getWorkspaceBilling(workspaceId)
    .pipe(
      Effect.mapError((err) =>
        HttpServerResponse.jsonUnsafe(
          { error: `Failed to read workspace billing state: ${err.reason}` },
          { status: 500 },
        ),
      ),
    );

const tryStartPlanSwitchPortalSession = (input: {
  readonly cancelUrl: string;
  readonly config: ServerConfigValues;
  readonly existingCustomerId: string;
  readonly existingSubscriptionId: string;
  readonly ownerUserId: string;
  readonly publicHttp: PublicHttp["Service"];
  readonly store: OperationalStore["Service"];
  readonly stripeCredsLayer: Layer.Layer<StripeCredentials.Credentials>;
  readonly successUrl: string;
  readonly targetPriceId: string;
  readonly tier: PaidPlanTier;
  readonly workspaceId: string;
}): Effect.Effect<
  { readonly sessionId: string; readonly url: string } | null,
  HttpServerResponse.HttpServerResponse
> =>
  Effect.gen(function* () {
    const existingSub = yield* GetSubscription({
      subscription_exposed_id: input.existingSubscriptionId,
    }).pipe(
      Effect.provide(input.stripeCredsLayer),
      Effect.provideService(HttpClient.HttpClient, input.publicHttp.client),
      Effect.catchIf(isStripeAlreadyGoneError, () => Effect.succeed(null)),
      Effect.mapError((err) =>
        HttpServerResponse.jsonUnsafe(
          { error: `Failed to verify existing Stripe subscription: ${String(err)}` },
          { status: 502 },
        ),
      ),
    );

    if (existingSub === null || isTerminalSubscriptionStatus(existingSub.status)) {
      return null;
    }

    if (existingSub.status === "incomplete") {
      yield* DeleteSubscription({
        subscription_exposed_id: input.existingSubscriptionId,
      }).pipe(
        Effect.provide(input.stripeCredsLayer),
        Effect.provideService(HttpClient.HttpClient, input.publicHttp.client),
        Effect.catchIf(isStripeAlreadyGoneError, () => Effect.void),
        Effect.mapError((err) =>
          HttpServerResponse.jsonUnsafe(
            { error: `Failed to cancel incomplete Stripe subscription: ${String(err)}` },
            { status: 502 },
          ),
        ),
      );

      return null;
    }

    const firstItem = existingSub.items?.data?.[0];
    const isPlanChange = firstItem !== undefined && firstItem.price?.id !== input.targetPriceId;
    const flowData: CreateBillingPortalSessionRequestFlowData | undefined = isPlanChange
      ? {
          after_completion: {
            redirect: { return_url: input.successUrl },
            type: "redirect",
          },
          subscription_update_confirm: {
            items: [{ id: firstItem.id, price: input.targetPriceId, quantity: 1 }],
            subscription: input.existingSubscriptionId,
          },
          type: "subscription_update_confirm",
        }
      : undefined;
    const portalConfiguration = isPlanChange
      ? resolvePlanSwitchPortalConfiguration(input.config, input.tier)
      : input.config.stripeBillingPortalConfiguration;
    const auditFlow = isPlanChange ? "subscription_update_confirm" : "portal_homepage";

    const portalSession = yield* CreateBillingPortalSession({
      ...(Option.isSome(portalConfiguration) ? { configuration: portalConfiguration.value } : {}),
      customer: input.existingCustomerId,
      ...(flowData !== undefined ? { flow_data: flowData } : {}),
      return_url: input.cancelUrl,
    }).pipe(
      Effect.provide(input.stripeCredsLayer),
      Effect.provideService(HttpClient.HttpClient, input.publicHttp.client),
      Effect.mapError((err) =>
        HttpServerResponse.jsonUnsafe(
          { error: `Stripe Billing Portal plan switch failed: ${String(err)}` },
          { status: 502 },
        ),
      ),
    );

    yield* recordOwnerAudit({
      action: "billing.plan_switch_started",
      category: "workspace",
      metadata: {
        flow: auditFlow,
        sessionId: portalSession.id,
        subscriptionId: input.existingSubscriptionId,
        tier: input.tier,
      },
      store: input.store,
      targetId: input.workspaceId,
      userId: input.ownerUserId,
      workspaceId: input.workspaceId,
    });

    return {
      sessionId: portalSession.id,
      url: portalSession.url,
    };
  });

/**
 * Stripe Checkout & Customer Billing Portal endpoints for Peal Cloud self-serve upgrades and card management.
 * Redirect URLs are strictly origin-locked to `PEAL_APP_URL` to prevent open redirects.
 */
export const BillingRoutes = HttpRouter.use(
  Effect.fn(function* (router) {
    const config = yield* ServerConfig;
    const store = yield* OperationalStore;
    const auth = yield* AuthService;
    const publicHttp = yield* PublicHttp;
    const maybeMailer = yield* Effect.serviceOption(Mailer);
    const maybePeal = yield* Effect.serviceOption(PealApi.Client);

    const stripeCredsLayer = Option.isSome(config.stripeApiKey)
      ? StripeCredentials.credentials({
          apiKey: config.stripeApiKey.value,
        })
      : null;

    const withServices = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
      effect.pipe(
        Effect.provideService(ServerConfig, config),
        Effect.provideService(OperationalStore, store),
        Effect.provideService(AuthService, auth),
        Effect.provideService(PublicHttp, publicHttp),
      );

    yield* router.add("POST", "/api/billing/:workspaceId/checkout", (request) =>
      Effect.gen(function* () {
        const params = yield* HttpRouter.params;
        const workspaceId = params["workspaceId"] ?? "";
        const { owner, stripeCredsLayer: activeStripeCreds } = yield* requireStripeBillingOwner({
          config,
          headers: request.headers,
          stripeCredsLayer,
          workspaceId,
        });

        const body = yield* readBoundedJsonBody(request, CheckoutRequestSchema);
        const priceIdOpt = resolveStripePriceId(config, body.tier);

        if (Option.isNone(priceIdOpt)) {
          return HttpServerResponse.jsonUnsafe(
            { error: `Stripe price ID for "${body.tier}" tier is not configured` },
            { status: 503 },
          );
        }

        const successUrl = resolveSafeAppRedirectUrl(
          body.successUrl,
          `/${encodeURIComponent(workspaceId)}/settings/billing?checkout=success`,
          config.appUrl,
        );
        const cancelUrl = resolveSafeAppRedirectUrl(
          body.cancelUrl,
          `/${encodeURIComponent(workspaceId)}/settings/billing?checkout=cancelled`,
          config.appUrl,
        );

        if (successUrl === null || cancelUrl === null) {
          return HttpServerResponse.jsonUnsafe(
            { error: "Checkout redirect URLs must match the Peal application origin" },
            { status: 400 },
          );
        }

        const billing = yield* loadWorkspaceBillingOr500(store, workspaceId);
        const existingCustomerId = nonEmptyOrNull(billing?.stripeCustomerId);
        const existingSubscriptionId = nonEmptyOrNull(billing?.stripeSubscriptionId);

        // When a workspace already has a non-terminal Stripe subscription, NEVER create a second
        // Checkout subscription (which would double-bill). Open a Stripe-hosted Billing Portal
        // confirmation flow (`subscription_update_confirm`) for plan changes, or the general
        // portal homepage when already on the target price.
        if (existingCustomerId !== null && existingSubscriptionId !== null) {
          const planSwitch = yield* tryStartPlanSwitchPortalSession({
            cancelUrl,
            config,
            existingCustomerId,
            existingSubscriptionId,
            ownerUserId: owner.userId,
            publicHttp,
            store,
            stripeCredsLayer: activeStripeCreds,
            successUrl,
            targetPriceId: priceIdOpt.value,
            tier: body.tier,
            workspaceId,
          });

          if (planSwitch !== null) {
            return HttpServerResponse.jsonUnsafe(planSwitch);
          }
        }

        const session = yield* CreateCheckoutSession({
          cancel_url: cancelUrl,
          client_reference_id: workspaceId,
          ...(existingCustomerId !== null ? { customer: existingCustomerId } : {}),
          line_items: [{ price: priceIdOpt.value, quantity: 1 }],
          metadata: {
            planTier: body.tier,
            workspaceId,
          },
          mode: "subscription",
          subscription_data: {
            metadata: {
              planTier: body.tier,
              workspaceId,
            },
          },
          success_url: successUrl,
        }).pipe(
          Effect.provide(activeStripeCreds),
          Effect.provideService(HttpClient.HttpClient, publicHttp.client),
          Effect.mapError((err) =>
            HttpServerResponse.jsonUnsafe(
              { error: `Stripe Checkout session creation failed: ${String(err)}` },
              { status: 502 },
            ),
          ),
        );

        yield* recordOwnerAudit({
          action: "billing.checkout_started",
          category: "workspace",
          metadata: { sessionId: session.id, tier: body.tier },
          store,
          targetId: workspaceId,
          userId: owner.userId,
          workspaceId,
        });

        return HttpServerResponse.jsonUnsafe({
          sessionId: session.id,
          url: session.url,
        });
      }).pipe(
        Effect.catch((res) => Effect.succeed(res)),
        withServices,
      ),
    );

    yield* router.add("POST", "/api/billing/:workspaceId/portal", (request) =>
      Effect.gen(function* () {
        const params = yield* HttpRouter.params;
        const workspaceId = params["workspaceId"] ?? "";
        const { owner, stripeCredsLayer: activeStripeCreds } = yield* requireStripeBillingOwner({
          config,
          headers: request.headers,
          stripeCredsLayer,
          workspaceId,
        });

        const body = yield* readBoundedJsonBody(request, PortalRequestSchema).pipe(
          Effect.orElseSucceed(() => ({ returnUrl: undefined })),
        );

        const returnUrl = resolveSafeAppRedirectUrl(
          body.returnUrl,
          `/${encodeURIComponent(workspaceId)}/settings/billing`,
          config.appUrl,
        );

        if (returnUrl === null) {
          return HttpServerResponse.jsonUnsafe(
            { error: "Portal returnUrl must match the Peal application origin" },
            { status: 400 },
          );
        }

        const billing = yield* loadWorkspaceBillingOr500(store, workspaceId);

        if (billing === null || billing.stripeCustomerId === null) {
          return HttpServerResponse.jsonUnsafe(
            { error: "No active Stripe customer exists for this workspace yet" },
            { status: 400 },
          );
        }

        const portalSession = yield* CreateBillingPortalSession({
          ...(Option.isSome(config.stripeBillingPortalConfiguration)
            ? { configuration: config.stripeBillingPortalConfiguration.value }
            : {}),
          customer: billing.stripeCustomerId,
          return_url: returnUrl,
        }).pipe(
          Effect.provide(activeStripeCreds),
          Effect.provideService(HttpClient.HttpClient, publicHttp.client),
          Effect.mapError((err) =>
            HttpServerResponse.jsonUnsafe(
              { error: `Stripe Billing Portal creation failed: ${String(err)}` },
              { status: 502 },
            ),
          ),
        );

        yield* recordOwnerAudit({
          action: "billing.portal_opened",
          category: "workspace",
          metadata: { customerId: billing.stripeCustomerId },
          store,
          targetId: workspaceId,
          userId: owner.userId,
          workspaceId,
        });

        return HttpServerResponse.jsonUnsafe({
          url: portalSession.url,
        });
      }).pipe(
        Effect.catch((res) => Effect.succeed(res)),
        withServices,
      ),
    );

    yield* router.add("POST", "/api/billing/:workspaceId/withdraw", (request) =>
      Effect.gen(function* () {
        const params = yield* HttpRouter.params;
        const workspaceId = params["workspaceId"] ?? "";
        const { owner, stripeCredsLayer: activeStripeCreds } = yield* requireStripeBillingOwner({
          config,
          headers: request.headers,
          stripeCredsLayer,
          workspaceId,
        });
        const { consumerEmail, consumerName } = yield* parseWithdrawalInput(request);
        const nowMs = yield* Clock.currentTimeMillis;
        const { billing, currentPlanTier, existingSubscriptionId } =
          yield* verifyEligibleWithdrawalSubscription({
            nowMs,
            publicHttp,
            store,
            stripeCredsLayer: activeStripeCreds,
            workspaceId,
          });

        const referenceId = `wdr_${randomTokenHex(8)}`;
        const withdrawnAtIso = DateTime.formatIso(DateTime.makeUnsafe(nowMs));
        const { refundedCents, refundIds } = yield* refundSubscriptionPaidInvoices({
          publicHttp,
          referenceId,
          stripeCredsLayer: activeStripeCreds,
          subscriptionId: existingSubscriptionId,
          workspaceId,
        });

        yield* DeleteSubscription({
          subscription_exposed_id: existingSubscriptionId,
        }).pipe(
          Effect.provide(activeStripeCreds),
          Effect.provideService(HttpClient.HttpClient, publicHttp.client),
          Effect.catchIf(isStripeAlreadyGoneError, () => Effect.void),
          Effect.mapError((err) =>
            HttpServerResponse.jsonUnsafe(
              { error: `Failed to terminate Stripe subscription after refund: ${String(err)}` },
              { status: 502 },
            ),
          ),
        );

        yield* store
          .upsertWorkspaceBilling({
            ...billing,
            stripeSubscriptionId: null,
            tier: "free",
          })
          .pipe(
            Effect.mapError((err) =>
              HttpServerResponse.jsonUnsafe(
                { error: `Failed to persist downgraded workspace billing state: ${err.reason}` },
                { status: 500 },
              ),
            ),
          );

        yield* syncDowngradedBillingDomain({
          auth,
          maybePeal,
          stripeCustomerId: billing.stripeCustomerId,
          workspaceId,
        });

        yield* recordOwnerAudit({
          action: "billing.contract_withdrawn",
          category: "workspace",
          metadata: {
            referenceId,
            refundedCents: String(refundedCents),
            refundIds: refundIds.join(","),
            subscriptionId: existingSubscriptionId,
            withdrawnAtIso,
          },
          store,
          targetId: workspaceId,
          userId: owner.userId,
          workspaceId,
        });

        const emailDelivered = yield* sendWithdrawalAcknowledgmentEmail({
          config,
          consumerEmail,
          consumerName,
          currentPlanTier,
          maybeMailer,
          referenceId,
          refundedCents,
          subscriptionId: existingSubscriptionId,
          withdrawnAtIso,
          workspaceId,
        });

        return HttpServerResponse.jsonUnsafe({
          acknowledgedEmail: consumerEmail,
          emailDelivered,
          planTier: "free",
          referenceId,
          refundedCents,
          refundIds,
          subscriptionId: existingSubscriptionId,
          withdrawnAtIso,
        });
      }).pipe(
        Effect.catch((res) => Effect.succeed(res)),
        withServices,
      ),
    );
  }),
);
