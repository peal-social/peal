import { describe, expect, it } from "@effect/vitest";
import { UserId, WorkspaceId } from "@peal/shared/Ids";
import * as Effect from "effect/Effect";
import type * as HttpBody from "effect/http/HttpBody";
import * as HttpRouter from "effect/http/HttpRouter";
import * as Layer from "effect/Layer";
import * as Logger from "effect/Logger";
import * as Metric from "effect/Metric";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import * as TestClock from "effect/testing/TestClock";
import { AuthService, AuthServiceMemory } from "../src/auth/AuthService.ts";
import {
  handleCreatedUserTermsAcceptance,
  parseSignupTermsVersionHeader,
  recordSignupTermsAcceptance,
} from "../src/auth/EnterpriseAuth.ts";
import { ServerConfigTest } from "../src/config/ServerConfig.ts";
import {
  OperationalStore,
  OperationalStoreError,
  OperationalStoreMemory,
} from "../src/db/OperationalStore.ts";
import { BillingRoutes } from "../src/http/BillingRoutes.ts";
import { PublicHttpFake } from "../src/outbound/PublicHttp.ts";
import {
  CheckedPriceStore,
  ConfirmedQuantityStore,
  FLAT_SCALE_PRICE_MESSAGE,
  runAccountBillingOnce,
} from "../src/workers/AccountBillingWorker.ts";
import { workerOpFailuresTotal } from "../src/workers/WorkerMetrics.ts";

const WORKSPACE = "ws_scale_1";
const SUBSCRIPTION = "sub_scale_1";
const utf8Decoder = new TextDecoder();

const readForm = (body: HttpBody.HttpBody): URLSearchParams =>
  new URLSearchParams(body._tag === "Uint8Array" ? utf8Decoder.decode(body.body) : "");

interface FakeInvoice {
  readonly billing_reason: "subscription_create" | "subscription_cycle";
  status: "draft" | "open" | "paid" | "void";
}

/** A Stripe stand-in that keeps the subscription quantity, so tests check the state it ends in. */
const makeFakeStripe = () => {
  const state = {
    billingScheme: "tiered",
    failUpdates: false,
    hasItem: true,
    /** Newest first, as Stripe lists them. */
    invoices: [] as FakeInvoice[],
    portalForm: new URLSearchParams(),
    checkoutForm: new URLSearchParams(),
    priceId: "price_test_scale",
    quantity: 1 as number | undefined,
    reads: 0,
    /** Of the price new plans are sold at. `billingScheme` is the one a subscription is on. */
    soldPriceScheme: "tiered",
    status: "active",
    updates: [] as URLSearchParams[],
  };

  const layer = PublicHttpFake((request) =>
    Effect.sync(() => {
      const form = readForm(request.body);

      if (request.url.includes("/v1/checkout/sessions")) {
        state.checkoutForm = form;

        return {
          body: JSON.stringify({ id: "cs_1", object: "checkout.session", url: "https://stripe" }),
          status: 200,
        };
      }

      if (request.url.includes("/v1/billing_portal/sessions")) {
        state.portalForm = form;

        return {
          body: JSON.stringify({
            id: "bps_1",
            object: "billing_portal.session",
            url: "https://stripe",
          }),
          status: 200,
        };
      }

      if (request.method === "GET" && new URL(request.url).pathname.startsWith("/v1/prices/")) {
        return {
          body: JSON.stringify({
            billing_scheme: state.soldPriceScheme,
            id: state.priceId,
            object: "price",
          }),
          status: 200,
        };
      }

      if (request.method === "GET" && new URL(request.url).pathname === "/v1/invoices") {
        return {
          body: JSON.stringify({
            data: state.invoices.map((invoice, index) => ({
              ...invoice,
              amount_paid: invoice.status === "paid" ? 9900 : 0,
              id: `in_${String(index)}`,
              object: "invoice",
              total: 9900,
            })),
            has_more: false,
            object: "list",
            url: "/v1/invoices",
          }),
          status: 200,
        };
      }

      if (request.method === "POST") {
        if (state.failUpdates) {
          return {
            body: JSON.stringify({ error: { message: "declined", type: "invalid_request_error" } }),
            status: 400,
          };
        }
        state.updates.push(form);
        state.quantity = Number(form.get("items[0][quantity]"));
      } else {
        state.reads += 1;
      }

      return {
        body: JSON.stringify({
          customer: "cus_1",
          id: SUBSCRIPTION,
          items: {
            data: state.hasItem
              ? [
                  {
                    id: "si_scale_1",
                    price: { billing_scheme: state.billingScheme, id: state.priceId },
                    quantity: state.quantity,
                  },
                ]
              : [],
          },
          object: "subscription",
          status: state.status,
        }),
        status: 200,
      };
    }),
  );

  return { layer, state };
};

