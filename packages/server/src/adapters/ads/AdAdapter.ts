import type { AdChangeKind, AdNetwork, AttributionWindow } from "@peal/shared/Ads";
import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";
import type * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";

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
  readonly resolve: (adAccountId: string) => Effect.Effect<AdCredentials, AdAdapterError>;
}

/**
 * Vault lookup resolving encrypted OAuth credentials for a connected ad account at execution time.
 */
export class AdCredentialStore extends Context.Service<AdCredentialStore, AdCredentialStoreShape>()(
  "Peal/AdCredentialStore",
) {}
