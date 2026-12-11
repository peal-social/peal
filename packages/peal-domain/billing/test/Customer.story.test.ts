import { Story } from "@alchemy.run/domain/Story";
import { assert, describe, it } from "@effect/vitest";
import { member, staff } from "peal-domain-shared/Actor";
import { CurrentActor } from "peal-domain-shared/CurrentActor.context";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { PersonRequired } from "peal-domain-shared/PersonRequired.rejection";
import { StaffOnly } from "peal-domain-shared/StaffOnly.rejection";
import { UserId } from "peal-domain-shared/User.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { CurrentTerms } from "../src/CurrentTerms.context.ts";
import { BillingOff } from "../src/Customer/BillingOff.rejection.ts";
import { CarryCharge, ChargeCarried } from "../src/Customer/CarryCharge.command.ts";
import { CloseCustomer, CustomerClosed } from "../src/Customer/CloseCustomer.command.ts";
import {
  GrantLimitOverride,
  LimitOverrideGranted,
} from "../src/Customer/GrantLimitOverride.command.ts";
import { LimitOverrides } from "../src/Customer/LimitOverrides.view.ts";
import { NotBillingWorkspace } from "../src/Customer/NotBillingWorkspace.rejection.ts";
import { Oversight } from "../src/Customer/Oversight.view.ts";
import { FirstInvoicePaid, RecordPayment } from "../src/Customer/RecordPayment.command.ts";
import {
  DuplicateSubscriptionFound,
  RecordSubscription,
} from "../src/Customer/RecordSubscription.command.ts";
import {
  PaymentMethodRequired,
  RequirePaymentMethod,
} from "../src/Customer/RequirePaymentMethod.command.ts";
import { FreeTierRestored, RestoreFreeTier } from "../src/Customer/RestoreFreeTier.command.ts";
import {
  LimitOverrideRevoked,
  RevokeLimitOverride,
} from "../src/Customer/RevokeLimitOverride.command.ts";
import {
  SetSpendCap,
  SpendCapNotOffered,
  SpendCapSet,
} from "../src/Customer/SetSpendCap.command.ts";
import { Standing } from "../src/Customer/Standing.view.ts";
import type { SubscriptionStatus } from "../src/Customer/Subscription.ts";
import { Limits } from "../src/Limits/Limits.query.ts";
import { Payments } from "../src/Payments.external.ts";
import { CalendarMonth } from "../src/Period/Period.id.ts";
import type { PaidPlan } from "../src/Plan.ts";
import {
  AddWorkspace,
  BilledElsewhere,
  CustomerNotFound,
  CustomerOpened,
  WorkspaceAdded,
  WorkspaceBilled,
} from "../src/Workspace/AddWorkspace.command.ts";
import { Payer } from "../src/Workspace/Payer.view.ts";
import { Workspace } from "../src/Workspace/Workspace.aggregate.ts";
import {
  at,
  card,
  customer,
  metered,
  payer,
  payerWorkspace,
  second,
  secondWorkspace,
  story,
  stranger,
  subscription,
  unmetered,
} from "./fixtures.ts";

const enrolled = [
  Story.given(customer, CustomerOpened.make(), WorkspaceAdded.make({ workspaceId: payer })),
  Story.given(payerWorkspace, WorkspaceBilled.make({ customerId: payer })),
] as const;

/** A subscription event as the webhook's adapter sends it. */
const event = (
  status: SubscriptionStatus,
  when: string,
  plan: PaidPlan | null = "payAsYouGo",
  subscriptionId = "sub_synthetic_1",
) =>
  RecordSubscription.make({
    customerId: payer,
    subscriptionId,
    plan,
    status,
    occurredAt: at(when),
    providerCustomerId: "cus_synthetic_1",
    startedAt: at(when),
  });

const inPerson = { _tag: "Session", secondFactor: false } as const;
const manager = member(payer, ["billing:read", "billing:manage"], "user-1", inPerson);

