import type { StripeOpContext, StripeOpError } from "@distilled.cloud/stripe";
import type { CheckoutSession, Subscription } from "@distilled.cloud/stripe/stripe";
import {
  CreateCheckoutSessionExpire,
  GetCheckoutSession,
  GetSubscription,
} from "@distilled.cloud/stripe/stripe";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import type { OperationalStoreError } from "../db/OperationalStore.ts";
import { OperationalStore } from "../db/OperationalStore.ts";
import {
  idOf,
  isStripeAlreadyGoneError,
  isTerminalSubscriptionStatus,
} from "./StripeSettlement.ts";

/** The audit entry that names the Checkout session Peal opened last for a workspace. */
export const CHECKOUT_STARTED_ACTION = "billing.checkout_started";

const AUDIT_EVENTS_READ = 500;

const decodeCheckoutMetadata = Schema.decodeOption(
  Schema.fromJsonString(Schema.Struct({ sessionId: Schema.String })),
);

const findLatestCheckout = (
  workspaceId: string,
): Effect.Effect<string | null, OperationalStoreError, OperationalStore> =>
  Effect.gen(function* () {
    const store = yield* OperationalStore;
    const events = yield* store.listAuditEvents(workspaceId, AUDIT_EVENTS_READ);
    const latest = events.find((event) => event.action === CHECKOUT_STARTED_ACTION);

    return latest === undefined
      ? null
      : (Option.getOrNull(decodeCheckoutMetadata(latest.metadataJson))?.sessionId ?? null);
  });

/** The subscription a paid Checkout session started, or `null` when there is none or it has ended. */
const readStartedSubscription = (
  session: CheckoutSession,
): Effect.Effect<Subscription | null, StripeOpError, StripeOpContext> =>
  Effect.gen(function* () {
    const subscriptionId = idOf(session.subscription);
    if (subscriptionId === null) {
      return null;
    }
    const subscription = yield* GetSubscription({ subscription_exposed_id: subscriptionId });

    return isTerminalSubscriptionStatus(subscription.status) ? null : subscription;
  });

/**
 * Closes the Checkout page Peal opened last for a workspace, so nobody can pay on it any more.
 * Returns the subscription when somebody already did. The webhook can be minutes behind, so the
 * billing row may not name that subscription yet.
 */
export const closeLatestCheckout = (
  workspaceId: string,
): Effect.Effect<
  Subscription | null,
  OperationalStoreError | StripeOpError,
  OperationalStore | StripeOpContext
> =>
  Effect.gen(function* () {
    const sessionId = yield* findLatestCheckout(workspaceId);
    if (sessionId === null) {
      return null;
    }
    const session = yield* GetCheckoutSession({ session: sessionId });
    if (session.status !== "open") {
      return yield* readStartedSubscription(session);
    }

    return yield* CreateCheckoutSessionExpire({ session: sessionId }).pipe(
      Effect.as(null),
      // Stripe refuses to close a session that was paid a moment ago.
      Effect.catchTag("InvalidRequestError", (refusal) =>
        GetCheckoutSession({ session: sessionId }).pipe(
          Effect.flatMap((current) =>
            current.status === "open" ? Effect.fail(refusal) : readStartedSubscription(current),
          ),
        ),
      ),
    );
  }).pipe(
    Effect.catchIf(
      (error): error is StripeOpError =>
        error._tag !== "OperationalStoreError" && isStripeAlreadyGoneError(error),
      () => Effect.succeed(null),
    ),
  );
