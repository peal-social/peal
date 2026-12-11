import * as Stripe from "@alchemy.run/stripe";
import { assert, describe, it } from "@effect/vitest";
import { AlchemyContext } from "alchemy/AlchemyContext";
import * as Apply from "alchemy/Apply";
import { provideFreshArtifactStore } from "alchemy/Artifacts";
import { AuthProviders } from "alchemy/Auth/AuthProvider";
import { CredentialsStoreLive } from "alchemy/Auth/Credentials";
import { ProfileStoreLive } from "alchemy/Auth/Profile";
import * as Interaction from "alchemy/Interaction";
import * as Plan from "alchemy/Plan";
import type { ProviderCollectionService, ProviderService } from "alchemy/Provider";
import type { ResourceLike } from "alchemy/Resource";
import { make as makeStack } from "alchemy/Stack";
import { Stage } from "alchemy/Stage";
import { InMemoryService, State } from "alchemy/State";
import type { ResourceState } from "alchemy/State/ResourceState";
import { PlatformServices } from "alchemy/Util/PlatformServices";
import * as Effect from "effect/Effect";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as Layer from "effect/Layer";
import * as Redacted from "effect/Redacted";
import {
  accountsMonthly,
  catalogueLookupKeysOf,
  meterCharge,
  rateCard,
  stripeTiersOf,
} from "peal-contract/rate-card";
import {
  catalogue,
  descriptionOf,
  lines,
  lookupKeyPrefix,
  meterErrorEvents,
  taxCode,
  webhookEvents,
} from "../src/Catalogue.ts";
import { environmentSettings } from "../src/Settings.ts";

type Props = Readonly<Record<string, unknown>>;

/** What each recorded Stripe resource answers with besides its props: ids named after its logical id. */
const attributesOf = (type: string, id: string, props: Props): Props => ({
  ...props,
  id: `${id}-id`,
  ...(type === "Stripe.WebhookEndpoint" ? { secret: Redacted.make(`${id}-secret-synthetic`) } : {}),
  ...(type === "Stripe.EventDestination"
    ? { signingSecret: Redacted.make(`${id}-secret-synthetic`) }
    : {}),
});

const recording: ProviderCollectionService = {
  kind: "ProviderCollection",
  // SAFETY: every type is answered with its props and synthetic ids, which
  // is all the catalogue reads of another resource.
  get: <R extends ResourceLike>(type: string) =>
    ({
      list: () => Effect.succeed([]),
      read: () => Effect.undefined,
      reconcile: ({ id, news }: { readonly id: string; readonly news: Props }) =>
        Effect.succeed(attributesOf(type, id, news)),
      delete: () => Effect.void,
    }) as unknown as ProviderService<R>,
  providers: {},
};

interface Recorded {
  readonly type: string;
  readonly id: string;
  readonly props: Props;
}

/** Plans and applies the catalogue as `alchemy deploy` would, against the recording provider and a state in memory. */
const record = (stage: "sandbox" | "production") => {
  const rows: Record<string, Record<string, Record<string, ResourceState>>> = {};
  const providers = Layer.succeed(Stripe.Providers, recording);
  return Effect.gen(function* () {
    const compiled = yield* makeStack({
      name: "Environment",
      providers,
      state: Layer.succeed(State, InMemoryService(rows)),
    })(catalogue(environmentSettings[stage]));
    const output = yield* Plan.make(compiled).pipe(
      Effect.flatMap((plan) => Apply.apply(plan)),
      Effect.provide(compiled.services),
    );
    const recorded: ReadonlyArray<Recorded> = Object.values(rows["Environment"]?.[stage] ?? {}).map(
      (row) => ({
        type: row.resourceType,
        id: row.logicalId,
        props: row.props as Props,
      }),
    );
    return { output, recorded };
  }).pipe(
    provideFreshArtifactStore,
    Effect.provide([
      Layer.succeed(Stage, stage),
      Layer.succeed(State, InMemoryService(rows)),
      Layer.succeed(AuthProviders, {}),
      Layer.succeed(AlchemyContext, {
        dotAlchemy: "/nonexistent/.alchemy",
        dev: false,
        adopt: false,
      }),
      Interaction.layerNonInteractive(),
      PlatformServices,
      FetchHttpClient.layer,
      Layer.provide(ProfileStoreLive, PlatformServices),
      Layer.provide(CredentialsStoreLive, PlatformServices),
    ]),
    Effect.scoped,
  );
};

const find = (recorded: ReadonlyArray<Recorded>, id: string) => {
  const found = recorded.find((resource) => resource.id === id);
  assert.isDefined(found, id);
  return found.props;
};

const keys = catalogueLookupKeysOf(lookupKeyPrefix);

