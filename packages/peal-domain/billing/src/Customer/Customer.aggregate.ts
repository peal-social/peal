import * as Domain from "@alchemy.run/domain";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import { memberInPerson, staffOnly } from "peal-domain-shared/Permission";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { CurrentTerms } from "../CurrentTerms.context.ts";
import { limitsOf } from "../Limits/LimitsOf.ts";
import { CalendarMonth } from "../Period/Period.id.ts";
import { capOffered } from "../RateCard.ts";
import { CustomerOpened, WorkspaceAdded } from "../Workspace/AddWorkspace.command.ts";
import { AlreadySubscribed } from "./AlreadySubscribed.rejection.ts";
import { BillingOff } from "./BillingOff.rejection.ts";
import { dayOf } from "./CalendarDay.ts";
import { CarryCharge, ChargeCarried } from "./CarryCharge.command.ts";
import { CloseCustomer, CustomerClosed } from "./CloseCustomer.command.ts";
import { CustomerState, initialCustomer } from "./CustomerState.ts";
import { entitlementOf } from "./Entitlements.ts";
import { GrantLimitOverride, LimitOverrideGranted } from "./GrantLimitOverride.command.ts";
import { NoProviderCustomer } from "./NoProviderCustomer.rejection.ts";
import { NotBillingWorkspace } from "./NotBillingWorkspace.rejection.ts";
import { OpenPortal } from "./OpenPortal.command.ts";
import { peakOf } from "./Peaks.ts";
import { OrderPlaced, PlaceOrder } from "./PlaceOrder.command.ts";
import { FirstInvoicePaid, RecordPayment } from "./RecordPayment.command.ts";
import {
  ProviderCustomerRecorded,
  RecordProviderCustomer,
} from "./RecordProviderCustomer.command.ts";
import {
  DuplicateSubscriptionFound,
  RecordSubscription,
  SubscriptionChanged,
} from "./RecordSubscription.command.ts";
import {
  PlaceReleased,
  PlaceTransferred,
  ReleasePlace,
  TransferPlace,
} from "./ReleasePlace.command.ts";
import { PaymentMethodRequired, RequirePaymentMethod } from "./RequirePaymentMethod.command.ts";
import { NoPlace, PaymentRequired, PlaceReserved, ReservePlace } from "./ReservePlace.command.ts";
import { FreeTierRestored, RestoreFreeTier } from "./RestoreFreeTier.command.ts";
import { LimitOverrideRevoked, RevokeLimitOverride } from "./RevokeLimitOverride.command.ts";
import { SetSpendCap, SpendCapNotOffered, SpendCapSet } from "./SetSpendCap.command.ts";
import { StartDay } from "./StartDay.command.ts";
import { type Subscription, billsAt, stageOf } from "./Subscription.ts";

const millis = DateTime.toEpochMillis;

/** Whether an event at `at` in `status` is no later than what the customer holds. */
const behind = (held: Subscription, at: DateTime.Utc, status: Subscription["status"]): boolean =>
  millis(at) < millis(held.at) ||
  (millis(at) === millis(held.at) && stageOf(status) < stageOf(held.status));

/** The order two per-social-account subscriptions started in; the earlier is kept. */
const startOf = (s: Subscription): number =>
  s.startedAt === null ? millis(s.at) : millis(s.startedAt);

/** The customer once a subscription changed. */
const withSubscription = (s: CustomerState, e: SubscriptionChanged): CustomerState => ({
  ...s,
  subscriptions: {
    ...s.subscriptions,
    [e.subscriptionId]: {
      plan: e.plan,
      status: e.status,
      at: e.at,
      providerCustomerId: e.providerCustomerId,
      startedAt: e.startedAt,
    },
  },
  providerCustomerId: s.providerCustomerId ?? e.providerCustomerId,
});

