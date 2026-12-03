import { Story } from "@alchemy.run/domain/Story";
import { assert, describe, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { CurrentTerms } from "../src/CurrentTerms.context.ts";
import { SpendCapSet } from "../src/Customer/SetSpendCap.command.ts";
import type { Meter } from "../src/Meter.ts";
import { Payments } from "../src/Payments.external.ts";
import { AllowanceReached } from "../src/Period/AllowanceReached.event.ts";
import { ClaimUsage, PeriodOpened, UsageClaimed } from "../src/Period/ClaimUsage.command.ts";
import { LimitReached } from "../src/Period/LimitReached.rejection.ts";
import { endOf } from "../src/Period/Period.id.ts";
import { UsageReported } from "../src/Period/SettleReport.command.ts";
import { SpendCapUsed } from "../src/Period/SpendCapUsed.event.ts";
import {
  CustomerOpened,
  WorkspaceAdded,
  WorkspaceBilled,
} from "../src/Workspace/AddWorkspace.command.ts";
import {
  book,
  customer,
  metered,
  november,
  payer,
  payerWorkspace,
  story,
  subscription,
  told,
  used,
} from "./fixtures.ts";

const enrolled = [
  Story.given(customer, CustomerOpened.make(), WorkspaceAdded.make({ workspaceId: payer })),
  Story.given(payerWorkspace, WorkspaceBilled.make({ customerId: payer })),
] as const;

const paying = [...enrolled, Story.given(customer, subscription("active"))] as const;

const claim = (meter: Meter, units: number) =>
  ClaimUsage.make({ workspaceId: payer, customerId: payer, month: november, meter, units });

const inNovember = [
  Story.clock("2026-11-20T09:00:00Z"),
  Story.provide(CurrentTerms, metered),
] as const;

/** An X claim as the book records it, with its n-th report. */
const xClaimed = (
  units: number,
  usedAfter: number,
  chargeAfter: number,
  value: number,
  n: number,
) =>
  UsageClaimed.make({
    workspaceId: payer,
    meter: "xApi",
    units,
    usedAfter,
    billedAfter: usedAfter,
    chargeAfter,
    report: {
      identifier: `xApi:ws-pays:2026-11:${n}`,
      providerCustomerId: "cus_synthetic_1",
      meter: "xApi",
      value,
    },
  });

describe("what is included, reached without a payment method", () => {
  it.effect(
    "the claim that reaches it records that the allowance is reached, with when it resets",
    () =>
      story(
        ...enrolled,
        Story.given(book, PeriodOpened.make(), used("outboundMessages", 9_990)),
        ...inNovember,
        Story.when(claim("outboundMessages", 10)),
        Story.then(
          book,
          UsageClaimed.make({
            workspaceId: payer,
            meter: "outboundMessages",
            units: 10,
            usedAfter: 10000,
            billedAfter: 0,
            chargeAfter: 0,
            report: null,
          }),
          AllowanceReached.make({
            meter: "outboundMessages",
            allowed: 10000,
            resetsAt: endOf(november),
          }),
        ),
      ),
  );

  it.effect("a claim that stays below it records nothing more", () =>
    story(
      ...enrolled,
      Story.given(book, PeriodOpened.make(), used("outboundMessages", 100)),
      ...inNovember,
      Story.when(claim("outboundMessages", 10)),
      Story.then(
        book,
        UsageClaimed.make({
          workspaceId: payer,
          meter: "outboundMessages",
          units: 10,
          usedAfter: 110,
          billedAfter: 0,
          chargeAfter: 0,
          report: null,
        }),
      ),
    ),
  );

  it.effect("a customer that pays is never told: it is billed past what is included", () =>
    story(
      ...paying,
      Story.given(book, PeriodOpened.make(), used("managedAds", 499)),
      ...inNovember,
      Story.when(claim("managedAds", 1)),
      Story.then(
        book,
        UsageClaimed.make({
          workspaceId: payer,
          meter: "managedAds",
          units: 1,
          usedAfter: 500,
          billedAfter: 0,
          chargeAfter: 0,
          report: null,
        }),
      ),
    ),
  );
});

describe("a spend cap, crossed", () => {
  it.effect("the claim that passes 80% of the cap records it", () =>
    story(
      ...paying,
      // The rate card's X cap: 2,500 cents; 1 cent per 10 units.
      Story.given(book, PeriodOpened.make(), xClaimed(19_990, 19_990, 1_999, 19_990, 1)),
      ...inNovember,
      Story.when(claim("xApi", 10)),
      Story.then(
        book,
        xClaimed(10, 20_000, 2_000, 10, 2),
        SpendCapUsed.make({ group: "x", percent: 80, cap: 2500, resetsAt: endOf(november) }),
      ),
      Story.call(Payments.reportUsage, { identifier: "xApi:ws-pays:2026-11:2", value: 10 }),
      Story.succeed(Payments.reportUsage, {}),
      Story.then(book, UsageReported.make({ identifier: "xApi:ws-pays:2026-11:2" })),
    ),
  );

  it.effect("one claim may cross 80% and 100% at once", () =>
    story(
      ...paying,
      Story.given(customer, SpendCapSet.make({ group: "x", cents: 100 })),
      Story.given(book, PeriodOpened.make()),
      ...inNovember,
      Story.when(claim("xApi", 1_000)),
      Story.then(
        book,
        xClaimed(1_000, 1_000, 100, 1_000, 1),
        SpendCapUsed.make({ group: "x", percent: 80, cap: 100, resetsAt: endOf(november) }),
        SpendCapUsed.make({ group: "x", percent: 100, cap: 100, resetsAt: endOf(november) }),
      ),
      Story.call(Payments.reportUsage, { identifier: "xApi:ws-pays:2026-11:1", value: 1_000 }),
      Story.succeed(Payments.reportUsage, {}),
      Story.then(book, UsageReported.make({ identifier: "xApi:ws-pays:2026-11:1" })),
    ),
  );

  it.effect("a cap of nothing is never told: the group stops at what is included", () =>
    story(
      ...paying,
      Story.given(customer, SpendCapSet.make({ group: "x", cents: 0 })),
      Story.given(book, PeriodOpened.make()),
      ...inNovember,
      Story.when(claim("xApi", 1)),
      Story.rejected(
        LimitReached.make({
          meter: "xApi",
          allowed: 0,
          used: 0,
          reason: "spendCapReached",
          resetsAt: endOf(november),
        }),
      ),
    ),
  );
});

describe("a threshold, told to the workspaces the customer pays for", () => {
  it.effect("an allowance reached is told once to each workspace, keyed by the book's event", () =>
    Effect.sync(() => void told.splice(0)).pipe(
      Effect.andThen(
        story(
          ...enrolled,
          Story.given(book, PeriodOpened.make(), used("outboundMessages", 9_990)),
          ...inNovember,
          Story.when(claim("outboundMessages", 10)),
          Story.then(
            book,
            UsageClaimed.make({
              workspaceId: payer,
              meter: "outboundMessages",
              units: 10,
              usedAfter: 10000,
              billedAfter: 0,
              chargeAfter: 0,
              report: null,
            }),
            AllowanceReached.make({
              meter: "outboundMessages",
              allowed: 10000,
              resetsAt: endOf(november),
            }),
          ),
        ),
      ),
      Effect.andThen(
        Effect.sync(() => {
          assert.strictEqual(told.length, 1);
          const [reached] = told;
          assert.strictEqual(reached?._tag, "AllowanceReached");
          assert.strictEqual(reached?.workspaceId, payer);
          assert.strictEqual(
            reached?._tag === "AllowanceReached" && reached.meter,
            "outboundMessages",
          );
          assert.ok(reached?.eventId.includes("2026-11"));
        }),
      ),
    ),
  );
});
