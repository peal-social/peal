import type { AdChangeKind, AdNetwork, AttributionWindow } from "@peal/shared/Ads";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as HttpClient from "effect/http/HttpClient";
import type * as Layer from "effect/Layer";
import type * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";

const DOLLAR_BUDGET_RE = /^\$\s*(\d+(?:\.\d{1,2})?)(?:\s*(?:\/\s*day|per\s+day|usd))?$/iu;
const INTEGER_CENTS_RE = /^\d+$/u;

/**
 * Parses a daily ad budget in USD cents from either an explicit `proposedDailyBudgetCents`
 * integer or an unambiguous string (`"$50"`, `"$50.25/day"`, or raw integer cents `"5000"`).
 * Fails closed on ambiguous or malformed strings (such as `"$50 -> $60"`) to prevent accidental overspend.
 */
export const parseProposedDailyBudgetCents = (
  network: AdNetwork,
  proposedDailyBudgetCents: number | undefined,
  proposedValue: string,
): Effect.Effect<number, AdAdapterError> => {
  if (proposedDailyBudgetCents !== undefined) {
    if (!Number.isFinite(proposedDailyBudgetCents) || proposedDailyBudgetCents < 0) {
      return Effect.fail(
        new AdAdapterError({
          network,
          reason: `Invalid proposedDailyBudgetCents: ${String(proposedDailyBudgetCents)}`,
        }),
      );
    }

    return Effect.succeed(Math.round(proposedDailyBudgetCents));
  }

  const trimmed = proposedValue.trim();
  const dollarMatch = DOLLAR_BUDGET_RE.exec(trimmed);
  if (dollarMatch !== null && dollarMatch[1] !== undefined) {
    const parsed = Number(dollarMatch[1]);
    if (Number.isFinite(parsed) && parsed >= 0) {
      return Effect.succeed(Math.round(parsed * 100));
    }
  }

  if (INTEGER_CENTS_RE.test(trimmed)) {
    const parsedCents = Number.parseInt(trimmed, 10);
    if (Number.isSafeInteger(parsedCents) && parsedCents >= 0) {
      return Effect.succeed(parsedCents);
    }
  }

  return Effect.fail(
    new AdAdapterError({
      network,
      reason: `Ambiguous or invalid daily budget value "${proposedValue}"; provide proposedDailyBudgetCents or "$<amount>[/day]"`,
    }),
  );
};

export class AdAdapterError extends Schema.TaggedError<
  AdAdapterError,
  { readonly brand: unique symbol }
>()("AdAdapterError", {
  network: Schema.String,
  reason: Schema.String,
}) {}

export interface AdCredentials {
  readonly accessToken: Redacted.Redacted<string>;
  readonly externalAccountId: string;
  /** Optional Google Ads manager account ID (`loginCustomerId`). */
  readonly loginCustomerId?: string;
}

export interface AdCampaignMetricRow {
  readonly attributionWindow: AttributionWindow;
  readonly campaignName: string;
  readonly clicks: number;
  readonly conversionAction: string;
  readonly conversionValueUsdCents: number;
  readonly conversions: number;
  readonly externalCampaignId: string;
  readonly impressions: number;
  readonly network: AdNetwork;
  readonly spendUsdCents: number;
}

export interface ApplyAdChangeInput {
  readonly credentials: AdCredentials;
  readonly field: string;
  readonly kind: AdChangeKind;
  readonly proposedDailyBudgetCents?: number;
  readonly proposedValue: string;
  readonly targetRef: string;
}

export interface ApplyAdChangeResult {
  readonly liveVerifiedValue: string;
  readonly previousValueSnapshot: string;
}

export interface RollbackAdChangeInput {
  readonly credentials: AdCredentials;
  readonly field: string;
  readonly previousValueSnapshot: string;
  readonly targetRef: string;
}

export interface AdNetworkAdapter {
  readonly applyAndVerify: (
    input: ApplyAdChangeInput,
  ) => Effect.Effect<ApplyAdChangeResult, AdAdapterError>;
  readonly fetchCampaignSnapshots: (input: {
    readonly attributionWindow: AttributionWindow;
    readonly conversionAction: string;
    readonly credentials: AdCredentials;
  }) => Effect.Effect<readonly AdCampaignMetricRow[], AdAdapterError>;
  readonly network: AdNetwork;
  readonly rollbackChange: (
    input: RollbackAdChangeInput,
  ) => Effect.Effect<{ readonly reverted: boolean }, AdAdapterError>;
}

export interface AdAdapterRegistryShape {
  readonly get: (network: AdNetwork) => AdNetworkAdapter;
}

/**
 * Registry providing Effect-native `@distilled.cloud/*` Meta Ads & Google Ads v26 adapters.
 */
export class AdAdapterRegistry extends Context.Service<AdAdapterRegistry, AdAdapterRegistryShape>()(
  "Peal/AdAdapterRegistry",
) {}

export interface AdCredentialStoreShape {
  readonly resolve: (
    adAccountId: string,
    expected?: { readonly network?: AdNetwork; readonly workspaceId?: string },
  ) => Effect.Effect<AdCredentials, AdAdapterError>;
}

/**
 * Vault lookup resolving encrypted OAuth credentials for a connected ad account at execution time.
 */
export class AdCredentialStore extends Context.Service<AdCredentialStore, AdCredentialStoreShape>()(
  "Peal/AdCredentialStore",
) {}

/**
 * Provides credentials + `HttpClient` to a `@distilled.cloud/*` ad SDK call and maps errors to `AdAdapterError`.
 */
export const makeAdRunner =
  <Creds, CredErr = never>(
    network: AdNetwork,
    httpClient: HttpClient.HttpClient,
    credLayer: Layer.Layer<Creds, CredErr>,
  ) =>
  <A, E>(
    effect: Effect.Effect<A, E, Creds | HttpClient.HttpClient>,
  ): Effect.Effect<A, AdAdapterError> =>
    effect.pipe(
      Effect.provide(credLayer),
      Effect.provideService(HttpClient.HttpClient, httpClient),
      Effect.mapError((err) =>
        Schema.is(AdAdapterError)(err) ? err : new AdAdapterError({ network, reason: String(err) }),
      ),
    );
