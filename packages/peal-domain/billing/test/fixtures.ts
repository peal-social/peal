import { Story } from "@alchemy.run/domain/Story";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { Announcements, type Fact } from "../src/Announcements.ts";
import { BillingHandlers, Billing } from "../src/Billing.model.ts";
import { Contracts } from "../src/Contract/Contracts.external.ts";
import { Holders } from "../src/Contract/Holders.external.ts";
import { RequestMail } from "../src/Contract/RequestMail.external.ts";
import { Customer } from "../src/Customer/Customer.aggregate.ts";
import { SubscriptionChanged } from "../src/Customer/RecordSubscription.command.ts";
import type { SubscriptionStatus } from "../src/Customer/Subscription.ts";
import type { Meter } from "../src/Meter.ts";
import { Payments } from "../src/Payments.external.ts";
import { UsageClaimed } from "../src/Period/ClaimUsage.command.ts";
import { Period } from "../src/Period/Period.aggregate.ts";
import { CalendarMonth, periodId } from "../src/Period/Period.id.ts";
import type { PaidPlan } from "../src/Plan.ts";
import type { RateCard, Terms } from "../src/RateCard.ts";
import { Workspace } from "../src/Workspace/Workspace.aggregate.ts";

// The figures of Peal Cloud's rate card as of this writing, as data: the
// model never holds them. Synthetic ids only.

const terms = (
  included: number,
  includedWithout: number,
  cents: number,
  per: number,
  spendCap: number | null,
  confirmed = true,
  perAccountCap?: number,
) => ({
  included,
  includedWithout,
  price: { cents, per },
  spendCap,
  confirmed,
  ...(perAccountCap === undefined ? {} : { perAccountCap }),
});

export const card: RateCard = {
  meters: {
    assistantRequests: terms(100, 0, 1, 1, 0, true, 100),
    assistantImages: terms(6, 0, 8, 1, 0, true, 100),
    outboundMessages: terms(10_000, 10_000, 100, 10_000, null),
    managedAds: terms(500, 500, 1, 1, null),
    automationRuns: terms(2_000, 2_000, 200, 1_000, null),
    xApi: terms(0, 0, 1, 10, 2_500),
  },
  freeSocialAccounts: 2,
  socialAccountsUntilPaid: 100,
  threshold: 10_000,
  storage: {
    withoutPaymentMethod: 1_000_000_000,
    minimum: 5_000_000_000,
    perSocialAccount: 5_000_000_000,
  },
  payingAssistantRequests: 20,
  legacyPlans: {
    starter: {
      socialAccounts: 5,
      members: 3,
      scheduledPosts: null,
      assistantRequests: 10,
      mediaStorage: 5_000_000_000,
    },
    pro: {
      socialAccounts: 10,
      members: null,
      scheduledPosts: null,
      assistantRequests: 20,
      mediaStorage: 20_000_000_000,
    },
    business: {
      socialAccounts: 30,
      members: null,
      scheduledPosts: null,
      assistantRequests: 40,
      mediaStorage: 75_000_000_000,
    },
    agency: {
      socialAccounts: 100,
      members: null,
      scheduledPosts: null,
      assistantRequests: 80,
      mediaStorage: 250_000_000_000,
    },
  },
};

export const metered: Terms = { _tag: "Metered", card };
export const unmetered: Terms = { _tag: "Unmetered" };

/** The paying workspace, which is its customer's id, a second workspace it pays for, and a stranger. */
export const payer = WorkspaceId.make("ws-pays");
export const second = WorkspaceId.make("ws-second");
export const stranger = WorkspaceId.make("ws-stranger");

export const november = CalendarMonth.make("2026-11");
export const december = CalendarMonth.make("2026-12");

export const customer = Customer.ref(payer);
export const book = Period.ref(periodId(payer, november));
export const payerWorkspace = Workspace.ref(payer);
export const secondWorkspace = Workspace.ref(second);

export const at = (iso: string) => DateTime.makeUnsafe(iso);

/** A subscription event as the customer records it. */
export const subscription = (
  status: SubscriptionStatus,
  plan: PaidPlan = "payAsYouGo",
  id = "sub_synthetic_1",
  when = "2026-11-01T00:00:00Z",
) =>
  SubscriptionChanged.make({
    subscriptionId: id,
    plan,
    status,
    at: at(when),
    providerCustomerId: "cus_synthetic_1",
    startedAt: at(when),
  });

/** Usage already on the book, with nothing billed. */
export const used = (meter: Meter, units: number) =>
  UsageClaimed.make({
    workspaceId: payer,
    meter,
    units,
    usedAfter: units,
    billedAfter: 0,
    chargeAfter: 0,
    report: null,
  });

/** What billing told the workspaces it pays for, in order; emptied by no one, so read it right after a story. */
export const told: Array<Fact> = [];

export const story = Story.make(Billing, {
  layer: BillingHandlers.pipe(
    Layer.provide(
      Layer.succeed(
        Announcements,
        Announcements.of({ announce: (fact) => Effect.sync(() => void told.push(fact)) }),
      ),
    ),
  ),
  stub: [Payments, Contracts, Holders, RequestMail],
});
