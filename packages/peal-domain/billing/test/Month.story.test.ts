import { Story } from "@alchemy.run/domain/Story";
import { describe, it } from "@effect/vitest";
import { CurrentTerms } from "../src/CurrentTerms.context.ts";
import { AccountDays } from "../src/Customer/AccountDays.view.ts";
import { CalendarDay } from "../src/Customer/CalendarDay.ts";
import { PlaceReleased, ReleasePlace } from "../src/Customer/ReleasePlace.command.ts";
import { PlaceReserved, ReservePlace } from "../src/Customer/ReservePlace.command.ts";
import { Standing } from "../src/Customer/Standing.view.ts";
import { PeakRaised, StartDay } from "../src/Customer/StartDay.command.ts";
import { Payments } from "../src/Payments.external.ts";
import { Period } from "../src/Period/Period.aggregate.ts";
import { periodId } from "../src/Period/Period.id.ts";
import { Prices } from "../src/Prices.query.ts";
import {
  CustomerOpened,
  WorkspaceAdded,
  WorkspaceBilled,
} from "../src/Workspace/AddWorkspace.command.ts";
import { Billed } from "../src/Workspace/Billed.view.ts";
import { Workspace } from "../src/Workspace/Workspace.aggregate.ts";
import {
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
  subscription,
  unmetered,
} from "./fixtures.ts";

// What the billing page reads of a customer's month: who pays for a
// workspace, the social accounts connected across the pool, their daily
// peaks and the account-days they make, and whether the server bills.
// Synthetic ids only.

const opened = Story.given(
  customer,
  CustomerOpened.make(),
  WorkspaceAdded.make({ workspaceId: payer }),
  WorkspaceAdded.make({ workspaceId: second }),
);
const reserve = (reservation: string) =>
  ReservePlace.make({ customerId: payer, reservation, billedPerUse: false });
const novemberDays = Period.ref(periodId(payer, november));
const peak = (day: string, n: number, value = 0) =>
  PeakRaised.make({
    day: CalendarDay.make(day),
    peak: n,
    report:
      value === 0
        ? null
        : { identifier: `acc:ws-pays:${day}:${n}`, providerCustomerId: "cus_synthetic_1", value },
  });

describe("who pays for a workspace", () => {
  it.effect(
    "a workspace's members read the customer billed for it, itself or another; none before it was billed",
    () =>
      story(
        Story.given(payerWorkspace, WorkspaceBilled.make({ customerId: payer })),
        Story.given(secondWorkspace, WorkspaceBilled.make({ customerId: payer })),
        Story.view(Billed, payerWorkspace, { customerId: payer }),
        Story.view(Billed, secondWorkspace, { customerId: payer }),
        Story.view(Billed, Workspace.ref(stranger), Story.none),
      ),
  );
});

describe("the pool's social accounts", () => {
  it.effect(
    "the standing counts the workspaces paid for and the social accounts connected across them",
    () =>
      story(
        opened,
        Story.clock("2026-11-20T09:00:00Z"),
        Story.provide(CurrentTerms, metered),
        Story.view(Standing, customer, { workspaces: 2, connected: 0 }),
        Story.when(reserve("social-account:a")),
        Story.then(
          customer,
          PlaceReserved.make({ reservation: "social-account:a" }),
          peak("2026-11-20", 1),
        ),
        Story.when(reserve("social-account:b")),
        Story.then(
          customer,
          PlaceReserved.make({ reservation: "social-account:b" }),
          peak("2026-11-20", 2),
        ),
        Story.view(Standing, customer, { workspaces: 2, connected: 2 }),
        Story.when(ReleasePlace.make({ customerId: payer, reservation: "social-account:a" })),
        Story.then(customer, PlaceReleased.make({ reservation: "social-account:a" })),
        Story.view(Standing, customer, { connected: 1 }),
      ),
  );

  it.effect(
    "each day's peak makes the month's account-days; a peak only rises and the 31st counts none",
    () =>
      story(
        opened,
        Story.given(customer, peak("2026-11-20", 1), peak("2026-11-20", 3), peak("2026-11-21", 2)),
        Story.view(AccountDays, novemberDays, {
          peaks: { [CalendarDay.make("2026-11-20")]: 3, [CalendarDay.make("2026-11-21")]: 2 },
          accountDays: 5,
          billed: 0,
        }),
        Story.given(customer, peak("2026-12-31", 4), peak("2027-01-01", 4)),
        Story.view(AccountDays, Period.ref(periodId(payer, december)), { accountDays: 0 }),
      ),
  );

  it.effect("the account-days reported to the payment provider are kept beside those counted", () =>
    story(
      opened,
      Story.given(customer, subscription("active")),
      Story.clock("2026-11-22T00:00:00Z"),
      Story.given(customer, PlaceReserved.make({ reservation: "social-account:a" })),
      Story.provide(CurrentTerms, metered),
      Story.when(StartDay.make({ customerId: payer, day: CalendarDay.make("2026-11-22") })),
      Story.then(customer, peak("2026-11-22", 1, 1)),
      Story.call(Payments.reportAccountDays, { identifier: "acc:ws-pays:2026-11-22:1", value: 1 }),
      Story.succeed(Payments.reportAccountDays, {}),
      Story.view(AccountDays, novemberDays, { accountDays: 1, billed: 1 }),
    ),
  );
});

describe("whether the server bills", () => {
  it.effect(
    "a server without a payment provider answers unmetered, one with it its rate card",
    () =>
      story(
        Story.provide(CurrentTerms, unmetered),
        Story.query(Prices, {}, { _tag: "Unmetered" }),
        Story.provide(CurrentTerms, metered),
        Story.query(Prices, {}, metered),
      ),
  );
});
