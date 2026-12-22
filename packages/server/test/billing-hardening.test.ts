import * as StripeRetry from "@distilled.cloud/stripe/Retry";
import { describe, expect, it } from "@effect/vitest";
import {
  ChangePlanTier,
  CloseBillingAccount,
  ConfigureXGuardrail,
  ConnectSocialAccount,
  CreateWorkspace,
  Forbidden,
  InitializeBilling,
  MarkNeedsReconnect,
  MarkTokenExpiringSoon,
  PaymentProvider,
  PealApi,
  ReconnectAlerts,
  RecordXPostUsage,
} from "@peal/domain";
import { PostId, PostTargetId, SocialAccountId, UserId, WorkspaceId } from "@peal/shared/Ids";
import { TimeZone } from "@peal/shared/TimeZone";
import { RuntimeContext } from "alchemy/RuntimeContext";
import * as Clock from "effect/Clock";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Headers from "effect/http/Headers";
import type * as HttpBody from "effect/http/HttpBody";
import * as HttpRouter from "effect/http/HttpRouter";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import * as Ref from "effect/Ref";
import * as Schema from "effect/Schema";
import type { SocialPlatformAdapter } from "../src/adapters/social/SocialAdapter.ts";
import { SocialAdapterRegistry } from "../src/adapters/social/SocialAdapter.ts";
import { AuthService, AuthServiceMemory, SessionLive } from "../src/auth/AuthService.ts";
import { TokenVault, TokenVaultLive } from "../src/auth/TokenVault.ts";
import {
  makePaymentProviderMemory,
  StripePaymentProviderLive,
} from "../src/billing/StripePaymentProvider.ts";
import { processStripeWebhook, signStripeWebhookPayload } from "../src/billing/StripeWebhook.ts";
import type { ServerConfig } from "../src/config/ServerConfig.ts";
import { ServerConfigTest } from "../src/config/ServerConfig.ts";
import {
  OperationalStore,
  OperationalStoreError,
  OperationalStoreMemory,
} from "../src/db/OperationalStore.ts";
import { BillingRoutes } from "../src/http/BillingRoutes.ts";
import { Mailer, MailerLive, MailerMemory, ReconnectAlertsLive } from "../src/mail/Mailer.ts";
import type { PublicHttp } from "../src/outbound/PublicHttp.ts";
import { PublicHttpFake } from "../src/outbound/PublicHttp.ts";
import {
  makeAdExecutorMemory,
  makePealRuntimeInMemory,
  makePublishDispatcherMemory,
} from "../src/runtime/PealRuntime.ts";
import { ErasureNotifierLive, PostHogServiceMemory } from "../src/telemetry/PostHogService.ts";
import { eraseWorkspaceCascade, runErasureOnce } from "../src/workers/ErasureWorker.ts";
import { PublishJobPayloadSchema, runPostDispatchOnce } from "../src/workers/PostDispatchWorker.ts";
import { runTokenHealthOnce } from "../src/workers/TokenHealthWorker.ts";

const utf8Decoder = new TextDecoder();

const readRequestBody = (body: HttpBody.HttpBody): string =>
  body._tag === "Uint8Array" ? utf8Decoder.decode(body.body) : "";

const makeStripeHarness = (options?: {
  readonly publicHttpLayer?: Layer.Layer<PublicHttp>;
  readonly stripeApiKey?: Option.Option<Redacted.Redacted<string>>;
  readonly stripeWebhookSecret?: string;
}) => {
  const secret = options?.stripeWebhookSecret ?? "whsec_billing_hardening";
  const runtime = makePealRuntimeInMemory({ manual: true });
  const cfg = ServerConfigTest({
    apiUrl: "https://api.peal.example",
    appUrl: "https://app.peal.example",
    billingEnabled: true,
    stripeApiKey: options?.stripeApiKey ?? Option.none(),
    stripeBillingPortalConfiguration: Option.some("bpc_test_portal_cfg"),
    stripePriceAgency: Option.some("price_test_agency"),
    stripePricePro: Option.some("price_test_pro"),
    stripePriceScale: Option.some("price_test_scale"),
    stripeWebhookSecret: Option.some(Redacted.make(secret)),
  });
  const baseInfra = Layer.mergeAll(
    cfg,
    AuthServiceMemory,
    OperationalStoreMemory,
    MailerMemory,
    PostHogServiceMemory,
    ...(options?.publicHttpLayer !== undefined ? [options.publicHttpLayer] : []),
  );
  const externals = Layer.mergeAll(
    SessionLive,
    ErasureNotifierLive,
    ReconnectAlertsLive,
    makePaymentProviderMemory().layer,
    makePublishDispatcherMemory().layer,
    makeAdExecutorMemory().layer,
  ).pipe(Layer.provide(baseInfra));

  return {
    layer: Layer.mergeAll(baseInfra, externals, runtime.layer.pipe(Layer.provide(externals))),
    runtime,
    secret,
  };
};

