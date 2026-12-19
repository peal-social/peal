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
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Match from "effect/Match";
import * as Option from "effect/Option";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import { SqlClient } from "effect/sql/SqlClient";
import * as SqlSchema from "effect/sql/SqlSchema";
import { AuthService } from "../auth/AuthService.ts";
import { TokenVault } from "../auth/TokenVault.ts";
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
import { isAdNetwork, isSocialPlatform } from "../shared/ServerHelpers.ts";

const SEVEN_DAYS_MS = 7 * 24 * 60 * 60 * 1000;
const THREE_DAYS_MS = 3 * 24 * 60 * 60 * 1000;
const SIX_HOURS_MS = 6 * 60 * 60 * 1000;
const FORTY_FIVE_MINUTES_MS = 45 * 60 * 1000;
const THIRTY_MINUTES_MS = 30 * 60 * 1000;
const ALERT_COOLDOWN_MS = 72 * 60 * 60 * 1000;

interface AccountRefreshLockEntry {
  readonly semaphore: Semaphore.Semaphore;
  waiters: number;
}

const accountRefreshLocks = new Map<string, AccountRefreshLockEntry>();

const withInProcessAccountLock = <A, E, R>(
  accountKey: string,
  effect: Effect.Effect<A, E, R>,
): Effect.Effect<A, E, R> =>
  Effect.acquireUseRelease(
    Effect.sync(() => {
      let entry = accountRefreshLocks.get(accountKey);
      if (entry === undefined) {
        entry = { semaphore: Semaphore.makeUnsafe(1), waiters: 0 };
        accountRefreshLocks.set(accountKey, entry);
      }
      entry.waiters += 1;

      return entry;
    }),
    (entry) => entry.semaphore.withPermits(1)(effect),
    (entry) =>
      Effect.sync(() => {
        entry.waiters = Math.max(0, entry.waiters - 1);
        if (entry.waiters === 0 && accountRefreshLocks.get(accountKey) === entry) {
          accountRefreshLocks.delete(accountKey);
        }
      }),
  );

const AdvisoryLockRowSchema = Schema.Struct({
  locked: Schema.Boolean,
});

