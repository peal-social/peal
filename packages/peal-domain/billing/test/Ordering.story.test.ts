import { Story } from "@alchemy.run/domain/Story";
import { describe, it } from "@effect/vitest";
import { member } from "peal-domain-shared/Actor";
import { CurrentActor } from "peal-domain-shared/CurrentActor.context";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { PersonRequired } from "peal-domain-shared/PersonRequired.rejection";
import { UserId } from "peal-domain-shared/User.id";
import { CurrentTerms } from "../src/CurrentTerms.context.ts";
import { AlreadySubscribed } from "../src/Customer/AlreadySubscribed.rejection.ts";
import { BillingOff } from "../src/Customer/BillingOff.rejection.ts";
import { NoProviderCustomer } from "../src/Customer/NoProviderCustomer.rejection.ts";
import { NotBillingWorkspace } from "../src/Customer/NotBillingWorkspace.rejection.ts";
import { OpenPortal } from "../src/Customer/OpenPortal.command.ts";
import { OrderPlaced, PlaceOrder } from "../src/Customer/PlaceOrder.command.ts";
import {
  ProviderCustomerRecorded,
  RecordProviderCustomer,
} from "../src/Customer/RecordProviderCustomer.command.ts";
import { CustomerOpened, WorkspaceAdded } from "../src/Workspace/AddWorkspace.command.ts";
import { customer, metered, payer, second, story, subscription, unmetered } from "./fixtures.ts";

// Ordering per-social-account pricing, the payment provider's record of the
// customer, and its portal. Synthetic ids only.

const opened = Story.given(
  customer,
  CustomerOpened.make(),
  WorkspaceAdded.make({ workspaceId: payer }),
);
const inPerson = { _tag: "Session", secondFactor: false } as const;
const manager = member(payer, ["billing:read", "billing:manage"], "user-1", inPerson);
const order = (orderId = "order-synthetic-1") =>
  PlaceOrder.make({ customerId: payer, orderId, consentVersion: "2026-11-25" });

describe("an order", () => {
  it.effect(
    "a manager of the paying workspace orders in person; the same order again records nothing",
    () =>
      story(
        opened,
        Story.provide(CurrentActor, manager),
        Story.provide(CurrentTerms, metered),
        Story.when(order()),
        Story.then(
          customer,
          OrderPlaced.make({
            orderId: "order-synthetic-1",
            consentVersion: "2026-11-25",
            by: UserId.make("user-1"),
          }),
        ),
        Story.replied({ orderId: "order-synthetic-1", providerCustomerId: null }),
        Story.when(order()),
        Story.then(customer),
        Story.replied({ orderId: "order-synthetic-1", providerCustomerId: null }),
      ),
  );

  it.effect("the reply names the customer's record at the provider once one is kept", () =>
    story(
      opened,
      Story.given(
        customer,
        ProviderCustomerRecorded.make({ providerCustomerId: "cus_synthetic_1" }),
      ),
      Story.provide(CurrentActor, manager),
      Story.provide(CurrentTerms, metered),
      Story.when(order()),
      Story.then(
        customer,
        OrderPlaced.make({
          orderId: "order-synthetic-1",
          consentVersion: "2026-11-25",
          by: UserId.make("user-1"),
        }),
      ),
      Story.replied({ orderId: "order-synthetic-1", providerCustomerId: "cus_synthetic_1" }),
    ),
  );

  it.effect(
    "refused to a key, an application or staff acting as the member, without billing:manage, and outside the paying workspace",
    () =>
      story(
        opened,
        Story.provide(CurrentTerms, metered),
        Story.provide(
          CurrentActor,
          member(payer, ["billing:manage"], "user-1", { _tag: "ApiKey", keyId: "key-synthetic" }),
        ),
        Story.when(order()),
        Story.rejected(PersonRequired.make()),
        Story.provide(
          CurrentActor,
          member(payer, ["billing:manage"], "user-1", {
            ...inPerson,
            impersonatedBy: UserId.make("staff-1"),
          }),
        ),
        Story.when(order()),
        Story.rejected(PersonRequired.make()),
        Story.provide(CurrentActor, member(payer, ["billing:read"], "user-1", inPerson)),
        Story.when(order()),
        Story.rejected(MissingPermission.make({ permission: "billing:manage" })),
        Story.provide(CurrentActor, member(second, ["billing:manage"], "user-2", inPerson)),
        Story.when(
          PlaceOrder.make({
            customerId: second,
            orderId: "order-synthetic-2",
            consentVersion: "2026-11-25",
          }),
        ),
        Story.rejected(NotBillingWorkspace.make({ customerId: second })),
      ),
  );

  it.effect(
    "refused while the customer already pays per social account, and where billing is off",
    () =>
      story(
        opened,
        Story.given(customer, subscription("active")),
        Story.provide(CurrentActor, manager),
        Story.provide(CurrentTerms, metered),
        Story.when(order()),
        Story.rejected(AlreadySubscribed.make()),
        Story.provide(CurrentTerms, unmetered),
        Story.when(order()),
        Story.rejected(BillingOff.make()),
      ),
  );

  it.effect("a subscription that ended lets the customer order again", () =>
    story(
      opened,
      Story.given(customer, subscription("canceled")),
      Story.provide(CurrentActor, manager),
      Story.provide(CurrentTerms, metered),
      Story.when(order()),
      Story.then(
        customer,
        OrderPlaced.make({
          orderId: "order-synthetic-1",
          consentVersion: "2026-11-25",
          by: UserId.make("user-1"),
        }),
      ),
    ),
  );
});

