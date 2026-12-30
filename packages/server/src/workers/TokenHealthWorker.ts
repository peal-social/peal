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
import * as Duration from "effect/Duration";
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
import type { EncryptedOAuthTokenRecord, OperationalStoreError } from "../db/OperationalStore.ts";
import { OperationalStore } from "../db/OperationalStore.ts";
import {
  canAutoRefreshAdToken,
  canAutoRefreshSocialToken,
  refreshAdOAuthToken,
  refreshSocialOAuthToken,
} from "../http/OAuthConnectRoutes.ts";
import { accessEndReason } from "../mail/AccessEndReason.ts";
import { Mailer } from "../mail/Mailer.ts";
import { takeOwnerMail } from "../mail/UserMail.ts";
import { workspaceDisplayName } from "../mail/WorkspaceDisplayName.ts";
import type { PublicHttp } from "../outbound/PublicHttp.ts";
import { releasePostgresAdvisoryLock } from "../shared/AdvisoryLock.ts";
import { isIndependentBlueskyServer } from "../shared/BlueskyServers.ts";
import { isAdNetwork, isSocialPlatform } from "../shared/ServerHelpers.ts";
import {
  catchAndWarnWorkerFailure,
  formatTaggedError,
  isolateWorkerItemDefect,
  orElseWarnWorkerFailure,
  warnWorkerFailure,
} from "./WorkerMetrics.ts";

const SEVEN_DAYS_MS = 7 * 24 * 60 * 60 * 1000;
const THREE_DAYS_MS = 3 * 24 * 60 * 60 * 1000;
const SIX_HOURS_MS = 6 * 60 * 60 * 1000;
const FORTY_FIVE_MINUTES_MS = 45 * 60 * 1000;
const THIRTY_MINUTES_MS = 30 * 60 * 1000;
const ALERT_COOLDOWN_MS = 72 * 60 * 60 * 1000;
/** How long Peal waits before it asks again about an ended login the provider refused to renew. */
const REFUSED_REFRESH_RETRY_MS = 24 * 60 * 60 * 1000;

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

/**
 * Bounds how many OAuth token refreshes hold a reserved Postgres advisory-lock connection at once,
 * so a burst of lapsed logins across concurrent publishing slots never exhausts the shared
 * 24-connection Postgres pool. Separate permits for independent Bluesky servers keep slow
 * self-hosted PDS instances from delaying refreshes for standard platforms (4 + 2 = at most 6
 * reserved lock connections, leaving at least half of the pool free for API reads and writes).
 */
export interface TokenRefreshSlotLimits {
  readonly independent: Semaphore.Semaphore;
  readonly platform: Semaphore.Semaphore;
}

const MAX_CONCURRENT_PLATFORM_REFRESHES = 4;
const MAX_CONCURRENT_INDEPENDENT_REFRESHES = 2;

const defaultTokenRefreshSlotLimits: TokenRefreshSlotLimits = {
  independent: Semaphore.makeUnsafe(MAX_CONCURRENT_INDEPENDENT_REFRESHES),
  platform: Semaphore.makeUnsafe(MAX_CONCURRENT_PLATFORM_REFRESHES),
};

/**
 * Per-runtime token refresh concurrency bounds. Defaults to process-wide semaphores so production
 * callers need no extra layer while isolated runtimes and tests can provide fresh permits.
 */
export const TokenRefreshSlotLimitStore = Context.Reference<TokenRefreshSlotLimits>(
  "Peal/TokenHealth/TokenRefreshSlotLimitStore",
  {
    defaultValue: () => defaultTokenRefreshSlotLimits,
  },
);

