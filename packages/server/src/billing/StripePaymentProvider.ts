import type { StripeOpError } from "@distilled.cloud/stripe";
import * as StripeCredentials from "@distilled.cloud/stripe/Credentials";
import {
  CreateInvoiceitem,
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
import * as Predicate from "effect/Predicate";
import * as Ref from "effect/Ref";
import { ServerConfig } from "../config/ServerConfig.ts";
import {
  cancelStripeSubscriptionNow,
  isStripeAlreadyGoneError,
  settleStripeBalance,
} from "./StripeSettlement.ts";

const isStripeInvalidRequestOrBadRequestError = (error: StripeOpError): boolean =>
  error._tag === "InvalidRequestError" || error._tag === "BadRequest";

/**
 * Live domain `PaymentProvider` backed by `@distilled.cloud/stripe/stripe` over Effect `HttpClient`.
 * Implements 1-click self-serve cancel (immediate or at period end) and payment-method detachment.
 * Ending a subscription immediately and detaching cards first collect what the customer still owes.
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

        const creds = yield* requireStripeLayer();
        if (args.cancelImmediately) {
          yield* cancelStripeSubscriptionNow(args.stripeSubscriptionId).pipe(
            // A canceled subscription can still be read, so a retry finds its customer again.
            Effect.andThen(
              GetSubscription({ subscription_exposed_id: args.stripeSubscriptionId }).pipe(
                Effect.catchIf(isStripeAlreadyGoneError, () => Effect.succeed(null)),
              ),
            ),
            Effect.flatMap((ended) => {
              const customer = ended?.customer;
              const customerId = Predicate.isString(customer) ? customer : customer?.id;

              return customerId === undefined
                ? Effect.void
                : settleStripeBalance({
                    customerId,
                    subscriptionId: args.stripeSubscriptionId,
                    workspaceId: args.workspaceId,
                  });
            }),
            Effect.provide(creds),
            Effect.provideService(HttpClient.HttpClient, httpClient),
            Effect.mapError((err) => new PaymentSyncFailed({ reason: String(err) })),
          );
        } else {
          yield* UpdateSubscription({
            cancel_at_period_end: true,
            subscription_exposed_id: args.stripeSubscriptionId,
          }).pipe(
            Effect.provide(creds),
            Effect.provideService(HttpClient.HttpClient, httpClient),
            Effect.catchIf(isStripeAlreadyGoneError, () => Effect.void),
            Effect.catchIf(isStripeInvalidRequestOrBadRequestError, (updateErr) =>
              GetSubscription({
                subscription_exposed_id: args.stripeSubscriptionId,
              }).pipe(
                Effect.provide(creds),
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
            Effect.mapError((err) => new PaymentSyncFailed({ reason: String(err) })),
          );
        }

        return { canceled: true };
      }),
      createInvoiceItem: Effect.fn(function* (args) {
        if (!config.billingEnabled && Option.isNone(config.stripeApiKey)) {
          return { invoiceItemId: `ii_selfhosted_${args.idempotencyKey}` };
        }

        const creds = yield* requireStripeLayer();
        const item = yield* CreateInvoiceitem({
          amount: args.amountCents,
          currency: "usd",
          customer: args.stripeCustomerId,
          description: args.description,
          idempotencyKey: args.idempotencyKey,
          metadata: {
            ...(args.usageMonth !== undefined ? { usageMonth: args.usageMonth } : {}),
            workspaceId: args.workspaceId,
          },
        }).pipe(
          Effect.provide(creds),
          Effect.provideService(HttpClient.HttpClient, httpClient),
          Effect.mapError((err) => new PaymentSyncFailed({ reason: String(err) })),
        );

        return { invoiceItemId: item.id };
      }),
      detachPaymentMethods: Effect.fn(function* (args) {
        if (!config.billingEnabled && Option.isNone(config.stripeApiKey)) {
          return { detachedCount: 0 };
        }

        const creds = yield* requireStripeLayer();
        // Once the card is gone nothing can collect the X usage billed so far.
        yield* settleStripeBalance({
          customerId: args.stripeCustomerId,
          subscriptionId: null,
          workspaceId: args.workspaceId,
        }).pipe(
          Effect.provide(creds),
          Effect.provideService(HttpClient.HttpClient, httpClient),
          Effect.mapError((err) => new PaymentSyncFailed({ reason: String(err) })),
        );
        const listed = yield* GetCustomerPaymentMethods({
          customer: args.stripeCustomerId,
          limit: 100,
        }).pipe(
          Effect.provide(creds),
          Effect.provideService(HttpClient.HttpClient, httpClient),
          Effect.catchIf(isStripeAlreadyGoneError, () =>
            Effect.succeed({ data: [] as readonly { readonly id: string }[] }),
          ),
          Effect.mapError((err) => new PaymentSyncFailed({ reason: String(err) })),
        );

        let detachedCount = 0;
        yield* Effect.forEach(
          listed.data ?? [],
          (pm) =>
            CreatePaymentMethodDetach({ payment_method: pm.id }).pipe(
              Effect.provide(creds),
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
              Effect.mapError((err) => new PaymentSyncFailed({ reason: String(err) })),
            ),
          { concurrency: 4, discard: true },
        );

        return { detachedCount };
      }),
    };
  }),
);

export interface RecordedPaymentAction {
  readonly amountCents?: number;
  readonly idempotencyKey?: string;
  readonly kind: "cancelSubscription" | "createInvoiceItem" | "detachPaymentMethods";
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
      createInvoiceItem: Effect.fn(function* (args) {
        const entry: RecordedPaymentAction = {
          amountCents: args.amountCents,
          idempotencyKey: args.idempotencyKey,
          kind: "createInvoiceItem",
          targetId: args.stripeCustomerId,
          workspaceId: args.workspaceId,
        };
        yield* Ref.update(actionsRef, (items) => [...items, entry]);

        return { invoiceItemId: `ii_mem_${args.idempotencyKey}` };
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