describe("enrolment", () => {
  it.effect(
    "the paying workspace opens its customer; the person's other workspaces join it, once",
    () =>
      story(
        Story.when(AddWorkspace.make({ workspaceId: payer, customerId: payer })),
        Story.then(customer, CustomerOpened.make(), WorkspaceAdded.make({ workspaceId: payer })),
        Story.then(payerWorkspace, WorkspaceBilled.make({ customerId: payer })),
        Story.when(AddWorkspace.make({ workspaceId: second, customerId: payer })),
        Story.then(customer, WorkspaceAdded.make({ workspaceId: second })),
        Story.then(secondWorkspace, WorkspaceBilled.make({ customerId: payer })),
        Story.when(AddWorkspace.make({ workspaceId: second, customerId: payer })),
        Story.then(customer),
        Story.then(secondWorkspace),
        Story.view(Payer, secondWorkspace, { customerId: payer }),
      ),
  );

  it.effect("a workspace is billed to one customer, and joins only a customer that is open", () =>
    story(
      ...enrolled,
      Story.when(AddWorkspace.make({ workspaceId: payer, customerId: stranger })),
      Story.rejected(BilledElsewhere.make({ customerId: payer })),
      Story.when(AddWorkspace.make({ workspaceId: second, customerId: stranger })),
      Story.rejected(CustomerNotFound.make({ customerId: stranger })),
      Story.view(Payer, Workspace.ref(stranger), Story.none),
    ),
  );
});

describe("standing from the payment provider's events", () => {
  it.effect("each event changes the subscription; a repeated delivery applies once", () =>
    story(
      ...enrolled,
      Story.when(event("active", "2026-11-01T10:00:00Z"), { commandId: "evt_synthetic_1" }),
      Story.then(
        customer,
        subscription("active", "payAsYouGo", "sub_synthetic_1", "2026-11-01T10:00:00Z"),
      ),
      Story.when(event("active", "2026-11-01T10:00:00Z"), { commandId: "evt_synthetic_1" }),
      Story.then(customer),
      Story.provide(CurrentActor, manager),
      Story.view(Standing, customer, { plan: "payAsYouGo", standing: "payAsYouGo", paid: false }),
      Story.when(event("past_due", "2026-12-01T10:00:00Z"), { commandId: "evt_synthetic_2" }),
      Story.then(
        customer,
        subscription("past_due", "payAsYouGo", "sub_synthetic_1", "2026-12-01T10:00:00Z"),
      ),
      Story.view(Standing, customer, { standing: "pastDue" }),
    ),
  );

  it.effect(
    "an event older than the one held, or of the same second at an earlier stage, changes nothing",
    () =>
      story(
        ...enrolled,
        Story.given(
          customer,
          subscription("active", "payAsYouGo", "sub_synthetic_1", "2026-11-01T10:00:00Z"),
        ),
        // `created` (incomplete) delivered after `updated` (active) of the same second.
        Story.when(event("incomplete", "2026-11-01T10:00:00Z")),
        Story.then(customer),
        Story.when(event("canceled", "2026-11-01T09:59:59Z")),
        Story.then(customer),
        // Of the same second, a later stage wins.
        Story.when(event("canceled", "2026-11-01T10:00:00Z")),
        Story.then(
          customer,
          subscription("canceled", "payAsYouGo", "sub_synthetic_1", "2026-11-01T10:00:00Z"),
        ),
      ),
  );

  it.effect(
    "a price the server no longer lists keeps the plan held; one never held is not followed",
    () =>
      story(
        ...enrolled,
        Story.given(
          customer,
          subscription("active", "pro", "sub_synthetic_1", "2026-11-01T10:00:00Z"),
        ),
        Story.when(event("past_due", "2026-11-02T10:00:00Z", null)),
        Story.then(
          customer,
          subscription("past_due", "pro", "sub_synthetic_1", "2026-11-02T10:00:00Z"),
        ),
        Story.when(event("active", "2026-11-02T10:00:00Z", null, "sub_synthetic_9")),
        Story.then(customer),
      ),
  );

  it.effect(
    "a second per-social-account subscription is found and ended at the provider; the first one started is kept",
    () =>
      story(
        ...enrolled,
        Story.given(
          customer,
          subscription("active", "payAsYouGo", "sub_synthetic_1", "2026-11-01T10:00:00Z"),
        ),
        Story.when(event("active", "2026-11-01T10:00:05Z", "payAsYouGo", "sub_synthetic_2")),
        Story.then(
          customer,
          subscription("active", "payAsYouGo", "sub_synthetic_2", "2026-11-01T10:00:05Z"),
          DuplicateSubscriptionFound.make({
            subscriptionId: "sub_synthetic_2",
            kept: "sub_synthetic_1",
          }),
        ),
        Story.call(Payments.endSubscription, {
          subscriptionId: "sub_synthetic_2",
          idempotencyKey: "duplicate-sub_synthetic_2",
        }),
        Story.succeed(Payments.endSubscription, {}),
        // Its end comes back from the provider: nothing more to find.
        Story.when(event("canceled", "2026-11-01T10:01:00Z", "payAsYouGo", "sub_synthetic_2")),
        Story.then(
          customer,
          subscription("canceled", "payAsYouGo", "sub_synthetic_2", "2026-11-01T10:01:00Z"),
        ),
      ),
  );

  it.effect(
    "the first invoice paid that took something lifts the threshold; one of nothing does not",
    () =>
      story(
        ...enrolled,
        Story.when(
          RecordPayment.make({ customerId: payer, invoiceId: "in_synthetic_0", amount: 0 }),
        ),
        Story.then(customer),
        Story.when(
          RecordPayment.make({ customerId: payer, invoiceId: "in_synthetic_1", amount: 4000 }),
        ),
        Story.then(customer, FirstInvoicePaid.make({ invoiceId: "in_synthetic_1" })),
        Story.when(
          RecordPayment.make({ customerId: payer, invoiceId: "in_synthetic_2", amount: 4000 }),
        ),
        Story.then(customer),
        Story.state(customer, { paid: true, unpaid: 0 }),
      ),
  );
});

