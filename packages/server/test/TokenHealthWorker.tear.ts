import { EffectHostScheduler, seededTracer, seededWebCrypto } from "@anomaly/tear/host/effect";
import type { Choice } from "@anomaly/tear/mbt";
import { assert, choice, expect, host, test } from "@anomaly/tear/mbt";
import {
  ConnectSocialAccount,
  CreateWorkspace,
  DisconnectSocialAccount,
  MarkNeedsReconnect,
  MarkTokenExpiringSoon,
  PealApi,
  RefreshSocialAccountToken,
} from "@peal/domain";
import type { AdNetwork } from "@peal/shared/Ads";
import { AdAccountId, SocialAccountId, UserId, WorkspaceId } from "@peal/shared/Ids";
import type { SocialPlatform } from "@peal/shared/Platforms";
import { TimeZone } from "@peal/shared/TimeZone";
import * as Clock from "effect/Clock";
import type * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Headers from "effect/http/Headers";
import type * as HttpBody from "effect/http/HttpBody";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientError from "effect/http/HttpClientError";
import * as HttpClientResponse from "effect/http/HttpClientResponse";
import * as Layer from "effect/Layer";
import * as Logger from "effect/Logger";
import * as ManagedRuntime from "effect/ManagedRuntime";
import * as Match from "effect/Match";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import * as Tracer from "effect/Tracer";
import { AuthService, AuthServiceMemory, SessionLive } from "../src/auth/AuthService.ts";
import { TokenVault, TokenVaultLive } from "../src/auth/TokenVault.ts";
import { makePaymentProviderMemory } from "../src/billing/StripePaymentProvider.ts";
import { ServerConfig, ServerConfigTest } from "../src/config/ServerConfig.ts";
import { OperationalStore, OperationalStoreMemory } from "../src/db/OperationalStore.ts";
import {
  canAutoRefreshAdToken,
  canAutoRefreshSocialToken,
  refreshAdOAuthToken,
  refreshSocialOAuthToken,
} from "../src/http/OAuthConnectRoutes.ts";
import { Mailer, MailerMemory, ReconnectAlertsLive } from "../src/mail/Mailer.ts";
import { MediaStorageMemory } from "../src/media/MediaStorage.ts";
import { PublicHttp, validateOutboundUrl } from "../src/outbound/PublicHttp.ts";
import {
  makeAdExecutorMemory,
  makePealRuntimeInMemory,
  makePublishDispatcherMemory,
} from "../src/runtime/PealRuntime.ts";
import { isAdNetwork, isSocialPlatform } from "../src/shared/ServerHelpers.ts";
import { ErasureNotifierLive, PostHogServiceMemory } from "../src/telemetry/PostHogService.ts";
import type {
  AccountRefreshLockEntry,
  TokenHealthRunSummary,
} from "../src/workers/TokenHealthWorker.ts";
import { AccountRefreshLockStore, runTokenHealthOnce } from "../src/workers/TokenHealthWorker.ts";

type AccountKey = "soc_x" | "soc_yt" | "ad_google";
type ProviderMode = "ok" | "transient_429" | "transient_once_503" | "permanent_401";
type ByoXClientMode = "byo_a" | "byo_b" | "none";

type Act =
  | { readonly op: "sweep"; readonly worker: "w1" | "w2" }
  | { readonly account: AccountKey; readonly mode: ProviderMode; readonly op: "setMode" }
  | { readonly account: AccountKey; readonly op: "disconnect" }
  | { readonly account: AccountKey; readonly op: "reconnect"; readonly revokeOld: boolean }
  | { readonly account: AccountKey; readonly op: "externalRotate" }
  | {
      readonly client: ByoXClientMode;
      readonly op: "setByoX";
      readonly secretVersion: 1 | 2;
    }
  | { readonly deltaMs: number; readonly op: "advanceTime" };

const AccountKeySchema = Schema.Literals(["soc_x", "soc_yt", "ad_google"]);

const TokenVersionSchema = Schema.Struct({
  gen: Schema.Int,
  rot: Schema.Int,
});
type TokenVersion = typeof TokenVersionSchema.Type;

const ReplySchema = Schema.Union([
  Schema.Struct({
    adAccountsAlerted: Schema.Int,
    expiredCount: Schema.Int,
    expiringSoonCount: Schema.Int,
    kind: Schema.Literal("sweep"),
    refreshedCount: Schema.Int,
    refreshFailedCount: Schema.Int,
    scannedCount: Schema.Int,
    worker: Schema.String,
  }),
  Schema.Struct({
    account: AccountKeySchema,
    kind: Schema.Literal("modeSet"),
    mode: Schema.Literals(["ok", "transient_429", "transient_once_503", "permanent_401"]),
  }),
  Schema.Struct({
    account: AccountKeySchema,
    kind: Schema.Literal("disconnected"),
  }),
  Schema.Struct({
    account: AccountKeySchema,
    gen: Schema.Int,
    kind: Schema.Literal("reconnected"),
    revokeOld: Schema.Boolean,
  }),
  Schema.Struct({
    account: AccountKeySchema,
    applied: Schema.Boolean,
    kind: Schema.Literal("externalRotated"),
    version: Schema.NullOr(TokenVersionSchema),
  }),
  Schema.Struct({
    client: Schema.Literals(["byo_a", "byo_b", "none"]),
    kind: Schema.Literal("byoXUpdated"),
    secretVersion: Schema.Literals([1, 2]),
  }),
  Schema.Struct({
    deltaMs: Schema.Int,
    kind: Schema.Literal("timeAdvanced"),
    nowMs: Schema.Int,
  }),
]);
type Reply = typeof ReplySchema.Type;

interface VaultAccountSnap {
  readonly expiresAtMs: number | null;
  readonly hasRefreshToken: boolean;
  readonly present: boolean;
  readonly version: TokenVersion | null;
}

interface DomainSocialSnap {
  readonly status: "absent" | "active" | "disconnected" | "expiringSoon" | "needsReconnect";
  readonly tokenExpiresAtMs: number | null;
}

interface EmailAuditEntry {
  readonly account: AccountKey | null;
  readonly alertBucketKey: string | null;
  readonly disconnectedAtSend: boolean;
  readonly idempotencyKey: string | null;
  readonly leakedSecret: boolean;
  readonly sentAtMs: number;
  readonly source: "policy" | "worker";
  readonly vaultHealthyAtSend: boolean;
}

interface Snap {
  readonly doubleBurnEvents: readonly string[];
  readonly emails: readonly EmailAuditEntry[];
  readonly expectedDisconnected: Readonly<Record<AccountKey, boolean>>;
  readonly expectedHighWater: Readonly<Record<AccountKey, TokenVersion>>;
  readonly nowMs: number;
  readonly prematureRefreshEvents: readonly string[];
  readonly providerModes: Readonly<Record<AccountKey, ProviderMode>>;
  readonly socXIssuingClientConfigured: boolean;
  readonly socXMarkedNeedsReconnectByByo: boolean;
  readonly socialDomain: Readonly<Record<"soc_x" | "soc_yt", DomainSocialSnap>>;
  readonly vault: Readonly<Record<AccountKey, VaultAccountSnap>>;
  readonly wrongClientEvents: readonly string[];
}

interface State {
  sweepCount: number;
}

interface AccountProviderState {
  readonly burnedSingleUseTokens: Set<string>;
  currentGen: number;
  mode: ProviderMode;
  readonly nextRotByGen: Map<number, number>;
  readonly revokedGens: Set<number>;
}

const WORKSPACE_ID = WorkspaceId.make("ws_tear");
const OWNER_USER_ID = UserId.make("usr_owner");
const OWNER_EMAIL = "owner@tear.example";
const OWNER_SESSION_TOKEN = "sess_owner_tear";
const PERSON_SESSION_TOKEN = "sess_person_tear";
const SOC_X_ID = SocialAccountId.make("soc_x");
const SOC_YT_ID = SocialAccountId.make("soc_yt");
const AD_GOOGLE_ID = AdAccountId.make("ad_google");

const PLATFORM_X_CLIENT_ID = "x_tear_cid";
const PLATFORM_X_CLIENT_SECRET = "x_tear_secret";
const BYO_A_CLIENT_ID = "byo_tear_a";
const BYO_B_CLIENT_ID = "byo_tear_b";

const byoCredentialsFor = (
  client: Exclude<ByoXClientMode, "none">,
  secretVersion: 1 | 2,
): { readonly clientId: string; readonly clientSecret: string } =>
  client === "byo_a"
    ? {
        clientId: BYO_A_CLIENT_ID,
        clientSecret: secretVersion === 1 ? "byo_tear_secret_a1" : "byo_tear_secret_a2",
      }
    : {
        clientId: BYO_B_CLIENT_ID,
        clientSecret: secretVersion === 1 ? "byo_tear_secret_b1" : "byo_tear_secret_b2",
      };

const validSecretsForXClient = (clientId: string): readonly string[] => {
  if (clientId === PLATFORM_X_CLIENT_ID) {
    return [PLATFORM_X_CLIENT_SECRET];
  }
  if (clientId === BYO_A_CLIENT_ID) {
    return ["byo_tear_secret_a1", "byo_tear_secret_a2"];
  }
  if (clientId === BYO_B_CLIENT_ID) {
    return ["byo_tear_secret_b1", "byo_tear_secret_b2"];
  }
  return [];
};

