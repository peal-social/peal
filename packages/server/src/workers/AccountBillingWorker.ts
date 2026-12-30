import * as StripeCredentials from "@distilled.cloud/stripe/Credentials";
import { GetPrice, GetSubscription, UpdateSubscription } from "@distilled.cloud/stripe/stripe";
import { planSubscriptionQuantity } from "@peal/shared/Pricing";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as HttpClient from "effect/http/HttpClient";
import * as Option from "effect/Option";
import {
  isStripeAlreadyGoneError,
  readStripeInvoiceStanding,
} from "../billing/StripeSettlement.ts";
import { ServerConfig } from "../config/ServerConfig.ts";
import type { ScaleSubscriptionRecord } from "../db/OperationalStore.ts";
import { OperationalStore } from "../db/OperationalStore.ts";
import { PublicHttp } from "../outbound/PublicHttp.ts";
import {
  catchAndWarnWorkerFailure,
  isolateWorkerItemDefect,
  orElseWarnWorkerFailure,
  warnWorkerFailure,
} from "./WorkerMetrics.ts";

/** How long a quantity confirmed with Stripe is trusted before it is read again. */
const RECHECK_AFTER_MS = 60 * 60 * 1000;

const BILLABLE_STATUSES: ReadonlySet<string> = new Set(["active", "past_due", "trialing"]);

interface ConfirmedQuantity {
  readonly confirmedAtMs: number;
  readonly quantity: number;
}

const defaultConfirmedQuantities = new Map<string, ConfirmedQuantity>();

/**
 * Quantities already confirmed with Stripe, by subscription ID, so an unchanged workspace costs one
 * Stripe read an hour. Only a cache: after a restart the worker reads Stripe again.
 */
export const ConfirmedQuantityStore = Context.Reference<Map<string, ConfirmedQuantity>>(
  "Peal/AccountBilling/ConfirmedQuantityStore",
  { defaultValue: () => defaultConfirmedQuantities },
);

const defaultCheckedPrices = new Map<string, number>();

/** When each Scale price was last read from Stripe, by price ID. Only a cache, as above. */
export const CheckedPriceStore = Context.Reference<Map<string, number>>(
  "Peal/AccountBilling/CheckedPriceStore",
  { defaultValue: () => defaultCheckedPrices },
);

/** The Axiom monitor for this alert looks for the same words. See `telemetry.stack.ts`. */
export const FLAT_SCALE_PRICE_MESSAGE =
  "Scale is on a flat Stripe price, so accounts past the included ones are not billed";

const alertFlatScalePrice = (context: { readonly reason: string; readonly workspaceId?: string }) =>
  warnWorkerFailure({
    message: FLAT_SCALE_PRICE_MESSAGE,
    operation: "flat_scale_price",
    severity: "Error",
    worker: "account-billing",
    ...context,
  });

/**
 * Reads the price new Scale plans are sold at, on the first run after a start and every hour after.
 * Nothing else would notice a flat one before a customer connects more accounts than are included.
 */
const checkScalePrice = (priceId: string, nowMs: number) =>
  Effect.gen(function* () {
    const checked = yield* CheckedPriceStore;
    const checkedAtMs = checked.get(priceId);
    if (checkedAtMs !== undefined && nowMs - checkedAtMs < RECHECK_AFTER_MS) {
      return;
    }

    const price = yield* GetPrice({ price: priceId });
    checked.set(priceId, nowMs);
    if (price.billing_scheme !== "tiered") {
      yield* alertFlatScalePrice({
        reason: `Point STRIPE_PRICE_SCALE at a graduated tiered price: ${priceId} is not one`,
      });
    }
  }).pipe(
    catchAndWarnWorkerFailure({
      message: "Failed to read the Scale price from Stripe",
      operation: "check_scale_price",
      worker: "account-billing",
    }),
  );

export interface AccountBillingSummary {
  readonly failed: number;
  readonly scanned: number;
  readonly updated: number;
}

type SyncOutcome = "failed" | "unchanged" | "updated";

const idleSummary: AccountBillingSummary = { failed: 0, scanned: 0, updated: 0 };

/**
 * Sets the Stripe quantity of every Scale subscription to its connected account count, so accounts
 * past the included ones are billed and disconnected ones are credited, both prorated. Accounts are
 * only credited for a period that was paid.
 *
 * It writes the absolute count rather than reacting to each connect or disconnect. A missed event, a
 * failed Stripe call, or a restart is corrected on the next cycle and can't be billed twice.
 */