describe("carrying closed periods' charges", () => {
  it.effect("each period is carried once, and nothing once an invoice was paid", () =>
    story(
      ...enrolled,
      Story.when(
        CarryCharge.make({ customerId: payer, month: CalendarMonth.make("2026-10"), cents: 300 }),
      ),
      Story.then(
        customer,
        ChargeCarried.make({ month: CalendarMonth.make("2026-10"), cents: 300, unpaidAfter: 300 }),
      ),
      Story.when(
        CarryCharge.make({ customerId: payer, month: CalendarMonth.make("2026-10"), cents: 300 }),
      ),
      Story.then(customer),
      Story.when(
        RecordPayment.make({ customerId: payer, invoiceId: "in_synthetic_1", amount: 300 }),
      ),
      Story.then(customer, FirstInvoicePaid.make({ invoiceId: "in_synthetic_1" })),
      Story.when(
        CarryCharge.make({ customerId: payer, month: CalendarMonth.make("2026-11"), cents: 50 }),
      ),
      Story.then(customer),
      Story.state(customer, { unpaid: 0 }),
    ),
  );
});

describe("spend caps", () => {
  it.effect("a manager of the paying workspace sets X and assistant spend caps", () =>
    story(
      ...enrolled,
      Story.provide(CurrentActor, manager),
      Story.provide(CurrentTerms, metered),
      Story.when(SetSpendCap.make({ customerId: payer, group: "x", cents: 5000 })),
      Story.then(customer, SpendCapSet.make({ group: "x", cents: 5000 })),
      Story.replied({ assistant: null, x: 5_000 }),
      Story.when(SetSpendCap.make({ customerId: payer, group: "assistant", cents: 2500 })),
      Story.then(customer, SpendCapSet.make({ group: "assistant", cents: 2500 })),
      Story.replied({ assistant: 2_500, x: 5_000 }),
      Story.when(SetSpendCap.make({ customerId: payer, group: "x", cents: 5000 })),
      Story.then(customer),
      Story.when(SetSpendCap.make({ customerId: payer, group: "x", cents: 0 })),
      Story.then(customer, SpendCapSet.make({ group: "x", cents: 0 })),
      Story.view(Standing, customer, { spendCaps: { assistant: 2_500, x: 0 } }),
    ),
  );

  it.effect(
    "refused without billing:manage, outside the paying workspace, for unconfirmed prices, and where billing is off",
    () =>
      story(
        ...enrolled,
        Story.provide(CurrentTerms, metered),
        Story.provide(CurrentActor, member(payer, ["billing:read"])),
        Story.when(SetSpendCap.make({ customerId: payer, group: "x", cents: 1 })),
        Story.rejected(MissingPermission.make({ permission: "billing:manage" })),
        Story.provide(CurrentActor, member(second, ["billing:manage"], "user-2", inPerson)),
        Story.when(SetSpendCap.make({ customerId: second, group: "x", cents: 1 })),
        Story.rejected(NotBillingWorkspace.make({ customerId: second })),
        Story.provide(CurrentActor, manager),
        Story.provide(CurrentTerms, {
          _tag: "Metered",
          card: {
            ...card,
            meters: {
              ...card.meters,
              assistantRequests: { ...card.meters.assistantRequests, confirmed: false },
            },
          },
        }),
        Story.when(SetSpendCap.make({ customerId: payer, group: "assistant", cents: 1 })),
        Story.rejected(SpendCapNotOffered.make({ group: "assistant" })),
        Story.provide(CurrentTerms, unmetered),
        Story.when(SetSpendCap.make({ customerId: payer, group: "x", cents: 1 })),
        Story.rejected(BillingOff.make()),
      ),
  );

  it.effect(
    "refused to an API key, an application, the agent and staff acting as the member: raising a cap spends money",
    () =>
      story(
        ...enrolled,
        Story.provide(CurrentTerms, metered),
        Story.provide(
          CurrentActor,
          member(payer, ["billing:manage"], "user-1", { _tag: "ApiKey", keyId: "key-synthetic" }),
        ),
        Story.when(SetSpendCap.make({ customerId: payer, group: "x", cents: 100000 })),
        Story.rejected(PersonRequired.make()),
        Story.provide(
          CurrentActor,
          member(payer, ["billing:manage"], "user-1", {
            _tag: "OAuth",
            clientId: "client-synthetic",
          }),
        ),
        Story.when(SetSpendCap.make({ customerId: payer, group: "x", cents: 100000 })),
        Story.rejected(PersonRequired.make()),
        Story.provide(
          CurrentActor,
          member(payer, ["billing:manage"], "user-1", {
            _tag: "Agent",
            conversationId: "conversation-synthetic",
          }),
        ),
        Story.when(SetSpendCap.make({ customerId: payer, group: "x", cents: 100000 })),
        Story.rejected(PersonRequired.make()),
        Story.provide(
          CurrentActor,
          member(payer, ["billing:manage"], "user-1", {
            ...inPerson,
            impersonatedBy: UserId.make("staff-1"),
          }),
        ),
        Story.when(SetSpendCap.make({ customerId: payer, group: "x", cents: 100000 })),
        Story.rejected(PersonRequired.make()),
        Story.then(customer),
      ),
  );
});

