import * as StripeRetry from "@distilled.cloud/stripe/Retry";
import { describe, expect, it } from "@effect/vitest";
import { CreateWorkspace, PealApi } from "@peal/domain";
import { UserId, WorkspaceId } from "@peal/shared/Ids";
import { TimeZone } from "@peal/shared/TimeZone";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Headers from "effect/http/Headers";
import * as HttpRouter from "effect/http/HttpRouter";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import { AuthService, AuthServiceMemory, SessionLive } from "../src/auth/AuthService.ts";
import { makePaymentProviderMemory } from "../src/billing/StripePaymentProvider.ts";
import { processStripeWebhook, signStripeWebhookPayload } from "../src/billing/StripeWebhook.ts";
import type { ServerConfig } from "../src/config/ServerConfig.ts";
import { ServerConfigTest } from "../src/config/ServerConfig.ts";
import { OperationalStore, OperationalStoreMemory } from "../src/db/OperationalStore.ts";
import { BillingRoutes } from "../src/http/BillingRoutes.ts";
import { MailerMemory, ReconnectAlertsLive } from "../src/mail/Mailer.ts";
import type { PublicHttp } from "../src/outbound/PublicHttp.ts";
import { PublicHttpFake } from "../src/outbound/PublicHttp.ts";
import {
  makeAdExecutorMemory,
  makePealRuntimeInMemory,
  makePublishDispatcherMemory,
} from "../src/runtime/PealRuntime.ts";
import { ErasureNotifierLive, PostHogServiceMemory } from "../src/telemetry/PostHogService.ts";

const SECRET = "whsec_withdrawal_consumers";
const WORKSPACE = WorkspaceId.make("ws_withdrawal_consumers");
const OWNER = UserId.make("usr_withdrawal_owner");
const OWNER_HEADERS = { authorization: "Bearer withdrawal_owner" };

interface CustomerDetails {
  readonly tax_ids: readonly { readonly type: string; readonly value: string }[];
}

interface StripeObject {
  readonly customer_details?: CustomerDetails | undefined;
  readonly id?: string;
  readonly payment_status?: string;
  readonly status: string;
  readonly subscription?: string;
}

const makeHarness = () => {
  const ended: string[] = [];
  const runtime = makePealRuntimeInMemory({ manual: true });
  const infra = Layer.mergeAll(
    ServerConfigTest({
      apiUrl: "https://api.peal.example",
      appUrl: "https://app.peal.example",
      billingEnabled: true,
      stripeApiKey: Option.some(Redacted.make("sk_test_synthetic_withdrawal")),
      stripeWebhookSecret: Option.some(Redacted.make(SECRET)),
    }),
    AuthServiceMemory,
    OperationalStoreMemory,
    MailerMemory,
    PostHogServiceMemory,
    PublicHttpFake((req) =>
      Effect.gen(function* () {
        const now = Math.floor((yield* Clock.currentTimeMillis) / 1000);
        const id = req.url.split("/v1/subscriptions/")[1]?.split("?")[0] ?? "";
        if (req.method === "DELETE") {
          ended.push(id);
        }

        return {
          body: JSON.stringify(
            id === ""
              ? { data: [], has_more: false, object: "list" }
              : { created: now, id, object: "subscription", status: "active" },
          ),
          status: 200,
        };
      }),
    ),
  );
  const externals = Layer.mergeAll(
    SessionLive,
    ErasureNotifierLive,
    ReconnectAlertsLive,
    makePaymentProviderMemory().layer,
    makePublishDispatcherMemory().layer,
    makeAdExecutorMemory().layer,
  ).pipe(Layer.provide(infra));

  return {
    ended,
    layer: Layer.mergeAll(infra, externals, runtime.layer.pipe(Layer.provide(externals))),
    runtime,
  };
};

describe("Right of withdrawal", () => {
  it.effect("belongs to consumers: a plan bought with a tax ID can't use it", () => {
    const { ended, layer, runtime } = makeHarness();
    let created = 1000;

    return Effect.gen(function* () {
      const auth = yield* AuthService;
      const peal = yield* PealApi.Client;
      const store = yield* OperationalStore;
      const owner = { secondFactor: true, token: "withdrawal_owner", userId: OWNER };
      yield* auth.registerSession(owner);
      yield* peal.CreateWorkspace(
        new CreateWorkspace({
          name: "Northstar Coffee",
          ownerId: OWNER,
          slug: "northstar",
          timeZone: TimeZone.make("UTC"),
          workspaceId: WORKSPACE,
        }),
        { headers: Headers.fromInput(OWNER_HEADERS) },
      );
      yield* auth.registerSession({ ...owner, role: "owner", workspaceId: WORKSPACE });
      yield* runtime.control.drain;

      const receive = (type: string, object: StripeObject) =>
        Effect.gen(function* () {
          created += 10;
          const rawBody = JSON.stringify({
            created,
            data: {
              object: {
                customer: "cus_withdrawal",
                metadata: { planTier: "pro", workspaceId: WORKSPACE },
                ...object,
              },
            },
            id: `evt_${String(created)}`,
            type,
          });
          const now = Math.floor((yield* Clock.currentTimeMillis) / 1000);
          const signatureHeader = yield* signStripeWebhookPayload(rawBody, SECRET, now);
          const outcome = yield* processStripeWebhook({ rawBody, signatureHeader });
          expect(outcome.handled).toBe(true);
          yield* runtime.control.drain;
        });
      const buy = (subscription: string, details?: CustomerDetails) =>
        receive("checkout.session.completed", {
          customer_details: details,
          payment_status: "paid",
          status: "complete",
          subscription,
        });

      const services = yield* Effect.context<
        AuthService | OperationalStore | PublicHttp | ServerConfig
      >();
      const { dispose, handler } = HttpRouter.toWebHandler(
        BillingRoutes.pipe(Layer.provide(Layer.succeedContext(services))),
      );
      const withdraw = Effect.promise(async () => {
        const response = await handler(
          new Request(`https://api.peal.example/api/billing/${WORKSPACE}/withdraw`, {
            body: JSON.stringify({ consumerEmail: "owner@example.com", consumerName: "Sam Lee" }),
            headers: { ...OWNER_HEADERS, "content-type": "application/json" },
            method: "POST",
          }),
        );

        return { body: await response.text(), status: response.status };
      });

      // A business keeps its plan, and is told what to do if it was a consumer after all.
      yield* buy("sub_business", { tax_ids: [{ type: "eu_vat", value: "FR00123456789" }] });
      const refused = yield* withdraw;
      expect(refused.status).toBe(422);
      expect(refused.body).toContain("legal@peal.social");
      expect(ended).toStrictEqual([]);

      // Another event about the same plan doesn't say who bought it, so the answer stays.
      yield* receive("customer.subscription.updated", { id: "sub_business", status: "active" });
      expect((yield* store.getWorkspaceBilling(WORKSPACE))?.boughtAsBusiness).toBe(true);

      // It never carries over to the next plan, even if that checkout says nothing about tax IDs.
      yield* receive("customer.subscription.deleted", { id: "sub_business", status: "canceled" });
      expect((yield* store.getWorkspaceBilling(WORKSPACE))?.boughtAsBusiness).toBe(false);
      for (const [subscription, details] of [
        ["sub_consumer", { tax_ids: [] }],
        ["sub_unknown", undefined],
      ] as const) {
        yield* buy(subscription, details);
        const accepted = yield* withdraw;
        expect(accepted.status).toBe(200);
        expect(ended).toContain(subscription);
      }
      yield* Effect.promise(() => dispose());
    }).pipe(Effect.provide(layer), StripeRetry.none);
  });
});
