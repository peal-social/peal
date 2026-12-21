import {
  MarkNeedsReconnect,
  MarkTokenExpiringSoon,
  PealApi,
  RefreshSocialAccountToken,
} from "@peal/domain";
import type { AdNetwork } from "@peal/shared/Ads";
import { SocialAccountId, WorkspaceId } from "@peal/shared/Ids";
import type { SocialPlatform } from "@peal/shared/Platforms";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Match from "effect/Match";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import { SqlClient } from "effect/sql/SqlClient";
import * as SqlSchema from "effect/sql/SqlSchema";
import { AuthService } from "../auth/AuthService.ts";
import { TokenVault, encryptSecret } from "../auth/TokenVault.ts";
import { ServerConfig } from "../config/ServerConfig.ts";
import type { EncryptedOAuthTokenRecord } from "../db/OperationalStore.ts";
import { OperationalStore } from "../db/OperationalStore.ts";
import {
  canAutoRefreshAdToken,
  canAutoRefreshSocialToken,
  refreshAdOAuthToken,
  refreshSocialOAuthToken,
} from "../http/OAuthConnectRoutes.ts";
import { Mailer } from "../mail/Mailer.ts";
import type { PublicHttp } from "../outbound/PublicHttp.ts";
import { releasePostgresAdvisoryLock } from "../shared/AdvisoryLock.ts";
import { isAdNetwork, isSocialPlatform } from "../shared/ServerHelpers.ts";
import {
  catchAndWarnWorkerFailure,
  formatTaggedError,
  orElseWarnWorkerFailure,
  warnWorkerFailure,
} from "./WorkerMetrics.ts";

const SEVEN_DAYS_MS = 7 * 24 * 60 * 60 * 1000;
const THREE_DAYS_MS = 3 * 24 * 60 * 60 * 1000;
const SIX_HOURS_MS = 6 * 60 * 60 * 1000;
const FORTY_FIVE_MINUTES_MS = 45 * 60 * 1000;
const THIRTY_MINUTES_MS = 30 * 60 * 1000;
const ALERT_COOLDOWN_MS = 72 * 60 * 60 * 1000;

export interface AccountRefreshLockEntry {
  readonly semaphore: Semaphore.Semaphore;
  waiters: number;
}

const defaultAccountRefreshLocks = new Map<string, AccountRefreshLockEntry>();

/**
 * Per-runtime in-process refresh lock map. Defaults to a process-wide map so production callers
 * need no extra layer, while isolated runtimes and tests can provide a fresh `Map` per instance.
 */
export const AccountRefreshLockStore = Context.Reference<Map<string, AccountRefreshLockEntry>>(
  "Peal/TokenHealth/AccountRefreshLockStore",
  {
    defaultValue: () => defaultAccountRefreshLocks,
  },
);

const withInProcessAccountLock = <A, E, R>(
  accountKey: string,
  effect: Effect.Effect<A, E, R>,
): Effect.Effect<A, E, R> =>
  Effect.gen(function* () {
    const locks = yield* AccountRefreshLockStore;

    return yield* Effect.acquireUseRelease(
      Effect.sync(() => {
        let entry = locks.get(accountKey);
        if (entry === undefined) {
          entry = { semaphore: Semaphore.makeUnsafe(1), waiters: 0 };
          locks.set(accountKey, entry);
        }
        entry.waiters += 1;

        return entry;
      }),
      (entry) => entry.semaphore.withPermits(1)(effect),
      (entry) =>
        Effect.sync(() => {
          entry.waiters = Math.max(0, entry.waiters - 1);
          if (entry.waiters === 0 && locks.get(accountKey) === entry) {
            locks.delete(accountKey);
          }
        }),
    );
  });

const AdvisoryLockRowSchema = Schema.Struct({
  locked: Schema.Boolean,
});

const withSerializedAccountRefreshLock = <A, R>(
  accountRefId: string,
  maybeSql: Option.Option<SqlClient>,
  onLockContended: A,
  effect: Effect.Effect<A, never, R>,
): Effect.Effect<A, never, R> =>
  withInProcessAccountLock(
    accountRefId,
    Option.isNone(maybeSql)
      ? effect
      : Effect.scoped(
          Effect.gen(function* () {
            const sql = maybeSql.value;
            const conn = yield* sql.reserve;
            const lockKey = `peal_token_refresh:${accountRefId}`;
            const onConn = <B, E>(query: Effect.Effect<B, E>) =>
              query.pipe(Effect.provideService(sql.transactionService, [conn, 0]));
            const tryAdvisoryLock = SqlSchema.findOneOption({
              Request: Schema.String,
              Result: AdvisoryLockRowSchema,
              execute: (key) =>
                sql`SELECT pg_try_advisory_lock(hashtextextended(${key}, 0)) AS locked`,
            });

            return yield* Effect.acquireUseRelease(
              onConn(tryAdvisoryLock(lockKey)).pipe(
                Effect.map((row) => Option.isSome(row) && row.value.locked),
                orElseWarnWorkerFailure({
                  entityId: accountRefId,
                  fallback: () => false,
                  message: "Failed to acquire Postgres advisory lock for token refresh",
                  operation: "acquire_advisory_lock",
                  worker: "token-health",
                }),
              ),
              (locked) => (locked ? effect : Effect.succeed(onLockContended)),
              (locked) =>
                locked ? releasePostgresAdvisoryLock(sql, onConn, lockKey) : Effect.void,
            );
          }).pipe(
            Effect.catchTag("SqlError", (error) =>
              warnWorkerFailure({
                entityId: accountRefId,
                errorTag: error._tag,
                message: "SQL error during token refresh advisory lock lifecycle",
                operation: "advisory_lock_sql_error",
                reason: error.message,
                worker: "token-health",
              }).pipe(Effect.andThen(Effect.succeed(onLockContended))),
            ),
          ),
        ),
  );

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
  | { readonly expiresAtMs: number; readonly kind: "failed" }
  | { readonly kind: "healthy_skip" }
  | { readonly expiresAtMs: number; readonly kind: "not_attempted" }
  | { readonly kind: "refreshed" };