const BASE_EPOCH_MS = 1_767_225_600_000; // 2026-01-01T00:00:00Z
const MINUTE_MS = 60_000;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;
const ALERT_COOLDOWN_MS = 72 * HOUR_MS;

const ACCOUNTS: readonly AccountKey[] = ["soc_x", "soc_yt", "ad_google"];
const SOCIAL_ACCOUNTS: readonly ("soc_x" | "soc_yt")[] = ["soc_x", "soc_yt"];

const LEAD_WINDOW_MS: Readonly<Record<AccountKey, number>> = {
  ad_google: 30 * MINUTE_MS,
  soc_x: 45 * MINUTE_MS,
  soc_yt: 30 * MINUTE_MS,
};

const REFRESH_TTL_SEC: Readonly<Record<AccountKey, number>> = {
  ad_google: 3600,
  soc_x: 7200,
  soc_yt: 3600,
};

const makeAccessToken = (
  account: AccountKey,
  { gen, rot }: { readonly gen: number; readonly rot: number },
): string => `acc_${account}_g${String(gen)}_r${String(rot)}`;

const makeRefreshToken = (
  account: AccountKey,
  { gen, rot }: { readonly gen: number; readonly rot: number },
): string => `ref_${account}_g${String(gen)}_r${String(rot)}`;

const parseTokenVersion = (
  token: string,
): { readonly account: AccountKey; readonly version: TokenVersion } | null => {
  const match = /^(?:acc|ref)_(soc_x|soc_yt|ad_google)_g(\d+)_r(\d+)$/u.exec(token.trim());
  if (match === null) {
    return null;
  }

  const rawAccount = match[1];
  const rawGen = match[2];
  const rawRot = match[3];
  if (rawAccount === undefined || rawGen === undefined || rawRot === undefined) {
    return null;
  }

  const maybeAccount = Schema.decodeUnknownOption(AccountKeySchema)(rawAccount);
  if (Option.isNone(maybeAccount)) {
    return null;
  }

  return {
    account: maybeAccount.value,
    version: {
      gen: Number(rawGen),
      rot: Number(rawRot),
    },
  };
};

const compareVersion = (left: TokenVersion, right: TokenVersion): number => {
  if (left.gen !== right.gen) {
    return left.gen - right.gen;
  }

  return left.rot - right.rot;
};

const extractRefreshTokenFromBodyText = (text: string): string | null => {
  if (text.length === 0) {
    return null;
  }

  const params = new URLSearchParams(text);
  const refresh = params.get("refresh_token");

  return refresh !== null && refresh.trim().length > 0 ? refresh.trim() : null;
};

const readRequestBodyText = (body: HttpBody.HttpBody): string => {
  if (body._tag === "Uint8Array") {
    return new TextDecoder().decode(body.body);
  }

  return "";
};

const detectAccountFromEmail = (
  handle: string,
  idempotencyKey: string | undefined,
): AccountKey | null => {
  const haystack = `${handle} ${idempotencyKey ?? ""}`;
  if (haystack.includes("soc_x") || haystack.includes("@tear_x")) {
    return "soc_x";
  }
  if (haystack.includes("soc_yt") || haystack.includes("@tear_yt")) {
    return "soc_yt";
  }
  if (haystack.includes("ad_google") || haystack.includes("1112223333")) {
    return "ad_google";
  }

  return null;
};

const extractAlertBucketKey = (idempotencyKey: string | undefined): string | null => {
  if (idempotencyKey === undefined) {
    return null;
  }

  const adMatch = /^((?:ad-expired|ad-expiring):[^:]+:\d+)-/u.exec(idempotencyKey);
  if (adMatch !== null && adMatch[1] !== undefined) {
    return adMatch[1];
  }

  const socialMatch = /^(token-expiring-3d-[^-]+-\d+)-/u.exec(idempotencyKey);
  if (socialMatch !== null && socialMatch[1] !== undefined) {
    return socialMatch[1];
  }

  return null;
};

type AppEnv =
  | OperationalStore
  | AuthService
  | typeof PealApi.Client.Identifier
  | Mailer
  | ServerConfig
  | TokenVault
  | PublicHttp;

interface WorkerApp {
  readonly context: Context.Context<AppEnv>;
  readonly domainControl: ReturnType<typeof makePealRuntimeInMemory>["control"];
  readonly doubleBurnEvents: string[];
  readonly emailAudit: EmailAuditEntry[];
  readonly expectedDisconnected: Record<AccountKey, boolean>;
  readonly expectedHighWater: Record<AccountKey, TokenVersion>;
  readonly issuedSecrets: Set<string>;
  readonly lifecycleLocks: Readonly<Record<AccountKey, Semaphore.Semaphore>>;
  readonly originalCrypto: Crypto;
  readonly ownerHeaders: Headers.Headers;
  readonly plantPreFixBug: boolean;
  readonly prematureRefreshEvents: string[];
  readonly provider: Readonly<Record<AccountKey, AccountProviderState>>;
  readonly runtime: ManagedRuntime.ManagedRuntime<AppEnv, never>;
  readonly scheduler: EffectHostScheduler;
  socXMarkedNeedsReconnectByByo: boolean;
  readonly wrongClientEvents: string[];
  readonly xGenClientId: Map<number, string>;
}

const PLANTED_BUG = "stale-refresh-and-unlocked-alert-race";

const SEVEN_DAYS_MS = 7 * DAY_MS;
const THREE_DAYS_MS = 3 * DAY_MS;

const preFixSocialLeadMs = (platform: SocialPlatform): number =>
  Match.value(platform).pipe(
    Match.when("youtube", () => 30 * MINUTE_MS),
    Match.when("x", () => 45 * MINUTE_MS),
    Match.when("bluesky", () => 45 * MINUTE_MS),
    Match.when("tiktok", () => 6 * HOUR_MS),
    Match.when("linkedin", () => SEVEN_DAYS_MS),
    Match.when("facebook", () => SEVEN_DAYS_MS),
    Match.when("instagram", () => SEVEN_DAYS_MS),
    Match.when("threads", () => SEVEN_DAYS_MS),
    Match.exhaustive,
  );

const preFixAdLeadMs = (network: AdNetwork): number =>
  network === "google" ? 30 * MINUTE_MS : SEVEN_DAYS_MS;

/**
 * Exact pre-fix `runTokenHealthOnce` variant used ONLY under `--plant-bug` to prove the suite
 * passes at `--concurrency 1` (sequentially) and fails deterministically under concurrency
 * when stale in-flight refreshes overwrite reconnects or emit unlocked failure alerts.
 */
