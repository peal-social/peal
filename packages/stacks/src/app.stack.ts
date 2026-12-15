import * as Docker from "@alchemy.run/docker";
import * as Stripe from "@alchemy.run/stripe";
import { planRateCard } from "@peal/shared/Pricing";
import * as Alchemy from "alchemy";
import { Stage } from "alchemy/Stage";
import * as Config from "effect/Config";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Redacted from "effect/Redacted";

/**
 * Lean 2-container Peal V2 Cloud application stack (`peal` + `postgres:18`)
 * plus flat USD Stripe catalog (`$29 Pro / $49 Agency / $99 Scale`) derived from `@peal/shared/Pricing`.
 */
export const AppStack = Alchemy.Stack(
  "PealApp",
  {
    providers: Layer.mergeAll(Docker.providers(), Stripe.providers()),
    state: Alchemy.localState(),
  },
  Effect.gen(function* () {
    const stage = yield* Stage;
    const isProd = stage === "prod";
    const apiUrl = isProd ? "https://api.peal.social" : `https://${stage}-api.peal.social`;
    const appUrl = isProd ? "https://app.peal.social" : `https://${stage}-app.peal.social`;

    const postgresPassword = yield* Config.Redacted("PEAL_POSTGRES_PASSWORD").pipe(
      Config.withDefault(Redacted.make("peal")),
    );
    const authSecret = yield* Config.Redacted("BETTER_AUTH_SECRET").pipe(
      Config.withDefault(Redacted.make("dev-only-better-auth-secret-replace-in-production")),
    );
    const encryptionKey = yield* Config.Redacted("PEAL_ENCRYPTION_KEY").pipe(
      Config.withDefault(Redacted.make("dev-only-encryption-key-replace-in-production")),
    );
    const serverImage = yield* Config.String("PEAL_SERVER_IMAGE").pipe(
      Config.withDefault("ghcr.io/peal-social/peal:latest"),
    );

    // 1. Lean 2-container Docker runtime (postgres:18 + unified Peal server)
    const network = yield* Docker.Network("PealNetwork", {
      driver: "bridge",
      name: `peal-${stage}-net`,
    });

    const pgVolume = yield* Docker.Volume("PealPostgresData", {
      name: `peal-${stage}-postgres-data`,
    });

    const postgres = yield* Docker.Container("PealPostgres", {
      environment: {
        POSTGRES_DB: "peal",
        POSTGRES_PASSWORD: postgresPassword,
        POSTGRES_USER: "peal",
      },
      image: "postgres:18",
      name: `peal-${stage}-postgres`,
      networks: [{ aliases: ["postgres"], name: network.name }],
      restart: "unless-stopped",
      volumes: [
        {
          containerPath: "/var/lib/postgresql/data",
          hostPath: pgVolume.name,
        },
      ],
    });

    const server = yield* Docker.Container("PealServer", {
      environment: {
        BETTER_AUTH_SECRET: authSecret,
        DATABASE_URL: Redacted.make(
          `postgres://peal:${Redacted.value(postgresPassword)}@postgres:5432/peal`,
        ),
        PEAL_API_URL: apiUrl,
        PEAL_APP_URL: appUrl,
        PEAL_BILLING_ENABLED: "true",
        PEAL_ENCRYPTION_KEY: encryptionKey,
        PORT: "3001",
      },
      image: serverImage,
      name: `peal-${stage}-server`,
      networks: [{ aliases: ["peal"], name: network.name }],
      ports: [{ external: 3001, internal: 3001, protocol: "tcp" }],
      restart: "unless-stopped",
    });

    // 2. Flat USD Stripe catalog ($29 Pro, $49 Agency, $99 Scale — zero per-connection/seat add-ons)
    const product = yield* Stripe.Product("PealCloudProduct", {
      description:
        "Peal V2 flat USD cloud workspace: 8 social networks, Remote MCP, and Meta/Google Ads Change Sheets.",
      name: isProd ? "Peal Cloud" : `Peal Cloud (${stage})`,
      statementDescriptor: "PEAL SOCIAL",
    });

    const proPrice = yield* Stripe.Price("PealProPrice", {
      currency: "usd",
      lookupKey: `peal_${stage}_pro_monthly`,
      nickname: "Pro ($29/mo · 10 accounts)",
      product,
      recurring: { interval: "month" },
      unitAmount: planRateCard.pro.monthlyPriceUsdCents,
    });

    const agencyPrice = yield* Stripe.Price("PealAgencyPrice", {
      currency: "usd",
      lookupKey: `peal_${stage}_agency_monthly`,
      nickname: "Agency ($49/mo · 30 accounts + client links)",
      product,
      recurring: { interval: "month" },
      unitAmount: planRateCard.agency.monthlyPriceUsdCents,
    });

    const scalePrice = yield* Stripe.Price("PealScalePrice", {
      currency: "usd",
      lookupKey: `peal_${stage}_scale_monthly`,
      nickname: "Scale ($99/mo · 100 accounts)",
      product,
      recurring: { interval: "month" },
      unitAmount: planRateCard.scale.monthlyPriceUsdCents,
    });

    const webhook = yield* Stripe.WebhookEndpoint("PealStripeWebhook", {
      description: `Peal ${stage} billing lifecycle webhook`,
      enabledEvents: [
        "checkout.session.completed",
        "customer.subscription.updated",
        "customer.subscription.deleted",
        "payment_method.detached",
      ],
      url: `${apiUrl}/webhooks/stripe`,
    });

    return {
      agencyPriceId: agencyPrice.id,
      apiUrl,
      appUrl,
      postgresContainerId: postgres.id,
      proPriceId: proPrice.id,
      scalePriceId: scalePrice.id,
      serverContainerId: server.id,
      stage,
      stripeWebhookId: webhook.id,
    };
  }),
);
