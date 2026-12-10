import { Story } from "@alchemy.run/domain/Story";
import { assert, describe, it } from "@effect/vitest";
import { CurrentTerms } from "../src/CurrentTerms.context.ts";
import { ChargeCarried } from "../src/Customer/CarryCharge.command.ts";
import { LimitOverrideGranted } from "../src/Customer/GrantLimitOverride.command.ts";
import { FirstInvoicePaid } from "../src/Customer/RecordPayment.command.ts";
import { SpendCapSet } from "../src/Customer/SetSpendCap.command.ts";
import type { Meter } from "../src/Meter.ts";
import { Payments, UsageRefused } from "../src/Payments.external.ts";
import {
  ClaimUsage,
  NotCurrentPeriod,
  PeriodOpened,
  UsageClaimed,
} from "../src/Period/ClaimUsage.command.ts";
import { PeriodClosed } from "../src/Period/ClosePeriod.command.ts";
import { LimitReached } from "../src/Period/LimitReached.rejection.ts";
import { CalendarMonth, endOf } from "../src/Period/Period.id.ts";
import { ReturnUsage, UsageReturned } from "../src/Period/ReturnUsage.command.ts";
import { ReportRefused, UsageReported } from "../src/Period/SettleReport.command.ts";
import { SpendCapUsed } from "../src/Period/SpendCapUsed.event.ts";
import { Usage } from "../src/Period/Usage.view.ts";
import {
  CustomerOpened,
  WorkspaceAdded,
  WorkspaceBilled,
} from "../src/Workspace/AddWorkspace.command.ts";
import {
  book,
  customer,
  december,
  metered,
  november,
  payer,
  payerWorkspace,
  story,
  subscription,
  used,
} from "./fixtures.ts";

const enrolled = [
  Story.given(customer, CustomerOpened.make(), WorkspaceAdded.make({ workspaceId: payer })),
  Story.given(payerWorkspace, WorkspaceBilled.make({ customerId: payer })),
] as const;

const paying = [...enrolled, Story.given(customer, subscription("active"))] as const;

const claim = (meter: Meter, units: number) =>
  ClaimUsage.make({ workspaceId: payer, customerId: payer, month: november, meter, units });

/** A claim as the book records it; a report of `value` (the first of the meter) unless 0. */
const counted = (
  meter: Meter,
  units: number,
  usedAfter: number,
  billedAfter: number,
  chargeAfter: number,
  value: number,
) =>
  UsageClaimed.make({
    workspaceId: payer,
    meter,
    units,
    usedAfter,
    billedAfter,
    chargeAfter,
    report:
      value === 0
        ? null
        : {
            identifier: `${meter}:ws-pays:2026-11:1`,
            providerCustomerId: "cus_synthetic_1",
            meter,
            value,
          },
  });

const refused = (
  meter: Meter,
  allowed: number,
  usedSoFar: number,
  reason: LimitReached["reason"],
) => LimitReached.make({ meter, allowed, used: usedSoFar, reason, resetsAt: endOf(november) });

