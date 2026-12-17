import * as StripeCredentials from "@distilled.cloud/stripe/Credentials";
import {
  CreatePaymentMethodDetach,
  DeleteSubscription,
  GetCustomerPaymentMethods,
  UpdateSubscription,
} from "@distilled.cloud/stripe/stripe";
import { PaymentProvider, PaymentSyncFailed } from "@peal/domain";
import * as Effect from "effect/Effect";
import * as HttpClient from "effect/http/HttpClient";
import type * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import type * as Redacted from "effect/Redacted";
import * as Ref from "effect/Ref";
import { ServerConfig } from "../config/ServerConfig.ts";

const runStripe =
  (httpClient: HttpClient.HttpClient, creds: Layer.Layer<StripeCredentials.Credentials>) =>
  <A, E>(
    effect: Effect.Effect<A, E, StripeCredentials.Credentials | HttpClient.HttpClient>,
  ): Effect.Effect<A, PaymentSyncFailed> =>
    effect.pipe(
      Effect.provide(creds),
      Effect.provideService(HttpClient.HttpClient, httpClient),
      Effect.mapError((err) => new PaymentSyncFailed({ reason: String(err) })),
    );

/**
 * Cancels a Stripe subscription (immediately or at period end) using `@distilled.cloud/stripe`.
 */
export const cancelStripeSubscription = (input: {
  readonly apiKey: Redacted.Redacted<string>;
  readonly cancelImmediately: boolean;
  readonly httpClient: HttpClient.HttpClient;
  readonly stripeSubscriptionId: string;
}): Effect.Effect<void, PaymentSyncFailed> => {
  const run = runStripe(input.httpClient, StripeCredentials.credentials({ apiKey: input.apiKey }));

  return input.cancelImmediately
    ? Effect.asVoid(
        run(DeleteSubscription({ subscription_exposed_id: input.stripeSubscriptionId })),
      )
    : Effect.asVoid(
        run(
          UpdateSubscription({
            cancel_at_period_end: true,
            subscription_exposed_id: input.stripeSubscriptionId,
          }),
        ),
      );
};

/**
 * Lists and detaches all saved Stripe payment methods for a customer.
 */
export const detachStripePaymentMethods = (input: {
  readonly apiKey: Redacted.Redacted<string>;
  readonly httpClient: HttpClient.HttpClient;
  readonly stripeCustomerId: string;
}): Effect.Effect<number, PaymentSyncFailed> =>
  Effect.gen(function* () {
    const run = runStripe(
      input.httpClient,
      StripeCredentials.credentials({ apiKey: input.apiKey }),
    );
    const listed = yield* run(
      GetCustomerPaymentMethods({
        customer: input.stripeCustomerId,
        limit: 100,
      }),
    );

    const methods = listed.data ?? [];

    yield* Effect.forEach(
      methods,
      (pm) => run(CreatePaymentMethodDetach({ payment_method: pm.id })),
      { concurrency: 4 },
    );

    return methods.length;
  });

/**
 * Live domain `PaymentProvider` backed by `@distilled.cloud/stripe/stripe` over Effect `HttpClient`.
 * Implements 1-click self-serve cancel (immediate or at period end) and payment-method detachment.
 */
export const StripePaymentProviderLive = PaymentProvider.toLayer(
  Effect.gen(function* () {
    const config = yield* ServerConfig;
    const httpClient = yield* HttpClient.HttpClient;

    const requireStripeApiKey = (): Effect.Effect<Redacted.Redacted<string>, PaymentSyncFailed> =>
      Option.isSome(config.stripeApiKey)
        ? Effect.succeed(config.stripeApiKey.value)
        : Effect.fail(new PaymentSyncFailed({ reason: "STRIPE_API_KEY is not configured" }));

    return {
      cancelSubscription: Effect.fn(function* (args) {
        if (!config.billingEnabled && Option.isNone(config.stripeApiKey)) {
          return { canceled: true };
        }

        const apiKey = yield* requireStripeApiKey();
        yield* cancelStripeSubscription({
          apiKey,
          cancelImmediately: args.cancelImmediately,
          httpClient,
          stripeSubscriptionId: args.stripeSubscriptionId,
        });

        return { canceled: true };
      }),
      detachPaymentMethods: Effect.fn(function* (args) {
        if (!config.billingEnabled && Option.isNone(config.stripeApiKey)) {
          return { detachedCount: 0 };
        }

        const apiKey = yield* requireStripeApiKey();
        const detachedCount = yield* detachStripePaymentMethods({
          apiKey,
          httpClient,
          stripeCustomerId: args.stripeCustomerId,
        });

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
        yield* Ref.update(actionsRef, (items) => [
          ...items,
          {
            kind: "cancelSubscription" as const,
            targetId: args.stripeSubscriptionId,
            workspaceId: args.workspaceId,
          },
        ]);

        return { canceled: true };
      }),
      detachPaymentMethods: Effect.fn(function* (args) {
        yield* Ref.update(actionsRef, (items) => [
          ...items,
          {
            kind: "detachPaymentMethods" as const,
            targetId: args.stripeCustomerId,
            workspaceId: args.workspaceId,
          },
        ]);

        return { detachedCount: 1 };
      }),
    }),
  );

  return {
    getActions: () => Ref.get(actionsRef),
    layer,
  };
};