const config = (billingEnabled = true) =>
  ServerConfigTest({
    apiUrl: "https://api.peal.example",
    appUrl: "https://app.peal.example",
    billingEnabled,
    stripeApiKey: Option.some(Redacted.make("sk_test_synthetic_account_billing")),
    stripePricePro: Option.some("price_test_pro"),
    stripePriceScale: Option.some("price_test_scale"),
  });

const setTier = (
  tier: "agency" | "free" | "scale",
  {
    customerId = "cus_1",
    subscriptionId = SUBSCRIPTION,
  }: { readonly customerId?: string | null; readonly subscriptionId?: string | null } = {},
) =>
  Effect.gen(function* () {
    const store = yield* OperationalStore;
    yield* store.upsertWorkspaceBilling({
      billingEnabled: true,
      byoXAppConfigured: false,
      stripeCustomerId: customerId,
      stripeSubscriptionId: subscriptionId,
      tier,
      workspaceId: WORKSPACE,
    });
  });

const connectAccounts = (from: number, to: number, accountKind: "ad" | "social" = "social") =>
  Effect.gen(function* () {
    const store = yield* OperationalStore;
    for (let index = from; index < to; index += 1) {
      yield* store.saveEncryptedToken({
        accessTokenCiphertext: "synthetic",
        accountKind,
        accountRefId: `${accountKind}_${String(index)}`,
        expiresAtMs: null,
        externalAccountId: `ext_${String(index)}`,
        handle: `@northstar${String(index)}`,
        loginCustomerId: null,
        platform: accountKind === "ad" ? "meta" : "bluesky",
        refreshTokenCiphertext: null,
        scopes: "",
        serviceUrl: null,
        workspaceId: WORKSPACE,
        xAnalyticsOptIn: false,
      });
    }
  });

const withBilling = <A, E>(
  stripe: ReturnType<typeof makeFakeStripe>,
  effect: Effect.Effect<A, E, AuthService | OperationalStore>,
  billingEnabled = true,
) =>
  effect.pipe(
    Effect.provideService(ConfirmedQuantityStore, new Map()),
    Effect.provideService(CheckedPriceStore, new Map()),
    Effect.provide([
      config(billingEnabled),
      AuthServiceMemory,
      OperationalStoreMemory,
      stripe.layer,
    ]),
  );

