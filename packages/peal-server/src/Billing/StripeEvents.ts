import { Retry, Webhooks } from "@distilled.cloud/stripe";
import { GetCoreEvent, GetCustomer, GetSetupIntent } from "@distilled.cloud/stripe/stripe";
import * as Cause from "effect/Cause";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import { RecordCreditProblem } from "peal-domain-billing/CreditProblem/RecordCreditProblem.command";
import { SubscriptionStatus } from "peal-domain-billing/Customer/Subscription";
import { InternalApi as BillingInternalApi } from "peal-domain-billing/InternalApi.api";
import { CalendarMonth } from "peal-domain-billing/Period/Period.id";
import { LegacyPlan, type PaidPlan } from "peal-domain-billing/Plan";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import {
  billingAccountGroupIdentify,
  makeEvent,
  safeToken,
  workspaceEnvelope,
  workspaceGroupIdentify,
} from "../ProductAnalytics/Catalogue.ts";
import { telemetryAttributesOf } from "../ProductAnalytics/Correlation.ts";
import { emitProductEvents } from "../ProductAnalytics/DomainEvents.ts";
import { activatePayAsYouGoSubscription } from "./Checkout.ts";
import {
  ChargeRefundedObject,
  CheckoutSessionObject,
  CustomerObject,
  InvoiceObject,
  MeterErrorReport,
  RefundObject,
  SetupIntentObject,
  SnapshotEvent,
  SubscriptionObject,
  ThinNotification,
  customerKey,
  idOf,
} from "./ProviderEvent.ts";
import { type StripeSettings, stripeClient } from "./StripeSettings.ts";

/** How a delivery is answered: 200 once handled (or ignored), 400 when refused, 503 so the provider sends it again. */
export type Delivery = { readonly status: 200 | 400 | 503; readonly outcome: string };

const handled = (outcome: string): Delivery => ({ status: 200, outcome });

/** The snapshot events the server reads. Every other type it is sent is answered 200 and left alone. */
export const snapshotEvents = [
  "checkout.session.completed",
  "customer.subscription.created",
  "customer.subscription.updated",
  "customer.subscription.deleted",
  "customer.subscription.paused",
  "customer.subscription.resumed",
  "invoice.paid",
  "invoice.payment_failed",
  "charge.refunded",
  "refund.failed",
] as const;

/** The thin events the server reads: a meter's usage reports had errors. */
export const thinEvents = [
  "v1.billing.meter.error_report_triggered",
  "v1.billing.meter.no_meter_found",
] as const;

const instant = (seconds: number) => DateTime.makeUnsafe(seconds * 1000);

/**
 * The plan a subscription's prices buy: per-social-account pricing when
 * the social accounts' price is among them, else a legacy plan's by its
 * lookup key (`<prefix>_<plan>_monthly` or `_yearly`), else null: a price
 * this server does not list, and the model keeps the plan it holds.
 */
export const planOf = (
  settings: StripeSettings,
  lookupKeys: ReadonlyArray<string | null | undefined>,
): PaidPlan | null => {
  if (lookupKeys.includes(settings.lookupKeys.accounts)) return "payAsYouGo";
  return (
    LegacyPlan.literals.find((plan) =>
      lookupKeys.some(
        (key) =>
          key === `${settings.prefix}_${plan}_monthly` ||
          key === `${settings.prefix}_${plan}_yearly`,
      ),
    ) ?? null
  );
};

/**
 * A read of the provider's, made while a delivery waits: one attempt,
 * bounded at 20 seconds, as before. A read that fails answers the delivery
 * 503, and the provider sends it again.
 */
const read =
  (settings: StripeSettings) =>
  <A, E, R>(effect: Effect.Effect<A, E, R>) =>
    effect.pipe(Retry.none, Effect.timeout("20 seconds"), Effect.provide(stripeClient(settings)));

const decodeWorkspace = Schema.decodeUnknownOption(WorkspaceId);
const decodeStatus = Schema.decodeUnknownOption(SubscriptionStatus);

/**
 * Peal's customer a provider's customer pays as: the metadata the server
 * set on the subscription when it opened the checkout, else on the
 * provider's customer, read back. None when neither names one (a
 * subscription made by hand at the provider): left alone, as before.
 */
