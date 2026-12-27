import type { StripeOpError } from "@distilled.cloud/stripe";
import * as StripeCredentials from "@distilled.cloud/stripe/Credentials";
import {
  CreatePaymentMethodDetach,
  GetCustomerPaymentMethods,
  GetSubscription,
  UpdateSubscription,
} from "@distilled.cloud/stripe/stripe";
import { PaymentProvider, PaymentSyncFailed } from "@peal/domain";
import * as Effect from "effect/Effect";
import * as HttpClient from "effect/http/HttpClient";
import type * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Ref from "effect/Ref";
import { ServerConfig } from "../config/ServerConfig.ts";
import { cancelStripeSubscriptionNow, isStripeAlreadyGoneError } from "./StripeSettlement.ts";

const isStripeInvalidRequestOrBadRequestError = (error: StripeOpError): boolean =>
  error._tag === "InvalidRequestError" || error._tag === "BadRequest";

/**
 * Live domain `PaymentProvider` backed by `@distilled.cloud/stripe/stripe` over Effect `HttpClient`.
 * Implements 1-click self-serve cancel (immediate or at period end) and payment-method detachment.
 * Neither ending a subscription immediately nor detaching cards charges anything.
 */
export const StripePaymentProviderLive = PaymentProvider.toLayer(
  Effect.gen(function* () {
    const config = yield* ServerConfig;
    const httpClient = yield* HttpClient.HttpClient;

    const cachedStripeLayer: Layer.Layer<StripeCredentials.Credentials> | null = Option.isSome(
      config.stripeApiKey,
    )
      ? StripeCredentials.credentials({
          apiKey: config.stripeApiKey.value,
        })
      : null;

    const requireStripeLayer = (): Effect.Effect<
      Layer.Layer<StripeCredentials.Credentials>,
      PaymentSyncFailed
    > =>
      cachedStripeLayer !== null
        ? Effect.succeed(cachedStripeLayer)
        : Effect.fail(
            new PaymentSyncFailed({
              reason: "STRIPE_API_KEY is not configured",
            }),
          );

    return {
      cancelSubscription: Effect.fn(function* (args) {
        if (!config.billingEnabled && Option.isNone(config.stripeApiKey)) {
          return { canceled: true };
        }

        const credentials = yield* requireStripeLayer();
        if (args.cancelImmediately) {
          yield* cancelStripeSubscriptionNow(args.stripeSubscriptionId).pipe(
            Effect.provide(credentials),
            Effect.provideService(HttpClient.HttpClient, httpClient),
            Effect.mapError((error) => new PaymentSyncFailed({ reason: String(error) })),
          );
        } else {
          yield* UpdateSubscription({
            cancel_at_period_end: true,
            subscription_exposed_id: args.stripeSubscriptionId,
          }).pipe(
            Effect.provide(credentials),
            Effect.provideService(HttpClient.HttpClient, httpClient),
            Effect.catchIf(isStripeAlreadyGoneError, () => Effect.void),
            Effect.catchIf(isStripeInvalidRequestOrBadRequestError, (updateErr) =>
              GetSubscription({
                subscription_exposed_id: args.stripeSubscriptionId,
              }).pipe(
                Effect.provide(credentials),
                Effect.provideService(HttpClient.HttpClient, httpClient),
                Effect.catchIf(isStripeAlreadyGoneError, () =>
                  Effect.succeed({ status: "canceled" as const }),
                ),
                Effect.flatMap((sub) =>
                  sub.status === "canceled" || sub.status === "incomplete_expired"
                    ? Effect.void
                    : Effect.fail(updateErr),
                ),
              ),
            ),
            Effect.mapError((error) => new PaymentSyncFailed({ reason: String(error) })),
          );
        }

        return { canceled: true };
      }),
      detachPaymentMethods: Effect.fn(function* (args) {
        if (!config.billingEnabled && Option.isNone(config.stripeApiKey)) {
          return { detachedCount: 0 };
        }

        const credentials = yield* requireStripeLayer();
        const listed = yield* GetCustomerPaymentMethods({
          customer: args.stripeCustomerId,
          limit: 100,
        }).pipe(
          Effect.provide(credentials),
          Effect.provideService(HttpClient.HttpClient, httpClient),
          Effect.catchIf(isStripeAlreadyGoneError, () =>
            Effect.succeed({ data: [] as readonly { readonly id: string }[] }),
          ),
          Effect.mapError((error) => new PaymentSyncFailed({ reason: String(error) })),
        );

        let detachedCount = 0;
        yield* Effect.forEach(
          listed.data ?? [],
          (pm) =>
            CreatePaymentMethodDetach({ payment_method: pm.id }).pipe(
              Effect.provide(credentials),
              Effect.provideService(HttpClient.HttpClient, httpClient),
              Effect.as(true),
              Effect.catchIf(isStripeAlreadyGoneError, () => Effect.succeed(false)),
              Effect.tap((detached) =>
                Effect.sync(() => {
                  if (detached) {
                    detachedCount += 1;
                  }
                }),
              ),
              Effect.mapError((error) => new PaymentSyncFailed({ reason: String(error) })),
            ),
          { concurrency: 4, discard: true },
        );

        return { detachedCount };
      }),
    };
  }),
);

export interface RecordedPaymentAction {
  readonly kind: "cancelSubscription" | "detachPaymentMethods";
  readonly targetId: string;
  readonly workspaceId: string;
}

/**
 * In-memory `PaymentProvider` layer for local development, self-hosting, and tests.
 */
export const makePaymentProviderMemory = () => {
  const actionsRef = Ref.makeUnsafe<readonly RecordedPaymentAction[]>([]);

  const layer = PaymentProvider.toLayer(
    Effect.succeed({
      cancelSubscription: Effect.fn(function* (args) {
        const entry: RecordedPaymentAction = {
          kind: "cancelSubscription",
          targetId: args.stripeSubscriptionId,
          workspaceId: args.workspaceId,
        };
        yield* Ref.update(actionsRef, (items) => [...items, entry]);

        return { canceled: true };
      }),
      detachPaymentMethods: Effect.fn(function* (args) {
        const entry: RecordedPaymentAction = {
          kind: "detachPaymentMethods",
          targetId: args.stripeCustomerId,
          workspaceId: args.workspaceId,
        };
        yield* Ref.update(actionsRef, (items) => [...items, entry]);

        return { detachedCount: 1 };
      }),
    }),
  );

  return {
    getActions: () => Ref.get(actionsRef),
    layer,
  };
};
