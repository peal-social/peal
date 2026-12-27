import * as Effect from "effect/Effect";
import * as Redacted from "effect/Redacted";
import * as Result from "effect/Result";
import { fetchTikTokAdvertiser } from "../../adapters/ads/TikTokAdsAdapter.ts";
import type { TokenVaultShape } from "../../auth/TokenVault.ts";
import type { PublicHttpShape } from "../../outbound/PublicHttp.ts";
import type { ResolvedAdAccountProfile } from "./profiles.ts";
import { OAuthProfileLookupError } from "./profiles.ts";

const MAX_NEW_ADVERTISER_ATTEMPTS = 4;

/**
 * TikTok's consent screen grants every ad account the person can access and offers no choice.
 * Try accounts this workspace has not connected first, in TikTok's order, then one it has.
 */
const orderTikTokAdvertisers = (
  advertiserIds: readonly string[],
  connectedIds: ReadonlySet<string>,
): readonly string[] => {
  const unique = [
    ...new Set(
      advertiserIds.flatMap((rawId) => {
        const id = rawId.trim();

        return id.length > 0 ? [id] : [];
      }),
    ),
  ];

  return [
    ...unique.filter((id) => !connectedIds.has(id)).slice(0, MAX_NEW_ADVERTISER_ATTEMPTS),
    ...unique.filter((id) => connectedIds.has(id)).slice(0, 1),
  ];
};

export const resolveTikTokAdAccountProfile = (input: {
  readonly accessToken: string;
  readonly advertiserIds: readonly string[];
  readonly connectedIds: ReadonlySet<string>;
  readonly publicHttp: PublicHttpShape;
}): Effect.Effect<ResolvedAdAccountProfile, OAuthProfileLookupError> =>
  Effect.gen(function* () {
    const accessToken = Redacted.make(input.accessToken);
    for (const advertiserId of orderTikTokAdvertisers(input.advertiserIds, input.connectedIds)) {
      const found = yield* fetchTikTokAdvertiser(
        input.publicHttp.client,
        accessToken,
        advertiserId,
      ).pipe(Effect.result);
      if (Result.isFailure(found)) {
        // A closed or unshared account answers 40300/40001: try the next one.
        if (found.failure.kind === "permission_denied") {
          continue;
        }

        return yield* new OAuthProfileLookupError({
          code: "profile_lookup_failed",
          provider: "tiktok",
          reason: found.failure.reason,
        });
      }
      if (found.success === null) {
        continue;
      }

      const { currency, name } = found.success;

      return {
        ...(currency !== undefined ? { currency } : {}),
        displayName: name ?? `TikTok Ads ${advertiserId}`,
        externalAccountId: advertiserId,
      };
    }

    return yield* new OAuthProfileLookupError({
      code: "no_accessible_ad_account",
      provider: "tiktok",
      reason: "No accessible TikTok ad account was returned for this authorization",
    });
  });

/**
 * TikTok's FAQ says a new authorization can invalidate the previous token. Any other account in
 * this workspace whose old token just stopped working gets the new one, so that the next metrics
 * sync does not mistake it for withdrawn access. A token that still works is left alone.
 */
export const repairTikTokSiblingTokens = (input: {
  readonly accessToken: string;
  readonly advertiserIds: readonly string[];
  readonly connectedAccountRefId: string;
  readonly publicHttp: PublicHttpShape;
  readonly vault: TokenVaultShape;
  readonly workspaceId: string;
}): Effect.Effect<number> =>
  Effect.gen(function* () {
    const granted = new Set(input.advertiserIds);
    const siblings = (yield* input.vault.listWorkspaceAdCredentials(input.workspaceId)).filter(
      (stored) =>
        stored.network === "tiktok" &&
        stored.accountRefId !== input.connectedAccountRefId &&
        granted.has(stored.credentials.externalAccountId) &&
        Redacted.value(stored.credentials.accessToken) !== input.accessToken,
    );
    let repaired = 0;
    for (const sibling of siblings) {
      const probe = yield* fetchTikTokAdvertiser(
        input.publicHttp.client,
        sibling.credentials.accessToken,
        sibling.credentials.externalAccountId,
      ).pipe(Effect.result);
      if (Result.isSuccess(probe) || probe.failure.kind !== "auth_expired") {
        continue;
      }

      const replaced = yield* input.vault.replaceAdCredential({
        ...sibling,
        credentials: { ...sibling.credentials, accessToken: Redacted.make(input.accessToken) },
      });
      repaired += Number(replaced);
    }

    return repaired;
  }).pipe(
    Effect.catch((error) =>
      Effect.logWarning(
        "Could not refresh other TikTok ad accounts after a new authorization",
      ).pipe(
        Effect.annotateLogs({ reason: error.reason, workspaceId: input.workspaceId }),
        Effect.as(0),
      ),
    ),
  );