describe("Scale accounts past 100", () => {
  it.effect(
    "bills each account past 100, credits disconnected ones, and ignores ad accounts",
    () => {
      const stripe = makeFakeStripe();

      return withBilling(
        stripe,
        Effect.gen(function* () {
          const store = yield* OperationalStore;
          yield* setTier("scale");
          yield* connectAccounts(0, 100);
          yield* connectAccounts(0, 5, "ad");

          yield* runAccountBillingOnce;
          expect(stripe.state.updates).toHaveLength(0);

          yield* connectAccounts(100, 134);
          const grown = yield* runAccountBillingOnce;
          expect(grown).toStrictEqual({ failed: 0, scanned: 1, updated: 1 });
          expect(stripe.state.quantity).toBe(134);
          expect(stripe.state.updates[0]?.get("items[0][id]")).toBe("si_scale_1");
          expect(stripe.state.updates[0]?.get("proration_behavior")).toBe("create_prorations");

          for (let index = 90; index < 134; index += 1) {
            yield* store.deleteEncryptedToken({
              workspaceId: WORKSPACE,
              accountRefId: `social_${String(index)}`,
            });
          }
          yield* runAccountBillingOnce;
          expect(stripe.state.quantity).toBe(1);
        }),
      );
    },
  );

  for (const { invoice, status } of [
    { invoice: "open", status: "past_due" },
    // Stripe holds a renewal as a draft for an hour, and reports the plan as active meanwhile.
    { invoice: "draft", status: "active" },
  ] as const) {
    it.effect(`credits accounts only once their renewal is paid (${invoice} invoice)`, () => {
      const stripe = makeFakeStripe();
      const renewal: FakeInvoice = { billing_reason: "subscription_cycle", status: invoice };
      stripe.state.invoices = [renewal, { billing_reason: "subscription_create", status: "paid" }];
      stripe.state.quantity = 1000;
      stripe.state.status = status;

      return withBilling(
        stripe,
        Effect.gen(function* () {
          yield* setTier("scale");
          yield* connectAccounts(0, 120);
          yield* runAccountBillingOnce;
          expect(stripe.state.updates).toHaveLength(0);

          // Accounts connected meanwhile are still charged.
          stripe.state.quantity = 110;
          yield* runAccountBillingOnce;
          expect(stripe.state.quantity).toBe(120);
          expect(stripe.state.updates[0]?.get("proration_behavior")).toBe("create_prorations");

          stripe.state.quantity = 1000;
          yield* TestClock.adjust("1 hour");
          yield* runAccountBillingOnce;
          expect(stripe.state.quantity).toBe(1000);

          // The next cycle after the payment credits them.
          renewal.status = "paid";
          stripe.state.status = "active";
          yield* runAccountBillingOnce;
          expect(stripe.state.quantity).toBe(120);
          expect(stripe.state.updates[1]?.get("proration_behavior")).toBe("create_prorations");
        }),
      );
    });
  }

  it.effect("lowers the accounts of a period nobody has to pay without a credit", () => {
    const stripe = makeFakeStripe();
    stripe.state.invoices = [{ billing_reason: "subscription_cycle", status: "void" }];
    stripe.state.quantity = 1000;

    return withBilling(
      stripe,
      Effect.gen(function* () {
        yield* setTier("scale");
        yield* connectAccounts(0, 120);
        yield* runAccountBillingOnce;
        expect(stripe.state.quantity).toBe(120);
        expect(stripe.state.updates[0]?.get("proration_behavior")).toBe("none");
      }),
    );
  });

  it.effect("asks Stripe once an hour when nothing changed, and repairs a drifted quantity", () => {
    const stripe = makeFakeStripe();

    return withBilling(
      stripe,
      Effect.gen(function* () {
        yield* setTier("scale");
        yield* connectAccounts(0, 120);
        yield* runAccountBillingOnce;
        const readsAfterFirst = stripe.state.reads;

        yield* runAccountBillingOnce;
        expect(stripe.state.reads).toBe(readsAfterFirst);

        stripe.state.quantity = 7;
        yield* TestClock.adjust("1 hour");
        yield* runAccountBillingOnce;
        expect(stripe.state.quantity).toBe(120);
      }),
    );
  });

  it.effect("bills again when a workspace leaves Scale and comes back within the hour", () => {
    const stripe = makeFakeStripe();

    return withBilling(
      stripe,
      Effect.gen(function* () {
        yield* setTier("scale");
        yield* connectAccounts(0, 120);
        yield* runAccountBillingOnce;

        yield* setTier("agency");
        stripe.state.quantity = 1;
        yield* runAccountBillingOnce;
        expect(stripe.state.quantity).toBe(1);

        yield* setTier("scale");
        yield* runAccountBillingOnce;
        expect(stripe.state.quantity).toBe(120);
      }),
    );
  });

  it.effect("retries on the next cycle after Stripe refuses an update", () => {
    const stripe = makeFakeStripe();

    return withBilling(
      stripe,
      Effect.gen(function* () {
        yield* setTier("scale");
        yield* connectAccounts(0, 101);
        stripe.state.failUpdates = true;
        const failed = yield* runAccountBillingOnce;
        expect(failed.failed).toBe(1);
        expect(stripe.state.quantity).toBe(1);

        stripe.state.failUpdates = false;
        yield* runAccountBillingOnce;
        expect(stripe.state.quantity).toBe(101);
      }),
    );
  });

  it.effect("reports a failed cycle when the subscriptions can't be read", () => {
    const stripe = makeFakeStripe();

    return withBilling(
      stripe,
      Effect.gen(function* () {
        const store = yield* OperationalStore;
        const summary = yield* runAccountBillingOnce.pipe(
          Effect.provideService(OperationalStore, {
            ...store,
            listScaleSubscriptions: Effect.fail(
              new OperationalStoreError({ reason: "connection lost" }),
            ),
          }),
        );
        expect(summary).toStrictEqual({ failed: 1, scanned: 0, updated: 0 });
      }),
    );
  });

  it.effect("alerts at the first run when new Scale plans are sold at a flat price", () => {
    const stripe = makeFakeStripe();
    const messages: string[] = [];
    const logs = Logger.layer([
      Logger.make(({ logLevel, message }) => {
        messages.push(`${logLevel} ${String(message)}`);
      }),
    ]);
    const alert = `Error ${FLAT_SCALE_PRICE_MESSAGE}`;

    return withBilling(
      stripe,
      Effect.gen(function* () {
        yield* runAccountBillingOnce;
        expect(messages).not.toContain(alert);

        // An hour later the price is read again. Nobody has to be on Scale yet.
        stripe.state.soldPriceScheme = "per_unit";
        yield* TestClock.adjust("1 hour");
        yield* runAccountBillingOnce;
        yield* runAccountBillingOnce;
        expect(messages.filter((message) => message === alert)).toHaveLength(1);
      }).pipe(Effect.provide(logs)),
    );
  });

  it.effect("warns about a flat price only when accounts go unbilled", () => {
    const stripe = makeFakeStripe();
    stripe.state.billingScheme = "per_unit";
    const warnings = Metric.value(
      Metric.withAttributes(workerOpFailuresTotal, {
        operation: "flat_scale_price",
        worker: "account-billing",
      }),
    ).pipe(Effect.map((state) => Number(state.count)));

    return withBilling(
      stripe,
      Effect.gen(function* () {
        const before = yield* warnings;
        yield* setTier("scale");
        yield* connectAccounts(0, 100);
        yield* runAccountBillingOnce;
        const within = yield* warnings;
        expect(within).toBe(before);

        yield* connectAccounts(100, 101);
        yield* runAccountBillingOnce;
        const past = yield* warnings;
        expect(past).toBe(before + 1);
      }),
    );
  });

  it.effect("treats a missing Stripe quantity as 1", () => {
    const stripe = makeFakeStripe();
    stripe.state.quantity = undefined;

    return withBilling(
      stripe,
      Effect.gen(function* () {
        yield* setTier("scale");
        yield* connectAccounts(0, 10);
        yield* runAccountBillingOnce;
        expect(stripe.state.updates).toHaveLength(0);
      }),
    );
  });

  it.effect("never multiplies a flat price or touches an ended or empty subscription", () =>
    Effect.gen(function* () {
      for (const change of [
        { billingScheme: "per_unit" },
        { status: "canceled" },
        { hasItem: false },
      ]) {
        const stripe = makeFakeStripe();
        Object.assign(stripe.state, change);
        yield* withBilling(
          stripe,
          Effect.gen(function* () {
            yield* setTier("scale");
            yield* connectAccounts(0, 150);
            const summary = yield* runAccountBillingOnce;
            expect(summary).toStrictEqual({ failed: 0, scanned: 1, updated: 0 });
          }),
        );
        expect(stripe.state.updates).toHaveLength(0);
      }
    }),
  );

  it.effect("leaves other plans and self-hosted servers alone", () =>
    Effect.gen(function* () {
      const agency = makeFakeStripe();
      yield* withBilling(
        agency,
        Effect.gen(function* () {
          yield* setTier("agency");
          yield* connectAccounts(0, 150);
          yield* runAccountBillingOnce;
        }),
      );
      const selfHosted = makeFakeStripe();
      yield* withBilling(
        selfHosted,
        Effect.gen(function* () {
          yield* setTier("scale");
          yield* connectAccounts(0, 150);
          yield* runAccountBillingOnce;
        }),
        false,
      );
      expect(agency.state.reads + selfHosted.state.reads).toBe(0);
    }),
  );
});