const isSelfExchangeSocialPlatform = (platform: SocialPlatform): boolean =>
  platform === "facebook" || platform === "instagram" || platform === "threads";

const isSameEncryptedCredential = (
  before: EncryptedOAuthTokenRecord,
  current: EncryptedOAuthTokenRecord,
): boolean =>
  current.workspaceId === before.workspaceId &&
  current.accountKind === before.accountKind &&
  current.platform === before.platform &&
  current.accessTokenCiphertext === before.accessTokenCiphertext &&
  current.refreshTokenCiphertext === before.refreshTokenCiphertext &&
  current.expiresAtMs === before.expiresAtMs;

const isRowHealthyAt = (
  row: EncryptedOAuthTokenRecord,
  nowMs: number,
  refreshLeadMs: number,
): boolean => row.expiresAtMs === null || row.expiresAtMs > nowMs + refreshLeadMs;

const getCurrentEncryptedRow = (
  store: OperationalStore["Service"],
  accountRefId: string,
): Effect.Effect<EncryptedOAuthTokenRecord | null> =>
  store.getEncryptedToken(accountRefId).pipe(
    orElseWarnWorkerFailure({
      entityId: accountRefId,
      fallback: () => null,
      message: "Failed to re-read encrypted OAuth token row during token health check",
      operation: "get_encrypted_token",
      worker: "token-health",
    }),
  );

const attemptAdTokenRefresh = (
  token: EncryptedOAuthTokenRecord,
  beforeRow: EncryptedOAuthTokenRecord,
  network: AdNetwork,
  nowMs: number,
  refreshLeadMs: number,
): Effect.Effect<
  RefreshAttemptOutcome,
  never,
  OperationalStore | ServerConfig | TokenVault | PublicHttp