const withSerializedAccountRefreshLock = <R>(
  accountRefId: string,
  maybeSql: Option.Option<SqlClient>,
  effect: Effect.Effect<RefreshAttemptOutcome, never, R>,
): Effect.Effect<RefreshAttemptOutcome, never, R> =>
  withInProcessAccountLock(
    accountRefId,
    Option.isNone(maybeSql)
      ? effect
      : Effect.scoped(
          Effect.gen(function* () {
            const sql = maybeSql.value;
            const conn = yield* sql.reserve;
            const lockKey = `peal_token_refresh:${accountRefId}`;
            const onConn = <A, E>(query: Effect.Effect<A, E>) =>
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
                Effect.orElseSucceed(() => false),
              ),
              (locked) =>
                locked ? effect : Effect.succeed<RefreshAttemptOutcome>({ kind: "healthy_skip" }),
              (locked) =>
                locked
                  ? onConn(sql`SELECT pg_advisory_unlock(hashtextextended(${lockKey}, 0))`).pipe(
                      Effect.ignore,
                    )
                  : Effect.void,
            );
          }).pipe(
            Effect.catchTag("SqlError", () =>
              Effect.succeed<RefreshAttemptOutcome>({ kind: "healthy_skip" }),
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
  | { readonly kind: "failed" }
  | { readonly kind: "healthy_skip" }
  | { readonly kind: "not_attempted" }
  | { readonly kind: "refreshed" };

const isSelfExchangeSocialPlatform = (platform: SocialPlatform): boolean =>
  platform === "facebook" || platform === "instagram" || platform === "threads";

const attemptAdTokenRefresh = (
  token: EncryptedOAuthTokenRecord,
  network: AdNetwork,
  nowMs: number,
  refreshLeadMs: number,
  maybeSql: Option.Option<SqlClient>,
): Effect.Effect<RefreshAttemptOutcome, never, ServerConfig | TokenVault | PublicHttp> =>
  Effect.gen(function* () {
    // Google Ads tokens require an explicit refresh token; skip DB re-read + AES decrypt when absent.
    if (network === "google" && token.refreshTokenCiphertext === null) {
      return { kind: "not_attempted" };
    }

    return yield* withSerializedAccountRefreshLock(
      token.accountRefId,
      maybeSql,
      Effect.gen(function* () {
        const vault = yield* TokenVault;
        const stored = yield* vault
          .getAdCredential(token.accountRefId, {
            network,
            workspaceId: token.workspaceId,
          })
          .pipe(Effect.orElseSucceed(() => null));
        if (stored === null) {
          return { kind: "not_attempted" };
        }

        const effectiveExpiresAtMs = stored.expiresAtMs;
        if (effectiveExpiresAtMs === null) {
          return { kind: "healthy_skip" };
        }
        if (effectiveExpiresAtMs > nowMs + refreshLeadMs) {
          // If a concurrent tick/replica already rotated this token while we waited for the lock,
          // skip cleanly without re-evaluating or burning the rotated single-use refresh token.
          if (effectiveExpiresAtMs !== token.expiresAtMs) {
            return { kind: "healthy_skip" };
          }
          const canRefresh = yield* canAutoRefreshAdToken(stored, nowMs);

          return canRefresh ? { kind: "healthy_skip" } : { kind: "not_attempted" };
        }

        const refreshResult = yield* refreshAdOAuthToken(stored).pipe(Effect.result);
        if (Result.isFailure(refreshResult)) {
          const code = refreshResult.failure.code;

          return code === "http_error" || code === "invalid_response"
            ? { kind: "failed" }
            : { kind: "not_attempted" };
        }

        const rotated = refreshResult.success;
        const persisted = yield* vault
          .storeAdCredential({
            ...stored,
            credentials: {
              ...stored.credentials,
              accessToken: rotated.accessToken,
            },
            expiresAtMs: rotated.expiresAtMs,
            refreshToken: rotated.refreshToken,
          })
          .pipe(Effect.result);

        if (Result.isFailure(persisted)) {
          return { kind: "failed" };
        }

        return { kind: "refreshed" };
      }),
    );
  });

const attemptSocialTokenRefresh = (
  token: EncryptedOAuthTokenRecord,
  platform: SocialPlatform,
  nowMs: number,
  refreshLeadMs: number,
  headers: Readonly<Record<string, string>>,
  maybeSql: Option.Option<SqlClient>,
): Effect.Effect<
  RefreshAttemptOutcome,
  never,
  ServerConfig | TokenVault | PublicHttp | typeof PealApi.Client.Identifier
> =>
  Effect.gen(function* () {
    // Platforms without self-exchange cannot refresh without a stored refresh token; skip vault fetch + decrypt.
    if (token.refreshTokenCiphertext === null && !isSelfExchangeSocialPlatform(platform)) {
      return { kind: "not_attempted" };
    }

    return yield* withSerializedAccountRefreshLock(
      token.accountRefId,
      maybeSql,
      Effect.gen(function* () {
        const vault = yield* TokenVault;
        const peal = yield* PealApi.Client;
        const stored = yield* vault
          .getSocialCredential(token.accountRefId, {
            platform,
            workspaceId: token.workspaceId,
          })
          .pipe(Effect.orElseSucceed(() => null));
        if (stored === null) {
          return { kind: "not_attempted" };
        }

        const effectiveExpiresAtMs = stored.expiresAtMs;
        if (effectiveExpiresAtMs === null) {
          return { kind: "healthy_skip" };
        }
        if (effectiveExpiresAtMs > nowMs + refreshLeadMs) {
          if (effectiveExpiresAtMs !== token.expiresAtMs) {
            return { kind: "healthy_skip" };
          }
          const canRefresh = yield* canAutoRefreshSocialToken(stored, nowMs);

          return canRefresh ? { kind: "healthy_skip" } : { kind: "not_attempted" };
        }

        const refreshResult = yield* refreshSocialOAuthToken(stored).pipe(Effect.result);
        if (Result.isFailure(refreshResult)) {
          const code = refreshResult.failure.code;

          return code === "http_error" || code === "invalid_response"
            ? { kind: "failed" }
            : { kind: "not_attempted" };
        }

        const rotated = refreshResult.success;
        const persisted = yield* vault
          .storeSocialCredential({
            ...stored,
            credentials: {
              ...stored.credentials,
              accessToken: rotated.accessToken,
            },
            expiresAtMs: rotated.expiresAtMs,
            refreshToken: rotated.refreshToken,
            scopes: rotated.scopes ?? stored.scopes,
          })
          .pipe(Effect.result);

        if (Result.isFailure(persisted)) {
          return { kind: "failed" };
        }

        const domainResult = yield* peal
          .RefreshSocialAccountToken(
            new RefreshSocialAccountToken({
              socialAccountId: SocialAccountId.make(token.accountRefId),
              tokenExpiresAt:
                rotated.expiresAtMs !== null ? DateTime.makeUnsafe(rotated.expiresAtMs) : null,
              vaultRef: `vault:${token.workspaceId}:${token.accountRefId}`,
              workspaceId: WorkspaceId.make(token.workspaceId),
            }),
            { headers },
          )
          .pipe(Effect.result);

        if (
          Result.isFailure(domainResult) &&
          domainResult.failure._tag === "ConnectionDisconnected"
        ) {
          yield* vault.deleteCredential(token.accountRefId).pipe(Effect.ignore);

          return { kind: "disconnected_purged" };
        }

        return { kind: "refreshed" };
      }),
    );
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

    const nowMs = yield* Clock.currentTimeMillis;
    const todayBucket = String(Math.floor(nowMs / 86_400_000));
    const appBase = config.appUrl.replace(/\/+$/u, "");
    const [tokens, headers] = yield* Effect.all(
      [
        store.listExpiringTokens(windowMs).pipe(Effect.orElseSucceed(() => [])),
        auth.internalSystemHeaders("token-health-worker"),
      ],
      { concurrency: 2 },
    );

    let expiredCount = 0;
    let expiringSoonCount = 0;
    let adAccountsAlerted = 0;
    let refreshedCount = 0;
    let refreshFailedCount = 0;

    yield* Effect.forEach(
      tokens,
      (token) =>
        Effect.gen(function* () {
          if (token.expiresAtMs === null) {
            return;
          }

          const expiresAtMs = token.expiresAtMs;
          const workspaceId = WorkspaceId.make(token.workspaceId);
          const expiryDayBucket = String(Math.floor(expiresAtMs / 86_400_000));

          if (token.accountKind === "ad") {
            if (!isAdNetwork(token.platform)) {
              return;
            }

            const adNetwork = token.platform;
            const leadMs = Math.min(windowMs, adRefreshLeadMs(adNetwork));
            const refreshOutcome = yield* attemptAdTokenRefresh(
              token,
              adNetwork,
              nowMs,
              leadMs,
              maybeSql,
            );
            if (refreshOutcome.kind === "healthy_skip") {
              return;
            }
            if (refreshOutcome.kind === "refreshed") {
              refreshedCount += 1;
              return;
            }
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
                const owners = yield* store
                  .listOwnerEmails(token.workspaceId)
                  .pipe(Effect.orElseSucceed(() => [] as readonly string[]));
                const reconnectUrl = `${appBase}/${encodeURIComponent(token.workspaceId)}/ads?reconnect=${encodeURIComponent(token.accountRefId)}`;
                const adPlatformLabel = adNetwork === "google" ? "Google Ads" : "Meta Ads";
                const refreshSuffix = refreshFailed ? " Automatic token refresh failed." : "";
                const within72hSuffix = within72h ? " (within 72 hours)" : "";
                const reason = isExpired
                  ? `${adPlatformLabel} OAuth token expired at ${DateTime.formatIso(DateTime.makeUnsafe(expiresAtMs))}.${refreshSuffix} Reconnect to resume spend sync and approved Change Sheets.`
                  : `${adPlatformLabel} OAuth token expires on ${DateTime.formatIso(DateTime.makeUnsafe(expiresAtMs))}${within72hSuffix}.${refreshSuffix} Reconnect before spend sync pauses.`;

                yield* Effect.forEach(
                  owners,
                  (to) =>
                    mailer
                      .send({
                        email: {
                          connectionHandle: token.handle,
                          kind: "accountReconnectRequired",
                          platform: adNetwork,
                          reason,
                          reconnectUrl,
                          workspaceName: token.workspaceId,
                        },
                        idempotencyKey: `${alertKey}-${todayBucket}-${to}`,
                        to,
                      })
                      .pipe(Effect.ignore),
                  { concurrency: 4, discard: true },
                );
              }
            }
            return;
          }

          if (token.accountKind !== "social" || !isSocialPlatform(token.platform)) {
            return;
          }

          const socialPlatform = token.platform;
          const leadMs = Math.min(windowMs, socialRefreshLeadMs(socialPlatform));
          const refreshOutcome = yield* attemptSocialTokenRefresh(
            token,
            socialPlatform,
            nowMs,
            leadMs,
            headers,
            maybeSql,
          );
          if (
            refreshOutcome.kind === "healthy_skip" ||
            refreshOutcome.kind === "disconnected_purged"
          ) {
            return;
          }
          if (refreshOutcome.kind === "refreshed") {
            refreshedCount += 1;
            return;
          }
          const refreshFailed = refreshOutcome.kind === "failed";
          if (refreshFailed) {
            refreshFailedCount += 1;
          }

          const socialAccountId = SocialAccountId.make(token.accountRefId);
          const refreshSuffix = refreshFailed ? " Automatic token refresh failed." : "";

          if (expiresAtMs <= nowMs) {
            expiredCount += 1;
            const alertKey = `social-expired:${token.accountRefId}:${expiryDayBucket}`;
            const shouldMark = yield* store
              .recordTokenAlertIfNew({
                accountRefId: token.accountRefId,
                alertKey,
                cooldownMs: ALERT_COOLDOWN_MS,
                workspaceId: token.workspaceId,
              })
              .pipe(Effect.orElseSucceed(() => true));

            if (shouldMark) {
              yield* peal
                .MarkNeedsReconnect(
                  new MarkNeedsReconnect({
                    reason: `OAuth access token expired at ${DateTime.formatIso(DateTime.makeUnsafe(expiresAtMs))}.${refreshSuffix}`,
                    socialAccountId,
                    workspaceId,
                  }),
                  { headers },
                )
                .pipe(Effect.ignore);
            }
            return;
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
            .pipe(Effect.ignore);

          const within72h = expiresAtMs <= nowMs + THREE_DAYS_MS;
          if (refreshFailed || within72h) {
            const alertKey = `social-expiring-3d:${token.accountRefId}:${expiryDayBucket}`;
            const shouldAlert = yield* store
              .recordTokenAlertIfNew({
                accountRefId: token.accountRefId,
                alertKey,
                cooldownMs: ALERT_COOLDOWN_MS,
                workspaceId: token.workspaceId,
              })
              .pipe(Effect.orElseSucceed(() => false));

            if (!shouldAlert) {
              return;
            }

            const owners = yield* store
              .listOwnerEmails(token.workspaceId)
              .pipe(Effect.orElseSucceed(() => [] as readonly string[]));
            const reconnectUrl = `${appBase}/${encodeURIComponent(token.workspaceId)}/settings/connections?reconnect=${encodeURIComponent(token.accountRefId)}`;
            const within72hSuffix = within72h ? " (within 72 hours)" : "";

            yield* Effect.forEach(
              owners,
              (to) =>
                mailer
                  .send({
                    email: {
                      connectionHandle: token.handle,
                      kind: "accountReconnectRequired",
                      platform: socialPlatform,
                      reason: `OAuth token expires on ${DateTime.formatIso(DateTime.makeUnsafe(expiresAtMs))}${within72hSuffix}.${refreshSuffix} Reconnect before scheduled posts run.`,
                      reconnectUrl,
                      workspaceName: token.workspaceId,
                    },
                    idempotencyKey: `token-expiring-3d-${token.accountRefId}-${expiryDayBucket}-${todayBucket}-${to}`,
                    to,
                  })
                  .pipe(Effect.ignore),
              { concurrency: 4, discard: true },
            );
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