describe("Billing plan switching, Stripe durability, X rollover, and reconnect alerts", () => {
  it.effect(
    "switches active paid plans via Stripe Billing Portal confirmation instead of creating a second Checkout subscription, and fails closed with 500 when billing store read fails",
    () =>
      Effect.gen(function* () {
        const stripeCalls = yield* Ref.make<
          readonly { readonly body: string; readonly method: string; readonly url: string }[]
        >([]);
        let failBillingRead = false;

        const fakeHttp = PublicHttpFake((req) =>
          Effect.gen(function* () {
            const body = readRequestBody(req.body);
            yield* Ref.update(stripeCalls, (items) => [
              ...items,
              { body, method: req.method, url: req.url },
            ]);

            if (req.url.includes("api.stripe.com/v1/subscriptions/sub_active_pro")) {
              return {
                body: JSON.stringify({
                  cancel_at_period_end: false,
                  customer: "cus_active_1",
                  id: "sub_active_pro",
                  items: {
                    data: [{ id: "si_pro_item_1", price: { id: "price_test_pro" } }],
                  },
                  object: "subscription",
                  status: "active",
                }),
                status: 200,
              };
            }

            if (req.url.includes("api.stripe.com/v1/billing_portal/sessions")) {
              return {
                body: JSON.stringify({
                  id: "bps_switch_1",
                  object: "billing_portal.session",
                  url: "https://billing.stripe.com/p/session/bps_switch_1",
                }),
                status: 200,
              };
            }

            if (req.url.includes("api.stripe.com/v1/checkout/sessions")) {
              return {
                body: JSON.stringify({
                  id: "cs_unexpected_double_bill",
                  object: "checkout.session",
                  url: "https://checkout.stripe.com/c/pay/cs_unexpected_double_bill",
                }),
                status: 200,
              };
            }

            return { body: "{}", status: 200 };
          }),
        );

        const cfg = ServerConfigTest({
          apiUrl: "https://api.peal.example",
          appUrl: "https://app.peal.example",
          billingEnabled: true,
          stripeApiKey: Option.some(Redacted.make("sk_test_synthetic_plan_switch")),
          stripeBillingPortalConfiguration: Option.some("bpc_test_portal_cfg"),
          stripePortalSwitchAgency: Option.some("bpc_test_switch_agency"),
          stripePortalSwitchPro: Option.some("bpc_test_switch_pro"),
          stripePortalSwitchScale: Option.some("bpc_test_switch_scale"),
          stripePriceAgency: Option.some("price_test_agency"),
          stripePricePro: Option.some("price_test_pro"),
          stripePriceScale: Option.some("price_test_scale"),
        });

        const wrappedStoreLayer = Layer.effect(
          OperationalStore,
          Effect.gen(function* () {
            const inner = yield* OperationalStore;

            return {
              ...inner,
              getWorkspaceBilling: (workspaceId) =>
                failBillingRead
                  ? Effect.fail(
                      new OperationalStoreError({ reason: "Simulated billing store read outage" }),
                    )
                  : inner.getWorkspaceBilling(workspaceId),
            };
          }),
        ).pipe(Layer.provide(OperationalStoreMemory));

        const infra = Layer.mergeAll(cfg, AuthServiceMemory, wrappedStoreLayer, fakeHttp);
        yield* Effect.scoped(
          Effect.gen(function* () {
            const auth = yield* AuthService;
            const store = yield* OperationalStore;
            const { dispose, handler } = HttpRouter.toWebHandler(
              BillingRoutes.pipe(
                Layer.provide(
                  Layer.mergeAll(
                    cfg,
                    Layer.succeed(AuthService, auth),
                    Layer.succeed(OperationalStore, store),
                    fakeHttp,
                  ),
                ),
              ),
            );
            try {
              const wsId = WorkspaceId.make("ws_switch_1");
              const ownerId = UserId.make("usr_switch_owner");

              yield* auth.registerSession({
                role: "owner",
                secondFactor: true,
                token: "switch_owner_tok",
                userId: ownerId,
                workspaceId: wsId,
              });
              yield* store.upsertWorkspaceBilling({
                billingEnabled: true,
                byoXAppConfigured: false,
                stripeCustomerId: "cus_active_1",
                stripeSubscriptionId: "sub_active_pro",
                tier: "pro",
                workspaceId: wsId,
              });

              // Switching Pro -> Agency opens Billing Portal subscription_update_confirm, NEVER Checkout
              const switchRes = yield* Effect.promise(() =>
                handler(
                  new Request(`https://api.peal.example/api/billing/${wsId}/checkout`, {
                    body: JSON.stringify({ tier: "agency" }),
                    headers: {
                      authorization: "Bearer switch_owner_tok",
                      "content-type": "application/json",
                    },
                    method: "POST",
                  }),
                ),
              );
              expect(switchRes.status).toBe(200);
              const switchJson = yield* Effect.promise(() => switchRes.json());
              const switchPayload = Schema.decodeUnknownSync(
                Schema.Struct({ sessionId: Schema.String, url: Schema.String }),
              )(switchJson);
              expect(switchPayload.sessionId).toBe("bps_switch_1");
              expect(switchPayload.url).toContain("billing.stripe.com");

              const calls = yield* Ref.get(stripeCalls);
              expect(calls.some((c) => c.url.includes("/v1/checkout/sessions"))).toBe(false);
              const portalCall = calls.find((c) => c.url.includes("/v1/billing_portal/sessions"));
              expect(portalCall).toBeDefined();
              const portalParams = new URLSearchParams(portalCall?.body ?? "");
              expect(portalParams.get("customer")).toBe("cus_active_1");
              expect(portalParams.get("configuration")).toBe("bpc_test_switch_agency");
              expect(portalParams.get("flow_data[type]")).toBe("subscription_update_confirm");
              expect(portalParams.get("flow_data[subscription_update_confirm][subscription]")).toBe(
                "sub_active_pro",
              );
              expect(portalParams.get("flow_data[subscription_update_confirm][items][0][id]")).toBe(
                "si_pro_item_1",
              );
              expect(
                portalParams.get("flow_data[subscription_update_confirm][items][0][price]"),
              ).toBe("price_test_agency");

              // Switching Pro -> Scale uses the Scale switch configuration
              yield* Ref.set(stripeCalls, []);
              const scaleRes = yield* Effect.promise(() =>
                handler(
                  new Request(`https://api.peal.example/api/billing/${wsId}/checkout`, {
                    body: JSON.stringify({ tier: "scale" }),
                    headers: {
                      authorization: "Bearer switch_owner_tok",
                      "content-type": "application/json",
                    },
                    method: "POST",
                  }),
                ),
              );
              expect(scaleRes.status).toBe(200);
              const scaleCalls = yield* Ref.get(stripeCalls);
              expect(scaleCalls.some((c) => c.url.includes("/v1/checkout/sessions"))).toBe(false);
              const scalePortalCall = scaleCalls.find((c) =>
                c.url.includes("/v1/billing_portal/sessions"),
              );
              expect(scalePortalCall).toBeDefined();
              const scalePortalParams = new URLSearchParams(scalePortalCall?.body ?? "");
              expect(scalePortalParams.get("configuration")).toBe("bpc_test_switch_scale");
              expect(scalePortalParams.get("flow_data[type]")).toBe("subscription_update_confirm");
              expect(
                scalePortalParams.get("flow_data[subscription_update_confirm][items][0][price]"),
              ).toBe("price_test_scale");

              // Requesting the current tier (Pro -> Pro) opens the general portal with no flow_data and never Checkout
              yield* Ref.set(stripeCalls, []);
              const sameTierRes = yield* Effect.promise(() =>
                handler(
                  new Request(`https://api.peal.example/api/billing/${wsId}/checkout`, {
                    body: JSON.stringify({ tier: "pro" }),
                    headers: {
                      authorization: "Bearer switch_owner_tok",
                      "content-type": "application/json",
                    },
                    method: "POST",
                  }),
                ),
              );
              expect(sameTierRes.status).toBe(200);
              const sameTierCalls = yield* Ref.get(stripeCalls);
              expect(sameTierCalls.some((c) => c.url.includes("/v1/checkout/sessions"))).toBe(
                false,
              );
              const sameTierPortalCall = sameTierCalls.find((c) =>
                c.url.includes("/v1/billing_portal/sessions"),
              );
              expect(sameTierPortalCall).toBeDefined();
              const sameTierPortalParams = new URLSearchParams(sameTierPortalCall?.body ?? "");
              expect(sameTierPortalParams.get("configuration")).toBe("bpc_test_portal_cfg");
              expect(sameTierPortalParams.get("flow_data[type]")).toBeNull();

              // Verify audit flows recorded for plan change vs portal homepage
              const audits = yield* store.listAuditEvents(wsId, 10);
              const switchAudits = audits.filter((a) => a.action === "billing.plan_switch_started");
              expect(switchAudits.length).toBeGreaterThanOrEqual(3);
              const decodeFlow = Schema.decodeUnknownSync(
                Schema.fromJsonString(Schema.Struct({ flow: Schema.String })),
              );
              const flows = switchAudits.map((a) => decodeFlow(a.metadataJson).flow);
              expect(flows).toContain("subscription_update_confirm");
              expect(flows).toContain("portal_homepage");

              // Store failure during /checkout and /portal MUST fail closed with 500 and never call Stripe
              yield* Ref.set(stripeCalls, []);
              failBillingRead = true;

              const checkoutErrRes = yield* Effect.promise(() =>
                handler(
                  new Request(`https://api.peal.example/api/billing/${wsId}/checkout`, {
                    body: JSON.stringify({ tier: "scale" }),
                    headers: {
                      authorization: "Bearer switch_owner_tok",
                      "content-type": "application/json",
                    },
                    method: "POST",
                  }),
                ),
              );
              expect(checkoutErrRes.status).toBe(500);

              const portalErrRes = yield* Effect.promise(() =>
                handler(
                  new Request(`https://api.peal.example/api/billing/${wsId}/portal`, {
                    body: JSON.stringify({}),
                    headers: {
                      authorization: "Bearer switch_owner_tok",
                      "content-type": "application/json",
                    },
                    method: "POST",
                  }),
                ),
              );
              expect(portalErrRes.status).toBe(500);
              expect((yield* Ref.get(stripeCalls)).length).toBe(0);
            } finally {
              yield* Effect.promise(() => dispose());
            }
          }).pipe(Effect.provide(infra)),
        );
      }),
  );

  it.effect(
    "uses the Pro switch portal for downgrades, falls back to STRIPE_BILLING_PORTAL_CONFIGURATION when no switch portal is configured, and opens portal homepage when subscription has no items",
    () =>
      Effect.gen(function* () {
        const stripeCalls = yield* Ref.make<
          readonly { readonly body: string; readonly method: string; readonly url: string }[]
        >([]);
        let subItems: readonly { readonly id: string; readonly price: { readonly id: string } }[] =
          [{ id: "si_agency_item_1", price: { id: "price_test_agency" } }];

        const fakeHttp = PublicHttpFake((req) =>
          Effect.gen(function* () {
            const body = readRequestBody(req.body);
            yield* Ref.update(stripeCalls, (items) => [
              ...items,
              { body, method: req.method, url: req.url },
            ]);

            if (req.url.includes("api.stripe.com/v1/subscriptions/sub_active_agency")) {
              return {
                body: JSON.stringify({
                  cancel_at_period_end: false,
                  customer: "cus_active_2",
                  id: "sub_active_agency",
                  items: { data: subItems },
                  object: "subscription",
                  status: "active",
                }),
                status: 200,
              };
            }

            if (req.url.includes("api.stripe.com/v1/billing_portal/sessions")) {
              return {
                body: JSON.stringify({
                  id: "bps_switch_2",
                  object: "billing_portal.session",
                  url: "https://billing.stripe.com/p/session/bps_switch_2",
                }),
                status: 200,
              };
            }

            return { body: "{}", status: 200 };
          }),
        );

        const runCheckout = (cfg: Layer.Layer<ServerConfig>, tier: "pro" | "agency" | "scale") =>
          Effect.scoped(
            Effect.gen(function* () {
              const auth = yield* AuthService;
              const store = yield* OperationalStore;
              const { dispose, handler } = HttpRouter.toWebHandler(
                BillingRoutes.pipe(
                  Layer.provide(
                    Layer.mergeAll(
                      cfg,
                      Layer.succeed(AuthService, auth),
                      Layer.succeed(OperationalStore, store),
                      fakeHttp,
                    ),
                  ),
                ),
              );
              try {
                const wsId = WorkspaceId.make("ws_switch_2");
                const ownerId = UserId.make("usr_switch_owner_2");
                yield* auth.registerSession({
                  role: "owner",
                  secondFactor: true,
                  token: "switch_owner_tok_2",
                  userId: ownerId,
                  workspaceId: wsId,
                });
                yield* store.upsertWorkspaceBilling({
                  billingEnabled: true,
                  byoXAppConfigured: false,
                  stripeCustomerId: "cus_active_2",
                  stripeSubscriptionId: "sub_active_agency",
                  tier: "agency",
                  workspaceId: wsId,
                });
                yield* Ref.set(stripeCalls, []);
                const res = yield* Effect.promise(() =>
                  handler(
                    new Request(`https://api.peal.example/api/billing/${wsId}/checkout`, {
                      body: JSON.stringify({ tier }),
                      headers: {
                        authorization: "Bearer switch_owner_tok_2",
                        "content-type": "application/json",
                      },
                      method: "POST",
                    }),
                  ),
                );
                expect(res.status).toBe(200);
                const calls = yield* Ref.get(stripeCalls);
                expect(calls.some((c) => c.url.includes("/v1/checkout/sessions"))).toBe(false);
                const portalCall = calls.find((c) => c.url.includes("/v1/billing_portal/sessions"));
                expect(portalCall).toBeDefined();

                return new URLSearchParams(portalCall?.body ?? "");
              } finally {
                yield* Effect.promise(() => dispose());
              }
            }).pipe(Effect.provide([cfg, AuthServiceMemory, OperationalStoreMemory, fakeHttp])),
          );

        // 1. Agency -> Pro with switch portals set uses bpc_test_switch_pro
        const withSwitchCfg = ServerConfigTest({
          apiUrl: "https://api.peal.example",
          appUrl: "https://app.peal.example",
          billingEnabled: true,
          stripeApiKey: Option.some(Redacted.make("sk_test_synthetic_plan_switch")),
          stripeBillingPortalConfiguration: Option.some("bpc_test_portal_cfg"),
          stripePortalSwitchAgency: Option.some("bpc_test_switch_agency"),
          stripePortalSwitchPro: Option.some("bpc_test_switch_pro"),
          stripePortalSwitchScale: Option.some("bpc_test_switch_scale"),
          stripePriceAgency: Option.some("price_test_agency"),
          stripePricePro: Option.some("price_test_pro"),
          stripePriceScale: Option.some("price_test_scale"),
        });
        const downgradeParams = yield* runCheckout(withSwitchCfg, "pro");
        expect(downgradeParams.get("configuration")).toBe("bpc_test_switch_pro");
        expect(downgradeParams.get("flow_data[type]")).toBe("subscription_update_confirm");
        expect(downgradeParams.get("flow_data[subscription_update_confirm][items][0][price]")).toBe(
          "price_test_pro",
        );

        // 2. Without STRIPE_PORTAL_SWITCH_* set, all target tiers fall back to STRIPE_BILLING_PORTAL_CONFIGURATION
        const fallbackCfg = ServerConfigTest({
          apiUrl: "https://api.peal.example",
          appUrl: "https://app.peal.example",
          billingEnabled: true,
          stripeApiKey: Option.some(Redacted.make("sk_test_synthetic_plan_switch")),
          stripeBillingPortalConfiguration: Option.some("bpc_test_portal_cfg"),
          stripePriceAgency: Option.some("price_test_agency"),
          stripePricePro: Option.some("price_test_pro"),
          stripePriceScale: Option.some("price_test_scale"),
        });
        const fallbackScaleParams = yield* runCheckout(fallbackCfg, "scale");
        expect(fallbackScaleParams.get("configuration")).toBe("bpc_test_portal_cfg");
        expect(fallbackScaleParams.get("flow_data[type]")).toBe("subscription_update_confirm");

        const fallbackProParams = yield* runCheckout(fallbackCfg, "pro");
        expect(fallbackProParams.get("configuration")).toBe("bpc_test_portal_cfg");
        expect(fallbackProParams.get("flow_data[type]")).toBe("subscription_update_confirm");

        // 3. When subscription has no items, opens general portal homepage with no flow_data
        subItems = [];
        const noItemsParams = yield* runCheckout(withSwitchCfg, "scale");
        expect(noItemsParams.get("configuration")).toBe("bpc_test_portal_cfg");
        expect(noItemsParams.get("flow_data[type]")).toBeNull();
      }),
  );

  it.effect(
    "derives tier from price ID, ignores superseded subscription updates, guards same-second incomplete downgrades, and resets X usage on invoice.paid parent.subscription_details.metadata",
    () => {
      const env = makeStripeHarness();

      return Effect.gen(function* () {
        const auth = yield* AuthService;
        const peal = yield* PealApi.Client;
        const store = yield* OperationalStore;
        const wsId = WorkspaceId.make("ws_stripe_order");
        const ownerId = UserId.make("usr_stripe_order");

        yield* auth.registerSession({
          secondFactor: true,
          token: "order_owner",
          userId: ownerId,
        });
        yield* peal.CreateWorkspace(
          new CreateWorkspace({
            name: "Order WS",
            ownerId,
            slug: "order-ws",
            timeZone: TimeZone.make("UTC"),
            workspaceId: wsId,
          }),
          { headers: Headers.fromInput({ authorization: "Bearer order_owner" }) },
        );
        const sysHeaders = yield* auth.internalSystemHeaders("billing-hardening-test");
        yield* peal
          .InitializeBilling(new InitializeBilling({ billingEnabled: true, workspaceId: wsId }), {
            headers: sysHeaders,
          })
          .pipe(Effect.catchTag("BillingAlreadyInitialized", () => Effect.void));
        yield* env.runtime.control.drain;

        interface StripeWebhookTestPayload {
          readonly created: number;
          readonly data: {
            readonly object: {
              readonly cancel_at_period_end?: boolean;
              readonly customer: string;
              readonly id: string;
              readonly items?: {
                readonly data: readonly {
                  readonly id: string;
                  readonly price: { readonly id: string };
                }[];
              };
              readonly metadata: { readonly planTier?: string; readonly workspaceId?: string };
              readonly parent?: {
                readonly subscription_details: {
                  readonly metadata: { readonly planTier?: string; readonly workspaceId: string };
                  readonly subscription: string;
                };
                readonly type: string;
              };
              readonly status: string;
            };
          };
          readonly id: string;
          readonly type: string;
        }

        const send = (payload: StripeWebhookTestPayload) =>
          Effect.gen(function* () {
            const rawBody = JSON.stringify(payload);
            const nowSec = Math.floor((yield* Clock.currentTimeMillis) / 1000);
            const sig = yield* signStripeWebhookPayload(rawBody, env.secret, nowSec);
            const res = yield* processStripeWebhook({ rawBody, signatureHeader: sig });
            yield* env.runtime.control.drain;

            return res;
          });

        // 1. updated(active) at created=5000 sets pro on sub_1
        const res1 = yield* send({
          created: 5000,
          data: {
            object: {
              cancel_at_period_end: false,
              customer: "cus_1",
              id: "sub_1",
              items: { data: [{ id: "si_1", price: { id: "price_test_pro" } }] },
              metadata: { planTier: "pro", workspaceId: wsId },
              status: "active",
            },
          },
          id: "evt_same_sec_updated_active",
          type: "customer.subscription.updated",
        });
        expect(res1.handled).toBe(true);
        expect((yield* store.getWorkspaceBilling(wsId))?.tier).toBe("pro");

        // 2. Late created(incomplete) in the SAME second (created=5000) MUST NOT downgrade to free
        const res2 = yield* send({
          created: 5000,
          data: {
            object: {
              cancel_at_period_end: false,
              customer: "cus_1",
              id: "sub_1",
              items: { data: [{ id: "si_1", price: { id: "price_test_pro" } }] },
              metadata: { planTier: "pro", workspaceId: wsId },
              status: "incomplete",
            },
          },
          id: "evt_same_sec_created_incomplete",
          type: "customer.subscription.created",
        });
        expect(res2.handled).toBe(false);
        expect((yield* store.getWorkspaceBilling(wsId))?.tier).toBe("pro");

        // 3. Portal plan switch changes price.id to price_test_agency while metadata.planTier stays frozen at "pro"
        const res3 = yield* send({
          created: 5500,
          data: {
            object: {
              cancel_at_period_end: false,
              customer: "cus_1",
              id: "sub_1",
              items: { data: [{ id: "si_1", price: { id: "price_test_agency" } }] },
              metadata: { planTier: "pro", workspaceId: wsId },
              status: "active",
            },
          },
          id: "evt_portal_price_upgrade",
          type: "customer.subscription.updated",
        });
        expect(res3.handled).toBe(true);
        expect((yield* store.getWorkspaceBilling(wsId))?.tier).toBe("agency");

        // 4. Newer subscription sub_2 activates on scale; subsequent update from old sub_1 MUST be ignored
        const res4 = yield* send({
          created: 6000,
          data: {
            object: {
              cancel_at_period_end: false,
              customer: "cus_1",
              id: "sub_2",
              items: { data: [{ id: "si_2", price: { id: "price_test_scale" } }] },
              metadata: { planTier: "scale", workspaceId: wsId },
              status: "active",
            },
          },
          id: "evt_sub2_scale",
          type: "customer.subscription.created",
        });
        expect(res4.handled).toBe(true);
        expect((yield* store.getWorkspaceBilling(wsId))?.tier).toBe("scale");
        expect((yield* store.getWorkspaceBilling(wsId))?.stripeSubscriptionId).toBe("sub_2");

        const res5 = yield* send({
          created: 7000,
          data: {
            object: {
              cancel_at_period_end: false,
              customer: "cus_1",
              id: "sub_1",
              items: { data: [{ id: "si_1", price: { id: "price_test_pro" } }] },
              metadata: { planTier: "pro", workspaceId: wsId },
              status: "active",
            },
          },
          id: "evt_old_sub1_stale_update",
          type: "customer.subscription.updated",
        });
        expect(res5.handled).toBe(false);
        expect((yield* store.getWorkspaceBilling(wsId))?.tier).toBe("scale");
        expect((yield* store.getWorkspaceBilling(wsId))?.stripeSubscriptionId).toBe("sub_2");

        // 5. Record X usage in current month, then invoice.paid carrying workspaceId ONLY in
        //    parent.subscription_details.metadata is handled without double-resetting same-month usage
        yield* peal.RecordXPostUsage(
          new RecordXPostUsage({ hasLink: false, postCount: 5, workspaceId: wsId }),
          { headers: sysHeaders },
        );
        yield* env.runtime.control.drain;
        const beforeReset = yield* peal.WorkspaceEntitlements.get(wsId, { headers: sysHeaders });
        expect(beforeReset?.xStandardPostsUsed).toBe(5);

        const invoiceRes = yield* send({
          created: 8000,
          data: {
            object: {
              customer: "cus_1",
              id: "in_parent_meta_1",
              metadata: {},
              parent: {
                subscription_details: {
                  metadata: { planTier: "scale", workspaceId: wsId },
                  subscription: "sub_2",
                },
                type: "subscription_details",
              },
              status: "paid",
            },
          },
          id: "evt_invoice_parent_meta",
          type: "invoice.paid",
        });
        expect(invoiceRes.handled).toBe(true);
        expect(invoiceRes.workspaceId).toBe(wsId);
        const afterReset = yield* peal.WorkspaceEntitlements.get(wsId, { headers: sysHeaders });
        expect(afterReset?.xStandardPostsUsed).toBe(5);
      }).pipe(Effect.provide(env.layer));
    },
  );

  it.effect(
    "fetches authoritative subscription state from Stripe on subscription webhooks so a stale incomplete event keeps the live active tier",
    () => {
      const stripeFetchCount = Ref.makeUnsafe(0);
      const fakeHttp = PublicHttpFake((req) =>
        Effect.gen(function* () {
          if (req.url.includes("api.stripe.com/v1/subscriptions/sub_live_1")) {
            yield* Ref.update(stripeFetchCount, (n) => n + 1);

            return {
              body: JSON.stringify({
                cancel_at_period_end: false,
                customer: "cus_live_1",
                id: "sub_live_1",
                items: {
                  data: [{ id: "si_live_1", price: { id: "price_test_agency" } }],
                },
                object: "subscription",
                status: "active",
              }),
              status: 200,
            };
          }

          return { body: "{}", status: 200 };
        }),
      );
      const env = makeStripeHarness({
        publicHttpLayer: fakeHttp,
        stripeApiKey: Option.some(Redacted.make("sk_test_synthetic_auth_fetch")),
      });

      return Effect.gen(function* () {
        const auth = yield* AuthService;
        const peal = yield* PealApi.Client;
        const store = yield* OperationalStore;
        const wsId = WorkspaceId.make("ws_auth_fetch");
        const ownerId = UserId.make("usr_auth_fetch");

        yield* auth.registerSession({ secondFactor: true, token: "af_owner", userId: ownerId });
        yield* peal.CreateWorkspace(
          new CreateWorkspace({
            name: "Auth Fetch WS",
            ownerId,
            slug: "auth-fetch-ws",
            timeZone: TimeZone.make("UTC"),
            workspaceId: wsId,
          }),
          { headers: Headers.fromInput({ authorization: "Bearer af_owner" }) },
        );
        const sysHeaders = yield* auth.internalSystemHeaders("auth-fetch-test");
        yield* peal
          .InitializeBilling(new InitializeBilling({ billingEnabled: true, workspaceId: wsId }), {
            headers: sysHeaders,
          })
          .pipe(Effect.catchTag("BillingAlreadyInitialized", () => Effect.void));
        yield* env.runtime.control.drain;

        const rawBody = JSON.stringify({
          created: 5000,
          data: {
            object: {
              cancel_at_period_end: false,
              customer: "cus_live_1",
              id: "sub_live_1",
              metadata: { planTier: "pro", workspaceId: wsId },
              status: "incomplete",
            },
          },
          id: "evt_stale_incomplete_payload",
          type: "customer.subscription.created",
        });
        const nowSec = Math.floor((yield* Clock.currentTimeMillis) / 1000);
        const sig = yield* signStripeWebhookPayload(rawBody, env.secret, nowSec);

        const res = yield* processStripeWebhook({ rawBody, signatureHeader: sig });
        yield* env.runtime.control.drain;

        expect(res.handled).toBe(true);
        const fetches = yield* Ref.get(stripeFetchCount);
        expect(fetches).toBe(1);
        // Authoritative Stripe subscription had status="active" and price="price_test_agency"
        expect((yield* store.getWorkspaceBilling(wsId))?.tier).toBe("agency");
      }).pipe(Effect.provide(env.layer));
    },
  );

  it.effect(
    "propagates Stripe cancellation failures in ErasureWorker and treats resource_missing / 404 as idempotent success in both ErasureWorker and StripePaymentProviderLive",
    () =>
      Effect.gen(function* () {
        let stripeMode: "503" | "404" = "503";

        const fakeHttp = PublicHttpFake((req) => {
          if (req.url.includes("api.stripe.com/v1/subscriptions/")) {
            if (stripeMode === "503") {
              return Effect.succeed({
                body: JSON.stringify({ error: { message: "Stripe temporarily unavailable" } }),
                status: 503,
              });
            }

            return Effect.succeed({
              body: JSON.stringify({
                error: {
                  code: "resource_missing",
                  message: "No such subscription: sub_gone_1",
                  type: "invalid_request_error",
                },
              }),
              status: 404,
            });
          }

          if (
            req.url.includes("api.stripe.com/v1/customers/") &&
            req.url.includes("/payment_methods")
          ) {
            if (stripeMode === "503") {
              return Effect.succeed({
                body: JSON.stringify({ error: { message: "Stripe temporarily unavailable" } }),
                status: 503,
              });
            }

            return Effect.succeed({
              body: JSON.stringify({
                error: {
                  code: "resource_missing",
                  message: "No such customer: cus_gone_1",
                  type: "invalid_request_error",
                },
              }),
              status: 404,
            });
          }

          return Effect.succeed({ body: "{}", status: 200 });
        });

        const cfg = ServerConfigTest({
          billingEnabled: true,
          stripeApiKey: Option.some(Redacted.make("sk_test_synthetic_erasure")),
        });
        const runtimeContextLayer = Layer.succeed(RuntimeContext, {
          Type: "Peal.TestRuntimeContext",
          env: {},
          get: <T>() => Effect.succeed<T | undefined>(undefined),
          id: "test-billing-hardening",
          set: (key: string) => Effect.succeed(key),
        });
        const infra = Layer.mergeAll(
          cfg,
          OperationalStoreMemory,
          PostHogServiceMemory,
          fakeHttp,
          runtimeContextLayer,
        );
        const paymentLayer = StripePaymentProviderLive.pipe(Layer.provide(infra));

        yield* Effect.gen(function* () {
          const store = yield* OperationalStore;
          const payments = yield* PaymentProvider;
          const wsId = WorkspaceId.make("ws_erase_stripe_fail");

          yield* store.upsertWorkspaceBilling({
            billingEnabled: true,
            byoXAppConfigured: false,
            stripeCustomerId: "cus_erase_1",
            stripeSubscriptionId: "sub_erase_1",
            tier: "pro",
            workspaceId: wsId,
          });

          // 1. On Stripe 503, eraseWorkspaceCascade MUST fail and MUST NOT delete the billing row
          stripeMode = "503";
          const failExit = yield* Effect.exit(eraseWorkspaceCascade({ workspaceId: wsId }));
          expect(Exit.isFailure(failExit)).toBe(true);
          expect((yield* store.getWorkspaceBilling(wsId))?.stripeSubscriptionId).toBe(
            "sub_erase_1",
          );

          // Enqueued erasure job fails and reschedules retry instead of completing
          yield* store.enqueueJob({
            fingerprint: null,
            id: `erase_${wsId}`,
            kind: "erasure",
            maxAttempts: 5,
            payloadJson: JSON.stringify({ workspaceId: wsId }),
            runAtMs: 0,
            targetRef: wsId,
            workspaceId: wsId,
          });
          const runFail = yield* runErasureOnce();
          expect(runFail.failedErasures).toBe(1);
          expect(runFail.erasedWorkspaces).toBe(0);
          expect((yield* store.getJob(`erase_${wsId}`))?.status).toBe("pending");
          expect((yield* store.getWorkspaceBilling(wsId))?.stripeSubscriptionId).toBe(
            "sub_erase_1",
          );

          // 2. On Stripe 404 resource_missing, both PaymentProvider and eraseWorkspaceCascade succeed idempotently
          stripeMode = "404";
          const cancelMissing = yield* payments.cancelSubscription({
            cancelImmediately: true,
            stripeSubscriptionId: "sub_gone_1",
            workspaceId: wsId,
          });
          expect(cancelMissing.canceled).toBe(true);
          const detachMissing = yield* payments.detachPaymentMethods({
            stripeCustomerId: "cus_gone_1",
            workspaceId: wsId,
          });
          expect(detachMissing.detachedCount).toBe(0);

          const okRes = yield* eraseWorkspaceCascade({ workspaceId: wsId });
          expect(okRes.purgedTables).toBeGreaterThan(0);
          const billingAfterErase = yield* store.getWorkspaceBilling(wsId);
          expect(billingAfterErase).toBeNull();
        }).pipe(Effect.provide([infra, paymentLayer]), StripeRetry.none);
      }),
  );

  it.live(
    "counts multi-part X threads in PostDispatchWorker pre-check and RecordXPostUsage, and honors UTC month rollover",
    () =>
      Effect.gen(function* () {
        let xPublishCalls = 0;
        const fakeXAdapter: SocialPlatformAdapter = {
          fetchNativePosts: () => Effect.succeed([]),
          platform: "x",
          publish: (input) =>
            Effect.sync(() => {
              xPublishCalls += 1;
              const partCount = 1 + (input.threadParts?.length ?? 0);
              const threadIds = Array.from({ length: partCount }, (_, i) => `tw_${String(i + 1)}`);

              return {
                externalPostId: threadIds[0] ?? "tw_1",
                liveVerified: true,
                mode: "direct" as const,
                permalink: "https://x.com/peal/status/tw_1",
                platform: "x" as const,
                threadIds,
                warnings: [],
              };
            }),
          verifyLive: (_credentials, externalPostId) =>
            Effect.succeed({
              externalPostId,
              platform: "x" as const,
              publiclyVisible: true,
              verified: true,
            }),
        };

        const registryLayer = Layer.succeed(SocialAdapterRegistry, {
          all: [fakeXAdapter],
          get: () => fakeXAdapter,
        });

        const cfg = ServerConfigTest({ billingEnabled: true });
        const runtime = makePealRuntimeInMemory({ manual: true });
        const baseInfra = Layer.mergeAll(
          cfg,
          AuthServiceMemory,
          OperationalStoreMemory,
          MailerMemory,
          PostHogServiceMemory,
          registryLayer,
        );
        const vaultLayer = TokenVaultLive.pipe(Layer.provide(baseInfra));
        const externals = Layer.mergeAll(
          SessionLive,
          ErasureNotifierLive,
          ReconnectAlertsLive,
          makePaymentProviderMemory().layer,
          makePublishDispatcherMemory().layer,
          makeAdExecutorMemory().layer,
        ).pipe(Layer.provide(baseInfra));
        const fullLayer = Layer.mergeAll(
          baseInfra,
          vaultLayer,
          externals,
          runtime.layer.pipe(Layer.provide(externals)),
        );

        yield* Effect.gen(function* () {
          const auth = yield* AuthService;
          const store = yield* OperationalStore;
          const vault = yield* TokenVault;
          const peal = yield* PealApi.Client;
          const wsId = WorkspaceId.make("ws_x_thread_cap");
          const ownerId = UserId.make("usr_x_thread_owner");
          const accId = SocialAccountId.make("sa_x_thread_1");

          yield* auth.registerSession({
            secondFactor: true,
            token: "x_thread_owner",
            userId: ownerId,
          });
          yield* peal.CreateWorkspace(
            new CreateWorkspace({
              name: "X Thread WS",
              ownerId,
              slug: "x-thread-ws",
              timeZone: TimeZone.make("UTC"),
              workspaceId: wsId,
            }),
            { headers: Headers.fromInput({ authorization: "Bearer x_thread_owner" }) },
          );
          const sysHeaders = yield* auth.internalSystemHeaders("x-thread-test");
          yield* peal
            .InitializeBilling(new InitializeBilling({ billingEnabled: true, workspaceId: wsId }), {
              headers: sysHeaders,
            })
            .pipe(Effect.catchTag("BillingAlreadyInitialized", () => Effect.void));
          yield* peal.ChangePlanTier(
            new ChangePlanTier({
              hasPaymentMethod: false,
              stripeCustomerId: "cus_x_thread_cap",
              stripeSubscriptionId: "sub_x_thread_cap",
              tier: "pro",
              workspaceId: wsId,
            }),
            { headers: sysHeaders },
          );
          yield* runtime.control.drain;

          yield* vault.storeSocialCredential({
            accountRefId: accId,
            credentials: {
              accessToken: Redacted.make("x_tok_synthetic_1"),
              externalAccountId: "x_ext_1",
              handle: "@xthread",
            },
            expiresAtMs: null,
            platform: "x",
            refreshToken: null,
            scopes: "tweet.write",
            workspaceId: wsId,
            xAnalyticsOptIn: false,
          });

          // 1. Publish a 3-part X thread -> RecordXPostUsage increments xStandardPostsUsed by 3
          const post1Payload = yield* Schema.encodeEffect(PublishJobPayloadSchema)({
            postId: PostId.make("post_x_thread_1"),
            targets: [
              {
                media: [],
                platform: "x",
                socialAccountId: accId,
                targetId: PostTargetId.make("tgt_x_1"),
                text: "Thread part 1",
                threadParts: ["Thread part 2", "Thread part 3"],
              },
            ],
            workspaceId: wsId,
          });
          yield* store.enqueueJob({
            fingerprint: null,
            id: "pub_x_thread_1",
            kind: "publishPost",
            maxAttempts: 1,
            payloadJson: post1Payload,
            runAtMs: 0,
            targetRef: "post_x_thread_1",
            workspaceId: wsId,
          });

          const res1 = yield* runPostDispatchOnce();
          yield* runtime.control.drain;
          expect(res1.publishedTargets).toBe(1);
          expect(xPublishCalls).toBe(1);

          const entAfterThread = yield* peal.WorkspaceEntitlements.get(wsId, {
            headers: sysHeaders,
          });
          expect(entAfterThread?.xStandardPostsUsed).toBe(3);

          // 2. Bring usage to 198/200, then enqueue a 4-part thread -> pre-check blocks BEFORE calling X adapter!
          yield* peal.RecordXPostUsage(
            new RecordXPostUsage({ hasLink: false, postCount: 195, workspaceId: wsId }),
            { headers: sysHeaders },
          );
          yield* runtime.control.drain;

          const post2Payload = yield* Schema.encodeEffect(PublishJobPayloadSchema)({
            postId: PostId.make("post_x_thread_2"),
            targets: [
              {
                media: [],
                platform: "x",
                socialAccountId: accId,
                targetId: PostTargetId.make("tgt_x_2"),
                text: "Overflow thread part 1",
                threadParts: ["part 2", "part 3", "part 4"],
              },
            ],
            workspaceId: wsId,
          });
          yield* store.enqueueJob({
            fingerprint: null,
            id: "pub_x_thread_2",
            kind: "publishPost",
            maxAttempts: 1,
            payloadJson: post2Payload,
            runAtMs: 0,
            targetRef: "post_x_thread_2",
            workspaceId: wsId,
          });

          const res2 = yield* runPostDispatchOnce();
          yield* runtime.control.drain;
          expect(res2.publishedTargets).toBe(0);
          expect(res2.failedTargets).toBe(1);
          // X adapter must NOT have been called when thread length exceeds remaining monthly allowance
          expect(xPublishCalls).toBe(1);

          // 3. Save a payment method, configure atCostCapped with exact 2-cent cap,
          //    use up Pro's 200/200 allowance, and publish a single X post without threadParts
          //    (hits exact cap 2 === 2, must succeed!)
          yield* peal.ChangePlanTier(
            new ChangePlanTier({
              hasPaymentMethod: true,
              stripeCustomerId: "cus_x_thread_cap",
              stripeSubscriptionId: "sub_x_thread_cap",
              tier: "pro",
              workspaceId: wsId,
            }),
            { headers: sysHeaders },
          );
          yield* auth.registerSession({
            role: "owner",
            secondFactor: true,
            token: "x_thread_owner_ws",
            userId: ownerId,
            workspaceId: wsId,
          });
          yield* peal.ConfigureXGuardrail(
            new ConfigureXGuardrail({
              mode: "atCostCapped",
              monthlyCapCents: 2,
              workspaceId: wsId,
            }),
            { headers: Headers.fromInput({ authorization: "Bearer x_thread_owner_ws" }) },
          );
          yield* peal.RecordXPostUsage(
            new RecordXPostUsage({ hasLink: false, postCount: 2, workspaceId: wsId }),
            { headers: sysHeaders },
          );
          yield* runtime.control.drain;

          const post3Payload = yield* Schema.encodeEffect(PublishJobPayloadSchema)({
            postId: PostId.make("post_x_single_exact_cap"),
            targets: [
              {
                media: [],
                platform: "x",
                socialAccountId: accId,
                targetId: PostTargetId.make("tgt_x_3"),
                text: "Single standard X post at exact cap",
              },
            ],
            workspaceId: wsId,
          });
          yield* store.enqueueJob({
            fingerprint: null,
            id: "pub_x_single_exact_cap",
            kind: "publishPost",
            maxAttempts: 1,
            payloadJson: post3Payload,
            runAtMs: 0,
            targetRef: "post_x_single_exact_cap",
            workspaceId: wsId,
          });

          const res3 = yield* runPostDispatchOnce();
          yield* runtime.control.drain;
          expect(res3.publishedTargets).toBe(1);
          expect(xPublishCalls).toBe(2);
        }).pipe(Effect.provide(fullLayer));
      }),
  );

  it.effect(
    "uses distinct Resend idempotency keys per reconnect reason/expiry, accurate expiry copy, and avoids duplicate worker+policy emails within 72h",
    () =>
      Effect.gen(function* () {
        const resendIdempotencyKeys = yield* Ref.make<readonly string[]>([]);
        const fakeHttp = PublicHttpFake((req) =>
          Effect.gen(function* () {
            if (req.url.includes("api.resend.com/emails")) {
              const key = req.headers["idempotency-key"] ?? "";
              yield* Ref.update(resendIdempotencyKeys, (keys) => [...keys, key]);

              return { body: '{"id":"re_reconnect_1"}', status: 200 };
            }

            return { body: "{}", status: 200 };
          }),
        );

        const cfg = ServerConfigTest({
          appUrl: "https://app.peal.example",
          resendApiKey: Option.some(Redacted.make("re_test_synthetic_key")),
        });
        const runtime = makePealRuntimeInMemory({ manual: true });
        const baseInfra = Layer.mergeAll(
          cfg,
          AuthServiceMemory,
          OperationalStoreMemory,
          PostHogServiceMemory,
          fakeHttp,
        );
        const mailerLayer = MailerLive.pipe(Layer.provide(baseInfra));
        const vaultLayer = TokenVaultLive.pipe(Layer.provide(baseInfra));
        const externals = Layer.mergeAll(
          SessionLive,
          ErasureNotifierLive,
          ReconnectAlertsLive,
          makePaymentProviderMemory().layer,
          makePublishDispatcherMemory().layer,
          makeAdExecutorMemory().layer,
        ).pipe(Layer.provide(Layer.mergeAll(baseInfra, mailerLayer)));
        const runtimeContextLayer = Layer.succeed(RuntimeContext, {
          Type: "Peal.TestRuntimeContext",
          env: {},
          get: <T>() => Effect.succeed<T | undefined>(undefined),
          id: "test-reconnect-events",
          set: (key: string) => Effect.succeed(key),
        });
        const fullLayer = Layer.mergeAll(
          baseInfra,
          mailerLayer,
          vaultLayer,
          externals,
          runtimeContextLayer,
          runtime.layer.pipe(Layer.provide(externals)),
        );

        yield* Effect.gen(function* () {
          const auth = yield* AuthService;
          const store = yield* OperationalStore;
          const vault = yield* TokenVault;
          const mailer = yield* Mailer;
          const peal = yield* PealApi.Client;
          const wsId = WorkspaceId.make("ws_reconnect_dedupe");
          const ownerId = UserId.make("usr_reconnect_owner");
          const accId = SocialAccountId.make("sa_reconnect_x");

          yield* auth.registerSession({
            role: "owner",
            secondFactor: true,
            token: "reconnect_owner",
            userId: ownerId,
            workspaceId: wsId,
          });
          yield* peal.CreateWorkspace(
            new CreateWorkspace({
              name: "Reconnect WS",
              ownerId,
              slug: "reconnect-ws",
              timeZone: TimeZone.make("UTC"),
              workspaceId: wsId,
            }),
            { headers: Headers.fromInput({ authorization: "Bearer reconnect_owner" }) },
          );
          yield* store.upsertMembership({
            email: "owner@reconnect.example",
            mfaEnabled: true,
            name: "Owner",
            role: "owner",
            userId: ownerId,
            workspaceId: wsId,
          });

          const ownerHeaders = Headers.fromInput({ authorization: "Bearer reconnect_owner" });
          const nowMs = yield* Clock.currentTimeMillis;
          const expiresIn48hMs = nowMs + 48 * 60 * 60 * 1000;
          const expiresIn5dMs = nowMs + 5 * 24 * 60 * 60 * 1000;

          // 1. Token expiring in 48h (within 72h) without refresh token:
          //    runTokenHealthOnce MUST send ONLY ONE reconnect email (policy, NOT duplicate worker+policy!)
          yield* peal.ConnectSocialAccount(
            new ConnectSocialAccount({
              displayName: "@reconnectx",
              externalAccountId: "ext_rx_1",
              handle: "@reconnectx",
              loginKind: null,
              platform: "x",
              socialAccountId: accId,
              tokenExpiresAt: DateTime.makeUnsafe(expiresIn48hMs),
              vaultRef: `vault:${wsId}:${accId}`,
              workspaceId: wsId,
            }),
            { headers: ownerHeaders },
          );
          yield* vault.storeSocialCredential({
            accountRefId: accId,
            credentials: {
              accessToken: Redacted.make("x_acc_exp_48h"),
              externalAccountId: "ext_rx_1",
              handle: "@reconnectx",
            },
            expiresAtMs: expiresIn48hMs,
            platform: "x",
            refreshToken: null,
            scopes: "tweet.write",
            workspaceId: wsId,
            xAnalyticsOptIn: false,
          });
          yield* runtime.control.drain;

          yield* runTokenHealthOnce();
          yield* runtime.control.drain;

          const sentAfterExpiring = yield* mailer.getSentEmails;
          const reconnectEmailsAfterExpiring = sentAfterExpiring.filter(
            (e) => e.email.kind === "accountReconnectRequired",
          );
          expect(reconnectEmailsAfterExpiring.length).toBe(1);
          expect(reconnectEmailsAfterExpiring[0]?.rendered.text).not.toContain("within 48 hours");
          expect(reconnectEmailsAfterExpiring[0]?.rendered.text).toContain(
            DateTime.formatIso(DateTime.makeUnsafe(expiresIn48hMs)),
          );

          // 2. Subsequently marking the same account needsReconnect (different reason & event)
          //    MUST use a distinct Resend idempotency key so Resend does not suppress or return 409!
          const sysHeaders = yield* auth.internalSystemHeaders("reconnect-test");
          yield* peal.MarkNeedsReconnect(
            new MarkNeedsReconnect({
              reason: "OAuth token was revoked by user",
              socialAccountId: accId,
              workspaceId: wsId,
            }),
            { headers: sysHeaders },
          );
          yield* runtime.control.drain;

          const keysAfterRevoked = yield* Ref.get(resendIdempotencyKeys);
          expect(keysAfterRevoked.length).toBe(2);
          expect(keysAfterRevoked[0]).not.toBe(keysAfterRevoked[1]);

          // 3. Policy email for a token expiring 5 days out includes the actual ISO date (never "within 48 hours")
          const acc5dId = SocialAccountId.make("sa_reconnect_5d");
          yield* peal.ConnectSocialAccount(
            new ConnectSocialAccount({
              displayName: "@five_day_li",
              externalAccountId: "ext_li_5d",
              handle: "@five_day_li",
              loginKind: null,
              platform: "linkedin",
              socialAccountId: acc5dId,
              tokenExpiresAt: DateTime.makeUnsafe(expiresIn5dMs),
              vaultRef: `vault:${wsId}:${acc5dId}`,
              workspaceId: wsId,
            }),
            { headers: ownerHeaders },
          );
          yield* peal.MarkTokenExpiringSoon(
            new MarkTokenExpiringSoon({
              expiresAt: DateTime.makeUnsafe(expiresIn5dMs),
              socialAccountId: acc5dId,
              workspaceId: wsId,
            }),
            { headers: sysHeaders },
          );
          yield* runtime.control.drain;

          const allSent = yield* mailer.getSentEmails;
          const fiveDayEmail = allSent.find(
            (e) =>
              e.email.kind === "accountReconnectRequired" && e.email.connectionHandle === acc5dId,
          );
          expect(fiveDayEmail).toBeDefined();
          expect(fiveDayEmail?.rendered.text).toContain(
            DateTime.formatIso(DateTime.makeUnsafe(expiresIn5dMs)),
          );
          expect(fiveDayEmail?.rendered.text).not.toContain("within 48 hours");

          // 4. An account ALREADY in expiringSoon without an armed cooldown receives a worker reminder,
          //    and a second immediate sweep respects the 72h cooldown and does NOT double-send
          const accRepeatId = SocialAccountId.make("sa_reconnect_repeat");
          yield* peal.ConnectSocialAccount(
            new ConnectSocialAccount({
              displayName: "@repeat_x",
              externalAccountId: "ext_repeat_1",
              handle: "@repeat_x",
              loginKind: null,
              platform: "x",
              socialAccountId: accRepeatId,
              tokenExpiresAt: DateTime.makeUnsafe(expiresIn48hMs),
              vaultRef: `vault:${wsId}:${accRepeatId}`,
              workspaceId: wsId,
            }),
            { headers: ownerHeaders },
          );
          yield* peal.MarkTokenExpiringSoon(
            new MarkTokenExpiringSoon({
              expiresAt: DateTime.makeUnsafe(expiresIn48hMs),
              socialAccountId: accRepeatId,
              workspaceId: wsId,
            }),
            { headers: sysHeaders },
          );
          yield* vault.storeSocialCredential({
            accountRefId: accRepeatId,
            credentials: {
              accessToken: Redacted.make("x_acc_repeat_48h"),
              externalAccountId: "ext_repeat_1",
              handle: "@repeat_x",
            },
            expiresAtMs: expiresIn48hMs,
            platform: "x",
            refreshToken: null,
            scopes: "tweet.write",
            workspaceId: wsId,
            xAnalyticsOptIn: false,
          });
          yield* runtime.control.drain;

          const countBeforeWorkerReminder = (yield* mailer.getSentEmails).length;
          yield* runTokenHealthOnce();
          yield* runtime.control.drain;
          const countAfterFirstWorkerReminder = (yield* mailer.getSentEmails).length;
          expect(countAfterFirstWorkerReminder).toBe(countBeforeWorkerReminder + 1);

          // Immediate second sweep must NOT send another reminder while within 72h cooldown
          yield* runTokenHealthOnce();
          yield* runtime.control.drain;
          expect((yield* mailer.getSentEmails).length).toBe(countAfterFirstWorkerReminder);
        }).pipe(Effect.provide(fullLayer));
      }),
  );

  it.effect(
    "cancels an unpaid incomplete subscription before creating a fresh Checkout session, and returns 502 without Checkout if cancelling fails",
    () =>
      Effect.gen(function* () {
        let cancelFails = false;
        const stripeCalls = yield* Ref.make<
          readonly { readonly method: string; readonly url: string }[]
        >([]);

        const fakeHttp = PublicHttpFake((req) =>
          Effect.gen(function* () {
            yield* Ref.update(stripeCalls, (items) => [
              ...items,
              { method: req.method, url: req.url },
            ]);

            if (req.url.includes("api.stripe.com/v1/subscriptions/sub_incomplete_1")) {
              if (req.method === "GET") {
                return {
                  body: JSON.stringify({
                    cancel_at_period_end: false,
                    customer: "cus_inc_1",
                    id: "sub_incomplete_1",
                    items: { data: [{ id: "si_inc_1", price: { id: "price_test_pro" } }] },
                    object: "subscription",
                    status: "incomplete",
                  }),
                  status: 200,
                };
              }

              if (req.method === "DELETE") {
                if (cancelFails) {
                  return {
                    body: JSON.stringify({ error: { message: "Stripe delete unavailable" } }),
                    status: 503,
                  };
                }

                return {
                  body: JSON.stringify({
                    id: "sub_incomplete_1",
                    object: "subscription",
                    status: "canceled",
                  }),
                  status: 200,
                };
              }
            }

            if (req.url.includes("api.stripe.com/v1/checkout/sessions")) {
              return {
                body: JSON.stringify({
                  id: "cs_fresh_after_incomplete",
                  object: "checkout.session",
                  url: "https://checkout.stripe.com/c/pay/cs_fresh_after_incomplete",
                }),
                status: 200,
              };
            }

            if (req.url.includes("api.stripe.com/v1/billing_portal/sessions")) {
              return {
                body: JSON.stringify({
                  id: "bps_unexpected",
                  object: "billing_portal.session",
                  url: "https://billing.stripe.com/p/session/bps_unexpected",
                }),
                status: 200,
              };
            }

            return { body: "{}", status: 200 };
          }),
        );

        const cfg = ServerConfigTest({
          apiUrl: "https://api.peal.example",
          appUrl: "https://app.peal.example",
          billingEnabled: true,
          stripeApiKey: Option.some(Redacted.make("sk_test_synthetic_incomplete")),
          stripePriceAgency: Option.some("price_test_agency"),
          stripePricePro: Option.some("price_test_pro"),
          stripePriceScale: Option.some("price_test_scale"),
        });

        const infra = Layer.mergeAll(cfg, AuthServiceMemory, OperationalStoreMemory, fakeHttp);
        yield* Effect.scoped(
          Effect.gen(function* () {
            const auth = yield* AuthService;
            const store = yield* OperationalStore;
            const { dispose, handler } = HttpRouter.toWebHandler(
              BillingRoutes.pipe(
                Layer.provide(
                  Layer.mergeAll(
                    cfg,
                    Layer.succeed(AuthService, auth),
                    Layer.succeed(OperationalStore, store),
                    fakeHttp,
                  ),
                ),
              ),
            );
            try {
              const wsId = WorkspaceId.make("ws_incomplete_checkout");
              const ownerId = UserId.make("usr_incomplete_owner");

              yield* auth.registerSession({
                role: "owner",
                secondFactor: true,
                token: "inc_owner_tok",
                userId: ownerId,
                workspaceId: wsId,
              });
              yield* store.upsertWorkspaceBilling({
                billingEnabled: true,
                byoXAppConfigured: false,
                stripeCustomerId: "cus_inc_1",
                stripeSubscriptionId: "sub_incomplete_1",
                tier: "free",
                workspaceId: wsId,
              });

              // 1. Live `incomplete` subscription -> DELETE cancel + fresh Checkout session (no Billing Portal)
              const okRes = yield* Effect.promise(() =>
                handler(
                  new Request(`https://api.peal.example/api/billing/${wsId}/checkout`, {
                    body: JSON.stringify({ tier: "pro" }),
                    headers: {
                      authorization: "Bearer inc_owner_tok",
                      "content-type": "application/json",
                    },
                    method: "POST",
                  }),
                ),
              );
              expect(okRes.status).toBe(200);
              const okJson = yield* Effect.promise(() => okRes.json());
              const okPayload = Schema.decodeUnknownSync(
                Schema.Struct({ sessionId: Schema.String, url: Schema.String }),
              )(okJson);
              expect(okPayload.sessionId).toBe("cs_fresh_after_incomplete");

              const okCalls = yield* Ref.get(stripeCalls);
              expect(
                okCalls.filter(
                  (c) =>
                    c.method === "DELETE" && c.url.includes("/v1/subscriptions/sub_incomplete_1"),
                ).length,
              ).toBe(1);
              expect(
                okCalls.filter(
                  (c) => c.method === "POST" && c.url.includes("/v1/checkout/sessions"),
                ).length,
              ).toBe(1);
              expect(okCalls.some((c) => c.url.includes("/v1/billing_portal/sessions"))).toBe(
                false,
              );

              // 2. If DELETE fails -> returns 502 with zero Checkout and zero Billing Portal calls
              yield* Ref.set(stripeCalls, []);
              cancelFails = true;
              const errRes = yield* Effect.promise(() =>
                handler(
                  new Request(`https://api.peal.example/api/billing/${wsId}/checkout`, {
                    body: JSON.stringify({ tier: "pro" }),
                    headers: {
                      authorization: "Bearer inc_owner_tok",
                      "content-type": "application/json",
                    },
                    method: "POST",
                  }),
                ),
              );
              expect(errRes.status).toBe(502);
              const errCalls = yield* Ref.get(stripeCalls);
              expect(errCalls.some((c) => c.url.includes("/v1/checkout/sessions"))).toBe(false);
              expect(errCalls.some((c) => c.url.includes("/v1/billing_portal/sessions"))).toBe(
                false,
              );
            } finally {
              yield* Effect.promise(() => dispose());
            }
          }).pipe(Effect.provide(infra), StripeRetry.none),
        );
      }),
  );

  it.effect(
    "treats 400 update on an already-canceled subscription as idempotent via GetSubscription, fails if active, and sends idempotent Stripe invoice items",
    () =>
      Effect.gen(function* () {
        let fetchedStatus: "canceled" | "active" = "canceled";
        const invoiceItemRequests = yield* Ref.make<
          readonly { readonly body: string; readonly idempotencyKey: string | undefined }[]
        >([]);

        const fakeHttp = PublicHttpFake((req) =>
          Effect.gen(function* () {
            if (req.url.includes("api.stripe.com/v1/subscriptions/sub_400_check")) {
              if (req.method === "POST") {
                return {
                  body: JSON.stringify({
                    error: {
                      message:
                        "A canceled subscription can only update its cancellation_details and metadata.",
                      type: "invalid_request_error",
                    },
                  }),
                  status: 400,
                };
              }

              if (req.method === "GET") {
                return {
                  body: JSON.stringify({
                    id: "sub_400_check",
                    object: "subscription",
                    status: fetchedStatus,
                  }),
                  status: 200,
                };
              }
            }

            if (req.url.includes("api.stripe.com/v1/invoiceitems") && req.method === "POST") {
              yield* Ref.update(invoiceItemRequests, (items) => [
                ...items,
                {
                  body: readRequestBody(req.body),
                  idempotencyKey: req.headers["idempotency-key"],
                },
              ]);

              return {
                body: JSON.stringify({
                  amount: 4,
                  currency: "usd",
                  customer: "cus_ii_1",
                  id: "ii_live_1",
                  object: "invoiceitem",
                }),
                status: 200,
              };
            }

            return { body: "{}", status: 200 };
          }),
        );

        const cfg = ServerConfigTest({
          billingEnabled: true,
          stripeApiKey: Option.some(Redacted.make("sk_test_synthetic_400_check")),
        });
        const runtimeContextLayer = Layer.succeed(RuntimeContext, {
          Type: "Peal.TestRuntimeContext",
          env: {},
          get: <T>() => Effect.succeed<T | undefined>(undefined),
          id: "test-stripe-400-check",
          set: (key: string) => Effect.succeed(key),
        });
        const infra = Layer.mergeAll(cfg, fakeHttp, runtimeContextLayer);
        const paymentLayer = StripePaymentProviderLive.pipe(Layer.provide(infra));

        yield* Effect.gen(function* () {
          const payments = yield* PaymentProvider;
          const wsId = WorkspaceId.make("ws_400_check");

          // 1. 400 on update + GetSubscription("canceled") -> idempotent success
          fetchedStatus = "canceled";
          const okRes = yield* payments.cancelSubscription({
            cancelImmediately: false,
            stripeSubscriptionId: "sub_400_check",
            workspaceId: wsId,
          });
          expect(okRes.canceled).toBe(true);

          // 2. 400 on update + GetSubscription("active") -> still fails with PaymentSyncFailed
          fetchedStatus = "active";
          const failExit = yield* Effect.exit(
            payments.cancelSubscription({
              cancelImmediately: false,
              stripeSubscriptionId: "sub_400_check",
              workspaceId: wsId,
            }),
          );
          expect(Exit.isFailure(failExit)).toBe(true);

          // 3. createInvoiceItem sends amount, currency=usd, customer, and Idempotency-Key header
          const iiRes = yield* payments.createInvoiceItem({
            amountCents: 4,
            description: "Peal X API overage (2026-12 UTC)",
            idempotencyKey: "x-overage:ws_400_check:7",
            stripeCustomerId: "cus_ii_1",
            usageMonth: "2026-12",
            workspaceId: wsId,
          });
          expect(iiRes.invoiceItemId).toBe("ii_live_1");

          const iiCalls = yield* Ref.get(invoiceItemRequests);
          expect(iiCalls.length).toBe(1);
          expect(iiCalls[0]?.idempotencyKey).toBe("x-overage:ws_400_check:7");
          const params = new URLSearchParams(iiCalls[0]?.body ?? "");
          expect(params.get("amount")).toBe("4");
          expect(params.get("currency")).toBe("usd");
          expect(params.get("customer")).toBe("cus_ii_1");
        }).pipe(Effect.provide([infra, paymentLayer]), StripeRetry.none);
      }),
  );

  it.effect(
    "ignores late customer.subscription.deleted webhooks after workspace erasure without recreating billing, audit, or developer log rows",
    () => {
      const env = makeStripeHarness();

      return Effect.gen(function* () {
        const auth = yield* AuthService;
        const peal = yield* PealApi.Client;
        const store = yield* OperationalStore;
        const wsId = WorkspaceId.make("ws_erased_webhook");
        const ownerId = UserId.make("usr_erased_owner");

        yield* auth.registerSession({
          role: "owner",
          secondFactor: true,
          token: "erased_owner",
          userId: ownerId,
          workspaceId: wsId,
        });
        yield* peal.CreateWorkspace(
          new CreateWorkspace({
            name: "Erased WS",
            ownerId,
            slug: "erased-ws",
            timeZone: TimeZone.make("UTC"),
            workspaceId: wsId,
          }),
          { headers: Headers.fromInput({ authorization: "Bearer erased_owner" }) },
        );
        const sysHeaders = yield* auth.internalSystemHeaders("erased-webhook-test");
        yield* peal
          .InitializeBilling(new InitializeBilling({ billingEnabled: true, workspaceId: wsId }), {
            headers: sysHeaders,
          })
          .pipe(Effect.catchTag("BillingAlreadyInitialized", () => Effect.void));
        yield* peal.ChangePlanTier(
          new ChangePlanTier({
            hasPaymentMethod: true,
            stripeCustomerId: "cus_erased_1",
            stripeSubscriptionId: "sub_erased_1",
            tier: "pro",
            workspaceId: wsId,
          }),
          { headers: sysHeaders },
        );
        yield* store.upsertWorkspaceBilling({
          billingEnabled: true,
          byoXAppConfigured: false,
          stripeCustomerId: "cus_erased_1",
          stripeSubscriptionId: "sub_erased_1",
          tier: "pro",
          workspaceId: wsId,
        });
        yield* env.runtime.control.drain;

        // Close billing account and purge all DB tables for the erased workspace
        yield* peal.CloseBillingAccount(new CloseBillingAccount({ workspaceId: wsId }), {
          headers: Headers.fromInput({ authorization: "Bearer erased_owner" }),
        });
        yield* env.runtime.control.drain;
        yield* eraseWorkspaceCascade({ workspaceId: wsId });

        const billingBeforeLate = yield* store.getWorkspaceBilling(wsId);
        const auditsBeforeLate = yield* store.listAuditEvents(wsId);
        const logsBeforeLate = yield* store.listDeveloperLogs(wsId);
        expect(billingBeforeLate).toBeNull();
        expect(auditsBeforeLate.length).toBe(0);
        expect(logsBeforeLate.length).toBe(0);

        // Late Stripe customer.subscription.deleted webhook arrives after erasure
        const rawBody = JSON.stringify({
          created: 9000,
          data: {
            object: {
              customer: "cus_erased_1",
              id: "sub_erased_1",
              metadata: { workspaceId: wsId },
              status: "canceled",
            },
          },
          id: "evt_late_sub_deleted_after_erasure",
          type: "customer.subscription.deleted",
        });
        const nowSec = Math.floor((yield* Clock.currentTimeMillis) / 1000);
        const sig = yield* signStripeWebhookPayload(rawBody, env.secret, nowSec);
        const res = yield* processStripeWebhook({ rawBody, signatureHeader: sig });
        yield* env.runtime.control.drain;

        expect(res.handled).toBe(false);
        const billingAfterLate = yield* store.getWorkspaceBilling(wsId);
        const auditsAfterLate = yield* store.listAuditEvents(wsId);
        const logsAfterLate = yield* store.listDeveloperLogs(wsId);
        expect(billingAfterLate).toBeNull();
        expect(auditsAfterLate.length).toBe(0);
        expect(logsAfterLate.length).toBe(0);
      }).pipe(Effect.provide(env.layer));
    },
  );

  it.effect(
    "uses distinct Resend idempotency keys across separate disconnects with identical reason while preserving key on redelivery, and sends worker alert when WorkspaceConnections read fails",
    () =>
      Effect.gen(function* () {
        const resendIdempotencyKeys = yield* Ref.make<readonly string[]>([]);
        const fakeHttp = PublicHttpFake((req) =>
          Effect.gen(function* () {
            if (req.url.includes("api.resend.com/emails")) {
              yield* Ref.update(resendIdempotencyKeys, (keys) => [
                ...keys,
                req.headers["idempotency-key"] ?? "",
              ]);

              return { body: '{"id":"re_dedupe_2"}', status: 200 };
            }

            return { body: "{}", status: 200 };
          }),
        );

        const cfg = ServerConfigTest({
          appUrl: "https://app.peal.example",
          resendApiKey: Option.some(Redacted.make("re_test_synthetic_dedupe_2")),
        });
        const runtime = makePealRuntimeInMemory({ manual: true });
        const baseInfra = Layer.mergeAll(
          cfg,
          AuthServiceMemory,
          OperationalStoreMemory,
          PostHogServiceMemory,
          fakeHttp,
        );
        const mailerLayer = MailerLive.pipe(Layer.provide(baseInfra));
        const vaultLayer = TokenVaultLive.pipe(Layer.provide(baseInfra));
        const externals = Layer.mergeAll(
          SessionLive,
          ErasureNotifierLive,
          ReconnectAlertsLive,
          makePaymentProviderMemory().layer,
          makePublishDispatcherMemory().layer,
          makeAdExecutorMemory().layer,
        ).pipe(Layer.provide(Layer.mergeAll(baseInfra, mailerLayer)));
        const runtimeContextLayer = Layer.succeed(RuntimeContext, {
          Type: "Peal.TestRuntimeContext",
          env: {},
          get: <T>() => Effect.succeed<T | undefined>(undefined),
          id: "test-reconnect-events",
          set: (key: string) => Effect.succeed(key),
        });
        const fullLayer = Layer.mergeAll(
          baseInfra,
          mailerLayer,
          vaultLayer,
          externals,
          runtimeContextLayer,
          runtime.layer.pipe(Layer.provide(externals)),
        );

        yield* Effect.gen(function* () {
          const auth = yield* AuthService;
          const store = yield* OperationalStore;
          const vault = yield* TokenVault;
          const mailer = yield* Mailer;
          const alerts = yield* ReconnectAlerts;
          const peal = yield* PealApi.Client;
          const wsId = WorkspaceId.make("ws_reconnect_events");
          const ownerId = UserId.make("usr_reconnect_events");
          const accId = SocialAccountId.make("sa_reconnect_twice");

          yield* auth.registerSession({
            role: "owner",
            secondFactor: true,
            token: "rec_twice_owner",
            userId: ownerId,
            workspaceId: wsId,
          });
          yield* peal.CreateWorkspace(
            new CreateWorkspace({
              name: "Reconnect Events WS",
              ownerId,
              slug: "reconnect-events-ws",
              timeZone: TimeZone.make("UTC"),
              workspaceId: wsId,
            }),
            { headers: Headers.fromInput({ authorization: "Bearer rec_twice_owner" }) },
          );
          yield* store.upsertMembership({
            email: "owner@events.example",
            mfaEnabled: true,
            name: "Owner",
            role: "owner",
            userId: ownerId,
            workspaceId: wsId,
          });

          const ownerHeaders = Headers.fromInput({ authorization: "Bearer rec_twice_owner" });
          const sysHeaders = yield* auth.internalSystemHeaders("reconnect-events-test");

          // 1. Two separate disconnects with the EXACT same reason within 24h must use distinct keys
          yield* peal.ConnectSocialAccount(
            new ConnectSocialAccount({
              displayName: "@twice",
              externalAccountId: "ext_twice_1",
              handle: "@twice",
              loginKind: null,
              platform: "x",
              socialAccountId: accId,
              tokenExpiresAt: null,
              vaultRef: `vault:${wsId}:${accId}`,
              workspaceId: wsId,
            }),
            { headers: ownerHeaders },
          );
          yield* peal.MarkNeedsReconnect(
            new MarkNeedsReconnect({
              reason: "OAuth token expired",
              socialAccountId: accId,
              workspaceId: wsId,
            }),
            { headers: sysHeaders },
          );
          yield* runtime.control.drain;

          // Reconnect and disconnect a second time with the identical reason
          yield* peal.ConnectSocialAccount(
            new ConnectSocialAccount({
              displayName: "@twice",
              externalAccountId: "ext_twice_1",
              handle: "@twice",
              loginKind: null,
              platform: "x",
              socialAccountId: accId,
              tokenExpiresAt: null,
              vaultRef: `vault:${wsId}:${accId}:v2`,
              workspaceId: wsId,
            }),
            { headers: ownerHeaders },
          );
          yield* peal.MarkNeedsReconnect(
            new MarkNeedsReconnect({
              reason: "OAuth token expired",
              socialAccountId: accId,
              workspaceId: wsId,
            }),
            { headers: sysHeaders },
          );
          yield* runtime.control.drain;

          const disconnectKeys = yield* Ref.get(resendIdempotencyKeys);
          expect(disconnectKeys.length).toBe(2);
          expect(disconnectKeys[0]).not.toBe(disconnectKeys[1]);

          // 2. Redelivery of the exact same eventId keeps the exact same Resend idempotency key
          yield* Ref.set(resendIdempotencyKeys, []);
          const sameEventArgs = {
            eventId: "seq-9-1797900000000",
            expiresAt: null,
            platform: "x" as const,
            reason: "OAuth token expired",
            socialAccountId: accId,
            workspaceId: wsId,
          };
          yield* alerts.notifyReconnectRequired(sameEventArgs);
          yield* alerts.notifyReconnectRequired(sameEventArgs);
          const redeliveryKeys = yield* Ref.get(resendIdempotencyKeys);
          expect(redeliveryKeys.length).toBe(2);
          expect(redeliveryKeys[0]).toBe(redeliveryKeys[1]);

          // 3. When WorkspaceConnections.get fails in TokenHealthWorker, worker MUST still send the email
          const nowMs = yield* Clock.currentTimeMillis;
          const expiresIn36hMs = nowMs + 36 * 60 * 60 * 1000;
          const failingReadAccId = SocialAccountId.make("sa_failed_read_3d");
          yield* vault.storeSocialCredential({
            accountRefId: failingReadAccId,
            credentials: {
              accessToken: Redacted.make("x_acc_failed_read"),
              externalAccountId: "ext_failed_read_1",
              handle: "@failedread",
            },
            expiresAtMs: expiresIn36hMs,
            platform: "x",
            refreshToken: null,
            scopes: "tweet.write",
            workspaceId: wsId,
            xAnalyticsOptIn: false,
          });

          const failingConnectionsPeal: typeof peal = {
            ...peal,
            WorkspaceConnections: {
              ...peal.WorkspaceConnections,
              get: () =>
                Effect.fail(new Forbidden({ reason: "Simulated WorkspaceConnections outage" })),
            },
          };

          const sentBefore = (yield* mailer.getSentEmails).length;
          yield* runTokenHealthOnce().pipe(
            Effect.provideService(PealApi.Client, failingConnectionsPeal),
          );
          const sentAfter = (yield* mailer.getSentEmails).length;
          expect(sentAfter).toBe(sentBefore + 1);
        }).pipe(Effect.provide(fullLayer));
      }),
  );
});