const withSerializedAccountRefreshLock = <A, R>(
  accountRefId: string,
  maybeSql: Option.Option<SqlClient>,
  onLockContended: A,
  effect: Effect.Effect<A, never, R>,
  isIndependent = false,
): Effect.Effect<A, never, R> =>
  Effect.gen(function* () {
    const slotLimits = yield* TokenRefreshSlotLimitStore;
    const refreshSlots = isIndependent ? slotLimits.independent : slotLimits.platform;

    return yield* withInProcessAccountLock(
      accountRefId,
      refreshSlots.withPermits(1)(
        Option.isNone(maybeSql)
          ? effect
          : Effect.scoped(
              Effect.gen(function* () {
                const sql = maybeSql.value;
                const connection = yield* sql.reserve;
                const lockKey = `peal_token_refresh:${accountRefId}`;
                const onConn = <B, E>(query: Effect.Effect<B, E>) =>
                  query.pipe(Effect.provideService(sql.transactionService, [connection, 0]));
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
      ),
    );
  });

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
  /** Refreshes tried in this scan that failed. A refusal from an earlier scan isn't counted again. */
  readonly refreshFailedCount: number;
  readonly scannedCount: number;
}

type RefreshAttemptOutcome =
  | { readonly kind: "disconnected_purged" }
  | {
      readonly expiresAtMs: number;
      /** Nobody was asked this time: the refusal is one from the last day. */
      readonly isEarlierRefusal?: boolean;
      readonly isTemporary?: boolean;
      readonly kind: "failed";
    }
  | { readonly kind: "healthy_skip" }
  | { readonly expiresAtMs: number; readonly kind: "not_attempted" }
  | { readonly kind: "refreshed" };

/** 1 when a refresh was tried in this scan and failed, and 0 otherwise. */
const failuresNow = (outcome: RefreshAttemptOutcome): number =>
  outcome.kind === "failed" && outcome.isEarlierRefusal !== true ? 1 : 0;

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
  { nowMs, refreshLeadMs }: { readonly nowMs: number; readonly refreshLeadMs: number },
): boolean => row.expiresAtMs === null || row.expiresAtMs > nowMs + refreshLeadMs;

type EncryptedRowLookup =
  | { readonly _tag: "found"; readonly row: EncryptedOAuthTokenRecord }
  | { readonly _tag: "missing" }
  | { readonly _tag: "store_error"; readonly reason: string };

const SAVE_ROTATED_TOKEN_MAX_ATTEMPTS = 3;
const SAVE_ROTATED_TOKEN_BACKOFF_MS = [50, 150] as const;

const readCurrentEncryptedRow = (
  store: OperationalStore["Service"],
  accountRefId: string,
): Effect.Effect<EncryptedRowLookup> =>
  store.getEncryptedToken(accountRefId).pipe(
    Effect.result,
    Effect.flatMap((result) => {
      if (Result.isSuccess(result)) {
        return Effect.succeed<EncryptedRowLookup>(
          result.success === null ? { _tag: "missing" } : { _tag: "found", row: result.success },
        );
      }

      const formatted = formatTaggedError(result.failure);

      return warnWorkerFailure({
        entityId: accountRefId,
        errorTag: formatted.errorTag,
        message: "Failed to re-read encrypted OAuth token row during token health check",
        operation: "get_encrypted_token",
        reason: formatted.reason,
        worker: "token-health",
      }).pipe(
        Effect.as<EncryptedRowLookup>({
          _tag: "store_error",
          reason: formatted.reason,
        }),
      );
    }),
  );

/** Writes the rotated pair over `baseRow`, or answers `false` when that row is no longer there. */
const persistRotatedTokenWithRetry = (
  store: OperationalStore["Service"],
  baseRow: EncryptedOAuthTokenRecord,
  record: EncryptedOAuthTokenRecord,
): Effect.Effect<Result.Result<boolean, OperationalStoreError>> =>
  Effect.gen(function* () {
    let lastResult: Result.Result<boolean, OperationalStoreError> = Result.succeed(false);

    for (let attempt = 0; attempt < SAVE_ROTATED_TOKEN_MAX_ATTEMPTS; attempt += 1) {
      lastResult = yield* store
        .replaceEncryptedToken(record, baseRow.accessTokenCiphertext)
        .pipe(Effect.result);
      if (Result.isSuccess(lastResult)) {
        return lastResult;
      }

      const delayMs = SAVE_ROTATED_TOKEN_BACKOFF_MS[attempt];
      if (delayMs !== undefined) {
        yield* Effect.sleep(Duration.millis(delayMs));
      }
    }

    return lastResult;
  });

interface RotatedTokenPayload {
  readonly accessToken: Redacted.Redacted<string>;
  readonly expiresAtMs: number | null;
  readonly oauthClientId?: string | null;
  readonly providerUserId?: string | null;
  readonly refreshToken: Redacted.Redacted<string> | null;
  readonly scopes?: string;
}

type GuardedRowCheck =
  | { readonly _tag: "proceed"; readonly baseRow: EncryptedOAuthTokenRecord }
  | { readonly _tag: "stop"; readonly outcome: RefreshAttemptOutcome };

const checkRotationRowGuard = (
  store: OperationalStore["Service"],
  beforeRow: EncryptedOAuthTokenRecord,
): Effect.Effect<GuardedRowCheck> =>
  readCurrentEncryptedRow(store, beforeRow.accountRefId).pipe(
    Effect.map((lookup): GuardedRowCheck => {
      if (lookup._tag === "missing") {
        return { _tag: "stop", outcome: { kind: "disconnected_purged" } };
      }
      if (lookup._tag === "found" && !isSameEncryptedCredential(beforeRow, lookup.row)) {
        return { _tag: "stop", outcome: { kind: "healthy_skip" } };
      }
      return {
        _tag: "proceed",
        baseRow: lookup._tag === "found" ? lookup.row : beforeRow,
      };
    }),
  );

const encryptRotatedTokenPair = (input: {
  readonly beforeRow: EncryptedOAuthTokenRecord;
  readonly encryptOp: string;
  readonly label: string;
  readonly masterSecret: string;
  readonly rotated: RotatedTokenPayload;
}): Effect.Effect<{
  readonly accessCiphertext: string;
  readonly refreshCiphertext: string | null;
} | null> =>
  Effect.gen(function* () {
    const accessRes = yield* encryptSecret(
      input.masterSecret,
      Redacted.value(input.rotated.accessToken),
    ).pipe(Effect.result);
    if (Result.isFailure(accessRes)) {
      yield* warnWorkerFailure({
        entityId: input.beforeRow.accountRefId,
        errorTag: accessRes.failure._tag,
        message: `Failed to encrypt rotated ${input.label} access token`,
        operation: input.encryptOp,
        reason: accessRes.failure.reason,
        worker: "token-health",
        workspaceId: input.beforeRow.workspaceId,
      });
      return null;
    }

    const refreshRes =
      input.rotated.refreshToken !== null
        ? yield* encryptSecret(input.masterSecret, Redacted.value(input.rotated.refreshToken)).pipe(
            Effect.result,
          )
        : Result.succeed<string | null>(null);
    if (Result.isFailure(refreshRes)) {
      yield* warnWorkerFailure({
        entityId: input.beforeRow.accountRefId,
        errorTag: refreshRes.failure._tag,
        message: `Failed to encrypt rotated ${input.label} refresh token`,
        operation: input.encryptOp,
        reason: refreshRes.failure.reason,
        worker: "token-health",
        workspaceId: input.beforeRow.workspaceId,
      });
      return null;
    }

    return {
      accessCiphertext: accessRes.success,
      refreshCiphertext: refreshRes.success,
    };
  });

type UninterruptibleRotationOutcome<T extends RotatedTokenPayload> =
  | { readonly _tag: "done"; readonly outcome: RefreshAttemptOutcome }
  | {
      readonly _tag: "persisted";
      readonly accessCiphertext: string;
      readonly rotated: T;
    };

/** A new login has a new expiry, so an account that's connected again starts without a refusal. */
const refusedRefreshKey = (accountRefId: string, expiresAtMs: number): string =>
  `refresh-refused:${accountRefId}:${String(expiresAtMs)}`;

/** When this can't be read, Peal asks the provider as usual. */
const wasRefusedRecently = (
  store: OperationalStore["Service"],
  row: EncryptedOAuthTokenRecord,
  expiresAtMs: number,
): Effect.Effect<boolean> =>
  store
    .hasRecentTokenAlert({
      alertKey: refusedRefreshKey(row.accountRefId, expiresAtMs),
      withinMs: REFUSED_REFRESH_RETRY_MS,
    })
    .pipe(
      orElseWarnWorkerFailure({
        entityId: row.accountRefId,
        fallback: () => false,
        message: "Failed to read the last refused token refresh",
        operation: "read_refused_refresh",
        worker: "token-health",
        workspaceId: row.workspaceId,
      }),
    );

const recordRefusedRefresh = (
  store: OperationalStore["Service"],
  row: EncryptedOAuthTokenRecord,
  expiresAtMs: number,
): Effect.Effect<void> =>
  store
    .recordTokenAlertIfNew({
      accountRefId: row.accountRefId,
      alertKey: refusedRefreshKey(row.accountRefId, expiresAtMs),
      cooldownMs: REFUSED_REFRESH_RETRY_MS,
      workspaceId: row.workspaceId,
    })
    .pipe(
      Effect.asVoid,
      catchAndWarnWorkerFailure({
        entityId: row.accountRefId,
        message: "Failed to record a refused token refresh",
        operation: "record_refused_refresh",
        worker: "token-health",
        workspaceId: row.workspaceId,
      }),
    );

const handleFailedTokenRefresh = (input: {
  readonly beforeRow: EncryptedOAuthTokenRecord;
  readonly code: string;
  readonly effectiveExpiresAtMs: number;
  readonly label: string;
  readonly reason: string;
  readonly refreshOp: string;
  readonly store: OperationalStore["Service"];
}): Effect.Effect<RefreshAttemptOutcome> =>
  Effect.gen(function* () {
    yield* warnWorkerFailure({
      entityId: input.beforeRow.accountRefId,
      errorTag: input.code,
      message: `Failed to refresh ${input.label} OAuth token`,
      operation: input.refreshOp,
      reason: input.reason,
      worker: "token-health",
      workspaceId: input.beforeRow.workspaceId,
    });

    if (input.code === "credential_store_error") {
      return { kind: "healthy_skip" };
    }

    const failGuard = yield* checkRotationRowGuard(input.store, input.beforeRow);
    if (failGuard._tag === "stop") {
      return failGuard.outcome;
    }

    const expiresAtMs = input.effectiveExpiresAtMs;
    if (input.code === "unavailable") {
      return { expiresAtMs, isTemporary: true, kind: "failed" };
    }
    // Until the login ends, the next scans keep trying: a post may still go out in time.
    const nowMs = yield* Clock.currentTimeMillis;
    if (input.code === "refused" && expiresAtMs <= nowMs) {
      yield* recordRefusedRefresh(input.store, input.beforeRow, expiresAtMs);
    }

    const kind = ["http_error", "invalid_response", "refused"].includes(input.code)
      ? "failed"
      : "not_attempted";
    return { expiresAtMs, kind };
  });

interface TokenRotationInput<T extends RotatedTokenPayload, R> {
  readonly beforeRow: EncryptedOAuthTokenRecord;
  readonly effectiveExpiresAtMs: number;
  readonly encryptOp: string;
  readonly label: string;
  readonly masterSecret: string;
  readonly persistOp: string;
  readonly refreshEffect: Effect.Effect<T, { readonly code: string; readonly reason: string }, R>;
  readonly refreshOp: string;
  readonly store: OperationalStore["Service"];
}

const executeUninterruptibleTokenRotation = <T extends RotatedTokenPayload, R>(
  input: TokenRotationInput<T, R>,
): Effect.Effect<UninterruptibleRotationOutcome<T>, never, R> =>
  Effect.uninterruptible(
    Effect.gen(function* () {
      const refreshResult = yield* input.refreshEffect.pipe(Effect.result);
      if (Result.isFailure(refreshResult)) {
        const outcome = yield* handleFailedTokenRefresh({
          beforeRow: input.beforeRow,
          code: refreshResult.failure.code,
          effectiveExpiresAtMs: input.effectiveExpiresAtMs,
          label: input.label,
          reason: refreshResult.failure.reason,
          refreshOp: input.refreshOp,
          store: input.store,
        });
        return { _tag: "done" as const, outcome };
      }

      const rotated = refreshResult.success;
      const preEncryptGuard = yield* checkRotationRowGuard(input.store, input.beforeRow);
      if (preEncryptGuard._tag === "stop") {
        return { _tag: "done" as const, outcome: preEncryptGuard.outcome };
      }

      const encrypted = yield* encryptRotatedTokenPair({
        beforeRow: input.beforeRow,
        encryptOp: input.encryptOp,
        label: input.label,
        masterSecret: input.masterSecret,
        rotated,
      });
      if (encrypted === null) {
        return {
          _tag: "done" as const,
          outcome: { expiresAtMs: input.effectiveExpiresAtMs, kind: "failed" as const },
        };
      }

      const preWriteGuard = yield* checkRotationRowGuard(input.store, input.beforeRow);
      if (preWriteGuard._tag === "stop") {
        return { _tag: "done" as const, outcome: preWriteGuard.outcome };
      }

      const baseRow = preWriteGuard.baseRow;
      const persisted = yield* persistRotatedTokenWithRetry(input.store, baseRow, {
        ...baseRow,
        accessTokenCiphertext: encrypted.accessCiphertext,
        expiresAtMs: rotated.expiresAtMs,
        oauthClientId: rotated.oauthClientId ?? baseRow.oauthClientId ?? null,
        providerUserId: rotated.providerUserId ?? baseRow.providerUserId ?? null,
        refreshTokenCiphertext: encrypted.refreshCiphertext,
        ...(rotated.scopes !== undefined ? { scopes: rotated.scopes } : {}),
      });

      if (Result.isFailure(persisted)) {
        const formatted = formatTaggedError(persisted.failure);
        yield* warnWorkerFailure({
          entityId: input.beforeRow.accountRefId,
          errorTag: formatted.errorTag,
          message: `Failed to persist rotated ${input.label} OAuth token`,
          operation: input.persistOp,
          reason: formatted.reason,
          worker: "token-health",
          workspaceId: input.beforeRow.workspaceId,
        });

        return {
          _tag: "done" as const,
          outcome: { expiresAtMs: input.effectiveExpiresAtMs, kind: "failed" as const },
        };
      }

      if (!persisted.success) {
        // Disconnected or reconnected since the last look, unless a retry already wrote our pair.
        const current = yield* readCurrentEncryptedRow(input.store, baseRow.accountRefId);
        if (
          current._tag !== "found" ||
          current.row.accessTokenCiphertext !== encrypted.accessCiphertext
        ) {
          const kind = current._tag === "missing" ? "disconnected_purged" : "healthy_skip";

          return { _tag: "done" as const, outcome: { kind } as const };
        }
      }

      return {
        _tag: "persisted" as const,
        accessCiphertext: encrypted.accessCiphertext,
        rotated,
      };
    }),
  );

const rotateUnlessRefused = <T extends RotatedTokenPayload, R>(
  input: TokenRotationInput<T, R>,
): Effect.Effect<UninterruptibleRotationOutcome<T>, never, R> =>
  Effect.gen(function* () {
    const isRefused = yield* wasRefusedRecently(
      input.store,
      input.beforeRow,
      input.effectiveExpiresAtMs,
    );
    if (isRefused) {
      return {
        _tag: "done" as const,
        outcome: {
          expiresAtMs: input.effectiveExpiresAtMs,
          isEarlierRefusal: true,
          kind: "failed" as const,
        },
      };
    }

    return yield* executeUninterruptibleTokenRotation(input);
  });

const getCurrentEncryptedRow = (
  store: OperationalStore["Service"],
  accountRefId: string,
): Effect.Effect<EncryptedOAuthTokenRecord | null> =>
  readCurrentEncryptedRow(store, accountRefId).pipe(
    Effect.map((lookup) => (lookup._tag === "found" ? lookup.row : null)),
  );

const attemptAdTokenRefresh = (
  token: EncryptedOAuthTokenRecord,
  {
    beforeRow,
    network,
    nowMs,
    refreshLeadMs,
  }: {
    readonly beforeRow: EncryptedOAuthTokenRecord;
    readonly network: AdNetwork;
    readonly nowMs: number;
    readonly refreshLeadMs: number;
  },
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

    const rotationOutcome = yield* rotateUnlessRefused({
      beforeRow,
      effectiveExpiresAtMs,
      encryptOp: "encrypt_rotated_ad_token",
      label: `${network} ad`,
      masterSecret: Redacted.value(config.encryptionKey),
      persistOp: "persist_rotated_ad_token",
      refreshEffect: refreshAdOAuthToken(stored),
      refreshOp: "refresh_ad_token",
      store,
    });

    return rotationOutcome._tag === "done" ? rotationOutcome.outcome : { kind: "refreshed" };
  });

