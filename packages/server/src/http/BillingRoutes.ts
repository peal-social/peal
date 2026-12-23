import * as StripeCredentials from "@distilled.cloud/stripe/Credentials";
import type { CreateBillingPortalSessionRequestFlowData } from "@distilled.cloud/stripe/stripe";
import {
  CreateBillingPortalSession,
  CreateCheckoutSession,
  DeleteSubscription,
  GetSubscription,
} from "@distilled.cloud/stripe/stripe";
import type { PlanTier } from "@peal/shared/Pricing";
import * as Effect from "effect/Effect";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpRouter from "effect/http/HttpRouter";
import * as HttpServerResponse from "effect/http/HttpServerResponse";
import type * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { AuthService } from "../auth/AuthService.ts";
import {
  isStripeAlreadyGoneError,
  readStripeInvoiceStanding,
} from "../billing/StripeSettlement.ts";
import { paidTierRank, tierFromPriceId } from "../billing/StripeWebhook.ts";
import type { ServerConfigValues } from "../config/ServerConfig.ts";
import { ServerConfig } from "../config/ServerConfig.ts";
import { OperationalStore } from "../db/OperationalStore.ts";
import { PublicHttp } from "../outbound/PublicHttp.ts";
import {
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
  readonly grantedTier: PlanTier | undefined;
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
    const isOtherPlan = firstItem !== undefined && firstItem.price?.id !== input.targetPriceId;
    const currentTier = tierFromPriceId(firstItem?.price?.id, input.config);
    const isOnGrantedPlan =
      currentTier === null || paidTierRank(currentTier) <= paidTierRank(input.grantedTier);
    // Stripe credits the rest of the old plan at its full price, even when nobody paid for it. The
    // owner pays the open invoice on the portal homepage before switching again. A voided invoice
    // leaves nothing to pay, so it only blocks the switch away from a plan Peal never granted.
    const isPlanChange =
      isOtherPlan &&
      existingSub.status !== "past_due" &&
      existingSub.status !== "unpaid" &&
      (yield* readStripeInvoiceStanding(input.existingSubscriptionId).pipe(
        Effect.map(
          (standing) => standing === "paidUp" || (standing === "nothingOwed" && isOnGrantedPlan),
        ),
        Effect.provide(input.stripeCredsLayer),
        Effect.provideService(HttpClient.HttpClient, input.publicHttp.client),
        Effect.mapError((err) =>
          HttpServerResponse.jsonUnsafe(
            { error: `Failed to verify existing Stripe invoices: ${String(err)}` },
            { status: 502 },
          ),
        ),
      ));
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
        const owner = yield* requireHumanOwnerActor(request.headers, workspaceId);

        if (!config.billingEnabled) {
          return HttpServerResponse.jsonUnsafe(
            { error: "Billing is disabled on this self-hosted Peal instance" },
            { status: 400 },
          );
        }

        if (stripeCredsLayer === null) {
          return HttpServerResponse.jsonUnsafe(
            { error: "Stripe API key is not configured on this server" },
            { status: 503 },
          );
        }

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
        // portal homepage when already on the target price or when an invoice is still unpaid.
        if (existingCustomerId !== null && existingSubscriptionId !== null) {
          const planSwitch = yield* tryStartPlanSwitchPortalSession({
            cancelUrl,
            config,
            existingCustomerId,
            existingSubscriptionId,
            grantedTier: billing?.tier,
            ownerUserId: owner.userId,
            publicHttp,
            store,
            stripeCredsLayer,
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
          Effect.provide(stripeCredsLayer),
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
        const owner = yield* requireHumanOwnerActor(request.headers, workspaceId);

        if (!config.billingEnabled) {
          return HttpServerResponse.jsonUnsafe(
            { error: "Billing is disabled on this self-hosted Peal instance" },
            { status: 400 },
          );
        }

        if (stripeCredsLayer === null) {
          return HttpServerResponse.jsonUnsafe(
            { error: "Stripe API key is not configured on this server" },
            { status: 503 },
          );
        }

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
          Effect.provide(stripeCredsLayer),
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
  }),
);