> =>
  Effect.gen(function* () {
    const store = yield* OperationalStore;
    const config = yield* ServerConfig;
    const vault = yield* TokenVault;

    const effectiveExpiresAtMs = beforeRow.expiresAtMs;
    if (effectiveExpiresAtMs === null) {
      return { kind: "healthy_skip" };
    }

    // Google Ads tokens require an explicit refresh token; skip AES decrypt when absent.
    if (network === "google" && beforeRow.refreshTokenCiphertext === null) {
      return effectiveExpiresAtMs > nowMs + refreshLeadMs &&
        effectiveExpiresAtMs !== token.expiresAtMs
        ? { kind: "healthy_skip" }
        : { expiresAtMs: effectiveExpiresAtMs, kind: "not_attempted" };
    }

    const stored = yield* vault
      .getAdCredential(beforeRow.accountRefId, {
        network,
        workspaceId: beforeRow.workspaceId,
      })
      .pipe(
        orElseWarnWorkerFailure({
          entityId: beforeRow.accountRefId,
          fallback: () => null,
          message: `Failed to load ${network} ad credential for token refresh`,
          operation: "get_ad_credential",
          worker: "token-health",
          workspaceId: beforeRow.workspaceId,
        }),
      );
    if (stored === null) {
      const recheckRow = yield* getCurrentEncryptedRow(store, beforeRow.accountRefId);
      if (recheckRow === null) {
        return { kind: "disconnected_purged" };
      }
      if (!isSameEncryptedCredential(beforeRow, recheckRow)) {
        return { kind: "healthy_skip" };
      }

      // Row still exists unchanged but failed AES-GCM decrypt/parse: preserve reconnect alerting.
      return { expiresAtMs: effectiveExpiresAtMs, kind: "not_attempted" };
    }

    const postReadRow = yield* getCurrentEncryptedRow(store, beforeRow.accountRefId);
    if (postReadRow === null) {
      return { kind: "disconnected_purged" };
    }
    if (
      !isSameEncryptedCredential(beforeRow, postReadRow) ||
      stored.expiresAtMs === null ||
      stored.expiresAtMs !== beforeRow.expiresAtMs
    ) {
      return { kind: "healthy_skip" };
    }

    if (stored.expiresAtMs > nowMs + refreshLeadMs) {
      // If a concurrent tick/replica already rotated this token while we waited for the lock,
      // skip cleanly without re-evaluating or burning the rotated single-use refresh token.
      if (effectiveExpiresAtMs !== token.expiresAtMs) {
        return { kind: "healthy_skip" };
      }
      const canRefresh = yield* canAutoRefreshAdToken(stored, nowMs);

      return canRefresh
        ? { kind: "healthy_skip" }
        : { expiresAtMs: effectiveExpiresAtMs, kind: "not_attempted" };
    }

    const refreshResult = yield* refreshAdOAuthToken(stored).pipe(Effect.result);
    if (Result.isFailure(refreshResult)) {
      const code = refreshResult.failure.code;
      yield* warnWorkerFailure({
        entityId: beforeRow.accountRefId,
        errorTag: code,
        message: `Failed to refresh ${network} ad OAuth token`,
        operation: "refresh_ad_token",
        reason: refreshResult.failure.reason,
        worker: "token-health",
        workspaceId: beforeRow.workspaceId,
      });

      const afterFailRow = yield* getCurrentEncryptedRow(store, beforeRow.accountRefId);
      if (afterFailRow === null) {
        return { kind: "disconnected_purged" };
      }
      if (!isSameEncryptedCredential(beforeRow, afterFailRow)) {
        return { kind: "healthy_skip" };
      }

      return code === "http_error" || code === "invalid_response"
        ? { expiresAtMs: effectiveExpiresAtMs, kind: "failed" }
        : { expiresAtMs: effectiveExpiresAtMs, kind: "not_attempted" };
    }

    const rotated = refreshResult.success;
    const preEncryptRow = yield* getCurrentEncryptedRow(store, beforeRow.accountRefId);
    if (preEncryptRow === null) {
      return { kind: "disconnected_purged" };
    }
    if (!isSameEncryptedCredential(beforeRow, preEncryptRow)) {
      return { kind: "healthy_skip" };
    }

    // Pre-encrypt before the final vault re-check + saveEncryptedToken so async WebCrypto latency
    // cannot reopen a stale-write/resurrection window and concurrent row metadata is preserved.
    const masterSecret = Redacted.value(config.encryptionKey);
    const accessCiphertextRes = yield* encryptSecret(
      masterSecret,
      Redacted.value(rotated.accessToken),
    ).pipe(Effect.result);
    if (Result.isFailure(accessCiphertextRes)) {
      yield* warnWorkerFailure({
        entityId: beforeRow.accountRefId,
        errorTag: accessCiphertextRes.failure._tag,
        message: `Failed to encrypt rotated ${network} ad access token`,
        operation: "encrypt_rotated_ad_token",
        reason: accessCiphertextRes.failure.reason,
        worker: "token-health",
        workspaceId: beforeRow.workspaceId,
      });

      return { expiresAtMs: effectiveExpiresAtMs, kind: "failed" };
    }

    const refreshCiphertextRes =
      rotated.refreshToken !== null
        ? yield* encryptSecret(masterSecret, Redacted.value(rotated.refreshToken)).pipe(
            Effect.result,
          )
        : Result.succeed<string | null>(null);
    if (Result.isFailure(refreshCiphertextRes)) {
      yield* warnWorkerFailure({
        entityId: beforeRow.accountRefId,
        errorTag: refreshCiphertextRes.failure._tag,
        message: `Failed to encrypt rotated ${network} ad refresh token`,
        operation: "encrypt_rotated_ad_token",
        reason: refreshCiphertextRes.failure.reason,
        worker: "token-health",
        workspaceId: beforeRow.workspaceId,
      });

      return { expiresAtMs: effectiveExpiresAtMs, kind: "failed" };
    }

    const preWriteRow = yield* getCurrentEncryptedRow(store, beforeRow.accountRefId);
    if (preWriteRow === null) {
      return { kind: "disconnected_purged" };
    }
    if (!isSameEncryptedCredential(beforeRow, preWriteRow)) {
      return { kind: "healthy_skip" };
    }

    const persisted = yield* store
      .saveEncryptedToken({
        ...preWriteRow,
        accessTokenCiphertext: accessCiphertextRes.success,
        expiresAtMs: rotated.expiresAtMs,
        providerUserId: rotated.providerUserId ?? preWriteRow.providerUserId ?? null,
        refreshTokenCiphertext: refreshCiphertextRes.success,
      })
      .pipe(Effect.result);

    if (Result.isFailure(persisted)) {
      const formatted = formatTaggedError(persisted.failure);
      yield* warnWorkerFailure({
        entityId: beforeRow.accountRefId,
        errorTag: formatted.errorTag,
        message: `Failed to persist rotated ${network} ad OAuth token`,
        operation: "persist_rotated_ad_token",
        reason: formatted.reason,
        worker: "token-health",
        workspaceId: beforeRow.workspaceId,
      });

      return { expiresAtMs: effectiveExpiresAtMs, kind: "failed" };
    }

    return { kind: "refreshed" };
  });

const attemptSocialTokenRefresh = (
  token: EncryptedOAuthTokenRecord,
  beforeRow: EncryptedOAuthTokenRecord,
  platform: SocialPlatform,
  nowMs: number,
  refreshLeadMs: number,
  headers: Readonly<Record<string, string>>,
): Effect.Effect<
  RefreshAttemptOutcome,
  never,
  OperationalStore | ServerConfig | TokenVault | PublicHttp | typeof PealApi.Client.Identifier