describe("per-social-account pricing", () => {
  it.effect(
    "units past what is included are billed and reported to the provider once, under their identifier",
    () =>
      story(
        ...paying,
        Story.given(book, PeriodOpened.make(), used("outboundMessages", 10_000)),
        Story.clock("2026-11-20T09:00:00Z"),
        Story.provide(CurrentTerms, metered),
        Story.when(claim("outboundMessages", 150)),
        Story.then(
          book,
          UsageClaimed.make({
            workspaceId: payer,
            meter: "outboundMessages",
            units: 150,
            usedAfter: 10150,
            billedAfter: 150,
            chargeAfter: 2,
            report: {
              identifier: "outboundMessages:ws-pays:2026-11:1",
              providerCustomerId: "cus_synthetic_1",
              meter: "outboundMessages",
              value: 150,
            },
          }),
        ),
        Story.call(Payments.reportUsage, {
          identifier: "outboundMessages:ws-pays:2026-11:1",
          value: 150,
        }),
        Story.succeed(Payments.reportUsage, {}),
        Story.then(book, UsageReported.make({ identifier: "outboundMessages:ws-pays:2026-11:1" })),
      ),
  );

  it.effect(
    "with a limit override, a paying customer is not billed for Peal meters while X is still billed and reported",
    () =>
      story(
        ...paying,
        Story.given(
          customer,
          LimitOverrideGranted.make({ by: "staff-7", reason: "Community partner" }),
        ),
        Story.given(book, PeriodOpened.make(), used("outboundMessages", 10_000)),
        Story.clock("2026-11-20T09:00:00Z"),
        Story.provide(CurrentTerms, metered),
        // Peal's own meter is counted but never billed or reported to Stripe.
        Story.when(claim("outboundMessages", 150)),
        Story.then(book, counted("outboundMessages", 150, 10_150, 0, 0, 0)),
        // X's API calls are still billed and reported to Stripe.
        Story.when(claim("xApi", 20)),
        Story.then(book, counted("xApi", 20, 20, 20, 2, 20)),
        Story.call(Payments.reportUsage, {
          identifier: "xApi:ws-pays:2026-11:1",
          value: 20,
        }),
        Story.succeed(Payments.reportUsage, {}),
        Story.then(book, UsageReported.make({ identifier: "xApi:ws-pays:2026-11:1" })),
      ),
  );

  it.effect(
    "a give-back reports back what had been billed, as a negative value under the next identifier",
    () =>
      story(
        ...paying,
        Story.given(
          book,
          PeriodOpened.make(),
          UsageClaimed.make({
            workspaceId: payer,
            meter: "xApi",
            units: 30,
            usedAfter: 30,
            billedAfter: 30,
            chargeAfter: 3,
            report: {
              identifier: "xApi:ws-pays:2026-11:1",
              providerCustomerId: "cus_synthetic_1",
              meter: "xApi",
              value: 30,
            },
          }),
        ),
        Story.clock("2026-11-20T09:00:00Z"),
        Story.provide(CurrentTerms, metered),
        Story.when(
          ReturnUsage.make({
            workspaceId: payer,
            customerId: payer,
            month: november,
            meter: "xApi",
            units: 10,
          }),
        ),
        Story.then(
          book,
          UsageReturned.make({
            workspaceId: payer,
            meter: "xApi",
            units: 10,
            usedAfter: 20,
            billedAfter: 20,
            chargeAfter: 2,
            report: {
              identifier: "xApi:ws-pays:2026-11:2",
              providerCustomerId: "cus_synthetic_1",
              meter: "xApi",
              value: -10,
            },
          }),
        ),
        Story.call(Payments.reportUsage, { identifier: "xApi:ws-pays:2026-11:2", value: -10 }),
        Story.fail(Payments.reportUsage, UsageRefused.make({ code: "invalid_value" })),
        Story.then(
          book,
          ReportRefused.make({ identifier: "xApi:ws-pays:2026-11:2", code: "invalid_value" }),
        ),
      ),
  );

  it.effect(
    "after the subscription ended, a give-back lowers the count and reports nothing back",
    () =>
      story(
        ...paying,
        Story.given(
          customer,
          subscription("canceled", "payAsYouGo", "sub_synthetic_1", "2026-11-10T00:00:00Z"),
        ),
        Story.given(
          book,
          PeriodOpened.make(),
          UsageClaimed.make({
            workspaceId: payer,
            meter: "xApi",
            units: 30,
            usedAfter: 30,
            billedAfter: 30,
            chargeAfter: 3,
            report: null,
          }),
        ),
        Story.clock("2026-11-20T09:00:00Z"),
        Story.provide(CurrentTerms, metered),
        Story.when(
          ReturnUsage.make({
            workspaceId: payer,
            customerId: payer,
            month: november,
            meter: "xApi",
            units: 10,
          }),
        ),
        Story.then(
          book,
          UsageReturned.make({
            workspaceId: payer,
            meter: "xApi",
            units: 10,
            usedAfter: 20,
            billedAfter: 30,
            chargeAfter: 3,
            report: null,
          }),
        ),
      ),
  );

  it.effect("X stops at its spend cap, the rate card's until the customer sets its own", () =>
    story(
      ...paying,
      Story.given(customer, FirstInvoicePaid.make({ invoiceId: "in_synthetic_1" })),
      Story.given(book, PeriodOpened.make(), used("xApi", 24_990)),
      Story.clock("2026-11-20T09:00:00Z"),
      Story.provide(CurrentTerms, metered),
      // $25.00 at 1 cent per 10 units is 25,000 units.
      Story.when(claim("xApi", 11)),
      Story.rejected(refused("xApi", 25_000, 24_990, "spendCapReached")),
      Story.given(customer, SpendCapSet.make({ group: "x", cents: 3000 })),
      Story.when(claim("xApi", 11)),
      // $25.00 of a $30.00 cap passes 80% of it.
      Story.then(
        book,
        counted("xApi", 11, 25_001, 25_001, 2_500, 25_001),
        SpendCapUsed.make({ group: "x", percent: 80, cap: 3000, resetsAt: endOf(november) }),
      ),
      Story.call(Payments.reportUsage, { identifier: "xApi:ws-pays:2026-11:1", value: 25_001 }),
      Story.succeed(Payments.reportUsage, {}),
      Story.then(book, UsageReported.make({ identifier: "xApi:ws-pays:2026-11:1" })),
    ),
  );

  it.effect(
    "until a first invoice is paid, the threshold bounds every meter, with what closed periods billed",
    () =>
      story(
        ...paying,
        Story.given(
          customer,
          ChargeCarried.make({
            month: CalendarMonth.make("2026-10"),
            cents: 9900,
            unpaidAfter: 9900,
          }),
        ),
        Story.given(book, PeriodOpened.make(), used("outboundMessages", 10_000)),
        Story.clock("2026-11-20T09:00:00Z"),
        Story.provide(CurrentTerms, metered),
        // $1.00 left under the threshold buys 10,000 messages past what is included.
        Story.when(claim("outboundMessages", 10_001)),
        Story.rejected(refused("outboundMessages", 20_000, 10_000, "thresholdReached")),
      ),
  );

  it.effect("the assistant's unconfirmed price bills nothing past what is included", () =>
    story(
      ...paying,
      Story.given(book, PeriodOpened.make(), used("assistantRequests", 100)),
      Story.clock("2026-11-20T09:00:00Z"),
      Story.provide(CurrentTerms, metered),
      Story.when(claim("assistantRequests", 1)),
      Story.rejected(refused("assistantRequests", 100, 100, "spendCapReached")),
    ),
  );

  it.effect(
    "while a payment fails, and on a legacy plan, what is included with a payment method and nothing past it",
    () =>
      story(
        ...enrolled,
        Story.given(customer, subscription("past_due")),
        Story.given(book, PeriodOpened.make(), used("outboundMessages", 10_000)),
        Story.clock("2026-11-20T09:00:00Z"),
        Story.provide(CurrentTerms, metered),
        Story.when(claim("outboundMessages", 1)),
        Story.rejected(refused("outboundMessages", 10_000, 10_000, "paymentFailed")),
        Story.when(claim("assistantRequests", 100)),
        Story.then(book, counted("assistantRequests", 100, 100, 0, 0, 0)),
        Story.given(
          customer,
          subscription("canceled", "payAsYouGo", "sub_synthetic_1", "2026-11-02T00:00:00Z"),
        ),
        Story.given(
          customer,
          subscription("active", "pro", "sub_synthetic_2", "2026-11-03T00:00:00Z"),
        ),
        Story.when(claim("outboundMessages", 1)),
        Story.rejected(refused("outboundMessages", 10_000, 10_000, "planIncluded")),
      ),
  );
});