describe("the customer's record at the payment provider", () => {
  it.effect("the first kept stays, and the reply names it", () =>
    story(
      opened,
      Story.when(
        RecordProviderCustomer.make({ customerId: payer, providerCustomerId: "cus_synthetic_1" }),
      ),
      Story.then(
        customer,
        ProviderCustomerRecorded.make({ providerCustomerId: "cus_synthetic_1" }),
      ),
      Story.replied({ providerCustomerId: "cus_synthetic_1" }),
      Story.when(
        RecordProviderCustomer.make({ customerId: payer, providerCustomerId: "cus_synthetic_2" }),
      ),
      Story.then(customer),
      Story.replied({ providerCustomerId: "cus_synthetic_1" }),
    ),
  );

  it.effect("a subscription's event keeps its record when none is kept", () =>
    story(
      opened,
      Story.given(customer, subscription("active")),
      Story.when(
        RecordProviderCustomer.make({ customerId: payer, providerCustomerId: "cus_synthetic_2" }),
      ),
      Story.then(customer),
      Story.replied({ providerCustomerId: "cus_synthetic_1" }),
    ),
  );
});

describe("the portal", () => {
  it.effect("opens on the customer's record for a manager in person", () =>
    story(
      opened,
      Story.given(
        customer,
        ProviderCustomerRecorded.make({ providerCustomerId: "cus_synthetic_1" }),
      ),
      Story.provide(CurrentActor, manager),
      Story.when(OpenPortal.make({ customerId: payer, flow: "paymentMethod" })),
      Story.then(customer),
      Story.replied({ providerCustomerId: "cus_synthetic_1" }),
    ),
  );

  it.effect("refused before a first checkout, and to a key", () =>
    story(
      opened,
      Story.provide(CurrentActor, manager),
      Story.when(OpenPortal.make({ customerId: payer, flow: "overview" })),
      Story.rejected(NoProviderCustomer.make()),
      Story.provide(
        CurrentActor,
        member(payer, ["billing:manage"], "user-1", { _tag: "ApiKey", keyId: "key-synthetic" }),
      ),
      Story.when(OpenPortal.make({ customerId: payer, flow: "overview" })),
      Story.rejected(PersonRequired.make()),
    ),
  );
});
