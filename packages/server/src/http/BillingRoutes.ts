import * as StripeCredentials from "@distilled.cloud/stripe/Credentials";
import { CreateBillingPortalSession, CreateCheckoutSession } from "@distilled.cloud/stripe/stripe";
import * as Effect from "effect/Effect";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpRouter from "effect/http/HttpRouter";
import * as HttpServerResponse from "effect/http/HttpServerResponse";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { AuthService } from "../auth/AuthService.ts";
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

const CheckoutRequestSchema = Schema.Struct({
  cancelUrl: Schema.optional(Schema.String),
  successUrl: Schema.optional(Schema.String),
  tier: PaidPlanTierSchema,
});

const PortalRequestSchema = Schema.Struct({
  returnUrl: Schema.optional(Schema.String),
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

        if (Option.isNone(config.stripeApiKey)) {
          return HttpServerResponse.jsonUnsafe(
            { error: "Stripe API key is not configured on this server" },
            { status: 503 },
          );
        }

        const body = yield* readBoundedJsonBody(request, CheckoutRequestSchema);
        let priceIdOpt = config.stripePriceScale;
        if (body.tier === "pro") {
          priceIdOpt = config.stripePricePro;
        } else if (body.tier === "agency") {
          priceIdOpt = config.stripePriceAgency;
        }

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

        const billing = yield* store
          .getWorkspaceBilling(workspaceId)
          .pipe(Effect.orElseSucceed(() => null));

        const stripeCreds = StripeCredentials.credentials({
          apiKey: config.stripeApiKey.value,
        });

        const session = yield* CreateCheckoutSession({
          cancel_url: cancelUrl,
          client_reference_id: workspaceId,
          ...(billing?.stripeCustomerId !== null && billing?.stripeCustomerId !== undefined
            ? { customer: billing.stripeCustomerId }
            : {}),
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
          Effect.provide(stripeCreds),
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

        if (Option.isNone(config.stripeApiKey)) {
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

        const billing = yield* store
          .getWorkspaceBilling(workspaceId)
          .pipe(Effect.orElseSucceed(() => null));

        if (billing === null || billing.stripeCustomerId === null) {
          return HttpServerResponse.jsonUnsafe(
            { error: "No active Stripe customer exists for this workspace yet" },
            { status: 400 },
          );
        }

        const stripeCreds = StripeCredentials.credentials({
          apiKey: config.stripeApiKey.value,
        });

        const portalSession = yield* CreateBillingPortalSession({
          customer: billing.stripeCustomerId,
          return_url: returnUrl,
        }).pipe(
          Effect.provide(stripeCreds),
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
