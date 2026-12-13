import * as Stripe from "@distilled.cloud/stripe";
import * as Config from "effect/Config";
import * as Effect from "effect/Effect";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import type * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import { catalogueLookupKeysOf } from "peal-contract/rate-card";

/**
 * What the server reads to reach the payment provider:
 *
 * - `STRIPE_SECRET_KEY`: the key; without one the server does not bill
 *   (`PricingLive`), and the payment provider is never called;
 * - `STRIPE_API_URL`: where its API answers, `https://api.stripe.com`
 *   unless set (the payment mock on a local stage and in the tests);
 * - `STRIPE_LOOKUP_KEY_PREFIX`: the prefix of the catalogue's lookup keys
 *   and meter event names, `peal` unless set; the Environment stack's
 *   catalogue makes them with the same prefix (`catalogueLookupKeysOf`);
 * - `STRIPE_WEBHOOK_SECRET`: the signing secret of the webhook endpoint
 *   the Environment stack declares; without it, deliveries are refused;
 * - `STRIPE_METER_WEBHOOK_SECRET`: the signing secret of the event
 *   destination of the meters' errors (thin events); without it, those
 *   deliveries are refused;
 * - `STRIPE_PORTAL_CONFIGURATION`: the portal's configuration the
 *   Environment stack declares; unset, the account's default.
 */
export interface StripeSettings {
  readonly apiKey: Redacted.Redacted<string>;
  readonly apiUrl: string;
  readonly prefix: string;
  readonly lookupKeys: ReturnType<typeof catalogueLookupKeysOf>;
  readonly webhookSecret: Option.Option<Redacted.Redacted<string>>;
  readonly meterWebhookSecret: Option.Option<Redacted.Redacted<string>>;
  readonly portalConfiguration: Option.Option<string>;
}

/** Lower-case letters, digits and `_`, 81 at most, so every lookup key stays within the provider's 200 characters. */
const Prefix = Schema.String.check(Schema.isPattern(/^[a-z0-9_]{1,81}$/u));

const prefix = Config.schema(Prefix, "STRIPE_LOOKUP_KEY_PREFIX").pipe(Config.withDefault("peal"));

/** The settings, when a key is set; none on a server that does not bill. */
export const stripeSettings: Effect.Effect<
  Option.Option<StripeSettings>,
  Config.ConfigError
> = Effect.gen(function* () {
  const apiKey = yield* Config.option(Config.Redacted("STRIPE_SECRET_KEY"));

  if (Option.isNone(apiKey)) return Option.none();
  const apiUrl = yield* Config.String("STRIPE_API_URL").pipe(
    Config.withDefault(Stripe.DEFAULT_API_BASE_URL),
  );
  const lookupKeyPrefix = yield* prefix;

  return Option.some({
    apiKey: apiKey.value,
    apiUrl,
    prefix: lookupKeyPrefix,
    lookupKeys: catalogueLookupKeysOf(lookupKeyPrefix),
    webhookSecret: yield* Config.option(Config.Redacted("STRIPE_WEBHOOK_SECRET")),
    meterWebhookSecret: yield* Config.option(Config.Redacted("STRIPE_METER_WEBHOOK_SECRET")),
    portalConfiguration: yield* Config.option(Config.String("STRIPE_PORTAL_CONFIGURATION")),
  });
});

/** The SDK's credentials and its HTTP client, for these settings. */
export const stripeClient = (settings: StripeSettings) =>
  Layer.merge(
    Stripe.credentials({ apiKey: settings.apiKey, apiBaseUrl: settings.apiUrl }),
    FetchHttpClient.layer,
  );