const runTokenHealthOncePreFix = (): Effect.Effect<TokenHealthRunSummary, never, AppEnv> =>
  Effect.gen(function* () {
    const store = yield* OperationalStore;
    const auth = yield* AuthService;
    const peal = yield* PealApi.Client;
    const mailer = yield* Mailer;
    const config = yield* ServerConfig;
    const vault = yield* TokenVault;
    const locks = yield* AccountRefreshLockStore;

    const withLock = <A, E, R>(accountKey: string, effect: Effect.Effect<A, E, R>) =>
      Effect.acquireUseRelease(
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

    const nowMs = yield* Clock.currentTimeMillis;
    const todayBucket = String(Math.floor(nowMs / DAY_MS));
    const appBase = config.appUrl.replace(/\/+$/u, "");
    const [tokens, headers] = yield* Effect.all(
      [
        store.listExpiringTokens(SEVEN_DAYS_MS).pipe(Effect.orElseSucceed(() => [])),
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
          const expiryDayBucket = String(Math.floor(expiresAtMs / DAY_MS));

          if (token.accountKind === "ad" && isAdNetwork(token.platform)) {
            const adNetwork = token.platform;
            const leadMs = Math.min(SEVEN_DAYS_MS, preFixAdLeadMs(adNetwork));
            const outcome = yield* withLock(
              token.accountRefId,
              Effect.gen(function* () {
                const stored = yield* vault
                  .getAdCredential(token.accountRefId, {
                    network: adNetwork,
                    workspaceId: token.workspaceId,
                  })
                  .pipe(Effect.orElseSucceed(() => null));
                if (stored === null) {
                  return "not_attempted" as const;
                }
                if (stored.expiresAtMs === null) {
                  return "healthy_skip" as const;
                }
                if (stored.expiresAtMs > nowMs + leadMs) {
                  if (stored.expiresAtMs !== token.expiresAtMs) {
                    return "healthy_skip" as const;
                  }
                  const canRefresh = yield* canAutoRefreshAdToken(stored, nowMs);

                  return canRefresh ? ("healthy_skip" as const) : ("not_attempted" as const);
                }

                const refreshResult = yield* refreshAdOAuthToken(stored).pipe(Effect.result);
                if (Result.isFailure(refreshResult)) {
                  const code = refreshResult.failure.code;

                  return ["http_error", "invalid_response", "refused", "unavailable"].includes(code)
                    ? ("failed" as const)
                    : ("not_attempted" as const);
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

                return Result.isFailure(persisted) ? ("failed" as const) : ("refreshed" as const);
              }),
            );

            if (outcome === "healthy_skip") {
              return;
            }
            if (outcome === "refreshed") {
              refreshedCount += 1;
              return;
            }

            const refreshFailed = outcome === "failed";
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
                const reason = `Google Ads OAuth token requires reconnect.`;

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
          const leadMs = Math.min(SEVEN_DAYS_MS, preFixSocialLeadMs(socialPlatform));
          const outcome = yield* withLock(
            token.accountRefId,
            Effect.gen(function* () {
              const stored = yield* vault
                .getSocialCredential(token.accountRefId, {
                  platform: socialPlatform,
                  workspaceId: token.workspaceId,
                })
                .pipe(Effect.orElseSucceed(() => null));
              if (stored === null) {
                return "not_attempted" as const;
              }
              if (stored.expiresAtMs === null) {
                return "healthy_skip" as const;
              }
              if (stored.expiresAtMs > nowMs + leadMs) {
                if (stored.expiresAtMs !== token.expiresAtMs) {
                  return "healthy_skip" as const;
                }
                const canRefresh = yield* canAutoRefreshSocialToken(stored, nowMs);

                return canRefresh ? ("healthy_skip" as const) : ("not_attempted" as const);
              }

              const refreshResult = yield* refreshSocialOAuthToken(stored).pipe(Effect.result);
              if (Result.isFailure(refreshResult)) {
                const code = refreshResult.failure.code;

                return ["http_error", "invalid_response", "refused", "unavailable"].includes(code)
                  ? ("failed" as const)
                  : ("not_attempted" as const);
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
                return "failed" as const;
              }

              const domainResult = yield* peal
                .RefreshSocialAccountToken(
                  new RefreshSocialAccountToken({
                    socialAccountId: SocialAccountId.make(token.accountRefId),
                    tokenExpiresAt:
                      rotated.expiresAtMs !== null
                        ? DateTime.makeUnsafe(rotated.expiresAtMs)
                        : null,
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
                yield* vault
                  .deleteCredential(token.workspaceId, token.accountRefId)
                  .pipe(Effect.ignore);

                return "disconnected_purged" as const;
              }

              return "refreshed" as const;
            }),
          );

          if (outcome === "healthy_skip" || outcome === "disconnected_purged") {
            return;
          }
          if (outcome === "refreshed") {
            refreshedCount += 1;
            return;
          }

          const refreshFailed = outcome === "failed";
          if (refreshFailed) {
            refreshFailedCount += 1;
          }

          const socialAccountId = SocialAccountId.make(token.accountRefId);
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
                    reason: "OAuth access token expired.",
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

            yield* Effect.forEach(
              owners,
              (to) =>
                mailer
                  .send({
                    email: {
                      connectionHandle: token.handle,
                      kind: "accountReconnectRequired",
                      platform: socialPlatform,
                      reason: "OAuth token requires reconnect.",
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

const makeInitialProviderState = (): Readonly<Record<AccountKey, AccountProviderState>> => ({
  ad_google: {
    burnedSingleUseTokens: new Set<string>(),
    currentGen: 1,
    mode: "ok",
    nextRotByGen: new Map<number, number>([[1, 0]]),
    revokedGens: new Set<number>(),
  },
  soc_x: {
    burnedSingleUseTokens: new Set<string>(),
    currentGen: 1,
    mode: "ok",
    nextRotByGen: new Map<number, number>([[1, 0]]),
    revokedGens: new Set<number>(),
  },
  soc_yt: {
    burnedSingleUseTokens: new Set<string>(),
    currentGen: 1,
    mode: "ok",
    nextRotByGen: new Map<number, number>([[1, 0]]),
    revokedGens: new Set<number>(),
  },
});

const wrapTokenVaultWithTrackedIo = (
  scheduler: EffectHostScheduler,
): Layer.Layer<TokenVault, never, TokenVault> =>
  Layer.effect(
    TokenVault,
    Effect.gen(function* () {
      const vault = yield* TokenVault;
      const vaultCtx = yield* Effect.context<never>();
      const runVault = Effect.runPromiseWith(vaultCtx);
      let cryptoQueue: Promise<unknown> = Promise.resolve();

      const track = <A, E>(effect: Effect.Effect<A, E>): Effect.Effect<A, E> =>
        Effect.andThen(
          Effect.yieldNow,
          Effect.promise(() => {
            const work = cryptoQueue.then(() => runVault(Effect.result(effect)));
            cryptoQueue = work.then(
              () => undefined,
              () => undefined,
            );
            scheduler.trackLocalIo(work, "vault-crypto");

            return work;
          }),
        ).pipe(
          Effect.flatMap((result) =>
            result._tag === "Success"
              ? Effect.succeed(result.success)
              : Effect.fail(result.failure),
          ),
        );

      return {
        connectAdCredential: (input) => track(vault.connectAdCredential(input)),
        connectSocialCredential: (input, max) => track(vault.connectSocialCredential(input, max)),
        deleteByoXAppCredentials: (workspaceId) => vault.deleteByoXAppCredentials(workspaceId),
        deleteCredential: (workspaceId, accountRefId) =>
          vault.deleteCredential(workspaceId, accountRefId),
        getAdCredential: (adAccountId, expected) =>
          track(vault.getAdCredential(adAccountId, expected)),
        getByoXAppCredentials: (workspaceId) => track(vault.getByoXAppCredentials(workspaceId)),
        getSocialCredential: (socialAccountId, expected) =>
          track(vault.getSocialCredential(socialAccountId, expected)),
        listWorkspaceAdCredentials: (workspaceId) =>
          track(vault.listWorkspaceAdCredentials(workspaceId)),
        listWorkspaceSocialCredentials: (workspaceId, serverScope) =>
          track(vault.listWorkspaceSocialCredentials(workspaceId, serverScope)),
        replaceAdCredential: (input) => track(vault.replaceAdCredential(input)),
        storeAdCredential: (input) => track(vault.storeAdCredential(input)),
        storeByoXAppCredentials: (input) => track(vault.storeByoXAppCredentials(input)),
        storeSocialCredential: (input) => track(vault.storeSocialCredential(input)),
        updateAdAccountCurrency: ({ workspaceId, adAccountId, currency }) =>
          vault.updateAdAccountCurrency({ workspaceId, adAccountId, currency }),
        updateSocialAccountHandle: ({ workspaceId, socialAccountId, handle }) =>
          vault.updateSocialAccountHandle({ workspaceId, socialAccountId, handle }),
        updateXAnalyticsOptIn: ({ workspaceId, socialAccountId, enabled }) =>
          vault.updateXAnalyticsOptIn({ workspaceId, socialAccountId, enabled }),
      };
    }),
  );

const makeAuditedMailerLayer = (
  emailAudit: EmailAuditEntry[],
  issuedSecrets: Set<string>,
): Layer.Layer<Mailer, never, OperationalStore> =>
  Layer.effect(
    Mailer,
    Effect.gen(function* () {
      const base = yield* Mailer;
      const store = yield* OperationalStore;

      return {
        getSentEmails: base.getSentEmails,
        send: Effect.fn(function* (input) {
          const sentAtMs = yield* Clock.currentTimeMillis;
          const record = yield* base.send(input);
          const handle =
            input.email.kind === "accountReconnectRequired" ? input.email.connectionHandle : "";
          const account = detectAccountFromEmail(handle, input.idempotencyKey);
          const row =
            account !== null
              ? yield* store.getEncryptedToken(account).pipe(Effect.orElseSucceed(() => null))
              : null;
          const disconnectedAtSend = account !== null && row === null;
          const vaultHealthyAtSend =
            account !== null &&
            row !== null &&
            (row.expiresAtMs === null || row.expiresAtMs > sentAtMs + LEAD_WINDOW_MS[account]);
          const renderedAll = `${record.rendered.subject}\n${record.rendered.text}\n${record.rendered.html}`;
          let leakedSecret = false;
          for (const secret of issuedSecrets) {
            if (renderedAll.includes(secret)) {
              leakedSecret = true;
              break;
            }
          }

          const source: "policy" | "worker" =
            input.idempotencyKey !== undefined && input.idempotencyKey.startsWith("reconnect:")
              ? "policy"
              : "worker";

          emailAudit.push({
            account,
            alertBucketKey: extractAlertBucketKey(input.idempotencyKey),
            disconnectedAtSend,
            idempotencyKey: input.idempotencyKey ?? null,
            leakedSecret,
            sentAtMs,
            source,
            vaultHealthyAtSend,
          });

          return record;
        }),
      };
    }),
  ).pipe(Layer.provide(MailerMemory));

const makeFakeOAuthPublicHttpLayer = (
  provider: Readonly<Record<AccountKey, AccountProviderState>>,
  doubleBurnEvents: string[],
  prematureRefreshEvents: string[],
  wrongClientEvents: string[],
  xGenClientId: Map<number, string>,
  issuedSecrets: Set<string>,
): Layer.Layer<PublicHttp, never, TokenVault> =>
  Layer.effect(
    PublicHttp,
    Effect.gen(function* () {
      const vault = yield* TokenVault;

      const client = HttpClient.make((request) =>
        Effect.gen(function* () {
          yield* validateOutboundUrl(request.url).pipe(
            Effect.mapError(
              (error) =>
                new HttpClientError.HttpClientError({
                  reason: new HttpClientError.InvalidUrlError({ cause: error, request }),
                }),
            ),
          );

          const nowAtEntryMs = yield* Clock.currentTimeMillis;
          const bodyText = readRequestBodyText(request.body);
          const presentedRefresh = extractRefreshTokenFromBodyText(bodyText);
          const parsedAtEntry =
            presentedRefresh !== null ? parseTokenVersion(presentedRefresh) : null;

          if (parsedAtEntry !== null && parsedAtEntry.account === "soc_x") {
            const currentStored = yield* vault
              .getSocialCredential(SOC_X_ID, { platform: "x", workspaceId: WORKSPACE_ID })
              .pipe(Effect.orElseSucceed(() => null));
            if (
              currentStored !== null &&
              currentStored.refreshToken !== null &&
              Redacted.value(currentStored.refreshToken) === presentedRefresh &&
              currentStored.expiresAtMs !== null &&
              currentStored.expiresAtMs > nowAtEntryMs + LEAD_WINDOW_MS.soc_x
            ) {
              prematureRefreshEvents.push(
                `${String(presentedRefresh)}@${String(nowAtEntryMs)}<exp:${String(currentStored.expiresAtMs)}`,
              );
            }
          }

          // Yield across scheduling points to expose genuine in-flight OAuth network interleavings.
          yield* Effect.yieldNow;
          yield* Effect.yieldNow;

          const reply = (status: number, body: string): HttpClientResponse.HttpClientResponse => {
            const response = HttpClientResponse.fromWeb(
              request,
              new Response(body, {
                headers: { "content-type": "application/json" },
                status,
              }),
            );
            // Keep response body reads pure Effects so EffectHostScheduler never races untracked stream Promises.
            Object.defineProperty(response, "text", {
              configurable: true,
              value: Effect.succeed(body),
            });

            return response;
          };

          if (presentedRefresh === null) {
            return reply(400, JSON.stringify({ error: "invalid_request" }));
          }

          if (parsedAtEntry === null) {
            return reply(401, JSON.stringify({ error: "invalid_grant" }));
          }

          if (parsedAtEntry.account === "soc_x") {
            const expectedClientId =
              xGenClientId.get(parsedAtEntry.version.gen) ?? PLATFORM_X_CLIENT_ID;
            const sentClientId = new URLSearchParams(bodyText).get("client_id");
            const authHeader = request.headers["authorization"] ?? "";
            const expectedAuths = validSecretsForXClient(expectedClientId).map(
              (secret) =>
                `Basic ${Buffer.from(`${expectedClientId}:${secret}`, "utf8").toString("base64")}`,
            );
            if (sentClientId !== expectedClientId || !expectedAuths.includes(authHeader)) {
              wrongClientEvents.push(
                `g${String(parsedAtEntry.version.gen)}:expected=${expectedClientId}:got=${String(sentClientId)}`,
              );
              return reply(401, JSON.stringify({ error: "invalid_client" }));
            }
          }

          const state = provider[parsedAtEntry.account];

          if (state.revokedGens.has(parsedAtEntry.version.gen)) {
            yield* Effect.yieldNow;

            return reply(
              401,
              JSON.stringify({ error: "invalid_grant", error_description: "Token revoked" }),
            );
          }

          if (
            parsedAtEntry.account === "soc_x" &&
            state.burnedSingleUseTokens.has(presentedRefresh)
          ) {
            doubleBurnEvents.push(`${parsedAtEntry.account}:${presentedRefresh}`);
            yield* Effect.yieldNow;

            return reply(
              400,
              JSON.stringify({ error: "invalid_grant", error_description: "Refresh token reused" }),
            );
          }

          if (state.mode === "permanent_401") {
            yield* Effect.yieldNow;

            return reply(
              401,
              JSON.stringify({ error: "invalid_grant", error_description: "Revoked at provider" }),
            );
          }

          if (state.mode === "transient_429") {
            yield* Effect.yieldNow;

            return reply(429, JSON.stringify({ error: "rate_limit_exceeded" }));
          }

          if (state.mode === "transient_once_503") {
            state.mode = "ok";
            yield* Effect.yieldNow;

            return reply(503, JSON.stringify({ error: "temporarily_unavailable" }));
          }

          if (parsedAtEntry.account === "soc_x") {
            state.burnedSingleUseTokens.add(presentedRefresh);
          }

          const prevRot =
            state.nextRotByGen.get(parsedAtEntry.version.gen) ?? parsedAtEntry.version.rot;
          const nextRot = Math.max(prevRot, parsedAtEntry.version.rot) + 1;
          state.nextRotByGen.set(parsedAtEntry.version.gen, nextRot);

          const nextAccess = makeAccessToken(parsedAtEntry.account, {
            gen: parsedAtEntry.version.gen,
            rot: nextRot,
          });
          issuedSecrets.add(nextAccess);

          const nextRefresh =
            parsedAtEntry.account === "soc_x"
              ? makeRefreshToken(parsedAtEntry.account, {
                  gen: parsedAtEntry.version.gen,
                  rot: nextRot,
                })
              : undefined;
          if (nextRefresh !== undefined) {
            issuedSecrets.add(nextRefresh);
          }

          // Yield again after provider rotation so reconnect/disconnect can race vault persistence.
          yield* Effect.yieldNow;

          return reply(
            200,
            JSON.stringify({
              access_token: nextAccess,
              expires_in: REFRESH_TTL_SEC[parsedAtEntry.account],
              ...(nextRefresh !== undefined ? { refresh_token: nextRefresh } : {}),
            }),
          );
        }),
      );

      return {
        client,
        clientWithPolicy: () => client,
        execute: (request) => client.execute(request),
        executeWithPolicy: (request) => client.execute(request),
      };
    }),
  );

const seedInitialState = (app: WorkerApp): Effect.Effect<void, unknown, AppEnv> =>
  Effect.gen(function* () {
    const store = yield* OperationalStore;
    const auth = yield* AuthService;
    const peal = yield* PealApi.Client;
    const vault = yield* TokenVault;
    const nowMs = yield* Clock.currentTimeMillis;

    yield* auth.registerSession({
      email: OWNER_EMAIL,
      emailVerified: true,
      secondFactor: true,
      token: PERSON_SESSION_TOKEN,
      userId: OWNER_USER_ID,
    });

    yield* auth.registerSession({
      email: OWNER_EMAIL,
      emailVerified: true,
      role: "owner",
      secondFactor: true,
      token: OWNER_SESSION_TOKEN,
      userId: OWNER_USER_ID,
      workspaceId: WORKSPACE_ID,
    });

    yield* store.upsertMembership({
      email: OWNER_EMAIL,
      mfaEnabled: true,
      name: "Tear Owner",
      role: "owner",
      userId: OWNER_USER_ID,
      workspaceId: WORKSPACE_ID,
    });

    const personHeaders = Headers.fromInput({
      authorization: `Bearer ${PERSON_SESSION_TOKEN}`,
    });

    yield* peal.CreateWorkspace(
      new CreateWorkspace({
        name: "Tear Token Health",
        ownerId: OWNER_USER_ID,
        slug: "tear-token-health",
        timeZone: TimeZone.make("UTC"),
        workspaceId: WORKSPACE_ID,
      }),
      { headers: personHeaders },
    );

    const socXExp = nowMs + 10 * MINUTE_MS;
    const socYtExp = nowMs - 5 * MINUTE_MS;
    const adGoogleExp = nowMs + 10 * MINUTE_MS;

    const socXAcc = makeAccessToken("soc_x", { gen: 1, rot: 0 });
    const socXRef = makeRefreshToken("soc_x", { gen: 1, rot: 0 });
    const socYtAcc = makeAccessToken("soc_yt", { gen: 1, rot: 0 });
    const socYtRef = makeRefreshToken("soc_yt", { gen: 1, rot: 0 });
    const adAcc = makeAccessToken("ad_google", { gen: 1, rot: 0 });
    const adRef = makeRefreshToken("ad_google", { gen: 1, rot: 0 });

    for (const secret of [socXAcc, socXRef, socYtAcc, socYtRef, adAcc, adRef]) {
      app.issuedSecrets.add(secret);
    }

    yield* peal.ConnectSocialAccount(
      new ConnectSocialAccount({
        displayName: "Tear X",
        externalAccountId: "x_ext_tear",
        handle: "@tear_x",
        loginKind: null,
        platform: "x",
        socialAccountId: SOC_X_ID,
        tokenExpiresAt: DateTime.makeUnsafe(socXExp),
        vaultRef: `vault:${WORKSPACE_ID}:${SOC_X_ID}`,
        workspaceId: WORKSPACE_ID,
      }),
      { headers: app.ownerHeaders },
    );

    yield* peal.ConnectSocialAccount(
      new ConnectSocialAccount({
        displayName: "Tear YouTube",
        externalAccountId: "yt_ext_tear",
        handle: "@tear_yt",
        loginKind: null,
        platform: "youtube",
        socialAccountId: SOC_YT_ID,
        tokenExpiresAt: DateTime.makeUnsafe(socYtExp),
        vaultRef: `vault:${WORKSPACE_ID}:${SOC_YT_ID}`,
        workspaceId: WORKSPACE_ID,
      }),
      { headers: app.ownerHeaders },
    );

    yield* vault.storeSocialCredential({
      accountRefId: SOC_X_ID,
      credentials: {
        accessToken: Redacted.make(socXAcc),
        externalAccountId: "x_ext_tear",
        handle: "@tear_x",
      },
      expiresAtMs: socXExp,
      platform: "x",
      refreshToken: Redacted.make(socXRef),
      scopes: "tweet.read tweet.write offline.access",
      workspaceId: WORKSPACE_ID,
      xAnalyticsOptIn: true,
    });

    yield* vault.storeSocialCredential({
      accountRefId: SOC_YT_ID,
      credentials: {
        accessToken: Redacted.make(socYtAcc),
        externalAccountId: "yt_ext_tear",
        handle: "@tear_yt",
      },
      expiresAtMs: socYtExp,
      platform: "youtube",
      refreshToken: Redacted.make(socYtRef),
      scopes: "https://www.googleapis.com/auth/youtube.upload",
      workspaceId: WORKSPACE_ID,
      xAnalyticsOptIn: false,
    });

    yield* vault.storeAdCredential({
      accountRefId: AD_GOOGLE_ID,
      credentials: {
        accessToken: Redacted.make(adAcc),
        externalAccountId: "1112223333",
        loginCustomerId: "9998887777",
      },
      expiresAtMs: adGoogleExp,
      network: "google",
      refreshToken: Redacted.make(adRef),
      workspaceId: WORKSPACE_ID,
    });

    yield* app.domainControl.drain;
  });

const advanceHighWater = (app: WorkerApp, account: AccountKey, version: TokenVersion): void => {
  if (compareVersion(version, app.expectedHighWater[account]) > 0) {
    app.expectedHighWater[account] = version;
  }
};

const performDisconnect = (
  app: WorkerApp,
  account: AccountKey,
): Effect.Effect<Reply, never, AppEnv> =>
  app.lifecycleLocks[account].withPermits(1)(
    Effect.gen(function* () {
      const peal = yield* PealApi.Client;
      const vault = yield* TokenVault;

      app.provider[account].revokedGens.add(app.provider[account].currentGen);

      if (account === "ad_google") {
        yield* vault.deleteCredential(WORKSPACE_ID, AD_GOOGLE_ID).pipe(Effect.ignore);
      } else {
        const socialId = account === "soc_x" ? SOC_X_ID : SOC_YT_ID;
        yield* peal
          .DisconnectSocialAccount(
            new DisconnectSocialAccount({
              socialAccountId: socialId,
              workspaceId: WORKSPACE_ID,
            }),
            { headers: app.ownerHeaders },
          )
          .pipe(Effect.ignore);
        yield* Effect.yieldNow;
        yield* vault.deleteCredential(WORKSPACE_ID, socialId).pipe(Effect.ignore);
      }

      app.expectedDisconnected[account] = true;

      return { account, kind: "disconnected" };
    }),
  );

const performReconnect = (
  app: WorkerApp,
  account: AccountKey,
  revokeOld: boolean,
): Effect.Effect<Reply, never, AppEnv> =>
  app.lifecycleLocks[account].withPermits(1)(
    Effect.gen(function* () {
      const peal = yield* PealApi.Client;
      const store = yield* OperationalStore;
      const vault = yield* TokenVault;
      const nowMs = yield* Clock.currentTimeMillis;

      const pState = app.provider[account];
      if (revokeOld) {
        pState.revokedGens.add(pState.currentGen);
      }
      pState.currentGen += 1;
      const newGen = pState.currentGen;
      pState.nextRotByGen.set(newGen, 0);
      pState.mode = "ok";

      const freshExpiresAtMs = nowMs + 8 * DAY_MS;
      const access = makeAccessToken(account, { gen: newGen, rot: 0 });
      const refresh = makeRefreshToken(account, { gen: newGen, rot: 0 });
      app.issuedSecrets.add(access);
      app.issuedSecrets.add(refresh);

      if (account === "ad_google") {
        yield* vault
          .storeAdCredential({
            accountRefId: AD_GOOGLE_ID,
            credentials: {
              accessToken: Redacted.make(access),
              externalAccountId: "1112223333",
              loginCustomerId: "9998887777",
            },
            expiresAtMs: freshExpiresAtMs,
            network: "google",
            refreshToken: Redacted.make(refresh),
            workspaceId: WORKSPACE_ID,
          })
          .pipe(Effect.ignore);
      } else {
        const socialId = account === "soc_x" ? SOC_X_ID : SOC_YT_ID;
        const platform = account === "soc_x" ? "x" : "youtube";
        const handle = account === "soc_x" ? "@tear_x" : "@tear_yt";
        const extId = account === "soc_x" ? "x_ext_tear" : "yt_ext_tear";
        const scopes =
          account === "soc_x"
            ? "tweet.read tweet.write offline.access"
            : "https://www.googleapis.com/auth/youtube.upload";
        const currentByo =
          account === "soc_x"
            ? yield* store.getByoXApp(WORKSPACE_ID).pipe(Effect.orElseSucceed(() => null))
            : null;
        const issuingClientId =
          account === "soc_x" ? (currentByo?.clientId ?? PLATFORM_X_CLIENT_ID) : null;
        if (account === "soc_x" && issuingClientId !== null) {
          app.xGenClientId.set(newGen, issuingClientId);
        }

        yield* vault
          .storeSocialCredential({
            accountRefId: socialId,
            credentials: {
              accessToken: Redacted.make(access),
              externalAccountId: extId,
              handle,
            },
            expiresAtMs: freshExpiresAtMs,
            ...(issuingClientId !== null ? { oauthClientId: issuingClientId } : {}),
            platform,
            refreshToken: Redacted.make(refresh),
            scopes,
            workspaceId: WORKSPACE_ID,
            xAnalyticsOptIn: account === "soc_x",
          })
          .pipe(Effect.ignore);

        yield* Effect.yieldNow;

        yield* peal
          .ConnectSocialAccount(
            new ConnectSocialAccount({
              displayName: account === "soc_x" ? "Tear X" : "Tear YouTube",
              externalAccountId: extId,
              handle,
              loginKind: null,
              platform,
              socialAccountId: socialId,
              tokenExpiresAt: DateTime.makeUnsafe(freshExpiresAtMs),
              vaultRef: `vault:${WORKSPACE_ID}:${socialId}`,
              workspaceId: WORKSPACE_ID,
            }),
            { headers: app.ownerHeaders },
          )
          .pipe(Effect.ignore);
      }

      app.expectedDisconnected[account] = false;
      if (account === "soc_x") {
        app.socXMarkedNeedsReconnectByByo = false;
      }
      advanceHighWater(app, account, { gen: newGen, rot: 0 });

      return { account, gen: newGen, kind: "reconnected", revokeOld };
    }),
  );

const performExternalRotate = (
  app: WorkerApp,
  account: AccountKey,
): Effect.Effect<Reply, never, AppEnv> =>
  app.lifecycleLocks[account].withPermits(1)(
    Effect.gen(function* () {
      const vault = yield* TokenVault;
      const peal = yield* PealApi.Client;
      const auth = yield* AuthService;
      const nowMs = yield* Clock.currentTimeMillis;

      const pState = app.provider[account];

      if (account === "ad_google") {
        const stored = yield* vault
          .getAdCredential(AD_GOOGLE_ID, { network: "google", workspaceId: WORKSPACE_ID })
          .pipe(Effect.orElseSucceed(() => null));
        if (stored === null) {
          return { account, applied: false, kind: "externalRotated", version: null };
        }

        const parsed = parseTokenVersion(Redacted.value(stored.credentials.accessToken));
        const gen = parsed?.version.gen ?? pState.currentGen;
        const nextRot = Math.max(pState.nextRotByGen.get(gen) ?? 0, parsed?.version.rot ?? 0) + 1;
        pState.nextRotByGen.set(gen, nextRot);
        const nextAccess = makeAccessToken("ad_google", { gen, rot: nextRot });
        app.issuedSecrets.add(nextAccess);
        const rotatedExpiresAtMs = nowMs + REFRESH_TTL_SEC.ad_google * 1000;

        yield* vault
          .storeAdCredential({
            ...stored,
            credentials: {
              ...stored.credentials,
              accessToken: Redacted.make(nextAccess),
            },
            expiresAtMs: rotatedExpiresAtMs,
          })
          .pipe(Effect.ignore);

        advanceHighWater(app, account, { gen, rot: nextRot });

        return {
          account,
          applied: true,
          kind: "externalRotated",
          version: { gen, rot: nextRot },
        };
      }

      const socialId = account === "soc_x" ? SOC_X_ID : SOC_YT_ID;
      const platform = account === "soc_x" ? "x" : "youtube";
      const stored = yield* vault
        .getSocialCredential(socialId, { platform, workspaceId: WORKSPACE_ID })
        .pipe(Effect.orElseSucceed(() => null));
      if (stored === null) {
        return { account, applied: false, kind: "externalRotated", version: null };
      }

      const parsed = parseTokenVersion(Redacted.value(stored.credentials.accessToken));
      const gen = parsed?.version.gen ?? pState.currentGen;
      const nextRot = Math.max(pState.nextRotByGen.get(gen) ?? 0, parsed?.version.rot ?? 0) + 1;
      pState.nextRotByGen.set(gen, nextRot);
      const nextAccess = makeAccessToken(account, { gen, rot: nextRot });
      const nextRefresh =
        account === "soc_x"
          ? Redacted.make(makeRefreshToken(account, { gen, rot: nextRot }))
          : stored.refreshToken;
      app.issuedSecrets.add(nextAccess);
      if (nextRefresh !== null) {
        app.issuedSecrets.add(Redacted.value(nextRefresh));
      }
      const rotatedExpiresAtMs = nowMs + REFRESH_TTL_SEC[account] * 1000;

      yield* vault
        .storeSocialCredential({
          ...stored,
          credentials: {
            ...stored.credentials,
            accessToken: Redacted.make(nextAccess),
          },
          expiresAtMs: rotatedExpiresAtMs,
          refreshToken: nextRefresh,
        })
        .pipe(Effect.ignore);

      const sysHeaders = yield* auth.internalSystemHeaders("peer-replica");
      yield* peal
        .RefreshSocialAccountToken(
          new RefreshSocialAccountToken({
            socialAccountId: socialId,
            tokenExpiresAt: DateTime.makeUnsafe(rotatedExpiresAtMs),
            vaultRef: `vault:${WORKSPACE_ID}:${socialId}`,
            workspaceId: WORKSPACE_ID,
          }),
          { headers: sysHeaders },
        )
        .pipe(Effect.ignore);

      if (account === "soc_x") {
        app.socXMarkedNeedsReconnectByByo = false;
      }
      advanceHighWater(app, account, { gen, rot: nextRot });

      return {
        account,
        applied: true,
        kind: "externalRotated",
        version: { gen, rot: nextRot },
      };
    }),
  );

const performSetByoX = (
  app: WorkerApp,
  client: ByoXClientMode,
  secretVersion: 1 | 2,
): Effect.Effect<Reply, never, AppEnv> =>
  app.lifecycleLocks.soc_x.withPermits(1)(
    Effect.gen(function* () {
      const store = yield* OperationalStore;
      const vault = yield* TokenVault;
      const peal = yield* PealApi.Client;
      const auth = yield* AuthService;

      const previous = yield* store.getByoXApp(WORKSPACE_ID).pipe(Effect.orElseSucceed(() => null));
      const stampClientId = previous?.clientId ?? PLATFORM_X_CLIENT_ID;
      yield* store.stampMissingXClientId(WORKSPACE_ID, stampClientId).pipe(Effect.ignore);

      let nextClientId: string | null = null;
      if (client === "none") {
        yield* vault.deleteByoXAppCredentials(WORKSPACE_ID).pipe(Effect.ignore);
      } else {
        const credentials = byoCredentialsFor(client, secretVersion);
        nextClientId = credentials.clientId;
        yield* vault
          .storeByoXAppCredentials({
            clientId: credentials.clientId,
            clientSecret: Redacted.make(credentials.clientSecret),
            workspaceId: WORKSPACE_ID,
          })
          .pipe(Effect.ignore);
      }

      if (
        previous !== null &&
        previous.clientId !== nextClientId &&
        previous.clientId !== PLATFORM_X_CLIENT_ID
      ) {
        const tokens = yield* store
          .listWorkspaceTokens(WORKSPACE_ID, "social")
          .pipe(Effect.orElseSucceed(() => []));
        const sysHeaders = yield* auth.internalSystemHeaders("tear-byo-x-change");
        for (const token of tokens) {
          if (token.platform === "x" && token.oauthClientId === previous.clientId) {
            app.socXMarkedNeedsReconnectByByo = true;
            yield* peal
              .MarkNeedsReconnect(
                new MarkNeedsReconnect({
                  reason:
                    "The X app this account was connected with was changed or removed. Reconnect the account to keep publishing.",
                  socialAccountId: SocialAccountId.make(token.accountRefId),
                  workspaceId: WORKSPACE_ID,
                }),
                { headers: sysHeaders },
              )
              .pipe(Effect.ignore);
          }
        }
      }

      return { client, kind: "byoXUpdated", secretVersion };
    }),
  );

const readVaultAccountSnap = (
  account: AccountKey,
): Effect.Effect<VaultAccountSnap, never, TokenVault> =>
  Effect.gen(function* () {
    const vault = yield* TokenVault;

    if (account === "ad_google") {
      const stored = yield* vault
        .getAdCredential(AD_GOOGLE_ID, { network: "google", workspaceId: WORKSPACE_ID })
        .pipe(Effect.orElseSucceed(() => null));
      if (stored === null) {
        return { expiresAtMs: null, hasRefreshToken: false, present: false, version: null };
      }

      const parsed = parseTokenVersion(Redacted.value(stored.credentials.accessToken));

      return {
        expiresAtMs: stored.expiresAtMs,
        hasRefreshToken: stored.refreshToken !== null,
        present: true,
        version: parsed?.version ?? null,
      };
    }

    const socialId = account === "soc_x" ? SOC_X_ID : SOC_YT_ID;
    const platform = account === "soc_x" ? "x" : "youtube";
    const stored = yield* vault
      .getSocialCredential(socialId, { platform, workspaceId: WORKSPACE_ID })
      .pipe(Effect.orElseSucceed(() => null));
    if (stored === null) {
      return { expiresAtMs: null, hasRefreshToken: false, present: false, version: null };
    }

    const parsed = parseTokenVersion(Redacted.value(stored.credentials.accessToken));

    return {
      expiresAtMs: stored.expiresAtMs,
      hasRefreshToken: stored.refreshToken !== null,
      present: true,
      version: parsed?.version ?? null,
    };
  });

const openApp = async (seed: bigint, plantPreFixBug: boolean): Promise<WorkerApp> => {
  const scheduler = new EffectHostScheduler({
    autoAdvance: false,
    maxOpsBeforeYield: 64,
    runtime: {
      epochMillis: BASE_EPOCH_MS,
    },
    seed,
  });

  const originalCrypto = globalThis.crypto;
  const baseSeededCrypto = seededWebCrypto(
    seed,
    originalCrypto.subtle,
    () => {},
    (work) => scheduler.trackLocalIo(work, "webcrypto"),
  );
  // Serialize WebCrypto SubtleCrypto threadpool operations in strict FIFO order so multi-core
  // AES-GCM completion jitter never reorders fiber wakeups across --twice replays.
  let subtleQueue: Promise<unknown> = Promise.resolve();
  const enqueueSubtle = <T>(run: () => Promise<T>): Promise<T> => {
    const work = subtleQueue.then(run);
    subtleQueue = work.then(
      () => undefined,
      () => undefined,
    );
    scheduler.trackLocalIo(work, "webcrypto");

    return work;
  };
  const baseSubtle = baseSeededCrypto.subtle;
  const deterministicSubtle = {
    decrypt: (...args: Parameters<SubtleCrypto["decrypt"]>) =>
      enqueueSubtle(() => baseSubtle.decrypt(...args)),
    digest: (...args: Parameters<SubtleCrypto["digest"]>) =>
      enqueueSubtle(() => baseSubtle.digest(...args)),
    encrypt: (...args: Parameters<SubtleCrypto["encrypt"]>) =>
      enqueueSubtle(() => baseSubtle.encrypt(...args)),
    importKey: (...args: Parameters<SubtleCrypto["importKey"]>) =>
      enqueueSubtle(() => baseSubtle.importKey(...args)),
  };
  const trackedCrypto = {
    getRandomValues: <T extends ArrayBufferView | null>(array: T): T =>
      baseSeededCrypto.getRandomValues(array),
    randomUUID: () => baseSeededCrypto.randomUUID(),
    subtle: deterministicSubtle,
  };
  Object.defineProperty(globalThis, "crypto", {
    configurable: true,
    value: trackedCrypto,
  });

  const provider = makeInitialProviderState();
  const doubleBurnEvents: string[] = [];
  const prematureRefreshEvents: string[] = [];
  const wrongClientEvents: string[] = [];
  const xGenClientId = new Map<number, string>([[1, PLATFORM_X_CLIENT_ID]]);
  const emailAudit: EmailAuditEntry[] = [];
  const issuedSecrets = new Set<string>();

  const configLayer = ServerConfigTest({
    googleAdsClientId: Option.some("gads_tear_cid"),
    googleAdsClientSecret: Option.some(Redacted.make("gads_tear_secret")),
    xClientId: Option.some("x_tear_cid"),
    xClientSecret: Option.some(Redacted.make("x_tear_secret")),
    youtubeClientId: Option.some("yt_tear_cid"),
    youtubeClientSecret: Option.some(Redacted.make("yt_tear_secret")),
  });

  const virtualClockLayer = Layer.succeed(Clock.Clock, scheduler.runtime.clock);
  const storeLayer = OperationalStoreMemory.pipe(Layer.provide(virtualClockLayer));
  const mailerLayer = makeAuditedMailerLayer(emailAudit, issuedSecrets).pipe(
    Layer.provide(Layer.mergeAll(virtualClockLayer, storeLayer)),
  );
  const baseInfra = Layer.mergeAll(
    Logger.layer([]),
    Layer.succeed(Tracer.Tracer, seededTracer(seed)),
    Layer.succeed(AccountRefreshLockStore, new Map<string, AccountRefreshLockEntry>()),
    virtualClockLayer,
    configLayer,
    storeLayer,
    mailerLayer,
    PostHogServiceMemory,
    MediaStorageMemory,
    AuthServiceMemory,
  );
  const vaultLayer = wrapTokenVaultWithTrackedIo(scheduler).pipe(
    Layer.provide(TokenVaultLive),
    Layer.provide(baseInfra),
  );
  const sessionLayer = SessionLive.pipe(Layer.provide(baseInfra));
  const reconnectAlertsLayer = ReconnectAlertsLive.pipe(Layer.provide(baseInfra));
  const erasureNotifierLayer = ErasureNotifierLive.pipe(Layer.provide(baseInfra));
  const publicHttpLayer = makeFakeOAuthPublicHttpLayer(
    provider,
    doubleBurnEvents,
    prematureRefreshEvents,
    wrongClientEvents,
    xGenClientId,
    issuedSecrets,
  ).pipe(Layer.provide(vaultLayer));

  const payments = makePaymentProviderMemory();
  const dispatcher = makePublishDispatcherMemory();
  const executor = makeAdExecutorMemory();
  const pealRuntime = makePealRuntimeInMemory({ manual: true });

  const deps = Layer.mergeAll(
    baseInfra,
    vaultLayer,
    sessionLayer,
    reconnectAlertsLayer,
    erasureNotifierLayer,
    publicHttpLayer,
    payments.layer,
    dispatcher.layer,
    executor.layer,
  );
  const fullLayer = Layer.mergeAll(deps, pealRuntime.layer.pipe(Layer.provide(deps)));
  const runtime = ManagedRuntime.make(fullLayer);
  const context = await runtime.context();

  const ownerHeaders = Headers.fromInput({
    authorization: `Bearer ${OWNER_SESSION_TOKEN}`,
  });

  const app: WorkerApp = {
    context,
    domainControl: pealRuntime.control,
    doubleBurnEvents,
    emailAudit,
    expectedDisconnected: {
      ad_google: false,
      soc_x: false,
      soc_yt: false,
    },
    expectedHighWater: {
      ad_google: { gen: 1, rot: 0 },
      soc_x: { gen: 1, rot: 0 },
      soc_yt: { gen: 1, rot: 0 },
    },
    issuedSecrets,
    lifecycleLocks: {
      ad_google: Semaphore.makeUnsafe(1),
      soc_x: Semaphore.makeUnsafe(1),
      soc_yt: Semaphore.makeUnsafe(1),
    },
    originalCrypto,
    ownerHeaders,
    plantPreFixBug,
    prematureRefreshEvents,
    provider,
    runtime,
    scheduler,
    socXMarkedNeedsReconnectByByo: false,
    wrongClientEvents,
    xGenClientId,
  };

  await Effect.runPromise(Effect.provide(seedInitialState(app), context));

  return app;
};

const closeApp = async (app: WorkerApp): Promise<void> => {
  try {
    await app.runtime.dispose();
  } finally {
    Object.defineProperty(globalThis, "crypto", {
      configurable: true,
      value: app.originalCrypto,
    });
  }
};

let moduleCachesWarmed = false;

const warmLazyEffectCachesOnce = async (): Promise<void> => {
  if (moduleCachesWarmed) {
    return;
  }
  moduleCachesWarmed = true;

  // Warm module-level Effect Schema / RPC / AES-GCM / email caches once before Trial 1 so
  // Trial 1 and Trial 2 consume identical fiber op counts under EffectHostScheduler.
  for (const preFix of [false, true]) {
    const app = await openApp(0n, preFix);
    try {
      app.provider.soc_x.mode = "transient_once_503";
      app.provider.soc_yt.mode = "permanent_401";
      app.provider.ad_google.mode = "transient_429";
      await Effect.runPromise(
        Effect.provide(
          Effect.gen(function* () {
            yield* preFix ? runTokenHealthOncePreFix() : runTokenHealthOnce();
            app.provider.soc_yt.mode = "ok";
            app.provider.ad_google.mode = "ok";
            yield* preFix ? runTokenHealthOncePreFix() : runTokenHealthOnce();
            yield* performDisconnect(app, "soc_x");
            yield* performReconnect(app, "soc_x", true);
            yield* performExternalRotate(app, "soc_yt");
            yield* app.domainControl.drain;
          }),
          app.context,
        ),
      );
    } finally {
      await closeApp(app);
      app.scheduler.teardown();
    }
  }
};

const workerHost = host<WorkerApp, Act, Reply, Snap>({
  act: async (app, action) =>
    Match.value(action).pipe(
      Match.when({ op: "sweep" }, ({ worker }) =>
        app.scheduler.run(
          Effect.provide(
            (app.plantPreFixBug ? runTokenHealthOncePreFix() : runTokenHealthOnce()).pipe(
              Effect.map((summary): Reply => ({
                adAccountsAlerted: summary.adAccountsAlerted,
                expiredCount: summary.expiredCount,
                expiringSoonCount: summary.expiringSoonCount,
                kind: "sweep",
                refreshedCount: summary.refreshedCount,
                refreshFailedCount: summary.refreshFailedCount,
                scannedCount: summary.scannedCount,
                worker,
              })),
            ),
            app.context,
          ),
          { label: `sweep:${worker}` },
        ),
      ),
      Match.when({ op: "setMode" }, ({ account, mode }) =>
        app.scheduler.run(
          Effect.sync((): Reply => {
            app.provider[account].mode = mode;

            return { account, kind: "modeSet", mode };
          }),
          { label: `setMode:${account}:${mode}` },
        ),
      ),
      Match.when({ op: "disconnect" }, ({ account }) =>
        app.scheduler.run(Effect.provide(performDisconnect(app, account), app.context), {
          label: `disconnect:${account}`,
        }),
      ),
      Match.when({ op: "reconnect" }, ({ account, revokeOld }) =>
        app.scheduler.run(Effect.provide(performReconnect(app, account, revokeOld), app.context), {
          label: `reconnect:${account}`,
        }),
      ),
      Match.when({ op: "externalRotate" }, ({ account }) =>
        app.scheduler.run(Effect.provide(performExternalRotate(app, account), app.context), {
          label: `externalRotate:${account}`,
        }),
      ),
      Match.when({ op: "setByoX" }, ({ client, secretVersion }) =>
        app.scheduler.run(Effect.provide(performSetByoX(app, client, secretVersion), app.context), {
          label: `setByoX:${client}:v${String(secretVersion)}`,
        }),
      ),
      Match.when({ op: "advanceTime" }, ({ deltaMs }) =>
        app.scheduler.run(
          Effect.provide(
            Effect.gen(function* () {
              app.scheduler.runtime.advanceClockByMs(deltaMs);
              const nowMs = yield* Clock.currentTimeMillis;

              return { deltaMs, kind: "timeAdvanced", nowMs } satisfies Reply;
            }),
            app.context,
          ),
          { label: `advanceTime:${String(deltaMs)}` },
        ),
      ),
      Match.exhaustive,
    ),
  close: closeApp,
  observe: async (app) =>
    Effect.runPromise(
      Effect.provide(
        Effect.gen(function* () {
          yield* app.domainControl.drain;
          const nowMs = yield* Clock.currentTimeMillis;
          const peal = yield* PealApi.Client;
          const store = yield* OperationalStore;

          const [socXVault, socYtVault, adGoogleVault, conns, socXRow, currentByo] =
            yield* Effect.all(
              [
                readVaultAccountSnap("soc_x"),
                readVaultAccountSnap("soc_yt"),
                readVaultAccountSnap("ad_google"),
                peal.WorkspaceConnections.get(WORKSPACE_ID, { headers: app.ownerHeaders }).pipe(
                  Effect.orElseSucceed(() => null),
                ),
                store.getEncryptedToken(SOC_X_ID).pipe(Effect.orElseSucceed(() => null)),
                store.getByoXApp(WORKSPACE_ID).pipe(Effect.orElseSucceed(() => null)),
              ],
              { concurrency: 6 },
            );
          const storedXClientId = socXRow?.oauthClientId ?? null;
          const socXIssuingClientConfigured =
            storedXClientId === null ||
            storedXClientId === PLATFORM_X_CLIENT_ID ||
            (currentByo !== null && storedXClientId === currentByo.clientId);

          const toDomainSnap = (id: SocialAccountId): DomainSocialSnap => {
            const entry = conns?.connections[id];
            if (entry === undefined) {
              return { status: "absent", tokenExpiresAtMs: null };
            }

            return {
              status: entry.status,
              tokenExpiresAtMs:
                entry.tokenExpiresAt !== null ? DateTime.toEpochMillis(entry.tokenExpiresAt) : null,
            };
          };

          const vaultMap: Readonly<Record<AccountKey, VaultAccountSnap>> = {
            ad_google: adGoogleVault,
            soc_x: socXVault,
            soc_yt: socYtVault,
          };

          for (const account of ACCOUNTS) {
            const vSnap = vaultMap[account];
            if (!app.expectedDisconnected[account] && vSnap.version !== null) {
              advanceHighWater(app, account, vSnap.version);
            }
          }

          return {
            doubleBurnEvents: [...app.doubleBurnEvents],
            emails: [...app.emailAudit],
            expectedDisconnected: { ...app.expectedDisconnected },
            expectedHighWater: {
              ad_google: { ...app.expectedHighWater.ad_google },
              soc_x: { ...app.expectedHighWater.soc_x },
              soc_yt: { ...app.expectedHighWater.soc_yt },
            },
            nowMs,
            prematureRefreshEvents: [...app.prematureRefreshEvents],
            providerModes: {
              ad_google: app.provider.ad_google.mode,
              soc_x: app.provider.soc_x.mode,
              soc_yt: app.provider.soc_yt.mode,
            },
            socXIssuingClientConfigured,
            socXMarkedNeedsReconnectByByo: app.socXMarkedNeedsReconnectByByo,
            socialDomain: {
              soc_x: toDomainSnap(SOC_X_ID),
              soc_yt: toDomainSnap(SOC_YT_ID),
            },
            vault: vaultMap,
            wrongClientEvents: [...app.wrongClientEvents],
          } satisfies Snap;
        }),
        app.context,
      ),
    ),
  open: async (context) => {
    await warmLazyEffectCachesOnce();

    return openApp(context.seed, context.bug === PLANTED_BUG);
  },
  scheduler: (app) => app.scheduler,
  settle: async (app) => {
    await Effect.runPromise(Effect.provide(app.domainControl.drain, app.context));
  },
});

export default test<Act, State, { readonly worker: typeof workerHost }>({
  act(world, action) {
    if (action.op === "sweep") {
      world.state.sweepCount += 1;
    }

    world.hosts.worker.send(action);
  },
  bug: PLANTED_BUG,
  check(world) {
    const snap = world.snapshots.worker;

    // 1. Single-use refresh tokens (X) must never be double-burned, refreshed outside lead window,
    // or refreshed with the wrong OAuth client ID / Basic auth credentials.
    expect(snap.doubleBurnEvents, "no-single-use-refresh-double-burn").toEqual([]);
    expect(snap.prematureRefreshEvents, "no-refresh-outside-lead-window").toEqual([]);
    expect(snap.wrongClientEvents, "no-wrong-x-oauth-client-refresh").toEqual([]);

    // 2. Per-account vault, monotonicity, disconnect, and domain health-status invariants.
    for (const account of ACCOUNTS) {
      const vaultSnap = snap.vault[account];
      const isDisconnected = snap.expectedDisconnected[account];
      const highWater = snap.expectedHighWater[account];

      if (isDisconnected) {
        assert(
          !vaultSnap.present,
          `disconnected-credential-not-resurrected-${account}`,
          `Disconnected account ${account} still has a credential in TokenVault (version=${JSON.stringify(vaultSnap.version)})`,
        );
      } else {
        assert(
          vaultSnap.present,
          `connected-account-vault-preserved-${account}`,
          `Connected account ${account} unexpectedly lost its TokenVault credential`,
        );
        assert(
          vaultSnap.hasRefreshToken,
          `connected-account-refresh-token-preserved-${account}`,
          `Connected account ${account} lost its refresh token`,
        );
        assert(
          vaultSnap.version !== null,
          `vault-token-version-well-formed-${account}`,
          `Connected account ${account} has a corrupted/unparseable access token`,
        );

        if (vaultSnap.version !== null) {
          assert(
            compareVersion(vaultSnap.version, highWater) >= 0,
            `no-stale-token-overwrite-${account}`,
            `Account ${account} regressed from version g${String(highWater.gen)}_r${String(highWater.rot)} to g${String(vaultSnap.version.gen)}_r${String(vaultSnap.version.rot)}`,
          );
        }
      }
    }

    for (const social of SOCIAL_ACCOUNTS) {
      const domainSnap = snap.socialDomain[social];
      const vaultSnap = snap.vault[social];
      const isDisconnected = snap.expectedDisconnected[social];

      if (isDisconnected) {
        assert(
          domainSnap.status === "absent" || domainSnap.status === "disconnected",
          `disconnected-domain-status-${social}`,
          `Disconnected social account ${social} unexpectedly remained in WorkspaceConnections with status "${domainSnap.status}"`,
        );
      } else {
        assert(
          domainSnap.status !== "disconnected" && domainSnap.status !== "absent",
          `connected-domain-not-disconnected-${social}`,
          `Connected social account ${social} unexpectedly has status ${domainSnap.status}`,
        );

        const vaultHealthy =
          vaultSnap.present &&
          (vaultSnap.expiresAtMs === null ||
            vaultSnap.expiresAtMs > snap.nowMs + LEAD_WINDOW_MS[social]);

        if (
          vaultHealthy &&
          (social !== "soc_x" ||
            (snap.socXIssuingClientConfigured && !snap.socXMarkedNeedsReconnectByByo))
        ) {
          assert(
            domainSnap.status === "active",
            `healthy-token-domain-status-active-${social}`,
            `Social account ${social} has a healthy vault token (expiresAtMs=${String(vaultSnap.expiresAtMs)}, nowMs=${String(snap.nowMs)}) but domain status is "${domainSnap.status}"`,
          );
          if (vaultSnap.expiresAtMs !== null && domainSnap.tokenExpiresAtMs !== null) {
            assert(
              domainSnap.tokenExpiresAtMs >= vaultSnap.expiresAtMs,
              `no-stale-domain-expiry-regression-${social}`,
              `Social account ${social} domain expiry (${String(domainSnap.tokenExpiresAtMs)}) regressed behind healthy vault expiry (${String(vaultSnap.expiresAtMs)})`,
            );
          }
        }
      }
    }

    // 3. Email safety, cooldown deduplication, and stale-alert suppression invariants.
    const lastAlertByBucket = new Map<string, number>();

    for (const email of snap.emails) {
      assert(
        !email.leakedSecret,
        "no-secrets-leaked-in-emails",
        `Reconnect email (${String(email.idempotencyKey)}) leaked an OAuth access or refresh token`,
      );

      if (email.source === "worker") {
        assert(
          !email.disconnectedAtSend,
          "disconnected-account-never-emailed",
          `Worker sent a reconnect email (${String(email.idempotencyKey)}) for already-disconnected account ${String(email.account)}`,
        );
        assert(
          !email.vaultHealthyAtSend,
          "healthy-account-never-emailed",
          `Worker sent a reconnect email (${String(email.idempotencyKey)}) for account ${String(email.account)} whose vault token was already healthy`,
        );

        if (email.alertBucketKey !== null) {
          const prevSentAt = lastAlertByBucket.get(email.alertBucketKey);
          if (prevSentAt !== undefined) {
            assert(
              email.sentAtMs - prevSentAt >= ALERT_COOLDOWN_MS,
              "alert-cooldown-no-duplicate-email",
              `Duplicate alert for ${email.alertBucketKey} sent ${String(email.sentAtMs - prevSentAt)}ms after previous alert (< 72h cooldown)`,
            );
          }
          lastAlertByBucket.set(email.alertBucketKey, email.sentAtMs);
        }
      }
    }
  },
  choices(world): Choice<Act>[] {
    const snap = world.snapshots.worker;
    const list: Choice<Act>[] = [
      choice<Act>({ op: "sweep", worker: "w1" }, 4),
      choice<Act>({ op: "sweep", worker: "w2" }, 4),
      choice<Act>({ deltaMs: 35 * MINUTE_MS, op: "advanceTime" }, 2),
      choice<Act>({ deltaMs: 90 * MINUTE_MS, op: "advanceTime" }, 2),
      choice<Act>({ deltaMs: 73 * HOUR_MS, op: "advanceTime" }, 1),
      choice<Act>({ deltaMs: 7 * DAY_MS + 23 * HOUR_MS + 40 * MINUTE_MS, op: "advanceTime" }, 1),
      choice<Act>({ client: "byo_a", op: "setByoX", secretVersion: 1 }, 1),
      choice<Act>({ client: "byo_a", op: "setByoX", secretVersion: 2 }, 1),
      choice<Act>({ client: "byo_b", op: "setByoX", secretVersion: 1 }, 1),
      choice<Act>({ client: "none", op: "setByoX", secretVersion: 1 }, 1),
    ];

    for (const account of ACCOUNTS) {
      const isDisconnected = snap.expectedDisconnected[account];
      const currentMode = snap.providerModes[account];

      if (!isDisconnected) {
        list.push(choice<Act>({ account, op: "disconnect" }, 2));
        list.push(choice<Act>({ account, op: "externalRotate" }, 2));
        list.push(choice<Act>({ account, op: "reconnect", revokeOld: true }, 2));
        list.push(choice<Act>({ account, op: "reconnect", revokeOld: false }, 2));

        const modes: readonly ProviderMode[] = [
          "ok",
          "transient_429",
          "transient_once_503",
          "permanent_401",
        ];
        for (const mode of modes) {
          if (mode !== currentMode) {
            list.push(choice<Act>({ account, mode, op: "setMode" }, 1));
          }
        }
      } else {
        list.push(choice<Act>({ account, op: "reconnect", revokeOld: true }, 3));
      }
    }

    return list;
  },
  concurrency: 3,
  hosts: { worker: workerHost },
  id: "token-health-worker-concurrency",
  maxSteps: 16,
  reply(_w, _sent, rawReply) {
    const maybeReply = Schema.decodeUnknownOption(ReplySchema)(rawReply);
    if (Option.isNone(maybeReply)) {
      return;
    }

    const reply = maybeReply.value;

    if (reply.kind === "sweep") {
      assert(
        reply.refreshedCount >= 0 &&
          reply.refreshFailedCount >= 0 &&
          reply.expiredCount >= 0 &&
          reply.expiringSoonCount >= 0 &&
          reply.adAccountsAlerted >= 0 &&
          reply.scannedCount >= 0,
        "summary-counts-non-negative",
        `Negative summary counts returned by ${reply.worker}: ${JSON.stringify(reply)}`,
      );
      assert(
        reply.refreshedCount + reply.refreshFailedCount <= reply.scannedCount,
        "summary-refresh-counts-bounded-by-scanned",
        `Refresh outcomes (${String(reply.refreshedCount)}+${String(reply.refreshFailedCount)}) exceeded scannedCount (${String(reply.scannedCount)})`,
      );
      assert(
        reply.expiredCount + reply.expiringSoonCount <= reply.scannedCount,
        "summary-expiry-counts-bounded-by-scanned",
        `Expiry counts (${String(reply.expiredCount)}+${String(reply.expiringSoonCount)}) exceeded scannedCount (${String(reply.scannedCount)})`,
      );
      assert(
        reply.adAccountsAlerted <= reply.scannedCount,
        "summary-ad-alerts-bounded-by-scanned",
        `Ad alert count (${String(reply.adAccountsAlerted)}) exceeded scannedCount (${String(reply.scannedCount)})`,
      );
    }
  },
  state: () => ({
    sweepCount: 0,
  }),
});
