import { Story } from "@alchemy.run/domain/Story";
import { describe, it } from "@effect/vitest";
import { CurrentTerms } from "../src/CurrentTerms.context.ts";
import { FirstInvoicePaid } from "../src/Customer/RecordPayment.command.ts";
import { PlaceReleased, PlaceTransferred, ReleasePlace, TransferPlace } from "../src/Customer/ReleasePlace.command.ts";
import { PaymentMethodRequired } from "../src/Customer/RequirePaymentMethod.command.ts";
import { NoPlace, PaymentRequired, PlaceReserved, ReservePlace } from "../src/Customer/ReservePlace.command.ts";
import { CustomerOpened, WorkspaceAdded } from "../src/Workspace/AddWorkspace.command.ts";
import { card, customer, metered, payer, story, subscription, unmetered } from "./fixtures.ts";

// The places a customer's connected accounts hold, pooled across the
// workspaces it pays for. Synthetic ids only.

const opened = Story.given(customer, new CustomerOpened(), new WorkspaceAdded({ workspaceId: payer }));
const reserve = (reservation: string, billedPerUse = false) =>
  new ReservePlace({ customerId: payer, reservation, billedPerUse });
const held = (...reservations: ReadonlyArray<string>) => reservations.map((reservation) => new PlaceReserved({ reservation }));

describe("places for accounts", () => {
  it.effect("the free tier holds its free accounts, the same one counted once, and refuses one more", () =>
    story(
      opened,
      Story.provide(CurrentTerms, metered),
      Story.when(reserve("account:a")),
      Story.then(customer, ...held("account:a")),
      Story.when(reserve("account:a")),
      Story.then(customer),
      Story.when(reserve("account:b")),
      Story.then(customer, ...held("account:b")),
      Story.when(reserve("account:c")),
      Story.rejected(new NoPlace({ limit: card.freeAccounts })),
    ),
  );

  it.effect("a place given back makes room again; one never held records nothing", () =>
    story(
      opened,
      Story.given(customer, ...held("account:a", "account:b")),
      Story.provide(CurrentTerms, metered),
      Story.when(new ReleasePlace({ customerId: payer, reservation: "account:a" })),
      Story.then(customer, new PlaceReleased({ reservation: "account:a" })),
      Story.when(new ReleasePlace({ customerId: payer, reservation: "account:a" })),
      Story.then(customer),
      Story.when(reserve("account:c")),
      Story.then(customer, ...held("account:c")),
    ),
  );

  it.effect("an account that moved keeps its place, without a limit asked", () =>
    story(
      opened,
      Story.given(customer, ...held("account:a", "account:b")),
      Story.provide(CurrentTerms, metered),
      Story.when(new TransferPlace({ customerId: payer, from: "account:a", to: "account:z" })),
      Story.then(customer, new PlaceTransferred({ from: "account:a", to: "account:z" })),
      Story.when(new TransferPlace({ customerId: payer, from: "account:a", to: "account:z" })),
      Story.then(customer),
    ),
  );

  it.effect("once staff required a payment method, the free tier holds none", () =>
    story(
      opened,
      Story.given(customer, new PaymentMethodRequired({ by: "staff-1" })),
      Story.provide(CurrentTerms, metered),
      Story.when(reserve("account:a")),
      Story.rejected(new NoPlace({ limit: 0 })),
    ),
  );

  it.effect("per-account pricing holds the accounts until a first payment, then any number", () =>
    story(
      opened,
      Story.given(customer, subscription("active"), ...held(...Array.from({ length: card.accountsUntilPaid }, (_, n) => `account:${n}`))),
      Story.provide(CurrentTerms, metered),
      Story.when(reserve("account:one-more")),
      Story.rejected(new NoPlace({ limit: card.accountsUntilPaid })),
      Story.given(customer, new FirstInvoicePaid({ invoiceId: "in_synthetic_1" })),
      Story.when(reserve("account:one-more")),
      Story.then(customer, ...held("account:one-more")),
    ),
  );

  it.effect("a platform that bills each call needs per-account pricing", () =>
    story(
      opened,
      Story.provide(CurrentTerms, metered),
      Story.when(reserve("account:x", true)),
      Story.rejected(new PaymentRequired()),
      Story.given(customer, subscription("active")),
      Story.when(reserve("account:x", true)),
      Story.then(customer, ...held("account:x")),
    ),
  );

  it.effect("a server that does not bill holds nothing and refuses nothing", () =>
    story(
      opened,
      Story.provide(CurrentTerms, unmetered),
      Story.when(reserve("account:a", true)),
      Story.when(reserve("account:b")),
      Story.when(reserve("account:c")),
      Story.then(customer),
    ),
  );
});
