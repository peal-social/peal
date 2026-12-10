import { Story } from "@alchemy.run/domain/Story";
import { describe, it } from "@effect/vitest";
import { CurrentTerms } from "../src/CurrentTerms.context.ts";
import { LimitOverrideGranted } from "../src/Customer/GrantLimitOverride.command.ts";
import { PaymentMethodRequired } from "../src/Customer/RequirePaymentMethod.command.ts";
import type { Meter } from "../src/Meter.ts";
import { AllowanceReached } from "../src/Period/AllowanceReached.event.ts";
import {
  ClaimUsage,
  NotBilledTo,
  NotCurrentPeriod,
  PeriodOpened,
  UsageClaimed,
} from "../src/Period/ClaimUsage.command.ts";
import { PeriodClosed } from "../src/Period/ClosePeriod.command.ts";
import { ForgiveUsage, UsageForgiven } from "../src/Period/ForgiveUsage.command.ts";
import { LimitReached } from "../src/Period/LimitReached.rejection.ts";
import { endOf } from "../src/Period/Period.id.ts";
import { ReturnUsage, UsageReturned } from "../src/Period/ReturnUsage.command.ts";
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
  second,
  secondWorkspace,
  story,
  stranger,
  unmetered,
  used,
} from "./fixtures.ts";

const enrolled = [
  Story.given(
    customer,
    CustomerOpened.make(),
    WorkspaceAdded.make({ workspaceId: payer }),
    WorkspaceAdded.make({ workspaceId: second }),
  ),
  Story.given(payerWorkspace, WorkspaceBilled.make({ customerId: payer })),
  Story.given(secondWorkspace, WorkspaceBilled.make({ customerId: payer })),
] as const;

const claim = (meter: Meter, units: number, workspaceId = payer, month = november) =>
  ClaimUsage.make({ workspaceId, customerId: payer, month, meter, units });

const claimed = (meter: Meter, units: number, usedAfter: number, workspaceId = payer) =>
  UsageClaimed.make({
    workspaceId,
    meter,
    units,
    usedAfter,
    billedAfter: 0,
    chargeAfter: 0,
    report: null,
  });