/** What a subscription event changes: the subscription, and either a closed-customer ending or a second per-social-account one found beside the first. */
const subscriptionChanges = (
  s: CustomerState,
  cmd: RecordSubscription,
): ReadonlyArray<SubscriptionChanged | DuplicateSubscriptionFound | CustomerClosed> => {
  const held = s.subscriptions[cmd.subscriptionId];
  const plan = cmd.plan ?? held?.plan;
  // A price this server never listed, for a subscription it never
  // recorded: none of its plans, so nothing follows it.
  if (plan === undefined) return [];
  if (held !== undefined && behind(held, cmd.occurredAt, cmd.status)) return [];
  const changed = SubscriptionChanged.make({
    subscriptionId: cmd.subscriptionId,
    plan,
    status: cmd.status,
    at: cmd.occurredAt,
    providerCustomerId: cmd.providerCustomerId,
    startedAt: cmd.startedAt,
  });
  if (!s.opened) {
    // A closed customer takes no new billable subscription: end it at the provider at once,
    // unless it was already billable (and therefore already told to end when closing).
    return billsAt(cmd.status) && (held === undefined || !billsAt(held.status))
      ? [changed, CustomerClosed.make({ subscriptions: [cmd.subscriptionId] })]
      : [changed];
  }
  if (plan !== "payAsYouGo" || !billsAt(cmd.status)) return [changed];
  const live = Object.entries(withSubscription(s, changed).subscriptions)
    .filter(([, sub]) => sub.plan === "payAsYouGo" && billsAt(sub.status))
    .sort(([a, x], [b, y]) => startOf(x) - startOf(y) || (a < b ? -1 : a > b ? 1 : 0));
  const kept = live[0]?.[0];
  if (kept === undefined) return [changed];
  const found = live
    .slice(1)
    .filter(([id]) => !s.duplicates.includes(id))
    .map(([id]) => DuplicateSubscriptionFound.make({ subscriptionId: id, kept }));
  return [changed, ...found];
};

/** Whether the customer pays per social account already: a subscription to it the provider may still bill. */
const subscribed = (s: CustomerState): boolean =>
  Object.values(s.subscriptions).some((sub) => sub.plan === "payAsYouGo" && billsAt(sub.status));

/**
 * One customer, keyed by the workspace that pays. Its plan and standing
 * come only from the payment provider's events; staff may take its free
 * tier away; its members with billing:manage set its spend caps, order
 * per-social-account pricing and open the provider's portal. It counts the
 * most social accounts it holds each day, which per-social-account pricing
 * bills as account-days.
 */