> =>
  Effect.gen(function* () {
    const store = yield* OperationalStore;
    const config = yield* ServerConfig;
    const vault = yield* TokenVault;
    const peal = yield* PealApi.Client;

    const effectiveExpiresAtMs = beforeRow.expiresAtMs;
    if (effectiveExpiresAtMs === null) {
      return { kind: "healthy_skip" };
    }

    // Platforms without self-exchange cannot refresh without a stored refresh token; skip AES decrypt.
    if (beforeRow.refreshTokenCiphertext === null && !isSelfExchangeSocialPlatform(platform)) {
      return effectiveExpiresAtMs > nowMs + refreshLeadMs &&
        effectiveExpiresAtMs !== token.expiresAtMs
        ? { kind: "healthy_skip" }
        : { expiresAtMs: effectiveExpiresAtMs, kind: "not_attempted" };
    }

    const stored = yield* vault
      .getSocialCredential(beforeRow.accountRefId, {
        platform,
        workspaceId: beforeRow.workspaceId,
      })
      .pipe(
        orElseWarnWorkerFailure({
          entityId: beforeRow.accountRefId,
          fallback: () => null,
          message: `Failed to load ${platform} social credential for token refresh`,
          operation: "get_social_credential",
          worker: "token-health",
          workspaceId: beforeRow.workspaceId,
        }),
      );
    if (stored === null) {
      const recheckRow = yield* getCurrentEncryptedRow(store, beforeRow.accountRefId);
      if (recheckRow === null) {
        return { kind: "disconnected_purged" };
      }
      if (!isSameEncryptedCredential(beforeRow, recheckRow)) {
        return { kind: "healthy_skip" };
      }

      // Row still exists unchanged but failed AES-GCM decrypt/parse: preserve reconnect alerting.
      return { expiresAtMs: effectiveExpiresAtMs, kind: "not_attempted" };
    }

    const postReadRow = yield* getCurrentEncryptedRow(store, beforeRow.accountRefId);
    if (postReadRow === null) {
      return { kind: "disconnected_purged" };
    }
    if (
      !isSameEncryptedCredential(beforeRow, postReadRow) ||
      stored.expiresAtMs === null ||
      stored.expiresAtMs !== beforeRow.expiresAtMs
    ) {
      return { kind: "healthy_skip" };
    }

    if (stored.expiresAtMs > nowMs + refreshLeadMs) {
      if (effectiveExpiresAtMs !== token.expiresAtMs) {
        return { kind: "healthy_skip" };
      }
      const canRefresh = yield* canAutoRefreshSocialToken(stored, nowMs);

      return canRefresh
        ? { kind: "healthy_skip" }
        : { expiresAtMs: effectiveExpiresAtMs, kind: "not_attempted" };
    }

    const refreshResult = yield* refreshSocialOAuthToken(stored).pipe(Effect.result);
    if (Result.isFailure(refreshResult)) {
      const code = refreshResult.failure.code;
      yield* warnWorkerFailure({
        entityId: beforeRow.accountRefId,
        errorTag: code,
        message: `Failed to refresh ${platform} social OAuth token`,
        operation: "refresh_social_token",
        reason: refreshResult.failure.reason,
        worker: "token-health",
        workspaceId: beforeRow.workspaceId,
      });

      const afterFailRow = yield* getCurrentEncryptedRow(store, beforeRow.accountRefId);
      if (afterFailRow === null) {
        return { kind: "disconnected_purged" };
      }
      if (!isSameEncryptedCredential(beforeRow, afterFailRow)) {
        return { kind: "healthy_skip" };
      }

      return code === "http_error" || code === "invalid_response"
        ? { expiresAtMs: effectiveExpiresAtMs, kind: "failed" }
        : { expiresAtMs: effectiveExpiresAtMs, kind: "not_attempted" };
    }

    const rotated = refreshResult.success;
    const preEncryptRow = yield* getCurrentEncryptedRow(store, beforeRow.accountRefId);
    if (preEncryptRow === null) {
      return { kind: "disconnected_purged" };
    }
    if (!isSameEncryptedCredential(beforeRow, preEncryptRow)) {
      return { kind: "healthy_skip" };
    }

    // Pre-encrypt before the final vault re-check + saveEncryptedToken so async WebCrypto latency
    // cannot reopen a stale-write/resurrection window and concurrent row metadata is preserved.
    const masterSecret = Redacted.value(config.encryptionKey);
    const accessCiphertextRes = yield* encryptSecret(
      masterSecret,
      Redacted.value(rotated.accessToken),
    ).pipe(Effect.result);
    if (Result.isFailure(accessCiphertextRes)) {
      yield* warnWorkerFailure({
        entityId: beforeRow.accountRefId,
        errorTag: accessCiphertextRes.failure._tag,
        message: `Failed to encrypt rotated ${platform} social access token`,
        operation: "encrypt_rotated_social_token",
        reason: accessCiphertextRes.failure.reason,
        worker: "token-health",
        workspaceId: beforeRow.workspaceId,
      });

      return { expiresAtMs: effectiveExpiresAtMs, kind: "failed" };
    }

    const refreshCiphertextRes =
      rotated.refreshToken !== null
        ? yield* encryptSecret(masterSecret, Redacted.value(rotated.refreshToken)).pipe(
            Effect.result,
          )
        : Result.succeed<string | null>(null);
    if (Result.isFailure(refreshCiphertextRes)) {
      yield* warnWorkerFailure({
        entityId: beforeRow.accountRefId,
        errorTag: refreshCiphertextRes.failure._tag,
        message: `Failed to encrypt rotated ${platform} social refresh token`,
        operation: "encrypt_rotated_social_token",
        reason: refreshCiphertextRes.failure.reason,
        worker: "token-health",
        workspaceId: beforeRow.workspaceId,
      });

      return { expiresAtMs: effectiveExpiresAtMs, kind: "failed" };
    }

    const preWriteRow = yield* getCurrentEncryptedRow(store, beforeRow.accountRefId);
    if (preWriteRow === null) {
      return { kind: "disconnected_purged" };
    }
    if (!isSameEncryptedCredential(beforeRow, preWriteRow)) {
      return { kind: "healthy_skip" };
    }

    const persisted = yield* store
      .saveEncryptedToken({
        ...preWriteRow,
        accessTokenCiphertext: accessCiphertextRes.success,
        expiresAtMs: rotated.expiresAtMs,
        providerUserId: rotated.providerUserId ?? preWriteRow.providerUserId ?? null,
        refreshTokenCiphertext: refreshCiphertextRes.success,
        scopes: rotated.scopes ?? preWriteRow.scopes,
      })
      .pipe(Effect.result);

    if (Result.isFailure(persisted)) {
      const formatted = formatTaggedError(persisted.failure);
      yield* warnWorkerFailure({
        entityId: beforeRow.accountRefId,
        errorTag: formatted.errorTag,
        message: `Failed to persist rotated ${platform} social OAuth token`,
        operation: "persist_rotated_social_token",
        reason: formatted.reason,
        worker: "token-health",
        workspaceId: beforeRow.workspaceId,
      });

      return { expiresAtMs: effectiveExpiresAtMs, kind: "failed" };
    }

    const domainResult = yield* peal
      .RefreshSocialAccountToken(
        new RefreshSocialAccountToken({
          socialAccountId: SocialAccountId.make(beforeRow.accountRefId),
          tokenExpiresAt:
            rotated.expiresAtMs !== null ? DateTime.makeUnsafe(rotated.expiresAtMs) : null,
          vaultRef: `vault:${beforeRow.workspaceId}:${beforeRow.accountRefId}`,
          workspaceId: WorkspaceId.make(beforeRow.workspaceId),
        }),
        { headers },
      )
      .pipe(Effect.result);

    if (Result.isFailure(domainResult) && domainResult.failure._tag === "ConnectionDisconnected") {
      const afterDisconnectRow = yield* getCurrentEncryptedRow(store, beforeRow.accountRefId);
      if (
        afterDisconnectRow !== null &&
        afterDisconnectRow.accessTokenCiphertext === accessCiphertextRes.success
      ) {
        yield* vault.deleteCredential(beforeRow.workspaceId, beforeRow.accountRefId).pipe(
          catchAndWarnWorkerFailure({
            entityId: beforeRow.accountRefId,
            message: "Failed to purge disconnected social credential from vault",
            operation: "delete_disconnected_credential",
            worker: "token-health",
            workspaceId: beforeRow.workspaceId,
          }),
        );
      }

      return { kind: "disconnected_purged" };
    }

    if (Result.isFailure(domainResult)) {
      const formatted = formatTaggedError(domainResult.failure);
      yield* warnWorkerFailure({
        entityId: beforeRow.accountRefId,
        errorTag: formatted.errorTag,
        message: `Failed to update domain state after ${platform} token refresh`,
        operation: "refresh_social_account_domain",
        reason: formatted.reason,
        worker: "token-health",
        workspaceId: beforeRow.workspaceId,
      });
    }

    // If a concurrent reconnect/rotation landed while RefreshSocialAccountToken was in flight
    // and wrote a newer expiry to the vault, heal the domain expiry so it cannot stay regressed.
    const afterDomainRow = yield* getCurrentEncryptedRow(store, beforeRow.accountRefId);
    if (
      afterDomainRow !== null &&
      afterDomainRow.accessTokenCiphertext !== accessCiphertextRes.success &&
      (afterDomainRow.expiresAtMs === null ||
        (rotated.expiresAtMs !== null && afterDomainRow.expiresAtMs > rotated.expiresAtMs))
    ) {
      yield* peal
        .RefreshSocialAccountToken(
          new RefreshSocialAccountToken({
            socialAccountId: SocialAccountId.make(beforeRow.accountRefId),
            tokenExpiresAt:
              afterDomainRow.expiresAtMs !== null
                ? DateTime.makeUnsafe(afterDomainRow.expiresAtMs)
                : null,
            vaultRef: `vault:${beforeRow.workspaceId}:${beforeRow.accountRefId}`,
            workspaceId: WorkspaceId.make(beforeRow.workspaceId),
          }),
          { headers },
        )
        .pipe(
          catchAndWarnWorkerFailure({
            entityId: beforeRow.accountRefId,
            message: `Failed to heal domain expiry after concurrent ${platform} token rotation`,
            operation: "refresh_social_account_domain",
            worker: "token-health",
            workspaceId: beforeRow.workspaceId,
          }),
        );
    }

    return { kind: "refreshed" };
  });