const customerOf = (
  settings: StripeSettings,
  providerCustomerId: string,
  metadata: Readonly<Record<string, string>> | null | undefined,
) =>
  Effect.gen(function* () {
    const named = decodeWorkspace(metadata?.[customerKey]);
    if (Option.isSome(named)) return named;
    const customer = yield* GetCustomer({ customer: providerCustomerId }).pipe(read(settings));
    const decoded = Schema.decodeUnknownOption(CustomerObject)(customer);
    return Option.flatMap(decoded, ({ metadata: own }) => decodeWorkspace(own?.[customerKey]));
  });

/** The command id of what an event records: the provider's event id, so a delivery sent again applies once. */
const commandIdOf = (eventId: string) => `stripe:${eventId}`;

/** Turns one verified snapshot event into the model's command, and sends it. */
const dispatch = (settings: StripeSettings, event: typeof SnapshotEvent.Type) =>
  Effect.gen(function* () {
    const billing = yield* BillingInternalApi.Client;
    const options = { commandId: commandIdOf(event.id) };
    yield* Effect.annotateCurrentSpan(
      telemetryAttributesOf({ stripeEventId: event.id, surface: "webhook" }),
    );
    if (event.type === "checkout.session.completed") {
      const decoded = Schema.decodeUnknownOption(CheckoutSessionObject)(event.data.object);
      if (Option.isNone(decoded)) return handled("unreadable");
      const session = decoded.value;
      if (session.mode !== "setup") return handled("ignored");
      if (session.customer === undefined || session.customer === null) return handled("noCustomer");
      const providerCustomerId = idOf(session.customer);
      const customerId = yield* customerOf(settings, providerCustomerId, session.metadata);
      if (Option.isNone(customerId)) return handled("noCustomer");
      if (session.setup_intent === undefined || session.setup_intent === null)
        return handled("unreadable");
      const setupRaw = yield* GetSetupIntent({ intent: idOf(session.setup_intent) }).pipe(
        read(settings),
      );
      const setupIntent = Schema.decodeOption(SetupIntentObject)(setupRaw);
      if (
        Option.isNone(setupIntent) ||
        setupIntent.value.payment_method === undefined ||
        setupIntent.value.payment_method === null
      )
        return handled("unreadable");
      const created = yield* activatePayAsYouGoSubscription(settings, {
        customerId: customerId.value,
        providerCustomerId,
        paymentMethodId: idOf(setupIntent.value.payment_method),
        orderId: session.metadata?.["orderId"] ?? session.id,
        occurredAtMs: event.created * 1000,
      }).pipe(read(settings));
      const subscription = Schema.decodeUnknownOption(SubscriptionObject)(created);
      const status = Option.flatMap(subscription, (s) => decodeStatus(s.status));
      if (Option.isSome(subscription) && Option.isSome(status)) {
        const plan = planOf(
          settings,
          subscription.value.items.data.map(({ price }) => price.lookup_key),
        );
        yield* Effect.annotateCurrentSpan(
          telemetryAttributesOf({
            workspaceId: customerId.value,
            billingAccountId: customerId.value,
            plan: plan ?? undefined,
            stripeCustomerId: providerCustomerId,
            stripeSubscriptionId: subscription.value.id,
          }),
        );
        yield* billing.RecordSubscription(
          {
            customerId: customerId.value,
            subscriptionId: subscription.value.id,
            plan,
            status: status.value,
            occurredAt: instant(event.created),
            providerCustomerId,
            startedAt:
              subscription.value.start_date === undefined || subscription.value.start_date === null
                ? null
                : instant(subscription.value.start_date),
          },
          options,
        );
      }
      return handled("checkoutSetup");
    }
    if (event.type.startsWith("customer.subscription.")) {
      const decoded = Schema.decodeUnknownOption(SubscriptionObject)(event.data.object);
      if (Option.isNone(decoded)) return handled("unreadable");
      const subscription = decoded.value;
      const status = decodeStatus(subscription.status);
      if (Option.isNone(status)) return handled("unknownStatus");
      const providerCustomerId = idOf(subscription.customer);
      const customerId = yield* customerOf(settings, providerCustomerId, subscription.metadata);
      if (Option.isNone(customerId)) return handled("noCustomer");
      const plan = planOf(
        settings,
        subscription.items.data.map(({ price }) => price.lookup_key),
      );
      yield* Effect.annotateCurrentSpan(
        telemetryAttributesOf({
          workspaceId: customerId.value,
          billingAccountId: customerId.value,
          plan: plan ?? undefined,
          stripeCustomerId: providerCustomerId,
          stripeSubscriptionId: subscription.id,
        }),
      );
      yield* billing.RecordSubscription(
        {
          customerId: customerId.value,
          subscriptionId: subscription.id,
          plan,
          status: status.value,
          occurredAt: instant(event.created),
          providerCustomerId,
          startedAt:
            subscription.start_date === undefined || subscription.start_date === null
              ? null
              : instant(subscription.start_date),
        },
        options,
      );
      yield* emitProductEvents(
        [
          makeEvent(
            "billing_subscription_changed",
            workspaceEnvelope({
              workspaceId: customerId.value,
              billingAccountId: customerId.value,
              eventId: `stripe:${event.id}`,
              commandId: commandIdOf(event.id),
              surface: "webhook",
            }),
            {
              stripe_event_type: safeToken(event.type),
              stripe_customer_id: safeToken(providerCustomerId),
              stripe_subscription_id: safeToken(subscription.id),
              plan: safeToken(plan ?? "unknown"),
              status: safeToken(status.value),
            },
          ),
        ],
        [
          billingAccountGroupIdentify({
            billingAccountId: customerId.value,
            stripeCustomerId: providerCustomerId,
            stripeSubscriptionId: subscription.id,
            plan: plan ?? undefined,
            subscriptionStatus: status.value,
            eventId: `stripe:${event.id}`,
          }),
          workspaceGroupIdentify({
            workspaceId: customerId.value,
            billingAccountId: customerId.value,
            plan: plan ?? undefined,
            billingStanding: status.value,
            eventId: `stripe:${event.id}`,
          }),
        ],
      );
      return handled("subscription");
    }
    if (event.type === "invoice.paid") {
      const decoded = Schema.decodeUnknownOption(InvoiceObject)(event.data.object);
      if (Option.isNone(decoded)) return handled("unreadable");
      const invoice = decoded.value;
      const providerCustomerId = idOf(invoice.customer);
      const customerId = yield* customerOf(
        settings,
        providerCustomerId,
        invoice.parent?.subscription_details?.metadata,
      );
      if (Option.isNone(customerId)) return handled("noCustomer");
      const amount = Math.max(invoice.total, invoice.amount_paid ?? 0);
      yield* Effect.annotateCurrentSpan(
        telemetryAttributesOf({
          workspaceId: customerId.value,
          billingAccountId: customerId.value,
          stripeCustomerId: providerCustomerId,
        }),
      );
      // What the invoice took, a credit balance included: its total once paid.
      yield* billing.RecordPayment(
        {
          customerId: customerId.value,
          invoiceId: invoice.id,
          amount,
        },
        options,
      );
      yield* emitProductEvents(
        [
          makeEvent(
            "billing_invoice_paid",
            workspaceEnvelope({
              workspaceId: customerId.value,
              billingAccountId: customerId.value,
              eventId: `stripe:${event.id}`,
              commandId: commandIdOf(event.id),
              surface: "webhook",
            }),
            {
              stripe_customer_id: safeToken(providerCustomerId),
              stripe_invoice_id: safeToken(invoice.id),
              amount_cents: amount,
              tax_cents: invoice.tax ?? 0,
              currency: safeToken(invoice.currency ?? "usd"),
              paid: true,
            },
          ),
        ],
        [
          billingAccountGroupIdentify({
            billingAccountId: customerId.value,
            stripeCustomerId: providerCustomerId,
            paid: true,
            eventId: `stripe:${event.id}:paid`,
          }),
        ],
      );
      return handled("payment");
    }
    if (event.type === "invoice.payment_failed") {
      const decoded = Schema.decodeUnknownOption(InvoiceObject)(event.data.object);
      if (Option.isNone(decoded)) return handled("unreadable");
      const invoice = decoded.value;
      const providerCustomerId = idOf(invoice.customer);
      const customerId = yield* customerOf(
        settings,
        providerCustomerId,
        invoice.parent?.subscription_details?.metadata,
      );
      if (Option.isNone(customerId)) return handled("noCustomer");
      yield* Effect.annotateCurrentSpan(
        telemetryAttributesOf({
          workspaceId: customerId.value,
          billingAccountId: customerId.value,
          stripeCustomerId: providerCustomerId,
        }),
      );
      yield* emitProductEvents([
        makeEvent(
          "billing_payment_failed",
          workspaceEnvelope({
            workspaceId: customerId.value,
            billingAccountId: customerId.value,
            eventId: `stripe:${event.id}`,
            commandId: commandIdOf(event.id),
            surface: "webhook",
          }),
          {
            stripe_customer_id: safeToken(providerCustomerId),
            stripe_invoice_id: safeToken(invoice.id),
            amount_cents: invoice.amount_due ?? invoice.total,
            currency: safeToken(invoice.currency ?? "usd"),
            attempt_count: invoice.attempt_count ?? 1,
          },
        ),
      ]);
      return handled("paymentFailed");
    }
    if (event.type === "charge.refunded") {
      const decoded = Schema.decodeUnknownOption(ChargeRefundedObject)(event.data.object);
      if (Option.isNone(decoded)) return handled("unreadable");
      const charge = decoded.value;
      const providerCustomerId =
        charge.customer === undefined || charge.customer === null
          ? undefined
          : idOf(charge.customer);
      const customerId =
        providerCustomerId === undefined
          ? Option.none()
          : yield* customerOf(settings, providerCustomerId, charge.metadata);
      if (Option.isNone(customerId)) return handled("noCustomer");
      yield* Effect.annotateCurrentSpan(
        telemetryAttributesOf({
          workspaceId: customerId.value,
          billingAccountId: customerId.value,
          stripeCustomerId: providerCustomerId,
        }),
      );
      yield* emitProductEvents([
        makeEvent(
          "billing_refund_recorded",
          workspaceEnvelope({
            workspaceId: customerId.value,
            billingAccountId: customerId.value,
            eventId: `stripe:${event.id}`,
            commandId: commandIdOf(event.id),
            surface: "webhook",
          }),
          {
            stripe_customer_id: safeToken(providerCustomerId),
            stripe_charge_id: safeToken(charge.id),
            amount_cents: charge.amount_refunded,
            currency: safeToken(charge.currency),
          },
        ),
      ]);
      return handled("refund");
    }
    if (event.type === "refund.failed") {
      const decoded = Schema.decodeUnknownOption(RefundObject)(event.data.object);
      if (Option.isNone(decoded)) return handled("unreadable");
      const refund = decoded.value;
      yield* billing.RecordCreditProblem(
        RecordCreditProblem.make({
          key: `refund:${refund.id}`,
          kind: "refundFailed",
          amount: refund.amount,
          currency: refund.currency,
          code: refund.failure_reason ?? null,
          reference: refund.id,
        }),
        options,
      );
      yield* emitProductEvents([
        makeEvent(
          "billing_refund_failed",
          {
            distinctId: `stripe_refund:${refund.id}`,
            eventId: `stripe:${event.id}`,
            commandId: commandIdOf(event.id),
            surface: "webhook",
          },
          {
            stripe_refund_id: safeToken(refund.id),
            amount_cents: refund.amount,
            currency: safeToken(refund.currency),
            reason: safeToken(refund.failure_reason, "unknown"),
          },
        ),
      ]);
      return handled("creditProblem");
    }
    return handled("ignored");
  });