describe("the month's deadlines", () => {
  it.effect(
    "the book closes when the month ends, and its charge is carried to a customer that has not paid yet",
    () =>
      story(
        ...paying,
        Story.clock("2026-11-20T09:00:00Z"),
        Story.provide(CurrentTerms, metered),
        Story.when(claim("xApi", 50)),
        Story.then(book, PeriodOpened.make(), counted("xApi", 50, 50, 50, 5, 50)),
        Story.call(Payments.reportUsage, { identifier: "xApi:ws-pays:2026-11:1", value: 50 }),
        Story.succeed(Payments.reportUsage, {}),
        Story.then(book, UsageReported.make({ identifier: "xApi:ws-pays:2026-11:1" })),
        Story.clock("2026-11-30T23:59:59Z"),
        Story.then(book),
        Story.clock("2026-12-01T00:00:00Z"),
        Story.then(book, PeriodClosed.make({ charge: 5 })),
        Story.then(customer, ChargeCarried.make({ month: november, cents: 5, unpaidAfter: 5 })),
        Story.view(Usage, book, (usage) => {
          assert.deepStrictEqual(usage.meters.xApi, {
            used: 50,
            billed: 50,
            charge: 5,
            reports: 1,
            forgiven: 0,
          });
          assert.strictEqual(usage.charge, 5);
          assert.isTrue(usage.closed);
        }),
        // Usage may still be given back on a closed book; none is claimed on it.
        Story.when(claim("xApi", 1)),
        Story.rejected(NotCurrentPeriod.make({ month: december })),
      ),
  );

  it.effect("a book is removed 400 days after its month ends", () =>
    story(
      ...enrolled,
      Story.clock("2026-11-20T09:00:00Z"),
      Story.provide(CurrentTerms, metered),
      Story.when(claim("managedAds", 1)),
      Story.then(book, PeriodOpened.make(), counted("managedAds", 1, 1, 0, 0, 0)),
      Story.clock("2026-12-01T00:00:00Z"),
      Story.then(book, PeriodClosed.make({ charge: 0 })),
      Story.clock("2028-01-05T00:00:00Z"),
      Story.then(book),
      Story.state(book, { opened: false, closed: false }),
    ),
  );
});
