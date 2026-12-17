import {
  MarkNeedsReconnect,
  MarkTokenExpiringSoon,
  PealApi,
  RefreshSocialAccountToken,
} from "@peal/domain";
import { AdNetwork } from "@peal/shared/Ads";
import { SocialAccountId, WorkspaceId } from "@peal/shared/Ids";
import { SocialPlatform } from "@peal/shared/Platforms";
import * as Clock from "effect/Clock";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Match from "effect/Match";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import { AuthService } from "../auth/AuthService.ts";
import { TokenVault } from "../auth/TokenVault.ts";
import type { ServerConfig } from "../config/ServerConfig.ts";
import type { EncryptedOAuthTokenRecord } from "../db/OperationalStore.ts";
import { OperationalStore } from "../db/OperationalStore.ts";
import type { Mailer } from "../mail/Mailer.ts";
import type { OAuthTokenRefreshError, RefreshedOAuthToken } from "../oauth/TokenRefresh.ts";
import {
  canAutoRefreshAdToken,
  canAutoRefreshSocialToken,
  refreshAdOAuthToken,
  refreshSocialOAuthToken,
} from "../oauth/TokenRefresh.ts";
import type { PublicHttp } from "../outbound/PublicHttp.ts";
import { notifyWorkspaceOwners } from "./WorkerHelpers.ts";

const SEVEN_DAYS_MS = 7 * 24 * 60 * 60 * 1000;
const THREE_DAYS_MS = 3 * 24 * 60 * 60 * 1000;
const SIX_HOURS_MS = 6 * 60 * 60 * 1000;
const FORTY_FIVE_MINUTES_MS = 45 * 60 * 1000;
const THIRTY_MINUTES_MS = 30 * 60 * 1000;
const ALERT_COOLDOWN_MS = 72 * 60 * 60 * 1000;

const isSocialPlatform = Schema.is(SocialPlatform);
const isAdNetwork = Schema.is(AdNetwork);

const socialRefreshLeadMs = (platform: SocialPlatform): number =>
  Match.value(platform).pipe(
    Match.when("youtube", () => THIRTY_MINUTES_MS),
    Match.when("x", () => FORTY_FIVE_MINUTES_MS),
    Match.when("bluesky", () => FORTY_FIVE_MINUTES_MS),
    Match.when("tiktok", () => SIX_HOURS_MS),
    Match.when("linkedin", () => SEVEN_DAYS_MS),
    Match.when("facebook", () => SEVEN_DAYS_MS),
    Match.when("instagram", () => SEVEN_DAYS_MS),
    Match.when("threads", () => SEVEN_DAYS_MS),
    Match.exhaustive,
  );

const adRefreshLeadMs = (network: AdNetwork): number =>
  network === "google" ? THIRTY_MINUTES_MS : SEVEN_DAYS_MS;

export interface TokenHealthRunSummary {
  readonly adAccountsAlerted: number;
  readonly expiredCount: number;
  readonly expiringSoonCount: number;
  readonly refreshedCount: number;
  readonly refreshFailedCount: number;
  readonly scannedCount: number;
}

type RefreshAttemptOutcome =
  | { readonly kind: "disconnected_purged" }
  | { readonly kind: "failed" }
  | { readonly kind: "healthy_skip" }
  | { readonly kind: "not_attempted" }
  | { readonly kind: "refreshed" };

const attemptTokenRefresh = <Stored, E, RLoad, RCan, RRefresh, RPersist>(input: {
  readonly canRefresh: (stored: Stored) => Effect.Effect<boolean, never, RCan>;
  readonly load: Effect.Effect<Stored | null, never, RLoad>;
  readonly nowMs: number;
  readonly onPersisted?: (
    rotated: RefreshedOAuthToken,
  ) => Effect.Effect<RefreshAttemptOutcome, never, RPersist>;
  readonly persist: (
    stored: Stored,
    rotated: RefreshedOAuthToken,
  ) => Effect.Effect<void, E, RPersist>;
  readonly refresh: (
    stored: Stored,
  ) => Effect.Effect<RefreshedOAuthToken, OAuthTokenRefreshError, RRefresh>;
  readonly refreshLeadMs: number;
  readonly token: EncryptedOAuthTokenRecord;
}): Effect.Effect<RefreshAttemptOutcome, never, RLoad | RCan | RRefresh | RPersist> =>
  Effect.gen(function* () {
    const stored = yield* input.load;
    if (stored === null) {
      return { kind: "not_attempted" };
    }

    if (
      input.token.expiresAtMs !== null &&
      input.token.expiresAtMs > input.nowMs + input.refreshLeadMs
    ) {
      const canRefresh = yield* input.canRefresh(stored);

      return canRefresh ? { kind: "healthy_skip" } : { kind: "not_attempted" };
    }

    const refreshResult = yield* input.refresh(stored).pipe(Effect.result);
    if (Result.isFailure(refreshResult)) {
      const code = refreshResult.failure.code;

      return code === "http_error" || code === "invalid_response"
        ? { kind: "failed" }
        : { kind: "not_attempted" };
    }

    const rotated = refreshResult.success;
    const persisted = yield* input.persist(stored, rotated).pipe(Effect.result);
    if (Result.isFailure(persisted)) {
      return { kind: "failed" };
    }

    if (input.onPersisted !== undefined) {
      return yield* input.onPersisted(rotated);
    }

    return { kind: "refreshed" };
  });

