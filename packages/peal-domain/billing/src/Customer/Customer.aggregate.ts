import * as Domain from "@alchemy.run/domain";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import { memberWith, staffOnly } from "peal-domain-shared/Permission";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { CurrentTerms } from "../CurrentTerms.context.ts";
import { capOffered } from "../RateCard.ts";
import { CustomerOpened, WorkspaceAdded } from "../Workspace/AddWorkspace.command.ts";
import { BillingOff } from "./BillingOff.rejection.ts";
import { CarryCharge, ChargeCarried } from "./CarryCharge.command.ts";
import { CustomerState, initialCustomer } from "./CustomerState.ts";
import { NotBillingWorkspace } from "./NotBillingWorkspace.rejection.ts";
import { FirstInvoicePaid, RecordPayment } from "./RecordPayment.command.ts";
import { DuplicateSubscriptionFound, RecordSubscription, SubscriptionChanged } from "./RecordSubscription.command.ts";
import { PaymentMethodRequired, RequirePaymentMethod } from "./RequirePaymentMethod.command.ts";
import { FreeTierRestored, RestoreFreeTier } from "./RestoreFreeTier.command.ts";
import { SetSpendCap, SpendCapNotOffered, SpendCapSet } from "./SetSpendCap.command.ts";
import { type Subscription, billsAt, stageOf } from "./Subscription.ts";

const millis = DateTime.toEpochMillis;

/** Whether an event at `at` in `status` is no later than what the customer holds. */
const behind = (held: Subscription, at: DateTime.Utc, status: Subscription["status"]): boolean =>
  millis(at) < millis(held.at) || (millis(at) === millis(held.at) && stageOf(status) < stageOf(held.status));

/** The order two per-account subscriptions started in; the earlier is kept. */
const startOf = (s: Subscription): number => (s.startedAt === null ? millis(s.at) : millis(s.startedAt));

/**
 * One customer, keyed by the workspace that pays. Its plan and standing
 * come only from the payment provider's events; staff may take its free
 * tier away; its members with billing:manage set its spend caps.
 */
export class Customer extends Domain.Aggregate(
  "Customer",
  {
    id: WorkspaceId,
    state: CustomerState,
    initial: initialCustomer,
    events: [CustomerOpened, WorkspaceAdded],
    commands: [RecordSubscription, RecordPayment, CarryCharge, SetSpendCap, RequirePaymentMethod, RestoreFreeTier],
    keyOf: (command) => command.customerId,
    decide: {
      RecordSubscription: (s, cmd) => {
        const held = s.subscriptions[cmd.subscriptionId];
        const plan = cmd.plan ?? held?.plan;
        // A price this server never listed, for a subscription it never
        // recorded: none of its plans, so nothing follows it.
        if (plan === undefined) return [];
        if (held !== undefined && behind(held, cmd.occurredAt, cmd.status)) return [];
        const changed = new SubscriptionChanged({
          subscriptionId: cmd.subscriptionId,
          plan,
          status: cmd.status,
          at: cmd.occurredAt,
          providerCustomerId: cmd.providerCustomerId,
          startedAt: cmd.startedAt,
        });
        if (plan !== "payAsYouGo" || !billsAt(cmd.status)) return [changed];
        const live = Object.entries({
          ...s.subscriptions,
          [cmd.subscriptionId]: { plan, status: cmd.status, at: cmd.occurredAt, providerCustomerId: cmd.providerCustomerId, startedAt: cmd.startedAt },
        })
          .filter(([, sub]) => sub.plan === "payAsYouGo" && billsAt(sub.status))
          .sort(([a, x], [b, y]) => startOf(x) - startOf(y) || (a < b ? -1 : a > b ? 1 : 0));
        const kept = live[0]?.[0];
        if (kept === undefined) return [changed];
        const found = live
          .slice(1)
          .filter(([id]) => !s.duplicates.includes(id))
          .map(([id]) => new DuplicateSubscriptionFound({ subscriptionId: id, kept }));
        return [changed, ...found];
      },
      RecordPayment: (s, cmd) => (s.paid || cmd.amount <= 0 ? [] : [new FirstInvoicePaid({ invoiceId: cmd.invoiceId })]),
      CarryCharge: (s, cmd) =>
        s.paid || cmd.cents <= 0 || (s.carriedThrough !== null && cmd.month <= s.carriedThrough)
          ? []
          : [new ChargeCarried({ month: cmd.month, cents: cmd.cents, unpaidAfter: s.unpaid + cmd.cents })],
      SetSpendCap: Effect.fn(function* (s, cmd) {
        yield* memberWith("billing:manage", cmd.customerId);
        const terms = yield* CurrentTerms;
        if (terms._tag === "Unmetered") return yield* new BillingOff();
        if (!s.opened) return yield* new NotBillingWorkspace({ customerId: cmd.customerId });
        if (!capOffered(terms.card, cmd.group)) return yield* new SpendCapNotOffered({ group: cmd.group });
        return s.spendCaps[cmd.group] === cmd.cents ? [] : [new SpendCapSet({ group: cmd.group, cents: cmd.cents })];
      }),
      RequirePaymentMethod: Effect.fn(function* (s, cmd) {
        const staff = yield* staffOnly();
        if (!s.opened) return yield* new NotBillingWorkspace({ customerId: cmd.customerId });
        return s.freeTier ? [new PaymentMethodRequired({ by: staff.staffId })] : [];
      }),
      RestoreFreeTier: Effect.fn(function* (s, cmd) {
        const staff = yield* staffOnly();
        if (!s.opened) return yield* new NotBillingWorkspace({ customerId: cmd.customerId });
        return s.freeTier ? [] : [new FreeTierRestored({ by: staff.staffId })];
      }),
    },
    evolve: {
      CustomerOpened: (s) => ({ ...s, opened: true }),
      WorkspaceAdded: (s, e) =>
        s.workspaces.includes(e.workspaceId) ? s : { ...s, workspaces: [...s.workspaces, e.workspaceId] },
      SubscriptionChanged: (s, e) => ({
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
      }),
      DuplicateSubscriptionFound: (s, e) => ({ ...s, duplicates: [...s.duplicates, e.subscriptionId] }),
      FirstInvoicePaid: (s) => ({ ...s, paid: true, unpaid: 0 }),
      ChargeCarried: (s, e) => ({ ...s, unpaid: e.unpaidAfter, carriedThrough: e.month }),
      SpendCapSet: (s, e) => ({ ...s, spendCaps: { ...s.spendCaps, [e.group]: e.cents } }),
      PaymentMethodRequired: (s) => ({ ...s, freeTier: false }),
      FreeTierRestored: (s) => ({ ...s, freeTier: true }),
    },
    reply: {
      SetSpendCap: (s) => s.spendCaps,
      RequirePaymentMethod: (s) => ({ freeTier: s.freeTier }),
      RestoreFreeTier: (s) => ({ freeTier: s.freeTier }),
    },
    invariants: {
      NothingUnpaidOncePaid: (s) => !s.paid || s.unpaid === 0,
      UnpaidNeverNegative: (s) => s.unpaid >= 0,
    },
  },
  { description: "One customer, keyed by the workspace that pays: its subscriptions, standing, free tier and spend caps." },
) {}