describe("the payment provider's catalogue", () => {
  it.effect(
    "one meter, one product and one price per line, named by the server's lookup keys",
    () =>
      Effect.gen(function* () {
        const { recorded } = yield* record("sandbox");
        for (const { line, name, unitLabel } of lines) {
          const id = `${line.charAt(0).toUpperCase()}${line.slice(1)}`;
          const meter = find(recorded, `Meter${id}`);
          assert.strictEqual(meter["eventName"], keys[line]);
          assert.deepStrictEqual(meter["defaultAggregation"], { formula: "sum" });
          assert.deepStrictEqual(meter["customerMapping"], {
            type: "by_id",
            eventPayloadKey: "stripe_customer_id",
          });
          assert.deepStrictEqual(meter["valueSettings"], { eventPayloadKey: "value" });
          const product = find(recorded, `Product${id}`);
          assert.strictEqual(product["name"], name);
          assert.strictEqual(product["unitLabel"], unitLabel);
          assert.isAtMost(unitLabel.length, 12);
          assert.strictEqual(product["description"], descriptionOf(rateCard, line));
          assert.strictEqual(product["taxCode"], taxCode);
          const price = find(recorded, `Price${id}`);
          assert.strictEqual(price["lookupKey"], keys[line]);
          assert.strictEqual(price["currency"], "usd");
          assert.strictEqual(price["taxBehavior"], "exclusive");
          assert.deepStrictEqual(price["recurring"], {
            interval: "month",
            usageType: "metered",
            meter: `Meter${id}-id`,
          });
        }
        assert.strictEqual(
          recorded.filter((resource) => resource.type === "Stripe.Price").length,
          lines.length,
        );
      }),
  );

  it.effect(
    "the social accounts' price is the rate card's ladder on account-days, so 10 accounts all month cost what the site says",
    () =>
      Effect.gen(function* () {
        const { recorded } = yield* record("sandbox");
        const price = find(recorded, "PriceAccounts");
        assert.strictEqual(price["tiersMode"], "graduated");
        assert.deepStrictEqual(
          price["tiers"],
          stripeTiersOf(rateCard).map(({ unitAmountDecimal, upTo }) => ({
            upTo: upTo ?? "inf",
            unitAmountDecimal,
          })),
        );
        // 300 account-days: 60 free, 240 at a thirtieth of $4.
        const tiers = price["tiers"] as ReadonlyArray<{
          readonly upTo: number | "inf";
          readonly unitAmountDecimal: string;
        }>;
        let left = 300;
        let from = 0;
        let cents = 0;
        for (const tier of tiers) {
          const upTo = tier.upTo === "inf" ? Number.POSITIVE_INFINITY : tier.upTo;
          const units = Math.max(0, Math.min(left, upTo - from));
          cents += units * Number(tier.unitAmountDecimal);
          left -= units;
          from = upTo;
        }
        assert.strictEqual(Math.round(cents), accountsMonthly(10));
      }),
  );

  it.effect("each meter's price is its unit price on the rate card", () =>
    Effect.gen(function* () {
      const { recorded } = yield* record("production");
      // $1 per 10,000 messages: 0.01 cent each; 150 messages bill what the site's calculator says.
      const messages = find(recorded, "PriceOutboundMessages");
      assert.strictEqual(messages["unitAmountDecimal"], "0.01");
      assert.strictEqual(
        Math.round(150 * Number(messages["unitAmountDecimal"])),
        meterCharge("outboundMessages", 150),
      );
      assert.strictEqual(find(recorded, "PriceXApi")["unitAmountDecimal"], "0.1");
      assert.strictEqual(find(recorded, "PriceManagedAds")["unitAmountDecimal"], "1");
      assert.strictEqual(find(recorded, "PriceAssistantRequests")["unitAmountDecimal"], "1");
      assert.strictEqual(find(recorded, "PriceAssistantImages")["unitAmountDecimal"], "8");
      assert.strictEqual(find(recorded, "PriceAutomationRuns")["unitAmountDecimal"], "0.2");
      assert.strictEqual(
        Math.round(5_000 * Number(find(recorded, "PriceAutomationRuns")["unitAmountDecimal"])),
        meterCharge("automationRuns", 5_000),
      );
    }),
  );

  it.effect("the webhook, the meters' errors and the portal point at each environment's app", () =>
    Effect.gen(function* () {
      const sandbox = yield* record("sandbox");
      const production = yield* record("production");
      const webhook = find(production.recorded, "Webhook");
      assert.match(String(webhook["url"]), /^https:\/\/[^/]+\/api\/stripe\/events$/u);
      assert.deepStrictEqual(webhook["enabledEvents"], [...webhookEvents]);
      const thin = find(production.recorded, "MeterErrors");
      assert.strictEqual(thin["eventPayload"], "thin");
      assert.deepStrictEqual(thin["enabledEvents"], [...meterErrorEvents]);
      assert.notStrictEqual(find(sandbox.recorded, "Webhook")["url"], webhook["url"]);
      const portal = find(production.recorded, "Portal");
      assert.deepStrictEqual((portal["features"] as Props)["subscriptionCancel"], {
        enabled: false,
      });
      assert.deepStrictEqual(find(production.recorded, "Tax"), {
        defaults: { taxBehavior: "exclusive", taxCode },
        headOffice: { address: { country: "FR" } },
      });
      assert.strictEqual(production.output.portalConfiguration, "Portal-id");
      assert.strictEqual(
        Redacted.value(production.output.webhookSecret!),
        "Webhook-secret-synthetic",
      );
      assert.strictEqual(
        Redacted.value(production.output.meterWebhookSecret!),
        "MeterErrors-secret-synthetic",
      );
    }),
  );
});