describe("staff and the free tier", () => {
  it.effect("staff take a customer's free tier away and give it back; a member cannot", () =>
    story(
      ...enrolled,
      Story.provide(CurrentActor, staff("staff-7")),
      Story.when(RequirePaymentMethod.make({ customerId: payer, reason: "Free tier abused" })),
      Story.then(
        customer,
        PaymentMethodRequired.make({ by: "staff-7", reason: "Free tier abused" }),
      ),
      Story.replied({ freeTier: false }),
      Story.when(RequirePaymentMethod.make({ customerId: payer, reason: "Free tier abused" })),
      Story.then(customer),
      Story.view(Oversight, customer, (v) => {
        assert.strictEqual(v.freeTier, false);
        assert.deepStrictEqual(v.workspaces, [payer]);
        assert.strictEqual(v.lastFreeTierChange?.reason, "Free tier abused");
        assert.strictEqual(v.lastFreeTierChange?.by, "staff-7");
      }),
      Story.when(RestoreFreeTier.make({ customerId: payer, reason: "Cleared after review" })),
      Story.then(
        customer,
        FreeTierRestored.make({ by: "staff-7", reason: "Cleared after review" }),
      ),
      Story.replied({ freeTier: true }),
      Story.view(Oversight, customer, (v) => {
        assert.strictEqual(v.freeTier, true);
        assert.strictEqual(v.lastFreeTierChange?.freeTier, true);
        assert.strictEqual(v.lastFreeTierChange?.reason, "Cleared after review");
      }),
      Story.when(
        RestoreFreeTier.make({
          customerId: WorkspaceId.make("ws-none"),
          reason: "Cleared after review",
        }),
      ),
      Story.rejected(NotBillingWorkspace.make({ customerId: WorkspaceId.make("ws-none") })),
      Story.provide(CurrentActor, manager),
      Story.when(RequirePaymentMethod.make({ customerId: payer, reason: "Free tier abused" })),
      Story.rejected(StaffOnly.make()),
    ),
  );

  it.effect(
    "staff grant and revoke a limit override, listed in LimitOverrides until revoked or closed; a member cannot",
    () =>
      story(
        ...enrolled,
        Story.provide(CurrentActor, staff("staff-7")),
        Story.when(GrantLimitOverride.make({ customerId: payer, reason: "Community partner" })),
        Story.then(
          customer,
          LimitOverrideGranted.make({ by: "staff-7", reason: "Community partner" }),
        ),
        Story.replied({ limitOverride: true }),
        Story.when(GrantLimitOverride.make({ customerId: payer, reason: "Community partner" })),
        Story.then(customer),
        Story.view(Oversight, customer, (v) => {
          assert.strictEqual(v.limitOverride, true);
          assert.strictEqual(v.lastLimitOverrideChange?.limitOverride, true);
          assert.strictEqual(v.lastLimitOverrideChange?.by, "staff-7");
          assert.strictEqual(v.lastLimitOverrideChange?.reason, "Community partner");
        }),
        Story.view(LimitOverrides, "active", (v) => {
          assert.strictEqual(v.overrides[payer]?.by, "staff-7");
          assert.strictEqual(v.overrides[payer]?.reason, "Community partner");
        }),
        Story.when(RevokeLimitOverride.make({ customerId: payer, reason: "Override ended" })),
        Story.then(
          customer,
          LimitOverrideRevoked.make({ by: "staff-7", reason: "Override ended" }),
        ),
        Story.replied({ limitOverride: false }),
        Story.when(RevokeLimitOverride.make({ customerId: payer, reason: "Override ended" })),
        Story.then(customer),
        Story.view(Oversight, customer, (v) => {
          assert.strictEqual(v.limitOverride, false);
          assert.strictEqual(v.lastLimitOverrideChange?.limitOverride, false);
          assert.strictEqual(v.lastLimitOverrideChange?.reason, "Override ended");
        }),
        Story.view(LimitOverrides, "active", (v) => {
          assert.strictEqual(v.overrides[payer], undefined);
        }),
        // Re-grant then close customer: closed customer drops out of LimitOverrides.
        Story.when(GrantLimitOverride.make({ customerId: payer, reason: "Re-granted" })),
        Story.then(customer, LimitOverrideGranted.make({ by: "staff-7", reason: "Re-granted" })),
        Story.view(LimitOverrides, "active", (v) => {
          assert.strictEqual(v.overrides[payer]?.reason, "Re-granted");
        }),
        Story.when(CloseCustomer.make({ customerId: payer })),
        Story.then(customer, CustomerClosed.make({ subscriptions: [] })),
        Story.view(LimitOverrides, "active", (v) => {
          assert.strictEqual(v.overrides[payer], undefined);
        }),
        Story.when(
          GrantLimitOverride.make({
            customerId: WorkspaceId.make("ws-none"),
            reason: "Not enrolled",
          }),
        ),
        Story.rejected(NotBillingWorkspace.make({ customerId: WorkspaceId.make("ws-none") })),
        Story.provide(CurrentActor, manager),
        Story.when(GrantLimitOverride.make({ customerId: payer, reason: "Mine" })),
        Story.rejected(StaffOnly.make()),
        Story.when(RevokeLimitOverride.make({ customerId: payer, reason: "Mine" })),
        Story.rejected(StaffOnly.make()),
      ),
  );
});

