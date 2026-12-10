import { Story } from "@alchemy.run/domain/Story";
import { describe, it } from "@effect/vitest";
import { CurrentTerms } from "../src/CurrentTerms.context.ts";
import { CalendarDay } from "../src/Customer/CalendarDay.ts";
import { LimitOverrideGranted } from "../src/Customer/GrantLimitOverride.command.ts";
import { FirstInvoicePaid } from "../src/Customer/RecordPayment.command.ts";
import {
  PlaceReleased,
  PlaceTransferred,
  ReleasePlace,
  TransferPlace,
} from "../src/Customer/ReleasePlace.command.ts";
import { PaymentMethodRequired } from "../src/Customer/RequirePaymentMethod.command.ts";
import {
  NoPlace,
  PaymentRequired,
  PlaceReserved,
  ReservePlace,
} from "../src/Customer/ReservePlace.command.ts";
import { PeakRaised } from "../src/Customer/StartDay.command.ts";
import { Payments } from "../src/Payments.external.ts";
import { CustomerOpened, WorkspaceAdded } from "../src/Workspace/AddWorkspace.command.ts";
import { card, customer, metered, payer, story, subscription, unmetered } from "./fixtures.ts";

// The places a customer's connected social accounts hold, pooled across the
// workspaces it pays for. Synthetic ids only.

const opened = Story.given(
  customer,
  CustomerOpened.make(),
  WorkspaceAdded.make({ workspaceId: payer }),
);
const reserve = (reservation: string, billedPerUse = false) =>
  ReservePlace.make({ customerId: payer, reservation, billedPerUse });
/** The day's peak of social accounts held at once, and the account-days it bills while per-social-account pricing bills. */
const day = CalendarDay.make("2026-11-20");
const peak = (n: number, billed = 0) =>
  PeakRaised.make({
    day,
    peak: n,
    report:
      billed === 0
        ? null
        : {
            identifier: `acc:ws-pays:${day}:${n}`,
            providerCustomerId: "cus_synthetic_1",
            value: billed,
          },
  });
const today = Story.clock("2026-11-20T09:00:00Z");

const held = (...reservations: ReadonlyArray<string>) =>
  reservations.map((reservation) => PlaceReserved.make({ reservation }));

describe("places for social accounts", () => {
  it.effect(
    "the free tier holds its free social accounts, the same one counted once, and refuses one more",
    () =>
      story(
        opened,
        today,
        Story.provide(CurrentTerms, metered),
        Story.when(reserve("social-account:a")),
        Story.then(customer, ...held("social-account:a"), peak(1)),
        Story.when(reserve("social-account:a")),
        Story.then(customer),
        Story.when(reserve("social-account:b")),
        Story.then(customer, ...held("social-account:b"), peak(2)),
        Story.when(reserve("social-account:c")),
        Story.rejected(NoPlace.make({ limit: card.freeSocialAccounts })),
      ),
  );

  it.effect("a place given back makes room again; one never held records nothing", () =>
    story(
      opened,
      Story.given(customer, ...held("social-account:a", "social-account:b")),
      Story.provide(CurrentTerms, metered),
      Story.when(ReleasePlace.make({ customerId: payer, reservation: "social-account:a" })),
      Story.then(customer, PlaceReleased.make({ reservation: "social-account:a" })),
      Story.when(ReleasePlace.make({ customerId: payer, reservation: "social-account:a" })),
      Story.then(customer),
      today,
      Story.when(reserve("social-account:c")),
      Story.then(customer, ...held("social-account:c"), peak(2)),
    ),
  );

  it.effect("a social account that moved keeps its place, without a limit asked", () =>
    story(
      opened,
      Story.given(customer, ...held("social-account:a", "social-account:b")),
      Story.provide(CurrentTerms, metered),
      Story.when(
        TransferPlace.make({ customerId: payer, from: "social-account:a", to: "social-account:z" }),
      ),
      Story.then(
        customer,
        PlaceTransferred.make({ from: "social-account:a", to: "social-account:z" }),
      ),
      Story.when(
        TransferPlace.make({ customerId: payer, from: "social-account:a", to: "social-account:z" }),
      ),
      Story.then(customer),
    ),
  );

  it.effect("once staff required a payment method, the free tier holds none", () =>
    story(
      opened,
      Story.given(
        customer,
        PaymentMethodRequired.make({ by: "staff-1", reason: "Free tier abused" }),
      ),
      Story.provide(CurrentTerms, metered),
      Story.when(reserve("social-account:a")),
      Story.rejected(NoPlace.make({ limit: 0 })),
    ),
  );

  it.effect(
    "per-social-account pricing holds the social accounts until a first payment, then any number",
    () =>
      story(
        opened,
        Story.given(
          customer,
          subscription("active"),
          ...held(
            ...Array.from(
              { length: card.socialAccountsUntilPaid },
              (_, n) => `social-account:${n}`,
            ),
          ),
        ),
        Story.provide(CurrentTerms, metered),
        Story.when(reserve("social-account:one-more")),
        Story.rejected(NoPlace.make({ limit: card.socialAccountsUntilPaid })),
        Story.given(customer, FirstInvoicePaid.make({ invoiceId: "in_synthetic_1" })),
        today,
        Story.when(reserve("social-account:one-more")),
        // Per-social-account pricing bills the day's peak as account-days.
        Story.then(customer, ...held("social-account:one-more"), peak(101, 101)),
        Story.call(Payments.reportAccountDays, {
          identifier: "acc:ws-pays:2026-11-20:101",
          value: 101,
        }),
        Story.succeed(Payments.reportAccountDays, {}),
      ),
  );

  it.effect("a platform that bills each call needs per-social-account pricing", () =>
    story(
      opened,
      Story.provide(CurrentTerms, metered),
      Story.when(reserve("social-account:x", true)),
      Story.rejected(PaymentRequired.make()),
      Story.given(customer, subscription("active")),
      today,
      Story.when(reserve("social-account:x", true)),
      Story.then(customer, ...held("social-account:x"), peak(1, 1)),
      Story.call(Payments.reportAccountDays, { identifier: "acc:ws-pays:2026-11-20:1", value: 1 }),
      Story.succeed(Payments.reportAccountDays, {}),
    ),
  );

  it.effect(
    "a limit override lifts social account limits for non-X platforms, still refuses X without payment, and bills no account-days",
    () =>
      story(
        opened,
        Story.given(
          customer,
          LimitOverrideGranted.make({ by: "staff-7", reason: "Community partner" }),
          ...held("social-account:a", "social-account:b"),
        ),
        today,
        Story.provide(CurrentTerms, metered),
        // Non-X account past the free limit is granted.
        Story.when(reserve("social-account:c")),
        Story.then(customer, ...held("social-account:c"), peak(3)),
        // X (billedPerUse) still requires a payment method.
        Story.when(reserve("social-account:x", true)),
        Story.rejected(PaymentRequired.make()),
        // With payAsYouGo active (e.g. card on file for X), X connects and Peal bills 0 account-days.
        Story.given(customer, subscription("active")),
        Story.when(reserve("social-account:x", true)),
        Story.then(customer, ...held("social-account:x"), peak(4, 0)),
      ),
  );

  it.effect("a server that does not bill holds nothing and refuses nothing", () =>
    story(
      opened,
      Story.provide(CurrentTerms, unmetered),
      Story.when(reserve("social-account:a", true)),
      Story.when(reserve("social-account:b")),
      Story.when(reserve("social-account:c")),
      Story.then(customer),
    ),
  );
});