const attemptSocialTokenRefresh = (
  token: EncryptedOAuthTokenRecord,
  {
    beforeRow,
    platform,
    nowMs,
    refreshLeadMs,
    headers,
  }: {
    readonly beforeRow: EncryptedOAuthTokenRecord;
    readonly platform: SocialPlatform;
    readonly nowMs: number;
    readonly refreshLeadMs: number;
    readonly headers: Readonly<Record<string, string>>;
  },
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

    const persistOutcome = yield* rotateUnlessRefused({
      beforeRow,
      effectiveExpiresAtMs,
      encryptOp: "encrypt_rotated_social_token",
      label: `${platform} social`,
      masterSecret: Redacted.value(config.encryptionKey),
      persistOp: "persist_rotated_social_token",
      refreshEffect: refreshSocialOAuthToken(stored),
      refreshOp: "refresh_social_token",
      store,
    });

    if (persistOutcome._tag === "done") {
      return persistOutcome.outcome;
    }

    const { accessCiphertext, rotated } = persistOutcome;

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
        afterDisconnectRow.accessTokenCiphertext === accessCiphertext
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
      afterDomainRow.accessTokenCiphertext !== accessCiphertext &&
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
 * Renews an account's login now, because a post needs it before the next scan. `refused` means that
 * the login can't be renewed. `unavailable` means that nobody knows yet.
 */
export const renewSocialLogin = (input: {
  readonly accountRefId: string;
  readonly headers: Readonly<Record<string, string>>;
  /** A login that lasts longer than this is left as it is. */
  readonly neededForMs: number;
  /** Optional Bluesky service URL so independent PDS refreshes use their own bounded permits. */
  readonly serviceUrl?: string | null;
}): Effect.Effect<
  "refused" | "renewed" | "unavailable",
  never,
  OperationalStore | ServerConfig | TokenVault | PublicHttp | typeof PealApi.Client.Identifier
> =>
  Effect.gen(function* () {
    const store = yield* OperationalStore;
    const maybeSql = yield* Effect.serviceOption(SqlClient);
    const outcome = yield* withSerializedAccountRefreshLock<
      RefreshAttemptOutcome | null,
      OperationalStore | ServerConfig | TokenVault | PublicHttp | typeof PealApi.Client.Identifier
    >(
      input.accountRefId,
      maybeSql,
      null,
      Effect.gen(function* () {
        const row = yield* getCurrentEncryptedRow(store, input.accountRefId);
        if (row === null || row.accountKind !== "social" || !isSocialPlatform(row.platform)) {
          return null;
        }
        const nowMs = yield* Clock.currentTimeMillis;

        return yield* attemptSocialTokenRefresh(row, {
          beforeRow: row,
          platform: row.platform,
          nowMs,
          refreshLeadMs: input.neededForMs,
          headers: input.headers,
        });
      }),
      isIndependentBlueskyServer(input.serviceUrl),
    );
    if (outcome?.kind === "refreshed") {
      return "renewed";
    }

    return outcome?.kind === "not_attempted" ||
      (outcome?.kind === "failed" && outcome.isTemporary !== true)
      ? "refused"
      : "unavailable";
  });

/** `independent` covers the Bluesky accounts on servers Bluesky does not run, `platforms` the rest. */
export type TokenHealthServers = "all" | "independent" | "platforms";

/**
 * Proactive OAuth token-health worker:
 * - Scans encrypted social AND ad account tokens expiring within 7 days (or already expired)
 * - Uses per-platform refresh lead windows (30m Google/YouTube, 45m X/Bluesky, 6h TikTok, 7d LinkedIn/Meta/Threads)
 *   so short-lived tokens rotate before expiry without thrashing single-use refresh tokens on every 15m tick
 * - Emits `RefreshSocialAccountToken` when a social token rotates cleanly (returning status to `active`)
 * - Asks at most once a day about a login that has ended and that the provider refused to renew
 * - Only marks `needsReconnect` / `expiringSoon` and emails owners once per 72h window when no refresh
 *   token exists, client credentials are unconfigured, or refresh fails
 */
export const runTokenHealthOnce = ({
  servers = "all",
  windowMs = SEVEN_DAYS_MS,
}: {
  readonly servers?: TokenHealthServers;
  readonly windowMs?: number;
} = {}): Effect.Effect<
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
    const [expiring, headers] = yield* Effect.all(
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

    const tokens = expiring.filter(
      (token) =>
        servers === "all" ||
        isIndependentBlueskyServer(token.serviceUrl) === (servers === "independent"),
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

              const allowed = yield* takeOwnerMail({
                billingEnabled: config.billingEnabled,
                sort: "connection",
                store,
                to,
                workspaceId: alert.beforeRow.workspaceId,
              });
              if (!allowed) {
                return;
              }

              yield* mailer.send({
                email: {
                  connectionHandle: alert.beforeRow.handle,
                  kind: "accountReconnectRequired",
                  platform: alert.platform,
                  reason: alert.reason,
                  reconnectUrl: alert.reconnectUrl,
                  workspaceName: yield* workspaceDisplayName(alert.beforeRow.workspaceId),
                },
                idempotencyKey: alert.idempotencyKeyFor(to),
                to,
              });
            }).pipe(
              catchAndWarnWorkerFailure({
                entityId: alert.beforeRow.accountRefId,
                message: "Failed to send token reconnect alert email",
                operation: "send_token_alert_email",
                worker: "token-health",
                workspaceId: alert.beforeRow.workspaceId,
              }),
            ),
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
                const refreshOutcome = yield* attemptAdTokenRefresh(token, {
                  beforeRow,
                  network: adNetwork,
                  nowMs,
                  refreshLeadMs: leadMs,
                });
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
                refreshFailedCount += failuresNow(refreshOutcome);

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
                    const reason = `${accessEndReason({
                      endsAt: DateTime.makeUnsafe(expiresAtMs),
                      isEnded: isExpired,
                      renewalFailed: refreshFailed,
                    })} ${
                      isExpired
                        ? "Peal can't update spend or run approved changes until you reconnect."
                        : "After that, Peal can't update spend or run approved changes."
                    }`;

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
              const refreshOutcome = yield* attemptSocialTokenRefresh(token, {
                beforeRow,
                platform: socialPlatform,
                nowMs,
                refreshLeadMs: leadMs,
                headers,
              });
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
              refreshFailedCount += failuresNow(refreshOutcome);

              const socialAccountId = SocialAccountId.make(beforeRow.accountRefId);

              const healDomainIfSuperseded = Effect.gen(function* () {
                const postMarkRow = yield* getCurrentEncryptedRow(store, beforeRow.accountRefId);
                if (postMarkRow === null) {
                  return true;
                }
                if (!isSameEncryptedCredential(beforeRow, postMarkRow)) {
                  const healNowMs = yield* Clock.currentTimeMillis;
                  if (isRowHealthyAt(postMarkRow, { nowMs: healNowMs, refreshLeadMs: leadMs })) {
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
                        reason: accessEndReason({
                          endsAt: DateTime.makeUnsafe(expiresAtMs),
                          isEnded: true,
                          renewalFailed: refreshFailed,
                        }),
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
              const connectionsBeforeMark = yield* peal.WorkspaceConnections.get(workspaceId, {
                headers,
              }).pipe(Effect.orElseSucceed(() => null));
              const statusBeforeMark =
                connectionsBeforeMark?.connections[beforeRow.accountRefId]?.status;
              const confirmedActiveBeforeMark =
                connectionsBeforeMark !== null && statusBeforeMark === "active";
              const alreadyNeedsReconnect =
                connectionsBeforeMark !== null && statusBeforeMark === "needsReconnect";

              const markedExpiringSoon = yield* peal
                .MarkTokenExpiringSoon(
                  new MarkTokenExpiringSoon({
                    expiresAt: DateTime.makeUnsafe(expiresAtMs),
                    socialAccountId,
                    workspaceId,
                  }),
                  { headers },
                )
                .pipe(
                  Effect.as(true),
                  orElseWarnWorkerFailure({
                    entityId: beforeRow.accountRefId,
                    fallback: () => false,
                    message: "Failed to mark social account as expiringSoon",
                    operation: "mark_token_expiring_soon",
                    worker: "token-health",
                    workspaceId: beforeRow.workspaceId,
                  }),
                );

              const willTriggerExpiringSoonPolicy = confirmedActiveBeforeMark && markedExpiringSoon;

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

                // If `MarkTokenExpiringSoon` just transitioned the account from `active` to
                // `expiringSoon`, `TokenExpiryAlerting` policy already dispatches the reconnect
                // email — skip the worker's duplicate email while keeping the 72h cooldown armed.
                // Likewise, if the account is already `needsReconnect`, the owner was already alerted.
                if (!shouldAlert || willTriggerExpiringSoonPolicy || alreadyNeedsReconnect) {
                  return null;
                }

                const reconnectUrl = `${appBase}/${encodeURIComponent(beforeRow.workspaceId)}/settings/connections?reconnect=${encodeURIComponent(beforeRow.accountRefId)}`;

                return {
                  beforeRow,
                  idempotencyKeyFor: (to) =>
                    `token-expiring-3d-${beforeRow.accountRefId}-${expiryDayBucket}-${todayBucket}-${to}`,
                  platform: socialPlatform,
                  reason: accessEndReason({
                    endsAt: DateTime.makeUnsafe(expiresAtMs),
                    isEnded: false,
                    renewalFailed: refreshFailed,
                  }),
                  reconnectUrl,
                } satisfies PendingOwnerAlert;
              }

              return null;
            }),
            isIndependentBlueskyServer(token.serviceUrl),
          );

          if (pendingAlert !== null) {
            yield* deliverPendingOwnerAlert(pendingAlert);
          }
        }).pipe(
          isolateWorkerItemDefect({
            entityId: token.accountRefId,
            fallback: () => undefined,
            message: "Unexpected defect while processing token health item",
            operation: "process_token_health_item",
            worker: "token-health",
            workspaceId: token.workspaceId,
          }),
        ),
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