describe("reading the standing", () => {
  it.effect("an opened customer stands on the free plan until a subscription entitles it", () =>
    story(
      Story.when(AddWorkspace.make({ workspaceId: payer, customerId: payer })),
      Story.then(customer, CustomerOpened.make(), WorkspaceAdded.make({ workspaceId: payer })),
      Story.then(payerWorkspace, WorkspaceBilled.make({ customerId: payer })),
      Story.view(Standing, customer, {
        plan: "free",
        standing: "free",
        freeTier: true,
        paid: false,
      }),
    ),
  );
});

describe("limits", () => {
  it.effect(
    "without a payment method: two social accounts, 1 GB, no assistant; none once staff required one",
    () =>
      story(
        ...enrolled,
        Story.given(secondWorkspace, WorkspaceBilled.make({ customerId: payer })),
        Story.provide(CurrentTerms, metered),
        Story.query(
          Limits,
          { workspaceId: second, socialAccounts: 3 },
          {
            customerId: payer,
            plan: "free",
            standing: "free",
            limits: {
              socialAccounts: 2,
              members: null,
              scheduledPosts: null,
              assistantRequests: 0,
              mediaStorage: 1_000_000_000,
            },
            connectable: 2,
          },
        ),
        Story.given(
          customer,
          PaymentMethodRequired.make({ by: "staff-7", reason: "Free tier abused" }),
        ),
        Story.query(Limits, { workspaceId: second, socialAccounts: 0 }, (result) =>
          assert.strictEqual(result.connectable, 0),
        ),
      ),
  );

  it.effect(
    "per-social-account pricing holds every social account, connects 100 until a first invoice is paid, and grows storage",
    () =>
      story(
        ...enrolled,
        Story.given(customer, subscription("active")),
        Story.provide(CurrentTerms, metered),
        Story.query(
          Limits,
          { workspaceId: payer, socialAccounts: 3 },
          {
            plan: "payAsYouGo",
            limits: {
              socialAccounts: null,
              members: null,
              scheduledPosts: null,
              assistantRequests: 20,
              mediaStorage: 15_000_000_000,
            },
            connectable: 100,
          },
        ),
        Story.given(customer, FirstInvoicePaid.make({ invoiceId: "in_synthetic_1" })),
        Story.query(
          Limits,
          { workspaceId: payer, socialAccounts: 0 },
          {
            limits: {
              socialAccounts: null,
              members: null,
              scheduledPosts: null,
              assistantRequests: 20,
              mediaStorage: 5_000_000_000,
            },
            connectable: null,
          },
        ),
      ),
  );

  it.effect("a legacy plan keeps its own limits; a server that does not bill limits nothing", () =>
    story(
      ...enrolled,
      Story.given(customer, subscription("trialing", "starter")),
      Story.provide(CurrentTerms, metered),
      Story.query(
        Limits,
        { workspaceId: payer, socialAccounts: 0 },
        { plan: "starter", standing: "legacy", connectable: 5 },
      ),
      Story.provide(CurrentTerms, unmetered),
      Story.query(
        Limits,
        { workspaceId: payer, socialAccounts: 0 },
        {
          customerId: null,
          plan: null,
          limits: {
            socialAccounts: null,
            members: null,
            scheduledPosts: null,
            assistantRequests: null,
            mediaStorage: null,
          },
          connectable: null,
          limitOverride: false,
        },
      ),
    ),
  );

  it.effect(
    "a staff limit override lifts Peal limits while keeping external-partner assistant limits unchanged",
    () =>
      story(
        ...enrolled,
        Story.given(
          customer,
          LimitOverrideGranted.make({ by: "staff-7", reason: "Community partner" }),
        ),
        Story.provide(CurrentTerms, metered),
        Story.query(
          Limits,
          { workspaceId: payer, socialAccounts: 10 },
          {
            plan: "free",
            standing: "free",
            limits: {
              socialAccounts: null,
              members: null,
              scheduledPosts: null,
              assistantRequests: 0,
              mediaStorage: null,
            },
            connectable: null,
            limitOverride: true,
          },
        ),
        Story.given(customer, subscription("active", "starter")),
        Story.query(
          Limits,
          { workspaceId: payer, socialAccounts: 10 },
          {
            plan: "starter",
            standing: "legacy",
            limits: {
              socialAccounts: null,
              members: null,
              scheduledPosts: null,
              assistantRequests: 10,
              mediaStorage: null,
            },
            connectable: null,
            limitOverride: true,
          },
        ),
      ),
  );
});
