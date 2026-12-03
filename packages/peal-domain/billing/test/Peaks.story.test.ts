import { Story } from "@alchemy.run/domain/Story";
import { describe, it } from "@effect/vitest";
import { CurrentTerms } from "../src/CurrentTerms.context.ts";
import { CalendarDay } from "../src/Customer/CalendarDay.ts";
import { RecordSubscription } from "../src/Customer/RecordSubscription.command.ts";
import { PlaceReserved, ReservePlace } from "../src/Customer/ReservePlace.command.ts";
import { PeakRaised, StartDay } from "../src/Customer/StartDay.command.ts";
import { Payments, UsageRefused } from "../src/Payments.external.ts";
import { CustomerOpened, WorkspaceAdded } from "../src/Workspace/AddWorkspace.command.ts";
import { at, customer, metered, payer, story, subscription } from "./fixtures.ts";

// The most social accounts a customer holds at once each day (UTC), which
// per-social-account pricing bills as account-days. Synthetic ids only.

const opened = Story.given(
  customer,
  CustomerOpened.make(),
  WorkspaceAdded.make({ workspaceId: payer }),
);
const places = (...ids: ReadonlyArray<string>) =>
  ids.map((reservation) => PlaceReserved.make({ reservation }));
const day = (iso: string) => CalendarDay.make(iso);
const peak = (on: string, n: number, billed = 0) =>
  PeakRaised.make({
    day: day(on),
    peak: n,
    report:
      billed === 0
        ? null
        : {
            identifier: `acc:ws-pays:${on}:${n}`,
            providerCustomerId: "cus_synthetic_1",
            value: billed,
          },
  });

describe("a day's peak", () => {
  it.effect(
    "a new day counts the social accounts held, and bills them while per-social-account pricing bills",
    () =>
      story(
        opened,
        Story.given(
          customer,
          subscription("active"),
          ...places("social-account:a", "social-account:b"),
          peak("2026-11-19", 2, 2),
        ),
        Story.when(StartDay.make({ customerId: payer, day: day("2026-11-20") })),
        Story.then(customer, peak("2026-11-20", 2, 2)),
        Story.call(Payments.reportAccountDays, {
          identifier: "acc:ws-pays:2026-11-20:2",
          value: 2,
        }),
        Story.succeed(Payments.reportAccountDays, {}),
        // Asked again, or for a day already counted, nothing more.
        Story.when(StartDay.make({ customerId: payer, day: day("2026-11-20") })),
        Story.then(customer),
      ),
  );

  it.effect("a peak only rises, and the rise bills what was not billed yet", () =>
    story(
      opened,
      Story.given(
        customer,
        subscription("active"),
        ...places("social-account:a"),
        peak("2026-11-20", 1, 1),
      ),
      Story.clock("2026-11-20T15:00:00Z"),
      Story.provide(CurrentTerms, metered),
      Story.when(
        ReservePlace.make({
          customerId: payer,
          reservation: "social-account:b",
          billedPerUse: false,
        }),
      ),
      Story.then(
        customer,
        PlaceReserved.make({ reservation: "social-account:b" }),
        peak("2026-11-20", 2, 1),
      ),
      Story.call(Payments.reportAccountDays, { identifier: "acc:ws-pays:2026-11-20:2", value: 1 }),
      Story.succeed(Payments.reportAccountDays, {}),
      Story.state(customer, { today: { day: day("2026-11-20"), peak: 2, reported: 2 } }),
    ),
  );

  it.effect("the 31st bills nothing, so a month never bills more than 30 days", () =>
    story(
      opened,
      Story.given(
        customer,
        subscription("active"),
        ...places("social-account:a"),
        peak("2026-12-30", 1, 1),
      ),
      Story.when(StartDay.make({ customerId: payer, day: day("2026-12-31") })),
      Story.then(customer, peak("2026-12-31", 1)),
    ),
  );

  it.effect("without social accounts the days stop", () =>
    story(
      opened,
      Story.given(customer, peak("2026-11-19", 1)),
      Story.when(StartDay.make({ customerId: payer, day: day("2026-11-20") })),
      Story.then(customer),
    ),
  );

  it.effect(
    "without per-social-account pricing the peak is kept and nothing billed; once it bills, the day's peak is",
    () =>
      story(
        opened,
        Story.given(
          customer,
          ...places("social-account:a", "social-account:b"),
          peak("2026-11-20", 2),
        ),
        Story.clock("2026-11-20T15:00:00Z"),
        Story.when(
          RecordSubscription.make({
            customerId: payer,
            subscriptionId: "sub_synthetic_1",
            plan: "payAsYouGo",
            status: "active",
            occurredAt: at("2026-11-20T15:00:00Z"),
            providerCustomerId: "cus_synthetic_1",
            startedAt: at("2026-11-20T15:00:00Z"),
          }),
        ),
        Story.then(
          customer,
          subscription("active", "payAsYouGo", "sub_synthetic_1", "2026-11-20T15:00:00Z"),
          peak("2026-11-20", 2, 2),
        ),
        Story.call(Payments.reportAccountDays, {
          identifier: "acc:ws-pays:2026-11-20:2",
          value: 2,
        }),
        Story.succeed(Payments.reportAccountDays, {}),
      ),
  );

  it.effect("a report the provider refuses is not sent again", () =>
    story(
      opened,
      Story.given(
        customer,
        subscription("active"),
        ...places("social-account:a"),
        peak("2026-11-19", 1, 1),
      ),
      Story.when(StartDay.make({ customerId: payer, day: day("2026-11-20") })),
      Story.then(customer, peak("2026-11-20", 1, 1)),
      Story.call(Payments.reportAccountDays, { identifier: "acc:ws-pays:2026-11-20:1", value: 1 }),
      Story.fail(
        Payments.reportAccountDays,
        UsageRefused.make({ code: "meter_event_customer_not_found" }),
      ),
      Story.state(customer, { today: { day: day("2026-11-20"), peak: 1, reported: 1 } }),
    ),
  );
});