describe("claiming usage without a payment method", () => {
  it.effect(
    "the first claim opens the month's book; claims of every workspace count together",
    () =>
      story(
        ...enrolled,
        Story.clock("2026-11-20T09:00:00Z"),
        Story.provide(CurrentTerms, metered),
        Story.when(claim("outboundMessages", 3)),
        Story.then(book, PeriodOpened.make(), claimed("outboundMessages", 3, 3)),
        Story.replied({ metered: true, used: 3 }),
        Story.when(claim("outboundMessages", 2, second)),
        Story.then(book, claimed("outboundMessages", 2, 5, second)),
        Story.replied({ metered: true, used: 5 }),
      ),
  );

  it.effect(
    "a claim up to what is included without one is granted, and one unit past it refused",
    () =>
      story(
        ...enrolled,
        Story.given(book, PeriodOpened.make(), used("outboundMessages", 9_999)),
        Story.clock("2026-11-20T09:00:00Z"),
        Story.provide(CurrentTerms, metered),
        Story.when(claim("outboundMessages", 1)),
        Story.then(
          book,
          claimed("outboundMessages", 1, 10_000),
          AllowanceReached.make({
            meter: "outboundMessages",
            allowed: 10000,
            resetsAt: endOf(november),
          }),
        ),
        Story.when(claim("outboundMessages", 1)),
        Story.rejected(
          LimitReached.make({
            meter: "outboundMessages",
            allowed: 10000,
            used: 10000,
            reason: "paymentMethodRequired",
            resetsAt: endOf(november),
          }),
        ),
        Story.then(book),
      ),
  );

  it.effect("X and the assistant include nothing without a payment method", () =>
    story(
      ...enrolled,
      Story.clock("2026-11-20T09:00:00Z"),
      Story.provide(CurrentTerms, metered),
      Story.when(claim("xApi", 1)),
      Story.rejected(
        LimitReached.make({
          meter: "xApi",
          allowed: 0,
          used: 0,
          reason: "paymentMethodRequired",
          resetsAt: endOf(november),
        }),
      ),
      Story.when(claim("assistantRequests", 1)),
      Story.rejected(
        LimitReached.make({
          meter: "assistantRequests",
          allowed: 0,
          used: 0,
          reason: "paymentMethodRequired",
          resetsAt: endOf(november),
        }),
      ),
    ),
  );

  it.effect(
    "with a limit override, Peal meters pass their free allowance while X and Peal AI stay blocked",
    () =>
      story(
        ...enrolled,
        Story.given(
          customer,
          LimitOverrideGranted.make({ by: "staff-7", reason: "Community partner" }),
        ),
        Story.given(book, PeriodOpened.make(), used("outboundMessages", 10_000)),
        Story.clock("2026-11-20T09:00:00Z"),
        Story.provide(CurrentTerms, metered),
        // Non-partner meters pass the free allowance with no LimitReached or AllowanceReached.
        Story.when(claim("outboundMessages", 500)),
        Story.then(book, claimed("outboundMessages", 500, 10_500)),
        Story.when(claim("managedAds", 600)),
        Story.then(book, claimed("managedAds", 600, 600)),
        Story.when(claim("automationRuns", 1_000)),
        Story.then(book, claimed("automationRuns", 1_000, 1_000)),
        // External-partner meters (X and Peal's hosted assistant) stay blocked without payment.
        Story.when(claim("xApi", 1)),
        Story.rejected(
          LimitReached.make({
            meter: "xApi",
            allowed: 0,
            used: 0,
            reason: "paymentMethodRequired",
            resetsAt: endOf(november),
          }),
        ),
        Story.when(claim("assistantRequests", 1)),
        Story.rejected(
          LimitReached.make({
            meter: "assistantRequests",
            allowed: 0,
            used: 0,
            reason: "paymentMethodRequired",
            resetsAt: endOf(november),
          }),
        ),
        Story.when(claim("assistantImages", 1)),
        Story.rejected(
          LimitReached.make({
            meter: "assistantImages",
            allowed: 0,
            used: 0,
            reason: "paymentMethodRequired",
            resetsAt: endOf(november),
          }),
        ),
      ),
  );

  it.effect("once staff required a payment method, nothing is included", () =>
    story(
      ...enrolled,
      Story.given(
        customer,
        PaymentMethodRequired.make({ by: "staff-1", reason: "Free tier abused" }),
      ),
      Story.clock("2026-11-20T09:00:00Z"),
      Story.provide(CurrentTerms, metered),
      Story.when(claim("outboundMessages", 1)),
      Story.rejected(
        LimitReached.make({
          meter: "outboundMessages",
          allowed: 0,
          used: 0,
          reason: "paymentMethodRequired",
          resetsAt: endOf(november),
        }),
      ),
    ),
  );

  it.effect("a retried claim, under the same command id, counts once", () =>
    story(
      ...enrolled,
      Story.clock("2026-11-20T09:00:00Z"),
      Story.provide(CurrentTerms, metered),
      Story.when(claim("managedAds", 4), { commandId: "inbox:reply-1:claim" }),
      Story.then(book, PeriodOpened.make(), claimed("managedAds", 4, 4)),
      Story.when(claim("managedAds", 4), { commandId: "inbox:reply-1:claim" }),
      Story.then(book),
      Story.replied({ metered: true, used: 4 }),
    ),
  );

  it.effect(
    "a claim for a workspace its customer does not pay for is refused, naming who does",
    () =>
      story(
        ...enrolled,
        Story.clock("2026-11-20T09:00:00Z"),
        Story.provide(CurrentTerms, metered),
        Story.when(claim("outboundMessages", 1, stranger)),
        Story.rejected(NotBilledTo.make({ customerId: null })),
      ),
  );

  it.effect("a claim counts in the current month only", () =>
    story(
      ...enrolled,
      Story.clock("2026-12-01T00:00:01Z"),
      Story.provide(CurrentTerms, metered),
      Story.when(claim("outboundMessages", 1)),
      Story.rejected(NotCurrentPeriod.make({ month: december })),
    ),
  );

  it.effect("on a server that does not bill, nothing is counted or refused, enrolled or not", () =>
    story(
      Story.clock("2026-11-20T09:00:00Z"),
      Story.provide(CurrentTerms, unmetered),
      Story.when(claim("xApi", 1_000_000, stranger)),
      Story.then(book),
      Story.replied({ metered: false, used: 0 }),
      Story.when(
        ReturnUsage.make({
          workspaceId: payer,
          customerId: payer,
          month: november,
          meter: "xApi",
          units: 5,
        }),
      ),
      Story.then(book),
    ),
  );
});