/**
 * Proactive OAuth token-health worker:
 * - Scans encrypted social AND ad account tokens expiring within 7 days (or already expired)
 * - Uses per-platform refresh lead windows (30m Google/YouTube, 45m X/Bluesky, 6h TikTok, 7d LinkedIn/Meta/Threads)
 *   so short-lived tokens rotate before expiry without thrashing single-use refresh tokens on every 15m tick
 * - Emits `RefreshSocialAccountToken` when a social token rotates cleanly (returning status to `active`)
 * - Marks social accounts `needsReconnect` / `expiringSoon` (letting `TokenExpiryAlerting` -> `ReconnectAlertsLive`
 *   send the single authoritative owner email) and alerts owners once per 72h window for unrefreshable ad tokens
 */
export const runTokenHealthOnce = (
  windowMs = SEVEN_DAYS_MS,
): Effect.Effect<
  TokenHealthRunSummary,
  never,
  | OperationalStore
  | AuthService
  | typeof PealApi.Client.Identifier
  | Mailer
  | ServerConfig
  | TokenVault
  | PublicHttp
> =>
  Effect.gen(function* () {
    const store = yield* OperationalStore;
    const auth = yield* AuthService;
    const peal = yield* PealApi.Client;
    const vault = yield* TokenVault;

    const nowMs = yield* Clock.currentTimeMillis;
    const todayBucket = String(Math.floor(nowMs / 86_400_000));
    const tokens = yield* store.listExpiringTokens(windowMs).pipe(Effect.orElseSucceed(() => []));
    const headers = yield* auth.internalSystemHeaders("token-health-worker");

    let expiredCount = 0;
    let expiringSoonCount = 0;
    let adAccountsAlerted = 0;
    let refreshedCount = 0;
    let refreshFailedCount = 0;

    for (const token of tokens) {
      if (token.expiresAtMs === null) {
        continue;
      }

      const workspaceId = WorkspaceId.make(token.workspaceId);
      const expiryDayBucket = String(Math.floor(token.expiresAtMs / 86_400_000));

      if (token.accountKind === "ad") {
        if (!isAdNetwork(token.platform)) {
          continue;
        }
        const adNetwork = token.platform;
        const refreshOutcome = yield* attemptTokenRefresh({
          canRefresh: (stored) => canAutoRefreshAdToken(stored, nowMs),
          load: vault
            .getAdCredential(token.accountRefId, {
              network: adNetwork,
              workspaceId: token.workspaceId,
            })
            .pipe(Effect.orElseSucceed(() => null)),
          nowMs,
          persist: (stored, rotated) =>
            vault.storeAdCredential({
              ...stored,
              credentials: { ...stored.credentials, accessToken: rotated.accessToken },
              expiresAtMs: rotated.expiresAtMs,
              refreshToken: rotated.refreshToken,
            }),
          refresh: refreshAdOAuthToken,
          refreshLeadMs: Math.min(windowMs, adRefreshLeadMs(adNetwork)),
          token,
        });

        if (refreshOutcome.kind === "healthy_skip") {
          continue;
        }
        if (refreshOutcome.kind === "refreshed") {
          refreshedCount += 1;
          continue;
        }
        const refreshFailed = refreshOutcome.kind === "failed";
        if (refreshFailed) {
          refreshFailedCount += 1;
        }

        const isExpired = token.expiresAtMs <= nowMs;
        if (isExpired) {
          expiredCount += 1;
        } else {
          expiringSoonCount += 1;
        }

        const within72h = token.expiresAtMs <= nowMs + THREE_DAYS_MS;
        if (isExpired || refreshFailed || within72h) {
          const alertKey = `${isExpired ? "ad-expired" : "ad-expiring"}:${token.accountRefId}:${expiryDayBucket}`;
          const shouldAlert = yield* store
            .recordTokenAlertIfNew({
              accountRefId: token.accountRefId,
              alertKey,
              cooldownMs: ALERT_COOLDOWN_MS,
              workspaceId: token.workspaceId,
            })
            .pipe(Effect.orElseSucceed(() => false));

          if (shouldAlert) {
            adAccountsAlerted += 1;
            const adPlatformLabel = adNetwork === "google" ? "Google Ads" : "Meta Ads";
            const refreshSuffix = refreshFailed ? " Automatic token refresh failed." : "";
            const within72hSuffix = within72h ? " (within 72 hours)" : "";
            const expiresIso = DateTime.formatIso(DateTime.makeUnsafe(token.expiresAtMs));
            const reason = isExpired
              ? `${adPlatformLabel} OAuth token expired at ${expiresIso}.${refreshSuffix} Reconnect to resume spend sync and approved Change Sheets.`
              : `${adPlatformLabel} OAuth token expires on ${expiresIso}${within72hSuffix}.${refreshSuffix} Reconnect before spend sync pauses.`;

            yield* notifyWorkspaceOwners({
              buildEmail: (appBaseUrl) => ({
                connectionHandle: token.handle,
                kind: "accountReconnectRequired",
                platform: adNetwork,
                reason,
                reconnectUrl: `${appBaseUrl}/${encodeURIComponent(token.workspaceId)}/ads?reconnect=${encodeURIComponent(token.accountRefId)}`,
                workspaceName: token.workspaceId,
              }),
              idempotencyKeyFor: (recipient) => `${alertKey}-${todayBucket}-${recipient}`,
              workspaceId: token.workspaceId,
            });
          }
        }
        continue;
      }

      if (token.accountKind !== "social" || !isSocialPlatform(token.platform)) {
        continue;
      }

      const socialPlatform = token.platform;
      const socialAccountId = SocialAccountId.make(token.accountRefId);
      const refreshOutcome = yield* attemptTokenRefresh({
        canRefresh: (stored) => canAutoRefreshSocialToken(stored, nowMs),
        load: vault
          .getSocialCredential(token.accountRefId, {
            platform: socialPlatform,
            workspaceId: token.workspaceId,
          })
          .pipe(Effect.orElseSucceed(() => null)),
        nowMs,
        onPersisted: (rotated) =>
          Effect.gen(function* () {
            const domainResult = yield* peal
              .RefreshSocialAccountToken(
                new RefreshSocialAccountToken({
                  socialAccountId,
                  tokenExpiresAt:
                    rotated.expiresAtMs !== null ? DateTime.makeUnsafe(rotated.expiresAtMs) : null,
                  vaultRef: `vault:${token.workspaceId}:${token.accountRefId}`,
                  workspaceId,
                }),
                { headers },
              )
              .pipe(Effect.result);

            if (
              Result.isFailure(domainResult) &&
              domainResult.failure._tag === "ConnectionDisconnected"
            ) {
              yield* vault.deleteCredential(token.accountRefId).pipe(Effect.ignore);

              return { kind: "disconnected_purged" as const };
            }

            return { kind: "refreshed" as const };
          }),
        persist: (stored, rotated) =>
          vault.storeSocialCredential({
            ...stored,
            credentials: { ...stored.credentials, accessToken: rotated.accessToken },
            expiresAtMs: rotated.expiresAtMs,
            refreshToken: rotated.refreshToken,
            scopes: rotated.scopes ?? stored.scopes,
          }),
        refresh: refreshSocialOAuthToken,
        refreshLeadMs: Math.min(windowMs, socialRefreshLeadMs(socialPlatform)),
        token,
      });

      if (refreshOutcome.kind === "healthy_skip" || refreshOutcome.kind === "disconnected_purged") {
        continue;
      }
      if (refreshOutcome.kind === "refreshed") {
        refreshedCount += 1;
        continue;
      }
      const refreshFailed = refreshOutcome.kind === "failed";
      if (refreshFailed) {
        refreshFailedCount += 1;
      }

      const refreshSuffix = refreshFailed ? " Automatic token refresh failed." : "";

      if (token.expiresAtMs <= nowMs) {
        expiredCount += 1;
        const shouldMark = yield* store
          .recordTokenAlertIfNew({
            accountRefId: token.accountRefId,
            alertKey: `social-expired:${token.accountRefId}:${expiryDayBucket}`,
            cooldownMs: ALERT_COOLDOWN_MS,
            workspaceId: token.workspaceId,
          })
          .pipe(Effect.orElseSucceed(() => true));

        if (shouldMark) {
          yield* peal
            .MarkNeedsReconnect(
              new MarkNeedsReconnect({
                reason: `OAuth access token expired at ${DateTime.formatIso(DateTime.makeUnsafe(token.expiresAtMs))}.${refreshSuffix}`,
                socialAccountId,
                workspaceId,
              }),
              { headers },
            )
            .pipe(Effect.ignore);
        }
        continue;
      }

      // `MarkTokenExpiringSoon` emits `TokenMarkedExpiringSoon` once per active -> expiringSoon
      // transition, which triggers `TokenExpiryAlerting` -> `ReconnectAlertsLive` (single owner email).
      expiringSoonCount += 1;
      yield* peal
        .MarkTokenExpiringSoon(
          new MarkTokenExpiringSoon({
            expiresAt: DateTime.makeUnsafe(token.expiresAtMs),
            socialAccountId,
            workspaceId,
          }),
          { headers },
        )
        .pipe(Effect.ignore);
    }

    return {
      adAccountsAlerted,
      expiredCount,
      expiringSoonCount,
      refreshedCount,
      refreshFailedCount,
      scannedCount: tokens.length,
    };
  });