export const runAccountBillingOnce: Effect.Effect<AccountBillingSummary, never, OperationalStore> =
  Effect.gen(function* () {
    const maybeConfig = yield* Effect.serviceOption(ServerConfig);
    const maybePublicHttp = yield* Effect.serviceOption(PublicHttp);

    if (
      Option.isNone(maybeConfig) ||
      Option.isNone(maybePublicHttp) ||
      !maybeConfig.value.billingEnabled ||
      Option.isNone(maybeConfig.value.stripeApiKey)
    ) {
      return idleSummary;
    }

    const store = yield* OperationalStore;
    const confirmed = yield* ConfirmedQuantityStore;
    const nowMs = yield* Clock.currentTimeMillis;
    const credentials = StripeCredentials.credentials({
      apiKey: maybeConfig.value.stripeApiKey.value,
    });
    const { client } = maybePublicHttp.value;

    if (Option.isSome(maybeConfig.value.stripePriceScale)) {
      yield* checkScalePrice(maybeConfig.value.stripePriceScale.value, nowMs).pipe(
        Effect.provide(credentials),
        Effect.provideService(HttpClient.HttpClient, client),
      );
    }

    const subscriptions = yield* store.listScaleSubscriptions.pipe(
      orElseWarnWorkerFailure({
        fallback: (): readonly ScaleSubscriptionRecord[] | null => null,
        message: "Failed to list Scale subscriptions for account billing",
        operation: "list_scale_subscriptions",
        worker: "account-billing",
      }),
    );

    if (subscriptions === null) {
      return { ...idleSummary, failed: 1 };
    }

    const liveIds = new Set(subscriptions.map((record) => record.stripeSubscriptionId));
    for (const subscriptionId of confirmed.keys()) {
      if (!liveIds.has(subscriptionId)) {
        confirmed.delete(subscriptionId);
      }
    }

    const syncSubscription = (record: ScaleSubscriptionRecord): Effect.Effect<SyncOutcome> =>
      Effect.gen(function* () {
        const quantity = planSubscriptionQuantity("scale", record.connectedAccounts);
        const known = confirmed.get(record.stripeSubscriptionId);

        if (known?.quantity === quantity && nowMs - known.confirmedAtMs < RECHECK_AFTER_MS) {
          return "unchanged" as const;
        }

        const confirm = Effect.sync(() => {
          confirmed.set(record.stripeSubscriptionId, { confirmedAtMs: nowMs, quantity });
        });

        const live = yield* GetSubscription({
          subscription_exposed_id: record.stripeSubscriptionId,
        }).pipe(Effect.catchIf(isStripeAlreadyGoneError, () => Effect.succeed(null)));
        const item = live?.items.data[0];

        if (live === null || item === undefined || !BILLABLE_STATUSES.has(live.status)) {
          yield* confirm;

          return "unchanged" as const;
        }

        // A flat price is multiplied by the quantity: 150 accounts would cost $14,850, not $149.
        if (item.price.billing_scheme !== "tiered") {
          yield* confirm;

          if (quantity > 1) {
            yield* alertFlatScalePrice({
              reason: "Move the subscription to the tiered Scale price",
              workspaceId: record.workspaceId,
            });
          }

          return "unchanged" as const;
        }

        const billedQuantity = item.quantity ?? 1;
        if (billedQuantity === quantity) {
          yield* confirm;

          return "unchanged" as const;
        }

        // Stripe credits the rest of the period even when nobody paid for it. While an invoice is
        // unpaid the quantity waits for a later cycle: lowering it without a credit would charge an
        // account that comes back twice once the invoice is paid.
        const standing =
          quantity < billedQuantity
            ? yield* readStripeInvoiceStanding(record.stripeSubscriptionId)
            : "paidUp";
        if (standing === "owing") {
          return "unchanged" as const;
        }

        yield* UpdateSubscription({
          items: [{ id: item.id, quantity }],
          // `nothingOwed` is a voided invoice: the period was free, so there is nothing to give back.
          proration_behavior: standing === "paidUp" ? "create_prorations" : "none",
          subscription_exposed_id: record.stripeSubscriptionId,
        });
        yield* confirm;

        return "updated" as const;
      }).pipe(
        Effect.provide(credentials),
        Effect.provideService(HttpClient.HttpClient, client),
        orElseWarnWorkerFailure({
          fallback: () => "failed" as const,
          message: "Failed to update the billed account quantity in Stripe",
          operation: "sync_account_quantity",
          worker: "account-billing",
          workspaceId: record.workspaceId,
        }),
        isolateWorkerItemDefect({
          entityId: record.workspaceId,
          fallback: () => "failed" as const,
          message: "Account billing sync crashed for one workspace",
          operation: "sync_account_quantity_defect",
          worker: "account-billing",
        }),
      );

    const outcomes = yield* Effect.forEach(subscriptions, syncSubscription, { concurrency: 4 });

    return {
      failed: outcomes.filter((outcome) => outcome === "failed").length,
      scanned: outcomes.length,
      updated: outcomes.filter((outcome) => outcome === "updated").length,
    };
  });
