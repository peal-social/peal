import * as MetaCredentials from "@distilled.cloud/meta-business/Credentials";
import { getCampaign } from "@distilled.cloud/meta-business/meta-business";
import * as MetaRetry from "@distilled.cloud/meta-business/Retry";
import * as Effect from "effect/Effect";
import * as HttpClient from "effect/http/HttpClient";
import type { AdCredentials, DistilledAdErrorInput } from "./AdAdapter.ts";
import { AdAdapterError, classifyAdWriteError, runAdDistilled } from "./AdAdapter.ts";

/** One connected Meta ad account, with what its Graph API calls need. */
export interface MetaAdsConnection {
  /** Peal stores the bare account number. The Graph API only knows it as `act_<number>`. */
  readonly accountNodeId: string;
  readonly credentials: ReturnType<typeof MetaCredentials.fromAccessToken>;
  readonly externalAccountId: string;
  readonly httpClient: HttpClient.HttpClient;
}

type MetaContext = MetaCredentials.Credentials | HttpClient.HttpClient;

export const normalizeMetaAccountId = (raw: string): string => raw.trim().replace(/^act_/u, "");

export const connectMetaAds = (
  httpClient: HttpClient.HttpClient,
  { accessToken, externalAccountId }: AdCredentials,
): MetaAdsConnection => ({
  accountNodeId: `act_${normalizeMetaAccountId(externalAccountId)}`,
  credentials: MetaCredentials.fromAccessToken({ accessToken }),
  externalAccountId,
  httpClient,
});

export const readMeta = <A, E extends DistilledAdErrorInput>(
  { credentials, httpClient }: MetaAdsConnection,
  read: Effect.Effect<A, E, MetaContext>,
): Effect.Effect<A, AdAdapterError> => runAdDistilled("meta", credentials, httpClient, read);

/** Sends a write once. A repeated one could create a campaign twice. */
export const writeMeta = <A, E extends DistilledAdErrorInput>(
  { credentials, httpClient }: MetaAdsConnection,
  write: Effect.Effect<A, E, MetaContext>,
): Effect.Effect<A, AdAdapterError> =>
  write.pipe(
    MetaRetry.none,
    Effect.provide(credentials),
    Effect.provideService(HttpClient.HttpClient, httpClient),
    Effect.mapError((error) => classifyAdWriteError("meta", error)),
  );

/** Reads a campaign, and refuses one of another ad account the same person can reach. */
export const readOwnMetaCampaign = Effect.fnUntraced(function* (
  connection: MetaAdsConnection,
  campaignId: string,
) {
  const campaign = yield* readMeta(
    connection,
    getCampaign({
      campaign_id: campaignId,
      fields: ["id", "account_id", "name", "status", "daily_budget", "lifetime_budget"],
    }),
  );
  const { externalAccountId } = connection;

  if (
    campaign.account_id === undefined ||
    normalizeMetaAccountId(campaign.account_id) !== normalizeMetaAccountId(externalAccountId)
  ) {
    return yield* new AdAdapterError({
      kind: "permission_denied",
      network: "meta",
      reason: `Cross-account mutation blocked: campaign "${campaignId}" belongs to account "${campaign.account_id ?? "unknown"}", not "${externalAccountId}"`,
    });
  }

  return campaign;
});

export type MetaCampaign = Effect.Success<ReturnType<typeof readOwnMetaCampaign>>;
