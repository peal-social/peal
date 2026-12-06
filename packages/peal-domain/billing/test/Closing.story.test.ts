import { Story } from "@alchemy.run/domain/Story";
import { describe, it } from "@effect/vitest";
import { member } from "peal-domain-shared/Actor";
import { CurrentActor } from "peal-domain-shared/CurrentActor.context";
import { CurrentTerms } from "../src/CurrentTerms.context.ts";
import { CloseCustomer, CustomerClosed } from "../src/Customer/CloseCustomer.command.ts";
import { NotBillingWorkspace } from "../src/Customer/NotBillingWorkspace.rejection.ts";
import { PlaceOrder } from "../src/Customer/PlaceOrder.command.ts";
import { FirstInvoicePaid } from "../src/Customer/RecordPayment.command.ts";
import { RecordSubscription } from "../src/Customer/RecordSubscription.command.ts";
import { Payments } from "../src/Payments.external.ts";
import { ClaimUsage, PeriodOpened } from "../src/Period/ClaimUsage.command.ts";
import { LimitReached } from "../src/Period/LimitReached.rejection.ts";
import { endOf } from "../src/Period/Period.id.ts";
import { Room } from "../src/Period/Room.query.ts";
import {
  CustomerOpened,
  WorkspaceAdded,
  WorkspaceBilled,
} from "../src/Workspace/AddWorkspace.command.ts";
import {
  at,
  book,
  customer,
  metered,
  november,
  payer,
  payerWorkspace,
  second,
  secondWorkspace,
  story,
  subscription,
  unmetered,
  used,
} from "./fixtures.ts";

// A meter's room, asked without claiming, and a customer closed as its
// paying workspace is erased. Synthetic ids only.

const enrolled = [
  Story.given(customer, CustomerOpened.make(), WorkspaceAdded.make({ workspaceId: payer })),
  Story.given(payerWorkspace, WorkspaceBilled.make({ customerId: payer })),
] as const;

describe("a meter's room", () => {
  it.effect(
    "without a payment method, one unit past what is included is paused, until the month resets",
    () =>
      story(
        ...enrolled,
        Story.clock("2026-11-20T09:00:00Z"),
        Story.provide(CurrentTerms, metered),
        Story.given(book, PeriodOpened.make(), used("managedAds", 499)),
        Story.query(
          Room,
          { workspaceId: payer, meter: "managedAds", month: november },
          { paused: null },
        ),
        Story.given(book, used("managedAds", 500)),
        Story.query(
          Room,
          { workspaceId: payer, meter: "managedAds", month: november },
          {
            paused: {
              reason: "paymentMethodRequired",
              allowed: 500,
              used: 500,
              resetsAt: endOf(november),
            },
          },
        ),
      ),
  );

  it.effect(
    "per-social-account pricing, once paid, has room past what is included; a server that does not bill pauses nothing",
    () =>
      story(
        ...enrolled,
        Story.given(
          customer,
          subscription("active"),
          FirstInvoicePaid.make({ invoiceId: "in_synthetic_1" }),
        ),
        Story.clock("2026-11-20T09:00:00Z"),
        Story.provide(CurrentTerms, metered),
        Story.given(book, PeriodOpened.make(), used("managedAds", 5_000)),
        Story.query(
          Room,
          { workspaceId: payer, meter: "managedAds", month: november },
          { paused: null },
        ),
        Story.provide(CurrentTerms, unmetered),
        Story.query(
          Room,
          { workspaceId: payer, meter: "managedAds", month: november },
          { paused: null },
        ),
      ),
  );
});