export class Customer extends Domain.Aggregate(
  "Customer",
  {
    id: WorkspaceId,
    state: CustomerState,
    initial: initialCustomer,
    events: [CustomerOpened, WorkspaceAdded],
    commands: [
      RecordSubscription,
      RecordPayment,
      CarryCharge,
      SetSpendCap,
      RequirePaymentMethod,
      RestoreFreeTier,
      GrantLimitOverride,
      RevokeLimitOverride,
      ReservePlace,
      ReleasePlace,
      TransferPlace,
      RecordProviderCustomer,
      PlaceOrder,
      OpenPortal,
      StartDay,
      CloseCustomer,
    ],
    keyOf: (command) => command.customerId,
    decide: {
      RecordSubscription: (s, cmd, { now }) => {
        const changes = subscriptionChanges(s, cmd);
        const changed = changes[0];
        if (!s.opened || changed?._tag !== "SubscriptionChanged") return changes;
        // Once per-social-account pricing bills, the day's account-days held so far are billed too.
        const after = withSubscription(s, changed);
        const peak = peakOf(after, cmd.customerId, dayOf(now), after.places.length);
        return peak === undefined ? changes : [...changes, peak];
      },
      RecordPayment: (s, cmd) =>
        s.paid || cmd.amount <= 0 ? [] : [FirstInvoicePaid.make({ invoiceId: cmd.invoiceId })],
      CarryCharge: (s, cmd) =>
        s.paid || cmd.cents <= 0 || (s.carriedThrough !== null && cmd.month <= s.carriedThrough)
          ? []
          : [
              ChargeCarried.make({
                month: cmd.month,
                cents: cmd.cents,
                unpaidAfter: s.unpaid + cmd.cents,
              }),
            ],
      SetSpendCap: Effect.fn(function* (s, cmd) {
        yield* memberInPerson("billing:manage", cmd.customerId);
        const terms = yield* CurrentTerms;
        if (terms._tag === "Unmetered") return yield* BillingOff.make();
        if (!s.opened) return yield* NotBillingWorkspace.make({ customerId: cmd.customerId });
        if (!capOffered(terms.card, cmd.group))
          return yield* SpendCapNotOffered.make({ group: cmd.group });
        return s.spendCaps[cmd.group] === cmd.cents
          ? []
          : [SpendCapSet.make({ group: cmd.group, cents: cmd.cents })];
      }),
      RequirePaymentMethod: Effect.fn(function* (s, cmd) {
        const staff = yield* staffOnly();
        if (!s.opened) return yield* NotBillingWorkspace.make({ customerId: cmd.customerId });
        return s.freeTier
          ? [PaymentMethodRequired.make({ by: staff.staffId, reason: cmd.reason })]
          : [];
      }),
      ReservePlace: Effect.fn(function* (s, cmd, { now }) {
        const terms = yield* CurrentTerms;
        if (terms._tag === "Unmetered" || s.places.includes(cmd.reservation)) return [];
        const { plan, standing } = entitlementOf(s);
        // Platforms that bill Peal per call (X) always require a payment method, even with a limit override.
        if (cmd.billedPerUse && standing !== "payAsYouGo") return yield* PaymentRequired.make();
        const limitOverride = s.limitOverride === true;
        const held = s.places.length + 1;
        const { socialAccounts } = limitsOf(terms.card, plan, s.freeTier, held, limitOverride);
        // Per-social-account pricing holds any number, but no more than this until a first invoice is paid.
        const limit =
          !limitOverride && socialAccounts === null && plan === "payAsYouGo" && !s.paid
            ? terms.card.socialAccountsUntilPaid
            : socialAccounts;
        if (limit !== null && held > limit) return yield* NoPlace.make({ limit });
        const peak = peakOf(s, cmd.customerId, dayOf(now), held);
        return [
          PlaceReserved.make({ reservation: cmd.reservation }),
          ...(peak === undefined ? [] : [peak]),
        ];
      }),
      ReleasePlace: (s, cmd) =>
        s.places.includes(cmd.reservation)
          ? [PlaceReleased.make({ reservation: cmd.reservation })]
          : [],
      TransferPlace: (s, cmd) =>
        s.places.includes(cmd.from) && !s.places.includes(cmd.to)
          ? [PlaceTransferred.make({ from: cmd.from, to: cmd.to })]
          : [],
      RestoreFreeTier: Effect.fn(function* (s, cmd) {
        const staff = yield* staffOnly();
        if (!s.opened) return yield* NotBillingWorkspace.make({ customerId: cmd.customerId });
        return s.freeTier ? [] : [FreeTierRestored.make({ by: staff.staffId, reason: cmd.reason })];
      }),
      GrantLimitOverride: Effect.fn(function* (s, cmd) {
        const staff = yield* staffOnly();
        if (!s.opened) return yield* NotBillingWorkspace.make({ customerId: cmd.customerId });
        return s.limitOverride === true
          ? []
          : [LimitOverrideGranted.make({ by: staff.staffId, reason: cmd.reason })];
      }),
      RevokeLimitOverride: Effect.fn(function* (s, cmd) {
        const staff = yield* staffOnly();
        if (!s.opened) return yield* NotBillingWorkspace.make({ customerId: cmd.customerId });
        return s.limitOverride === true
          ? [LimitOverrideRevoked.make({ by: staff.staffId, reason: cmd.reason })]
          : [];
      }),
      RecordProviderCustomer: (s, cmd) =>
        s.providerCustomerId === null
          ? [ProviderCustomerRecorded.make({ providerCustomerId: cmd.providerCustomerId })]
          : [],
      PlaceOrder: Effect.fn(function* (s, cmd) {
        const member = yield* memberInPerson("billing:manage", cmd.customerId);
        const terms = yield* CurrentTerms;
        if (terms._tag === "Unmetered") return yield* BillingOff.make();
        if (!s.opened) return yield* NotBillingWorkspace.make({ customerId: cmd.customerId });
        if (s.lastOrderId === cmd.orderId) return [];
        if (subscribed(s)) return yield* AlreadySubscribed.make();
        return [
          OrderPlaced.make({
            orderId: cmd.orderId,
            consentVersion: cmd.consentVersion,
            by: member.userId,
          }),
        ];
      }),
      OpenPortal: Effect.fn(function* (s, cmd) {
        yield* memberInPerson("billing:manage", cmd.customerId);
        if (!s.opened) return yield* NotBillingWorkspace.make({ customerId: cmd.customerId });
        if (s.providerCustomerId === null) return yield* NoProviderCustomer.make();
        return [];
      }),
      CloseCustomer: (s) =>
        s.opened
          ? [
              CustomerClosed.make({
                subscriptions: Object.entries(s.subscriptions)
                  .filter(([, sub]) => billsAt(sub.status))
                  .map(([id]) => id),
              }),
            ]
          : [],
      StartDay: (s, cmd) => {
        // A day already counted, or one before it, counts nothing again.
        if (!s.opened || (s.today !== null && s.today.day >= cmd.day)) return [];
        const peak = peakOf(s, cmd.customerId, cmd.day, s.places.length);
        return peak === undefined ? [] : [peak];
      },
    },
    evolve: {
      CustomerOpened: (s) => ({ ...s, opened: true }),
      CustomerClosed: (s) => ({ ...s, opened: false }),
      WorkspaceAdded: (s, e) =>
        s.workspaces.includes(e.workspaceId)
          ? s
          : { ...s, workspaces: [...s.workspaces, e.workspaceId] },
      SubscriptionChanged: withSubscription,
      DuplicateSubscriptionFound: (s, e) => ({
        ...s,
        duplicates: [...s.duplicates, e.subscriptionId],
      }),
      FirstInvoicePaid: (s) => ({ ...s, paid: true, unpaid: 0 }),
      ChargeCarried: (s, e) => ({ ...s, unpaid: e.unpaidAfter, carriedThrough: e.month }),
      SpendCapSet: (s, e) => ({ ...s, spendCaps: { ...s.spendCaps, [e.group]: e.cents } }),
      PaymentMethodRequired: (s) => ({ ...s, freeTier: false }),
      FreeTierRestored: (s) => ({ ...s, freeTier: true }),
      LimitOverrideGranted: (s) => ({ ...s, limitOverride: true }),
      LimitOverrideRevoked: (s) => ({ ...s, limitOverride: false }),
      PlaceReserved: (s, e) => ({ ...s, places: [...s.places, e.reservation] }),
      PlaceReleased: (s, e) => ({
        ...s,
        places: s.places.filter((place) => place !== e.reservation),
      }),
      PlaceTransferred: (s, e) => ({
        ...s,
        places: s.places.map((place) => (place === e.from ? e.to : place)),
      }),
      ProviderCustomerRecorded: (s, e) => ({
        ...s,
        providerCustomerId: s.providerCustomerId ?? e.providerCustomerId,
      }),
      OrderPlaced: (s, e) => ({ ...s, lastOrderId: e.orderId }),
      PeakRaised: (s, e) => {
        const reported = s.today !== null && s.today.day === e.day ? s.today.reported : 0;
        const month = CalendarMonth.make(e.day.slice(0, 7));
        const previousMonthPeak =
          s.monthPeak !== undefined && s.monthPeak.month === month ? s.monthPeak.peak : 0;
        return {
          ...s,
          today: { day: e.day, peak: e.peak, reported: reported + (e.report?.value ?? 0) },
          monthPeak: { month, peak: Math.max(previousMonthPeak, e.peak) },
        };
      },
    },
    reply: {
      SetSpendCap: (s) => s.spendCaps,
      RequirePaymentMethod: (s) => ({ freeTier: s.freeTier }),
      RestoreFreeTier: (s) => ({ freeTier: s.freeTier }),
      GrantLimitOverride: (s) => ({ limitOverride: s.limitOverride === true }),
      RevokeLimitOverride: (s) => ({ limitOverride: s.limitOverride === true }),
      // `decide` kept one before it replies: the one recorded first.
      RecordProviderCustomer: (s) => ({ providerCustomerId: s.providerCustomerId ?? "" }),
      PlaceOrder: (s) => ({
        orderId: s.lastOrderId ?? "",
        providerCustomerId: s.providerCustomerId,
      }),
      OpenPortal: (s) => ({ providerCustomerId: s.providerCustomerId ?? "" }),
    },
    invariants: {
      NothingUnpaidOncePaid: (s) => !s.paid || s.unpaid === 0,
      UnpaidNeverNegative: (s) => s.unpaid >= 0,
      PeakNeverBelowReported: (s) => s.today === null || s.today.reported <= s.today.peak,
    },
  },
  {
    description:
      "One customer, keyed by the workspace that pays: its subscriptions, standing, free tier, spend caps, orders and daily peaks.",
  },
) {}