/**
 * A report's identifier as a meter error samples it: the identifier
 * itself, or, in the idempotency key's form `<identifier>:<seconds>`, the
 * part before. Only usage reports (`<meter>:<customer>:<YYYY-MM>:<n>`) name
 * a book to settle; account-days are logged.
 */
const reportOf = (sampled: string) => {
  const identifier = sampled.replace(/:\d{10}$/u, "");
  const [meter, customer, month, n] = identifier.split(":");
  const customerId = decodeWorkspace(customer);
  const calendarMonth = Schema.decodeUnknownOption(CalendarMonth)(month);
  return meter === undefined ||
    meter === "acc" ||
    n === undefined ||
    Option.isNone(customerId) ||
    Option.isNone(calendarMonth)
    ? Option.none()
    : Option.some({ identifier, customerId: customerId.value, month: calendarMonth.value });
};

/** Marks each usage report a meter's error report samples as refused (`stripe:<code>`), on its book. */
const dispatchThin = (settings: StripeSettings, notification: typeof ThinNotification.Type) =>
  Effect.gen(function* () {
    const billing = yield* BillingInternalApi.Client;
    const event = yield* GetCoreEvent({ id: notification.id }).pipe(read(settings));
    const decoded = Schema.decodeUnknownOption(MeterErrorReport)(event);
    const errors = Option.match(decoded, {
      onNone: () => [{ code: "unreadable", identifiers: [] as ReadonlyArray<string> }],
      onSome: ({ data }) =>
        data.reason.error_types.map(({ code, sample_errors }) => ({
          code,
          identifiers: (sample_errors ?? []).flatMap(({ request }) =>
            request?.identifier === undefined ? [] : [request.identifier],
          ),
        })),
    });
    for (const { code, identifiers } of errors) {
      yield* Effect.logError("The payment provider reported errors on usage reports").pipe(
        Effect.annotateLogs({
          eventId: notification.id,
          "stripe.event_id": notification.id,
          code,
          sampled: identifiers.length,
        }),
      );
      yield* emitProductEvents([
        makeEvent(
          "billing_meter_error",
          {
            distinctId: `stripe_meter:${notification.id}`,
            eventId: `stripe:${notification.id}:${safeToken(code)}`,
            commandId: commandIdOf(notification.id),
            surface: "webhook",
          },
          {
            stripe_event_type: safeToken(notification.type),
            error_code: safeToken(code),
            sampled_count: identifiers.length,
          },
        ),
      ]);
      for (const sampled of identifiers) {
        const report = reportOf(sampled);
        if (Option.isNone(report)) continue;
        yield* billing.SettleReport(
          { ...report.value, refusal: `stripe:${code}` },
          { commandId: `${commandIdOf(notification.id)}:${report.value.identifier}` },
        );
      }
    }
    return handled("meterErrors");
  });