/**
 * Proactive OAuth token-health worker:
 * - Scans encrypted social AND ad account tokens expiring within 7 days (or already expired)
 * - Uses per-platform refresh lead windows (30m Google/YouTube, 45m X/Bluesky, 6h TikTok, 7d LinkedIn/Meta/Threads)
 *   so short-lived tokens rotate before expiry without thrashing single-use refresh tokens on every 15m tick
 * - Emits `RefreshSocialAccountToken` when a social token rotates cleanly (returning status to `active`)
 * - Only marks `needsReconnect` / `expiringSoon` and emails owners once per 72h window when no refresh
 *   token exists, client credentials are unconfigured, or refresh fails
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
    const mailer = yield* Mailer;
    const config = yield* ServerConfig;
    const maybeSql = yield* Effect.serviceOption(SqlClient);

    const appBase = config.appUrl.replace(/\/+$/u, "");
    const [tokens, headers] = yield* Effect.all(
      [
        store.listExpiringTokens(windowMs).pipe(
          orElseWarnWorkerFailure({
            fallback: () => [],
            message: "Failed to list expiring OAuth tokens",
            operation: "list_expiring_tokens",
            worker: "token-health",
          }),
        ),
        auth.internalSystemHeaders("token-health-worker"),
      ],
      { concurrency: 2 },
    );

    let expiredCount = 0;
    let expiringSoonCount = 0;
    let adAccountsAlerted = 0;
    let refreshedCount = 0;
    let refreshFailedCount = 0;

    interface PendingOwnerAlert {
      readonly beforeRow: EncryptedOAuthTokenRecord;
      readonly idempotencyKeyFor: (to: string) => string;
      readonly platform: AdNetwork | SocialPlatform;
      readonly reason: string;
      readonly reconnectUrl: string;
    }

    const deliverPendingOwnerAlert = (alert: PendingOwnerAlert) =>
      Effect.gen(function* () {
        const owners = yield* store.listOwnerEmails(alert.beforeRow.workspaceId).pipe(
          orElseWarnWorkerFailure({
            entityId: alert.beforeRow.accountRefId,
            fallback: () => [] as readonly string[],
            message: "Failed to list workspace owner emails for token health alert",
            operation: "list_owner_emails",
            worker: "token-health",
            workspaceId: alert.beforeRow.workspaceId,
          }),
        );

        yield* Effect.forEach(
          owners,
          (to) =>
            Effect.gen(function* () {
              const sendCheckRow = yield* getCurrentEncryptedRow(
                store,
                alert.beforeRow.accountRefId,
              );
              if (
                sendCheckRow === null ||
                !isSameEncryptedCredential(alert.beforeRow, sendCheckRow)
              ) {
                return;
              }

              yield* mailer
                .send({
                  email: {
                    connectionHandle: alert.beforeRow.handle,
                    kind: "accountReconnectRequired",
                    platform: alert.platform,
                    reason: alert.reason,
                    reconnectUrl: alert.reconnectUrl,
                    workspaceName: alert.beforeRow.workspaceId,
                  },
                  idempotencyKey: alert.idempotencyKeyFor(to),
                  to,
                })
                .pipe(
                  catchAndWarnWorkerFailure({
                    entityId: alert.beforeRow.accountRefId,
                    message: "Failed to send token reconnect alert email",
                    operation: "send_token_alert_email",
                    worker: "token-health",
                    workspaceId: alert.beforeRow.workspaceId,
                  }),
                );
            }),
          { concurrency: 4, discard: true },
        );
      });

    yield* Effect.forEach(
      tokens,
      (token) =>
        Effect.gen(function* () {
          if (token.expiresAtMs === null) {
            return;
          }

          if (token.accountKind === "ad") {
            if (!isAdNetwork(token.platform)) {
              return;
            }

            const adNetwork = token.platform;
            const leadMs = Math.min(windowMs, adRefreshLeadMs(adNetwork));

            const pendingAlert = yield* withSerializedAccountRefreshLock<
              PendingOwnerAlert | null,
              OperationalStore | ServerConfig | TokenVault | PublicHttp
            >(
              token.accountRefId,
              maybeSql,
              null,
              Effect.gen(function* () {
                const beforeRow = yield* getCurrentEncryptedRow(store, token.accountRefId);
                if (
                  beforeRow === null ||
                  beforeRow.expiresAtMs === null ||
                  beforeRow.accountKind !== "ad" ||
                  beforeRow.platform !== adNetwork ||
                  beforeRow.workspaceId !== token.workspaceId
                ) {
                  return null;
                }

                const nowMs = yield* Clock.currentTimeMillis;
                const todayBucket = String(Math.floor(nowMs / 86_400_000));
                const refreshOutcome = yield* attemptAdTokenRefresh(
                  token,
                  beforeRow,
                  adNetwork,
                  nowMs,
                  leadMs,
                );
                if (
                  refreshOutcome.kind === "healthy_skip" ||
                  refreshOutcome.kind === "disconnected_purged"
                ) {
                  return null;
                }
                if (refreshOutcome.kind === "refreshed") {
                  refreshedCount += 1;
                  return null;
                }

                const expiresAtMs = refreshOutcome.expiresAtMs;
                const expiryDayBucket = String(Math.floor(expiresAtMs / 86_400_000));
                const refreshFailed = refreshOutcome.kind === "failed";
                if (refreshFailed) {
                  refreshFailedCount += 1;
                }

                const isExpired = expiresAtMs <= nowMs;
                if (isExpired) {
                  expiredCount += 1;
                } else {
                  expiringSoonCount += 1;
                }

                const within72h = expiresAtMs <= nowMs + THREE_DAYS_MS;
                if (isExpired || refreshFailed || within72h) {
                  const preAlertRow = yield* getCurrentEncryptedRow(store, beforeRow.accountRefId);
                  if (preAlertRow === null || !isSameEncryptedCredential(beforeRow, preAlertRow)) {
                    return null;
                  }

                  const alertKey = `${isExpired ? "ad-expired" : "ad-expiring"}:${beforeRow.accountRefId}:${expiryDayBucket}`;
                  const shouldAlert = yield* store
                    .recordTokenAlertIfNew({
                      accountRefId: beforeRow.accountRefId,
                      alertKey,
                      cooldownMs: ALERT_COOLDOWN_MS,
                      workspaceId: beforeRow.workspaceId,
                    })
                    .pipe(
                      orElseWarnWorkerFailure({
                        entityId: beforeRow.accountRefId,
                        fallback: () => false,
                        message: "Failed to record ad token health alert dedupe key",
                        operation: "record_token_alert",
                        worker: "token-health",
                        workspaceId: beforeRow.workspaceId,
                      }),
                    );

                  if (shouldAlert) {
                    const postAlertRow = yield* getCurrentEncryptedRow(
                      store,
                      beforeRow.accountRefId,
                    );
                    if (
                      postAlertRow === null ||
                      !isSameEncryptedCredential(beforeRow, postAlertRow)
                    ) {
                      return null;
                    }

                    adAccountsAlerted += 1;
                    const reconnectUrl = `${appBase}/${encodeURIComponent(beforeRow.workspaceId)}/ads?reconnect=${encodeURIComponent(beforeRow.accountRefId)}`;
                    const adPlatformLabel = Match.value(adNetwork).pipe(
                      Match.when("google", () => "Google Ads"),
                      Match.when("meta", () => "Meta Ads"),
                      Match.when("tiktok", () => "TikTok Ads"),
                      Match.when("x", () => "X Ads"),
                      Match.exhaustive,
                    );
                    const refreshSuffix = refreshFailed ? " Automatic token refresh failed." : "";
                    const within72hSuffix = within72h ? " (within 72 hours)" : "";
                    const reason = isExpired
                      ? `${adPlatformLabel} OAuth token expired at ${DateTime.formatIso(DateTime.makeUnsafe(expiresAtMs))}.${refreshSuffix} Reconnect to resume spend sync and approved Change Sheets.`
                      : `${adPlatformLabel} OAuth token expires on ${DateTime.formatIso(DateTime.makeUnsafe(expiresAtMs))}${within72hSuffix}.${refreshSuffix} Reconnect before spend sync pauses.`;

                    return {
                      beforeRow,
                      idempotencyKeyFor: (to) => `${alertKey}-${todayBucket}-${to}`,
                      platform: adNetwork,
                      reason,
                      reconnectUrl,
                    } satisfies PendingOwnerAlert;
                  }
                }

                return null;
              }),
            );

            if (pendingAlert !== null) {
              yield* deliverPendingOwnerAlert(pendingAlert);
            }
            return;
          }

          if (token.accountKind !== "social" || !isSocialPlatform(token.platform)) {
            return;
          }

          const socialPlatform = token.platform;
          const leadMs = Math.min(windowMs, socialRefreshLeadMs(socialPlatform));
          const workspaceId = WorkspaceId.make(token.workspaceId);

          const pendingAlert = yield* withSerializedAccountRefreshLock<
            PendingOwnerAlert | null,
            | OperationalStore
            | ServerConfig
            | TokenVault
            | PublicHttp
            | typeof PealApi.Client.Identifier
          >(
            token.accountRefId,
            maybeSql,
            null,
            Effect.gen(function* () {
              const beforeRow = yield* getCurrentEncryptedRow(store, token.accountRefId);
              if (
                beforeRow === null ||
                beforeRow.expiresAtMs === null ||
                beforeRow.accountKind !== "social" ||
                beforeRow.platform !== socialPlatform ||
                beforeRow.workspaceId !== token.workspaceId
              ) {
                return null;
              }

              const nowMs = yield* Clock.currentTimeMillis;
              const todayBucket = String(Math.floor(nowMs / 86_400_000));
              const refreshOutcome = yield* attemptSocialTokenRefresh(
                token,
                beforeRow,
                socialPlatform,
                nowMs,
                leadMs,
                headers,
              );
              if (
                refreshOutcome.kind === "healthy_skip" ||
                refreshOutcome.kind === "disconnected_purged"
              ) {
                return null;
              }
              if (refreshOutcome.kind === "refreshed") {
                refreshedCount += 1;
                return null;
              }

              const preMarkRow = yield* getCurrentEncryptedRow(store, beforeRow.accountRefId);
              if (preMarkRow === null || !isSameEncryptedCredential(beforeRow, preMarkRow)) {
                return null;
              }

              const expiresAtMs = refreshOutcome.expiresAtMs;
              const expiryDayBucket = String(Math.floor(expiresAtMs / 86_400_000));
              const refreshFailed = refreshOutcome.kind === "failed";
              if (refreshFailed) {
                refreshFailedCount += 1;
              }

              const socialAccountId = SocialAccountId.make(beforeRow.accountRefId);
              const refreshSuffix = refreshFailed ? " Automatic token refresh failed." : "";

              const healDomainIfSuperseded = Effect.gen(function* () {
                const postMarkRow = yield* getCurrentEncryptedRow(store, beforeRow.accountRefId);
                if (postMarkRow === null) {
                  return true;
                }
                if (!isSameEncryptedCredential(beforeRow, postMarkRow)) {
                  const healNowMs = yield* Clock.currentTimeMillis;
                  if (isRowHealthyAt(postMarkRow, healNowMs, leadMs)) {
                    yield* peal
                      .RefreshSocialAccountToken(
                        new RefreshSocialAccountToken({
                          socialAccountId,
                          tokenExpiresAt:
                            postMarkRow.expiresAtMs !== null
                              ? DateTime.makeUnsafe(postMarkRow.expiresAtMs)
                              : null,
                          vaultRef: `vault:${beforeRow.workspaceId}:${beforeRow.accountRefId}`,
                          workspaceId,
                        }),
                        { headers },
                      )
                      .pipe(
                        catchAndWarnWorkerFailure({
                          entityId: beforeRow.accountRefId,
                          message: `Failed to heal domain expiry after concurrent ${socialPlatform} token rotation`,
                          operation: "refresh_social_account_domain",
                          worker: "token-health",
                          workspaceId: beforeRow.workspaceId,
                        }),
                      );
                  }

                  return true;
                }

                return false;
              });

              if (expiresAtMs <= nowMs) {
                expiredCount += 1;
                const alertKey = `social-expired:${beforeRow.accountRefId}:${expiryDayBucket}`;
                const shouldMark = yield* store
                  .recordTokenAlertIfNew({
                    accountRefId: beforeRow.accountRefId,
                    alertKey,
                    cooldownMs: ALERT_COOLDOWN_MS,
                    workspaceId: beforeRow.workspaceId,
                  })
                  .pipe(
                    orElseWarnWorkerFailure({
                      entityId: beforeRow.accountRefId,
                      fallback: () => true,
                      message: "Failed to record expired social token alert dedupe key",
                      operation: "record_token_alert",
                      worker: "token-health",
                      workspaceId: beforeRow.workspaceId,
                    }),
                  );

                if (shouldMark) {
                  const markCheckRow = yield* getCurrentEncryptedRow(store, beforeRow.accountRefId);
                  if (
                    markCheckRow === null ||
                    !isSameEncryptedCredential(beforeRow, markCheckRow)
                  ) {
                    return null;
                  }

                  yield* peal
                    .MarkNeedsReconnect(
                      new MarkNeedsReconnect({
                        reason: `OAuth access token expired at ${DateTime.formatIso(DateTime.makeUnsafe(expiresAtMs))}.${refreshSuffix}`,
                        socialAccountId,
                        workspaceId,
                      }),
                      { headers },
                    )
                    .pipe(
                      catchAndWarnWorkerFailure({
                        entityId: beforeRow.accountRefId,
                        message: "Failed to mark expired social account as needsReconnect",
                        operation: "mark_needs_reconnect",
                        worker: "token-health",
                        workspaceId: beforeRow.workspaceId,
                      }),
                    );
                  yield* healDomainIfSuperseded;
                }

                return null;
              }

              expiringSoonCount += 1;
              yield* peal
                .MarkTokenExpiringSoon(
                  new MarkTokenExpiringSoon({
                    expiresAt: DateTime.makeUnsafe(expiresAtMs),
                    socialAccountId,
                    workspaceId,
                  }),
                  { headers },
                )
                .pipe(
                  catchAndWarnWorkerFailure({
                    entityId: beforeRow.accountRefId,
                    message: "Failed to mark social account as expiringSoon",
                    operation: "mark_token_expiring_soon",
                    worker: "token-health",
                    workspaceId: beforeRow.workspaceId,
                  }),
                );

              const supersededAfterMark = yield* healDomainIfSuperseded;
              if (supersededAfterMark) {
                return null;
              }

              const within72h = expiresAtMs <= nowMs + THREE_DAYS_MS;
              if (refreshFailed || within72h) {
                const preAlertRow = yield* getCurrentEncryptedRow(store, beforeRow.accountRefId);
                if (preAlertRow === null || !isSameEncryptedCredential(beforeRow, preAlertRow)) {
                  return null;
                }

                const alertKey = `social-expiring-3d:${beforeRow.accountRefId}:${expiryDayBucket}`;
                const shouldAlert = yield* store
                  .recordTokenAlertIfNew({
                    accountRefId: beforeRow.accountRefId,
                    alertKey,
                    cooldownMs: ALERT_COOLDOWN_MS,
                    workspaceId: beforeRow.workspaceId,
                  })
                  .pipe(
                    orElseWarnWorkerFailure({
                      entityId: beforeRow.accountRefId,
                      fallback: () => false,
                      message: "Failed to record expiring social token alert dedupe key",
                      operation: "record_token_alert",
                      worker: "token-health",
                      workspaceId: beforeRow.workspaceId,
                    }),
                  );

                if (!shouldAlert) {
                  return null;
                }

                const reconnectUrl = `${appBase}/${encodeURIComponent(beforeRow.workspaceId)}/settings/connections?reconnect=${encodeURIComponent(beforeRow.accountRefId)}`;
                const within72hSuffix = within72h ? " (within 72 hours)" : "";

                return {
                  beforeRow,
                  idempotencyKeyFor: (to) =>
                    `token-expiring-3d-${beforeRow.accountRefId}-${expiryDayBucket}-${todayBucket}-${to}`,
                  platform: socialPlatform,
                  reason: `OAuth token expires on ${DateTime.formatIso(DateTime.makeUnsafe(expiresAtMs))}${within72hSuffix}.${refreshSuffix} Reconnect before scheduled posts run.`,
                  reconnectUrl,
                } satisfies PendingOwnerAlert;
              }

              return null;
            }),
          );

          if (pendingAlert !== null) {
            yield* deliverPendingOwnerAlert(pendingAlert);
          }
        }),
      { concurrency: 6, discard: true },
    );

    return {
      adAccountsAlerted,
      expiredCount,
      expiringSoonCount,
      refreshedCount,
      refreshFailedCount,
      scannedCount: tokens.length,
    };
  });