describe("giving usage back", () => {
  it.effect("units that bought nothing come off the book, never below zero", () =>
    story(
      ...enrolled,
      Story.given(book, PeriodOpened.make(), used("outboundMessages", 3)),
      Story.clock("2026-11-20T09:00:00Z"),
      Story.provide(CurrentTerms, metered),
      Story.when(
        ReturnUsage.make({
          workspaceId: second,
          customerId: payer,
          month: november,
          meter: "outboundMessages",
          units: 2,
        }),
      ),
      Story.then(
        book,
        UsageReturned.make({
          workspaceId: second,
          meter: "outboundMessages",
          units: 2,
          usedAfter: 1,
          billedAfter: 0,
          chargeAfter: 0,
          report: null,
        }),
      ),
      Story.when(
        ReturnUsage.make({
          workspaceId: payer,
          customerId: payer,
          month: november,
          meter: "outboundMessages",
          units: 5,
        }),
      ),
      Story.then(
        book,
        UsageReturned.make({
          workspaceId: payer,
          meter: "outboundMessages",
          units: 1,
          usedAfter: 0,
          billedAfter: 0,
          chargeAfter: 0,
          report: null,
        }),
      ),
      Story.when(
        ReturnUsage.make({
          workspaceId: payer,
          customerId: payer,
          month: november,
          meter: "outboundMessages",
          units: 1,
        }),
      ),
      Story.then(book),
    ),
  );

  it.effect("a closed month takes nothing back: what it billed was carried and reported", () =>
    story(
      ...enrolled,
      Story.given(
        book,
        PeriodOpened.make(),
        used("outboundMessages", 3),
        PeriodClosed.make({ charge: 0 }),
      ),
      Story.clock("2026-12-02T09:00:00Z"),
      Story.provide(CurrentTerms, metered),
      Story.when(
        ReturnUsage.make({
          workspaceId: payer,
          customerId: payer,
          month: november,
          meter: "outboundMessages",
          units: 2,
        }),
      ),
      Story.then(book),
      Story.when(
        ForgiveUsage.make({
          workspaceId: payer,
          customerId: payer,
          month: november,
          meter: "outboundMessages",
          units: 2,
        }),
      ),
      Story.then(book),
    ),
  );

  it.effect("failed units are forgiven up to what is included, and count past it", () =>
    story(
      ...enrolled,
      Story.given(book, PeriodOpened.make(), used("managedAds", 500)),
      Story.clock("2026-11-20T09:00:00Z"),
      Story.provide(CurrentTerms, metered),
      Story.when(
        ForgiveUsage.make({
          workspaceId: payer,
          customerId: payer,
          month: november,
          meter: "managedAds",
          units: 400,
        }),
      ),
      Story.then(
        book,
        UsageForgiven.make({
          workspaceId: payer,
          meter: "managedAds",
          units: 400,
          forgivenAfter: 400,
          usedAfter: 100,
          billedAfter: 0,
          chargeAfter: 0,
          report: null,
        }),
      ),
      Story.when(claim("managedAds", 300)),
      Story.then(book, claimed("managedAds", 300, 400)),
      // 400 forgiven and 101 more would pass the 500 included: they count.
      Story.when(
        ForgiveUsage.make({
          workspaceId: payer,
          customerId: payer,
          month: november,
          meter: "managedAds",
          units: 101,
        }),
      ),
      Story.then(book),
    ),
  );
});
