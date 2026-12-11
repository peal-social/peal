import { afterAll, assert, beforeAll, describe, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Headers from "effect/http/Headers";
import * as Layer from "effect/Layer";
import { InternalApi } from "peal-domain-billing/InternalApi.api";
import { member } from "peal-domain-shared/Actor";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import {
  checkoutSummary,
  expiresAt,
  firstOfNextMonth,
  openCheckout,
  openPortal,
} from "../../src/Billing/Checkout.ts";
import { MemoryPayments } from "../../src/Billing/MemoryPayments.ts";
import { fakeProvider } from "./fakeProvider.ts";
import { asMember, billingWorld, ready, settingsAt, startStripeMock } from "./support.ts";

const ws = WorkspaceId.make("ws-checkout-synthetic");
const inPerson = { _tag: "Session", secondFactor: false } as const;
const manager = member(ws, ["billing:read", "billing:manage"], "user-synthetic-1", inPerson);
const keyHolder = member(ws, ["billing:read", "billing:manage"], "user-synthetic-1", {
  _tag: "ApiKey",
  keyId: "key-synthetic",
});

const nowMs = Date.parse("2026-11-20T09:20:00Z");
const order = {
  headers: Headers.empty,
  customerId: ws,
  orderId: "order-synthetic-1",
  consentVersion: "2026-11-25",
  successUrl: "https://app.peal.test/settings/billing?done",
  cancelUrl: "https://app.peal.test/settings/billing",
  locale: "fr" as const,
  nowMs,
};

/** The catalogue's prices, as a provider that holds them would list them: the mock holds none. */
const listed = () =>
  Effect.succeedSome(
    ["accounts", "messages", "ads", "requests", "images", "x"].map((line) => ({
      price: `price_synthetic_${line}`,
    })),
  );

const enrolled = Effect.gen(function* () {
  const billing = yield* InternalApi.Client;
  yield* billing.AddWorkspace(
    { workspaceId: ws, customerId: ws },
    { commandId: `enrol:${ws}`, consistency: "strong" },
  );
});

const run = <A, E, R>(actor: typeof manager, effect: Effect.Effect<A, E, R>) => {
  const world = billingWorld(MemoryPayments);
  return effect.pipe(
    Effect.scoped,
    Effect.provide([world, asMember(actor).pipe(Layer.provide(world))]),
  );
};

describe("when a checkout closes", () => {
  it("by the first of next month, its billing anchor, counted from the hour, within the provider's bounds", () => {
    assert.strictEqual(firstOfNextMonth(nowMs), Date.parse("2026-12-01T00:00:00Z") / 1000);
    // Mid-month: a day from the hour.
    assert.strictEqual(expiresAt(nowMs), Date.parse("2026-11-21T09:00:00Z") / 1000);
    // The month's last half hour: the provider's shortest session outlives the anchor.
    const late = Date.parse("2026-11-30T23:50:00Z");
    assert.strictEqual(expiresAt(late), late / 1000 + 31 * 60);
  });

  it("summarizes the account ladder in English and French for setup checkout copy", () => {
    const en = checkoutSummary("en");
    assert.include(en, "First 2 connected accounts are free");
    assert.include(en, "$4/mo (3-10)");
    assert.include(en, "https://peal.social/pricing");
    const fr = checkoutSummary("fr");
    assert.include(fr, "2 premiers comptes");
    assert.include(fr, "$4/mois (3-10)");
    assert.include(fr, "https://peal.social/fr/pricing");
  });

  it.effect("opens checkout in setup mode with custom text and no raw metered line items", () =>
    run(
      manager,
      Effect.acquireUseRelease(
        Effect.promise(() => fakeProvider()),
        (provider) =>
          Effect.gen(function* () {
            yield* enrolled;
            const session = yield* openCheckout(settingsAt(provider.url), order, listed);
            assert.strictEqual(session.url, "https://checkout.stripe.test/c/pay/cs_synthetic_1");
            const create = provider.taken.find((req) => req.path === "/v1/checkout/sessions");
            assert.isDefined(create);
            assert.strictEqual(create.form.get("mode"), "setup");
            assert.strictEqual(create.form.get("currency"), "usd");
            assert.strictEqual(create.form.get("billing_address_collection"), "required");
            assert.strictEqual(
              create.form.get("custom_text[submit][message]"),
              checkoutSummary("fr"),
            );
            assert.isNull(create.form.get("line_items[0][price]"));
            assert.isNull(create.form.get("automatic_tax[enabled]"));
            assert.isNull(create.form.get("tax_id_collection[enabled]"));
          }),
        (provider) => Effect.promise(() => provider.close()),
      ),
    ),
  );
});

const mock = startStripeMock();
afterAll(() => mock.stop());
beforeAll(async () => {
  if (mock.url !== "") await ready(mock.url);
}, 60_000);

describe.skipIf(mock.url === "")("checkout and portal, against the payment mock", () => {
  it.effect(
    "a manager's order opens a hosted checkout, the customer's record kept for the next ones",
    () =>
      run(
        manager,
        Effect.gen(function* () {
          yield* enrolled;
          const session = yield* openCheckout(settingsAt(mock.url), order, listed);
          assert.match(session.url, /^https?:\/\//u);
          // The record is kept: the portal opens on it.
          const portal = yield* openPortal(settingsAt(mock.url), {
            headers: Headers.empty,
            customerId: ws,
            flow: "paymentMethod",
            returnUrl: "https://app.peal.test/settings/billing",
          });
          assert.match(portal.url, /^https?:\/\//u);
        }),
      ),
  );

  it.effect("no checkout opens while a price of the catalogue cannot be found", () =>
    run(
      manager,
      Effect.gen(function* () {
        yield* enrolled;
        const opened = yield* openCheckout(
          settingsAt(mock.url),
          order,
          () => Effect.succeedNone,
        ).pipe(Effect.flip);
        assert.deepStrictEqual(opened, { _tag: "CatalogueIncomplete" });
      }),
    ),
  );

  it.effect("the model refuses a key, before anything reaches the provider", () =>
    run(
      keyHolder,
      Effect.gen(function* () {
        yield* enrolled;
        // An unreachable provider: the refusal comes first.
        const refused = yield* openCheckout(settingsAt("http://127.0.0.1:9"), order, listed).pipe(
          Effect.flip,
        );
        assert.strictEqual((refused as { readonly _tag: string })._tag, "PersonRequired");
        const portal = yield* openPortal(settingsAt("http://127.0.0.1:9"), {
          headers: Headers.empty,
          customerId: ws,
          flow: "overview",
          returnUrl: "https://app.peal.test/settings/billing",
        }).pipe(Effect.flip);
        assert.strictEqual((portal as { readonly _tag: string })._tag, "PersonRequired");
      }),
    ),
  );

  it.effect("the portal is refused before a first checkout", () =>
    run(
      manager,
      Effect.gen(function* () {
        yield* enrolled;
        const refused = yield* openPortal(settingsAt(mock.url), {
          headers: Headers.empty,
          customerId: ws,
          flow: "overview",
          returnUrl: "https://app.peal.test/settings/billing",
        }).pipe(Effect.flip);
        assert.strictEqual((refused as { readonly _tag: string })._tag, "NoProviderCustomer");
      }),
    ),
  );
});