describe("closing a customer", () => {
  it.effect(
    "ends at the provider each subscription it might still bill, once; the customer then takes no order",
    () =>
      story(
        ...enrolled,
        Story.given(
          customer,
          subscription("active"),
          subscription("canceled", "pro", "sub_synthetic_2", "2026-10-01T00:00:00Z"),
        ),
        Story.when(CloseCustomer.make({ customerId: payer })),
        Story.then(customer, CustomerClosed.make({ subscriptions: ["sub_synthetic_1"] })),
        Story.call(Payments.endSubscription, {
          subscriptionId: "sub_synthetic_1",
          idempotencyKey: "close-sub_synthetic_1",
        }),
        Story.succeed(Payments.endSubscription, {}),
        Story.when(CloseCustomer.make({ customerId: payer })),
        Story.then(customer),
        Story.provide(CurrentTerms, metered),
        Story.provide(
          CurrentActor,
          member(payer, ["billing:manage"], "user-1", { _tag: "Session", secondFactor: false }),
        ),
        Story.when(
          PlaceOrder.make({
            customerId: payer,
            orderId: "order-synthetic-1",
            consentVersion: "2026-11-25",
          }),
        ),
        Story.rejected(NotBillingWorkspace.make({ customerId: payer })),
      ),
  );

  it.effect(
    "a closed customer grants nothing more to a workspace it still pays for, and its room reads paused",
    () =>
      story(
        Story.given(
          customer,
          CustomerOpened.make(),
          WorkspaceAdded.make({ workspaceId: payer }),
          WorkspaceAdded.make({ workspaceId: second }),
        ),
        Story.given(payerWorkspace, WorkspaceBilled.make({ customerId: payer })),
        Story.given(secondWorkspace, WorkspaceBilled.make({ customerId: payer })),
        Story.clock("2026-11-20T09:00:00Z"),
        Story.provide(CurrentTerms, metered),
        Story.when(CloseCustomer.make({ customerId: payer })),
        Story.then(customer, CustomerClosed.make({ subscriptions: [] })),
        Story.when(
          ClaimUsage.make({
            workspaceId: second,
            customerId: payer,
            month: november,
            meter: "posts",
            units: 1,
          }),
        ),
        Story.rejected(
          LimitReached.make({
            meter: "posts",
            allowed: 0,
            used: 0,
            reason: "paymentMethodRequired",
            resetsAt: endOf(november),
          }),
        ),
        Story.then(book),
        Story.query(
          Room,
          { workspaceId: second, meter: "posts", month: november },
          {
            paused: {
              reason: "paymentMethodRequired",
              allowed: 0,
              used: 0,
              resetsAt: endOf(november),
            },
          },
        ),
      ),
  );

  it.effect("a customer never opened records nothing", () =>
    story(Story.when(CloseCustomer.make({ customerId: payer })), Story.then(customer)),
  );

  it.effect(
    "a billable subscription arriving after the customer closed is ended at the provider once, and its cancellation does not loop",
    () =>
      story(
        ...enrolled,
        Story.clock("2026-11-20T10:00:00Z"),
        Story.when(CloseCustomer.make({ customerId: payer })),
        Story.then(customer, CustomerClosed.make({ subscriptions: [] })),
        // A checkout that finished during erasure arrives after CloseCustomer.
        Story.when(
          RecordSubscription.make({
            customerId: payer,
            subscriptionId: "sub_synthetic_late",
            plan: "payAsYouGo",
            status: "active",
            occurredAt: at("2026-11-20T10:00:05Z"),
            providerCustomerId: "cus_synthetic_1",
            startedAt: at("2026-11-20T10:00:05Z"),
          }),
        ),
        Story.then(
          customer,
          subscription("active", "payAsYouGo", "sub_synthetic_late", "2026-11-20T10:00:05Z"),
          CustomerClosed.make({ subscriptions: ["sub_synthetic_late"] }),
        ),
        Story.call(Payments.endSubscription, {
          subscriptionId: "sub_synthetic_late",
          idempotencyKey: "close-sub_synthetic_late",
        }),
        Story.succeed(Payments.endSubscription, {}),
        // Another update while still billable does not trigger a second close.
        Story.when(
          RecordSubscription.make({
            customerId: payer,
            subscriptionId: "sub_synthetic_late",
            plan: "payAsYouGo",
            status: "past_due",
            occurredAt: at("2026-11-20T10:00:30Z"),
            providerCustomerId: "cus_synthetic_1",
            startedAt: at("2026-11-20T10:00:30Z"),
          }),
        ),
        Story.then(
          customer,
          subscription("past_due", "payAsYouGo", "sub_synthetic_late", "2026-11-20T10:00:30Z"),
        ),
        // The provider's cancellation webhook comes back: recorded without ending again.
        Story.when(
          RecordSubscription.make({
            customerId: payer,
            subscriptionId: "sub_synthetic_late",
            plan: "payAsYouGo",
            status: "canceled",
            occurredAt: at("2026-11-20T10:01:00Z"),
            providerCustomerId: "cus_synthetic_1",
            startedAt: at("2026-11-20T10:01:00Z"),
          }),
        ),
        Story.then(
          customer,
          subscription("canceled", "payAsYouGo", "sub_synthetic_late", "2026-11-20T10:01:00Z"),
        ),
        // An incomplete subscription does not trigger ending until it becomes billable.
        Story.when(
          RecordSubscription.make({
            customerId: payer,
            subscriptionId: "sub_synthetic_late_2",
            plan: "payAsYouGo",
            status: "incomplete",
            occurredAt: at("2026-11-20T10:02:00Z"),
            providerCustomerId: "cus_synthetic_1",
            startedAt: at("2026-11-20T10:02:00Z"),
          }),
        ),
        Story.then(
          customer,
          subscription("incomplete", "payAsYouGo", "sub_synthetic_late_2", "2026-11-20T10:02:00Z"),
        ),
        Story.when(
          RecordSubscription.make({
            customerId: payer,
            subscriptionId: "sub_synthetic_late_2",
            plan: "payAsYouGo",
            status: "active",
            occurredAt: at("2026-11-20T10:02:05Z"),
            providerCustomerId: "cus_synthetic_1",
            startedAt: at("2026-11-20T10:02:05Z"),
          }),
        ),
        Story.then(
          customer,
          subscription("active", "payAsYouGo", "sub_synthetic_late_2", "2026-11-20T10:02:05Z"),
          CustomerClosed.make({ subscriptions: ["sub_synthetic_late_2"] }),
        ),
        Story.call(Payments.endSubscription, {
          subscriptionId: "sub_synthetic_late_2",
          idempotencyKey: "close-sub_synthetic_late_2",
        }),
        Story.succeed(Payments.endSubscription, {}),
      ),
  );
});