/** What failed, by its tag alone (`ProviderUnavailable`, a model's rejection), never its words. */
const failureOf = (cause: Cause.Cause<unknown>): string => {
  const failed = Cause.squash(cause);
  return Predicate.hasProperty(failed, "_tag") && typeof failed._tag === "string"
    ? failed._tag
    : failed instanceof Error
      ? failed.name
      : "unknown";
};

/**
 * One delivery, verified with the SDK's own verifier against the endpoint's
 * signing secret, then turned into the model's command. A signature that
 * does not hold, or no secret set, is 400 and reaches nothing. A command
 * the model could not take, or a provider that did not answer a read, is
 * 503, so the provider sends the event again; the command id makes a
 * second delivery apply once.
 */
const receive = <A, E, R>(
  spanName: "Peal.Billing.receiveEvent" | "Peal.Billing.receiveThinEvent",
  secret: Option.Option<Redacted.Redacted<string>>,
  payload: string,
  signature: string | undefined,
  decode: (event: unknown) => Option.Option<A>,
  handle: (event: A) => Effect.Effect<Delivery, E, R>,
) =>
  Effect.gen(function* () {
    if (Option.isNone(secret)) return { status: 400, outcome: "noSecret" } satisfies Delivery;
    const verified = yield* Webhooks.constructEvent({
      payload,
      signature,
      secret: Redacted.value(secret.value),
    }).pipe(Effect.option);
    if (Option.isNone(verified)) return { status: 400, outcome: "badSignature" } satisfies Delivery;
    const event = decode(verified.value);
    if (Option.isNone(event)) return handled("unreadable");
    return yield* handle(event.value).pipe(
      Effect.catchCause((cause) =>
        // The failure's tag only: a cause carries the provider's or a command's words, which may name a customer.
        Effect.logWarning(
          "A payment provider's event could not be recorded; it will be sent again",
        ).pipe(
          Effect.annotateLogs({ failure: failureOf(cause) }),
          Effect.as({ status: 503, outcome: "unavailable" } satisfies Delivery),
        ),
      ),
    );
  }).pipe(Effect.withSpan(spanName));

/** A snapshot event's delivery (`POST /api/stripe/events`). */
export const receiveEvent = (
  settings: StripeSettings,
  payload: string,
  signature: string | undefined,
) =>
  receive(
    "Peal.Billing.receiveEvent",
    settings.webhookSecret,
    payload,
    signature,
    Schema.decodeUnknownOption(SnapshotEvent),
    (event) => dispatch(settings, event),
  );

/** A thin event's delivery (`POST /api/stripe/events/thin`): only the meters' errors are read. */
export const receiveThinEvent = (
  settings: StripeSettings,
  payload: string,
  signature: string | undefined,
) =>
  receive(
    "Peal.Billing.receiveThinEvent",
    settings.meterWebhookSecret,
    payload,
    signature,
    Schema.decodeUnknownOption(ThinNotification),
    (notification) =>
      (thinEvents as ReadonlyArray<string>).includes(notification.type)
        ? dispatchThin(settings, notification)
        : Effect.succeed(handled("ignored")),
  );