describe("Plan checkout with more than 100 accounts", () => {
  const checkout = (
    tier: "pro" | "scale",
    subscribed: boolean,
    customerId: string | null = "cus_1",
  ) =>
    Effect.gen(function* () {
      const stripe = makeFakeStripe();
      stripe.state.quantity = 150;
      stripe.state.priceId = tier === "pro" ? "price_test_scale" : "price_test_pro";
      yield* withBilling(
        stripe,
        Effect.gen(function* () {
          const auth = yield* AuthService;
          const store = yield* OperationalStore;
          yield* setTier(subscribed ? "scale" : "free", {
            customerId,
            subscriptionId: subscribed ? SUBSCRIPTION : null,
          });
          yield* connectAccounts(0, 150);
          yield* auth.registerSession({
            role: "owner",
            secondFactor: true,
            token: "owner_token",
            userId: UserId.make("usr_owner_1"),
            workspaceId: WorkspaceId.make(WORKSPACE),
          });
          const { dispose, handler } = HttpRouter.toWebHandler(
            BillingRoutes.pipe(
              Layer.provide(
                Layer.mergeAll(
                  config(),
                  Layer.succeed(AuthService, auth),
                  Layer.succeed(OperationalStore, store),
                  stripe.layer,
                ),
              ),
            ),
          );
          const response = yield* Effect.promise(() =>
            handler(
              new Request(`https://api.peal.example/api/billing/${WORKSPACE}/checkout`, {
                body: JSON.stringify({ tier }),
                headers: {
                  authorization: "Bearer owner_token",
                  "content-type": "application/json",
                },
                method: "POST",
              }),
            ),
          );
          expect(response.status).toBe(200);
          yield* Effect.promise(() => dispose());
        }),
      );

      return stripe.state;
    });

  it.effect("shows the full Scale price up front, and never multiplies the Pro price", () =>
    Effect.gen(function* () {
      const newScale = yield* checkout("scale", false);
      expect(newScale.checkoutForm.get("line_items[0][quantity]")).toBe("150");

      const newPro = yield* checkout("pro", false);
      expect(newPro.checkoutForm.get("line_items[0][quantity]")).toBe("1");

      const downgrade = yield* checkout("pro", true);
      const item = "flow_data[subscription_update_confirm][items][0]";
      expect(downgrade.portalForm.get(`${item}[price]`)).toBe("price_test_pro");
      expect(downgrade.portalForm.get(`${item}[quantity]`)).toBe("1");
    }),
  );

  it.effect("sells through Managed Payments, without the options Stripe refuses there", () =>
    Effect.gen(function* () {
      for (const customerId of [null, "cus_1"]) {
        const form = (yield* checkout("pro", false, customerId)).checkoutForm;
        expect(form.get("managed_payments[enabled]")).toBe("true");
        expect(form.get("customer")).toBe(customerId);
        const refused = [
          "adaptive_pricing",
          "automatic_tax",
          "customer_update",
          "tax_id_collection",
        ];
        expect(
          [...form.keys()].filter((key) => refused.some((name) => key.startsWith(name))),
        ).toStrictEqual([]);
      }
    }),
  );

  it.effect(
    "records termsAcceptedVersion and termsAcceptedAtIso in audit and Stripe metadata without consent_collection or custom_text",
    () => {
      const stripe = makeFakeStripe();

      return withBilling(
        stripe,
        Effect.gen(function* () {
          const auth = yield* AuthService;
          const store = yield* OperationalStore;
          yield* setTier("free", { customerId: null, subscriptionId: null });
          yield* auth.registerSession({
            role: "owner",
            secondFactor: true,
            token: "owner_token",
            userId: UserId.make("usr_owner_1"),
            workspaceId: WorkspaceId.make(WORKSPACE),
          });
          const { dispose, handler } = HttpRouter.toWebHandler(
            BillingRoutes.pipe(
              Layer.provide(
                Layer.mergeAll(
                  config(),
                  Layer.succeed(AuthService, auth),
                  Layer.succeed(OperationalStore, store),
                  stripe.layer,
                ),
              ),
            ),
          );
          const response = yield* Effect.promise(() =>
            handler(
              new Request(`https://api.peal.example/api/billing/${WORKSPACE}/checkout`, {
                body: JSON.stringify({
                  termsAcceptedVersion: "2026-12-25",
                  tier: "pro",
                }),
                headers: {
                  authorization: "Bearer owner_token",
                  "content-type": "application/json",
                },
                method: "POST",
              }),
            ),
          );
          expect(response.status).toBe(200);
          yield* Effect.promise(() => dispose());

          const auditEvents = yield* store.listAuditEvents(WORKSPACE, 20);
          const checkoutAudit = auditEvents.find(
            (event) => event.action === "billing.checkout_started",
          );
          expect(checkoutAudit).toBeDefined();
          const auditMeta = Schema.decodeSync(
            Schema.fromJsonString(Schema.Record(Schema.String, Schema.String)),
          )(checkoutAudit?.metadataJson ?? "{}");
          expect(auditMeta["termsAcceptedVersion"]).toBe("2026-12-25");
          expect(auditMeta["termsAcceptedAtIso"]).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}/u);
          expect(auditMeta["tier"]).toBe("pro");

          const form = stripe.state.checkoutForm;
          expect(form.get("metadata[termsAcceptedVersion]")).toBe("2026-12-25");
          expect(form.get("metadata[termsAcceptedAtIso]")).toBe(auditMeta["termsAcceptedAtIso"]);
          expect(form.get("subscription_data[metadata][termsAcceptedVersion]")).toBe("2026-12-25");
          expect(form.get("subscription_data[metadata][termsAcceptedAtIso]")).toBe(
            auditMeta["termsAcceptedAtIso"],
          );
          expect(
            [...form.keys()].filter(
              (key) => key.startsWith("consent_collection") || key.startsWith("custom_text"),
            ),
          ).toStrictEqual([]);
        }),
      );
    },
  );

  it.effect(
    "parses x-peal-terms-version header and persists signup Terms acceptance in peal_audit_events",
    () =>
      Effect.gen(function* () {
        const store = yield* OperationalStore;

        expect(parseSignupTermsVersionHeader(undefined)).toBeNull();
        expect(parseSignupTermsVersionHeader(new globalThis.Headers())).toBeNull();
        expect(
          parseSignupTermsVersionHeader(
            new globalThis.Headers({ "x-peal-terms-version": "bad value with spaces" }),
          ),
        ).toBeNull();

        const version = parseSignupTermsVersionHeader(
          new globalThis.Headers({ "x-peal-terms-version": " 2026-12-25 " }),
        );
        expect(version).toBe("2026-12-25");

        yield* recordSignupTermsAcceptance({
          method: "/sign-up/email",
          store,
          termsAcceptedVersion: version ?? "",
          userId: "usr_signup_terms_1",
        });

        const accountAudits = yield* store.listAuditEvents("_account", 20);
        const termsAudit = accountAudits.find(
          (event) =>
            event.action === "auth.terms_accepted" && event.actorId === "usr_signup_terms_1",
        );
        expect(termsAudit).toBeDefined();
        expect(termsAudit?.actorLabel).toBe("usr_signup_terms_1");
        expect(termsAudit?.category).toBe("auth");
        const meta = Schema.decodeSync(
          Schema.fromJsonString(Schema.Record(Schema.String, Schema.String)),
        )(termsAudit?.metadataJson ?? "{}");
        expect(meta["termsAcceptedVersion"]).toBe("2026-12-25");
        expect(meta["method"]).toBe("/sign-up/email");
        expect(meta["termsAcceptedAtIso"]).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}/u);

        // Account deletion removes the _account Terms acceptance row so no PII or account audit lingers.
        yield* store.deleteUserData("usr_signup_terms_1");
        const auditsAfterDelete = yield* store.listAuditEvents("_account", 20);
        expect(auditsAfterDelete.some((event) => event.actorId === "usr_signup_terms_1")).toBe(
          false,
        );

        // Self-hosted instances (billingEnabled: false) do not record Cloud Terms acceptance.
        yield* handleCreatedUserTermsAcceptance({
          billingEnabled: false,
          headers: new globalThis.Headers({ "x-peal-terms-version": "2026-12-25" }),
          path: "/sign-up/email",
          store,
          userId: "usr_self_hosted_1",
        });
        expect(
          (yield* store.listAuditEvents("_account", 20)).some(
            (event) => event.actorId === "usr_self_hosted_1",
          ),
        ).toBe(false);

        // Cloud signup with header and no context path falls back to "signup".
        yield* handleCreatedUserTermsAcceptance({
          billingEnabled: true,
          headers: new globalThis.Headers({ "x-peal-terms-version": "2026-12-25" }),
          path: undefined,
          store,
          userId: "usr_cloud_header_no_path",
        });
        const noPathEvent = (yield* store.listAuditEvents("_account", 20)).find(
          (event) => event.actorId === "usr_cloud_header_no_path",
        );
        expect(noPathEvent).toBeDefined();
        expect(
          Schema.decodeSync(Schema.fromJsonString(Schema.Record(Schema.String, Schema.String)))(
            noPathEvent?.metadataJson ?? "{}",
          )["method"],
        ).toBe("signup");

        // Cloud OAuth callback records default Cloud Terms version even without custom header.
        yield* handleCreatedUserTermsAcceptance({
          billingEnabled: true,
          headers: undefined,
          path: "/callback/google",
          store,
          userId: "usr_cloud_oauth_1",
        });
        const oauthEvent = (yield* store.listAuditEvents("_account", 20)).find(
          (event) => event.actorId === "usr_cloud_oauth_1",
        );
        expect(oauthEvent).toBeDefined();
        const oauthMeta = Schema.decodeSync(
          Schema.fromJsonString(Schema.Record(Schema.String, Schema.String)),
        )(oauthEvent?.metadataJson ?? "{}");
        expect(oauthMeta["method"]).toBe("/callback/google");
        expect(oauthMeta["termsAcceptedVersion"]).toBe("2026-12-25");

        // Cloud non-callback signup without a header does not fabricate a Terms acceptance row.
        yield* handleCreatedUserTermsAcceptance({
          billingEnabled: true,
          headers: undefined,
          path: "/sign-up/email",
          store,
          userId: "usr_cloud_missing_header",
        });
        expect(
          (yield* store.listAuditEvents("_account", 20)).some(
            (event) => event.actorId === "usr_cloud_missing_header",
          ),
        ).toBe(false);
      }).pipe(Effect.provide(OperationalStoreMemory)),
  );
});
