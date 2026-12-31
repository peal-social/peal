import {
  ConnectAdAccount,
  ConnectSocialAccount,
  MarkNeedsReconnect,
  PealApi,
  RecordConnectLinkUse,
  SetByoXAppConfigured,
} from "@peal/domain";
import { AdNetwork, DEFAULT_AD_ATTRIBUTION_WINDOW } from "@peal/shared/Ads";
import {
  AdAccountId,
  ConnectLinkId,
  ProfileId,
  SocialAccountId,
  WorkspaceId,
} from "@peal/shared/Ids";
import { SocialLoginKind, SocialPlatform } from "@peal/shared/Platforms";
import { accountLimitReason } from "@peal/shared/Pricing";
import * as Array from "effect/Array";
import * as Clock from "effect/Clock";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as HttpRouter from "effect/http/HttpRouter";
import * as HttpServerResponse from "effect/http/HttpServerResponse";
import * as Match from "effect/Match";
import * as Metric from "effect/Metric";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import * as Result from "effect/Result";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";
import { searchThreadsPlaces } from "../adapters/social/ThreadsLocations.ts";
import { queryTikTokCreatorInfo } from "../adapters/social/TikTokAdapter.ts";
import { AuthService } from "../auth/AuthService.ts";
import type { StoredByoXAppCredentials } from "../auth/TokenVault.ts";
import { TokenVault } from "../auth/TokenVault.ts";
import { workspaceAccountLimit } from "../billing/AccountLimit.ts";
import { ServerConfig } from "../config/ServerConfig.ts";
import type {
  ConnectedToken,
  EncryptedOAuthTokenRecord,
  OAuthConnectStateRecord,
  OperationalStoreError,
} from "../db/OperationalStore.ts";
import { OperationalStore } from "../db/OperationalStore.ts";
import { PublicHttp, validateOutboundUrl } from "../outbound/PublicHttp.ts";
import { stripTrailingSlashes, timingSafeEqualString } from "../shared/ServerHelpers.ts";
import { redactTelemetryText } from "../telemetry/Observability.ts";
import { extractPostHogSessionId, PostHogService } from "../telemetry/PostHogService.ts";
import { makeAnswerOnce } from "./AnswerOnce.ts";
import { ConnectVisitorMetadataSchema } from "./DomainSync.ts";
import {
  INFRASTRUCTURE_FAILURES,
  orUnavailableResponse,
  randomBase64Url,
  randomTokenHex,
  readBoundedJsonBody,
  readBoundedRequestText,
  recordOwnerAudit,
  requireHumanOwnerActor,
  requireWorkspaceMemberActor,
  resolveSafeAppRedirectUrl,
  sha256Base64Url,
  unavailableResponse,
} from "./HttpHelpers.ts";
import type { AdGrant, PendingAccountChoice, SocialGrant } from "./oauth/accountChoice.ts";
import { readAccountChoice, saveAccountChoice } from "./oauth/accountChoice.ts";
import { verifyBlueskyIdentity } from "./oauth/blueskyIdentity.ts";
import {
  AD_OAUTH_DESCRIPTORS,
  BlueskySessionRequestJson,
  BlueskySessionResponseSchema,
  LINKEDIN_API_VERSION,
  LINKEDIN_PAGE_SCOPES,
  LINKEDIN_PROFILE_SCOPES,
  META_GRAPH_API_VERSION,
  OAUTH_STATE_TTL_MS,
  SOCIAL_OAUTH_DESCRIPTORS,
  configuredXClientId,
  decodeJsonResponse,
  decodeJwtExpiryMs,
  encodeBasicAuth,
  inferLinkedInLoginKind,
  parseOAuthTokenResponse,
  resolveAdAppCredentials,
  resolveSocialAppCredentials,
  resolveSocialOAuthScopes,
  socialCallbackUrl,
  TIKTOK_SHORT_CALLBACK_PATH,
} from "./oauth/descriptors.ts";
import type { ResolvedAdAccountProfile, ResolvedSocialProfile } from "./oauth/profiles.ts";
import {
  OAuthProfileLookupError,
  resolveAdAccountProfiles,
  resolveMetaAppScopedUserId,
  resolveMetaGrantedPermissions,
  resolveSocialProfiles,
} from "./oauth/profiles.ts";
import {
  OAuthTokenRefreshError,
  canAutoRefreshAdToken,
  canAutoRefreshSocialToken,
  refreshAdOAuthToken,
  refreshSocialOAuthToken,
  upgradeMetaShortLivedToken,
  upgradeThreadsShortLivedToken,
} from "./oauth/refresh.ts";
import type { RefreshedOAuthToken } from "./oauth/refresh.ts";
import { exchangeTikTokAdsCode, revokeTikTokAdsTokenIfUnused } from "./oauth/tiktokAdsToken.ts";
import {
  repairTikTokSiblingTokens,
  resolveTikTokAdAccountProfile,
} from "./oauth/tiktokAdvertisers.ts";
import {
  exchangeXAdsOAuth1Token,
  requestXAdsOAuth1Token,
  X_ADS_AUTHORIZE_URL,
} from "./oauth/xAdsOAuth1.ts";

export {
  LINKEDIN_API_VERSION,
  LINKEDIN_PAGE_SCOPES,
  LINKEDIN_PROFILE_SCOPES,
  META_GRAPH_API_VERSION,
  OAuthProfileLookupError,
  OAuthTokenRefreshError,
  canAutoRefreshAdToken,
  canAutoRefreshSocialToken,
  inferLinkedInLoginKind,
  parseOAuthTokenResponse,
  refreshAdOAuthToken,
  refreshSocialOAuthToken,
  resolveAdAccountProfiles,
  resolveMetaAppScopedUserId,
  resolveSocialOAuthScopes,
  resolveSocialProfiles,
};
export type { RefreshedOAuthToken };

const OAUTH_STATE_COOKIE_NAME = "peal_oauth_state";
const OAUTH_STATE_COOKIE_MAX_AGE_SEC = Math.floor(OAUTH_STATE_TTL_MS / 1000);
const SAFE_OAUTH_ERROR_CODE_RE = /^[a-z0-9_.-]{1,64}$/iu;

export const oauthFailuresCounter = Metric.counter("peal.oauth.failures", {
  description: "Total OAuth connect failure redirects by provider and safe error code",
  incremental: true,
});

/** Sanitizes an OAuth error code for low-cardinality metrics and structured logs. */
export const sanitizeOAuthErrorCode = (rawErrorCode: string): string => {
  const trimmed = rawErrorCode.trim().toLowerCase();

  return SAFE_OAUTH_ERROR_CODE_RE.test(trimmed) ? trimmed : "provider_error";
};

/**
 * Emits a structured redacted warning and increments `peal.oauth.failures` before an
 * `?oauth_error=...` failure redirect. Never logs tokens, authorization codes, state values,
 * or raw query strings.
 */
export const recordOAuthFailure = (input: {
  readonly errorCode: string;
  readonly kind: "ad" | "social";
  readonly provider: string;
  readonly reason?: string;
}): Effect.Effect<string> => {
  const safeCode = sanitizeOAuthErrorCode(input.errorCode);
  const redactedReason =
    input.reason !== undefined && input.reason.trim().length > 0
      ? redactTelemetryText(input.reason.trim()).slice(0, 300)
      : undefined;

  return Metric.update(
    oauthFailuresCounter.pipe(
      Metric.withAttributes({
        error_code: safeCode,
        provider: input.provider,
      }),
    ),
    1,
  ).pipe(
    Effect.andThen(
      Effect.logWarning("OAuth connect flow failed").pipe(
        Effect.annotateLogs({
          error_code: safeCode,
          kind: input.kind,
          provider: input.provider,
          ...(redactedReason !== undefined ? { reason: redactedReason } : {}),
        }),
      ),
    ),
    Effect.as(safeCode),
  );
};

const isHttpsUrl = (rawUrl: string): boolean => {
  try {
    return new URL(rawUrl).protocol === "https:";
  } catch {
    return false;
  }
};

const isCrossSiteHttps = (appUrl: string, apiUrl: string): boolean => {
  try {
    const app = new URL(appUrl);
    const api = new URL(apiUrl);
    if (app.protocol !== "https:" || api.protocol !== "https:") {
      return false;
    }

    const appHost = app.hostname.toLowerCase();
    const apiHost = api.hostname.toLowerCase();
    if (appHost === apiHost) {
      return false;
    }

    const appSite = appHost.split(".").slice(-2).join(".");
    const apiSite = apiHost.split(".").slice(-2).join(".");
    return appSite !== apiSite;
  } catch {
    return false;
  }
};

export const formatOAuthStateSetCookie = (
  value: string,
  {
    appUrl,
    apiUrl,
    maxAgeSec = OAUTH_STATE_COOKIE_MAX_AGE_SEC,
  }: { readonly appUrl: string; readonly apiUrl: string; readonly maxAgeSec?: number },
): string => {
  const crossSite = isCrossSiteHttps(appUrl, apiUrl);
  const parts = [
    `${OAUTH_STATE_COOKIE_NAME}=${value}`,
    "HttpOnly",
    "Path=/api/oauth",
    `Max-Age=${String(maxAgeSec)}`,
    crossSite ? "SameSite=None" : "SameSite=Lax",
  ];
  if (crossSite || isHttpsUrl(apiUrl)) {
    parts.push("Secure");
  }
  return parts.join("; ");
};

/** Answers a started sign-in, and binds its state to the browser that asked for it. */
export const oauthStartedResponse = (
  started: { readonly state: string },
  { appUrl, apiUrl }: { readonly appUrl: string; readonly apiUrl: string },
): HttpServerResponse.HttpServerResponse =>
  HttpServerResponse.setHeader(
    HttpServerResponse.jsonUnsafe(started),
    "set-cookie",
    formatOAuthStateSetCookie(started.state, {
      appUrl,
      apiUrl,
      maxAgeSec: OAUTH_STATE_COOKIE_MAX_AGE_SEC,
    }),
  );

const readCookieValue = (cookieHeader: string | undefined, name: string): string | null => {
  if (cookieHeader === undefined || cookieHeader.length === 0) {
    return null;
  }

  for (const rawPair of cookieHeader.split(";")) {
    const eqIndex = rawPair.indexOf("=");
    if (eqIndex <= 0) {
      continue;
    }
    const key = rawPair.slice(0, eqIndex).trim();
    if (key === name) {
      return rawPair.slice(eqIndex + 1).trim();
    }
  }

  return null;
};

const clearOAuthStateCookie = (
  response: HttpServerResponse.HttpServerResponse,
  { appUrl, apiUrl }: { readonly appUrl: string; readonly apiUrl: string },
): HttpServerResponse.HttpServerResponse =>
  HttpServerResponse.setHeader(
    response,
    "set-cookie",
    formatOAuthStateSetCookie("", { appUrl, apiUrl, maxAgeSec: 0 }),
  );

const StartOAuthBodySchema = Schema.Struct({
  loginKind: Schema.optional(SocialLoginKind),
  reconnectAccountId: Schema.optional(Schema.NonEmptyString),
  returnTo: Schema.optional(Schema.String),
});

const hasExpiredPlatformToken = (
  tokens: readonly EncryptedOAuthTokenRecord[],
  nowMs: number,
): boolean => tokens.some((token) => token.expiresAtMs !== null && token.expiresAtMs <= nowMs);

const hasReconnectableConnection = (
  tokens: readonly EncryptedOAuthTokenRecord[],
  platform: SocialPlatform,
  connections: Readonly<
    Record<string, { readonly platform: SocialPlatform; readonly status: string }>
  >,
): boolean =>
  tokens.some((token) => {
    const summary = connections[token.accountRefId];
    return (
      summary !== undefined &&
      summary.platform === platform &&
      (summary.status === "needsReconnect" || summary.status === "expiringSoon")
    );
  });

const ACCOUNTS_UNAVAILABLE =
  "Peal couldn't check this workspace's accounts and plan. Try again in a moment.";

const checkExplicitReconnectAccount = (
  store: OperationalStore["Service"],
  workspaceId: string,
  platform: SocialPlatform,
  reconnectAccountId: string,
): Effect.Effect<boolean, HttpServerResponse.HttpServerResponse> =>
  store.getEncryptedToken(reconnectAccountId).pipe(
    Effect.map(
      (existing) =>
        existing !== null &&
        existing.workspaceId === workspaceId &&
        existing.accountKind === "social" &&
        existing.platform === platform,
    ),
    orUnavailableResponse(ACCOUNTS_UNAVAILABLE),
  );

const checkImplicitPlatformReconnect = (input: {
  readonly auth: AuthService["Service"];
  readonly peal: (typeof PealApi.Client)["Service"];
  readonly platform: SocialPlatform;
  readonly store: OperationalStore["Service"];
  readonly workspaceId: string;
}): Effect.Effect<boolean, HttpServerResponse.HttpServerResponse> =>
  Effect.gen(function* () {
    const nowMs = yield* Clock.currentTimeMillis;
    const allTokens = yield* input.store
      .listWorkspaceTokens(input.workspaceId, "social")
      .pipe(orUnavailableResponse(ACCOUNTS_UNAVAILABLE));
    const matchingTokens = allTokens.filter((token) => token.platform === input.platform);
    if (Array.isReadonlyArrayEmpty(matchingTokens)) {
      return false;
    }
    if (hasExpiredPlatformToken(matchingTokens, nowMs)) {
      return true;
    }

    const sysHeaders = yield* input.auth.internalSystemHeaders("oauth-reconnect-check");
    const connectionsView = yield* input.peal.WorkspaceConnections.get(
      WorkspaceId.make(input.workspaceId),
      { headers: sysHeaders },
    ).pipe(Effect.mapError(() => unavailableResponse(ACCOUNTS_UNAVAILABLE)));

    return (
      connectionsView !== null &&
      hasReconnectableConnection(matchingTokens, input.platform, connectionsView.connections)
    );
  });

/**
 * Enforces start-time `maxSocialAccounts` while permitting reconnects of existing accounts
 * in the same workspace. Returns an HTTP error response on rejection, or `null` when allowed, and
 * fails with a 503 when it can't read what the workspace has.
 */
export const enforceSocialStartPlanLimit = (input: {
  readonly atPlanLimit: boolean;
  readonly auth: AuthService["Service"];
  readonly maxSocialAccounts: number | null;
  readonly peal: (typeof PealApi.Client)["Service"];
  readonly platform: SocialPlatform;
  readonly planLimitErrorMessage: string;
  readonly reconnectAccountId?: string;
  readonly store: OperationalStore["Service"];
  readonly workspaceId: string;
}): Effect.Effect<
  HttpServerResponse.HttpServerResponse | null,
  HttpServerResponse.HttpServerResponse
> =>
  Effect.gen(function* () {
    if (input.reconnectAccountId !== undefined) {
      const exists = yield* checkExplicitReconnectAccount(
        input.store,
        input.workspaceId,
        input.platform,
        input.reconnectAccountId,
      );
      return exists
        ? null
        : HttpServerResponse.jsonUnsafe(
            {
              error: `Social account "${input.reconnectAccountId}" was not found for platform "${input.platform}" in this workspace.`,
            },
            { status: 404 },
          );
    }

    if (!input.atPlanLimit) {
      return null;
    }

    const canReconnect = yield* checkImplicitPlatformReconnect(input);

    return canReconnect
      ? null
      : HttpServerResponse.jsonUnsafe({ error: input.planLimitErrorMessage }, { status: 403 });
  });

const findExistingWorkspaceToken = (
  store: OperationalStore["Service"],
  {
    workspaceId,
    accountKind,
    provider,
    externalAccountId,
  }: {
    readonly workspaceId: string;
    readonly accountKind: "social" | "ad";
    readonly provider: string;
    readonly externalAccountId: string;
  },
): Effect.Effect<EncryptedOAuthTokenRecord | undefined, OperationalStoreError> =>
  store
    .listWorkspaceTokens(workspaceId, accountKind)
    .pipe(
      Effect.map((tokens) =>
        tokens.find(
          (token) => token.platform === provider && token.externalAccountId === externalAccountId,
        ),
      ),
    );

/** The plan's account limit, or `null` for none. A plan that can't be read is not the Free plan. */
const resolveMaxSocialAccounts = (input: {
  readonly config: ServerConfig["Service"];
  readonly store: OperationalStore["Service"];
  readonly workspaceId: string;
}): Effect.Effect<number | null, OperationalStoreError> =>
  input.store
    .getWorkspaceBilling(input.workspaceId)
    .pipe(Effect.map((billing) => workspaceAccountLimit(billing, input.config.billingEnabled)));

/** Peal couldn't read what a flow depends on, so it ends without an account, and can start again. */
const temporarilyUnavailable = ({ reason }: { readonly reason: string }) =>
  ({ errorCode: "temporarily_unavailable", reason }) as const;

/**
 * Why the person who started a flow may not finish it, or `null` if they may. Consent happens on the
 * provider's site, and the owner can be removed or demoted meanwhile. A connect link or session
 * carries its own permission, which {@link validateAndRedeemConnectVisitor} checks.
 */
const findFlowRefusal = (
  store: OperationalStore["Service"],
  oauthState: OAuthConnectStateRecord,
): Effect.Effect<
  | { readonly errorCode: "not_authorized" }
  | { readonly errorCode: "temporarily_unavailable"; readonly reason: string }
  | null
> => {
  if (oauthState.connectTokenHash !== null) {
    return Effect.succeed(null);
  }
  const notAuthorized = { errorCode: "not_authorized" } as const;
  const userId = oauthState.initiatedByUserId ?? null;

  return userId === null
    ? Effect.succeed(notAuthorized)
    : store.getMembership(oauthState.workspaceId, userId).pipe(
        Effect.map((membership) => (membership?.role === "owner" ? null : notAuthorized)),
        Effect.catch((error) => Effect.succeed(temporarilyUnavailable(error))),
      );
};

/**
 * Uses up the state a callback came back with, or answers `null` for one that is unknown, expired or
 * already used. When the store fails, nobody knows where the flow started, so it can't be sent back
 * there. The caller keeps its state cookie: reloading the page asks the store again, which still
 * accepts each state only once.
 */
const consumeCallbackState = (
  store: OperationalStore["Service"],
  state: string,
  expected: { readonly kind: "ad" | "social"; readonly provider: AdNetwork | SocialPlatform },
): Effect.Effect<OAuthConnectStateRecord | null, HttpServerResponse.HttpServerResponse> =>
  store.consumeOAuthState(state, expected).pipe(
    Effect.tapError((error) =>
      recordOAuthFailure({ ...expected, ...temporarilyUnavailable(error) }),
    ),
    Effect.mapError(() =>
      unavailableResponse("Peal couldn't finish connecting this account. Reload this page."),
    ),
  );

const BYO_X_CLIENT_CHANGED_REASON =
  "The X app this account was connected with was changed or removed. Reconnect the account to keep publishing.";

const loadByoXAppForOAuth = (
  vault: TokenVault["Service"],
  platform: SocialPlatform,
  workspaceId: string,
): Effect.Effect<StoredByoXAppCredentials | null, HttpServerResponse.HttpServerResponse> =>
  platform === "x"
    ? vault
        .getByoXAppCredentials(workspaceId)
        .pipe(
          Effect.mapError((error) =>
            HttpServerResponse.jsonUnsafe(
              { error: `Failed to load BYO X app credentials: ${error.reason}` },
              { status: 503 },
            ),
          ),
        )
    : Effect.succeed(null);

const prepareByoXAppMutation = (input: {
  readonly config: ServerConfig["Service"];
  readonly store: OperationalStore["Service"];
  readonly workspaceId: string;
}): Effect.Effect<
  {
    readonly platformXClientId: string | null;
    readonly previousClientId: string | null;
  },
  HttpServerResponse.HttpServerResponse
> =>
  Effect.gen(function* () {
    const previous = yield* input.store
      .getByoXApp(input.workspaceId)
      .pipe(
        Effect.mapError((error) =>
          HttpServerResponse.jsonUnsafe({ error: error.reason }, { status: 500 }),
        ),
      );
    const platformXClientId =
      resolveSocialAppCredentials(input.config, "x", null)?.clientId ?? null;
    const stampClientId = previous?.clientId ?? platformXClientId;
    if (stampClientId !== null) {
      yield* input.store
        .stampMissingXClientId(input.workspaceId, stampClientId)
        .pipe(
          Effect.mapError((error) =>
            HttpServerResponse.jsonUnsafe({ error: error.reason }, { status: 500 }),
          ),
        );
    }

    return { platformXClientId, previousClientId: previous?.clientId ?? null };
  });

const syncByoXAppChange = (input: {
  readonly auth: AuthService["Service"];
  readonly configured: boolean;
  readonly nextClientId: string | null;
  readonly peal: (typeof PealApi.Client)["Service"];
  readonly platformXClientId: string | null;
  readonly previousClientId: string | null;
  readonly store: OperationalStore["Service"];
  readonly workspaceId: string;
}): Effect.Effect<readonly EncryptedOAuthTokenRecord[]> =>
  Effect.gen(function* () {
    const sysHeaders = yield* input.auth.internalSystemHeaders("byo-x-app-config");
    yield* input.peal
      .SetByoXAppConfigured(
        new SetByoXAppConfigured({
          configured: input.configured,
          workspaceId: WorkspaceId.make(input.workspaceId),
        }),
        { headers: sysHeaders },
      )
      .pipe(Effect.ignore);
    yield* input.store
      .setByoXAppConfigured(input.workspaceId, input.configured)
      .pipe(Effect.ignore);

    const workspaceSocialTokens = yield* input.store
      .listWorkspaceTokens(input.workspaceId, "social")
      .pipe(Effect.orElseSucceed(() => [] as readonly EncryptedOAuthTokenRecord[]));
    const xTokens = workspaceSocialTokens.filter((token) => token.platform === "x");

    if (
      input.previousClientId !== null &&
      input.previousClientId !== input.nextClientId &&
      input.previousClientId !== input.platformXClientId
    ) {
      const affectedTokens = xTokens.filter(
        (token) => token.oauthClientId === input.previousClientId,
      );
      yield* Effect.forEach(
        affectedTokens,
        (token) =>
          input.peal
            .MarkNeedsReconnect(
              new MarkNeedsReconnect({
                reason: BYO_X_CLIENT_CHANGED_REASON,
                socialAccountId: SocialAccountId.make(token.accountRefId),
                workspaceId: WorkspaceId.make(input.workspaceId),
              }),
              { headers: sysHeaders },
            )
            .pipe(Effect.ignore),
        { concurrency: 4, discard: true },
      );
    }

    return xTokens;
  });

/** Puts back what a connection replaced, only while the row still holds what it wrote. */
const rollbackCredentialOnConnectFailure = (input: {
  readonly connected: ConnectedToken;
  readonly fallbackOAuthClientId?: string | null;
  readonly store: OperationalStore["Service"];
}): Effect.Effect<void> => {
  const { previous, record } = input.connected;
  if (previous === null) {
    return input.store
      .deleteEncryptedToken({
        workspaceId: record.workspaceId,
        accountRefId: record.accountRefId,
        expectedAccessTokenCiphertext: record.accessTokenCiphertext,
      })
      .pipe(Effect.ignore);
  }

  const oauthClientId = previous.oauthClientId ?? input.fallbackOAuthClientId ?? null;

  return input.store
    .replaceEncryptedToken({ ...previous, oauthClientId }, record.accessTokenCiphertext)
    .pipe(Effect.ignore);
};

const redirectOAuthFailure = (input: {
  readonly errorCode: string;
  readonly kind: "ad" | "social";
  readonly provider: string;
  readonly reason?: string;
  readonly redirectAfter: string;
  readonly respond: (
    response: HttpServerResponse.HttpServerResponse,
  ) => HttpServerResponse.HttpServerResponse;
}): Effect.Effect<HttpServerResponse.HttpServerResponse> =>
  recordOAuthFailure({
    errorCode: input.errorCode,
    kind: input.kind,
    provider: input.provider,
    ...(input.reason !== undefined ? { reason: input.reason } : {}),
  }).pipe(
    Effect.map(() =>
      input.respond(
        HttpServerResponse.redirect(
          appendRedirectQuery(input.redirectAfter, { oauth_error: input.errorCode }),
          { status: 302 },
        ),
      ),
    ),
  );

interface ClaimedConnectSession {
  readonly claimedAtMs: number;
  readonly resourceId: string;
  readonly tokenHash: string;
}

type ConnectVisitorRedemptionResult =
  | {
      readonly ok: true;
      readonly profileId: ProfileId | undefined;
      /** Single-use connect session this callback claimed, for {@link settleClaimedSession}. */
      readonly session: ClaimedConnectSession | null;
    }
  | {
      readonly ok: false;
      readonly refusal:
        | { readonly errorCode: "connect_link_exhausted" | "connect_link_invalid" }
        | { readonly errorCode: "temporarily_unavailable"; readonly reason: string };
    };

const LINK_INVALID = {
  ok: false,
  refusal: { errorCode: "connect_link_invalid" },
} as const;

/**
 * Tells a link that takes no more accounts from a use that couldn't be counted. A use whose answer
 * got lost may have been counted all the same. It isn't given back, so a link never gets more uses
 * than its owner allowed.
 */
const linkUseRefusal = (
  error: Effect.Error<ReturnType<(typeof PealApi.Client)["Service"]["RecordConnectLinkUse"]>>,
) =>
  Match.value(error).pipe(
    Match.tag("SignInCheckUnavailable", ...INFRASTRUCTURE_FAILURES, ({ _tag }) =>
      temporarilyUnavailable({ reason: `RecordConnectLinkUse failed with ${_tag}` }),
    ),
    Match.tag(
      "ConnectLinkExhausted",
      "ConnectLinkExpired",
      "ConnectLinkNotFound",
      "ConnectLinkRevokedError",
      "Forbidden",
      "InvalidConnectToken",
      "NotSignedIn",
      () => ({ errorCode: "connect_link_exhausted" }) as const,
    ),
    Match.exhaustive,
  );

const validateAndRedeemConnectVisitor = (input: {
  readonly connectedLabel: string;
  readonly connectTokenHash: string | null;
  readonly kind: "social" | "ad";
  readonly nowMs: number;
  readonly peal: (typeof PealApi.Client)["Service"];
  readonly provider: SocialPlatform | AdNetwork;
  readonly store: OperationalStore["Service"];
  readonly sysHeaders: ReturnType<
    (typeof AuthService.Service)["internalSystemHeaders"]
  > extends Effect.Effect<infer H, unknown, unknown>
    ? H
    : never;
}): Effect.Effect<ConnectVisitorRedemptionResult> =>
  Effect.gen(function* () {
    if (input.connectTokenHash === null) {
      return { ok: true as const, profileId: undefined, session: null };
    }

    const visitor = yield* input.store.findVisitorTokenByHash(input.connectTokenHash);
    if (
      visitor === null ||
      visitor.kind !== "connect" ||
      visitor.revoked ||
      visitor.expiresAtMs <= input.nowMs
    ) {
      return LINK_INVALID;
    }

    const visitorMeta = yield* Schema.decodeEffect(ConnectVisitorMetadataSchema)(
      visitor.metadataJson,
    ).pipe(Effect.orElseSucceed(() => null));
    const providerAllowed =
      visitorMeta !== null &&
      (input.kind === "social"
        ? visitorMeta.allowedPlatforms.some((platform) => platform === input.provider)
        : visitorMeta.allowedAdNetworks.some((network) => network === input.provider));
    if (!providerAllowed) {
      return LINK_INVALID;
    }

    const profileId =
      visitorMeta.profileId !== undefined && visitorMeta.profileId.length > 0
        ? ProfileId.make(visitorMeta.profileId)
        : undefined;
    const expectedSessionKind =
      input.kind === "social" ? "social_connect_session" : "ad_connect_session";
    if (visitorMeta.sessionKind === expectedSessionKind) {
      const claimedAtMs = yield* input.store.claimConnectSession(input.connectTokenHash);

      return claimedAtMs === null
        ? LINK_INVALID
        : {
            ok: true as const,
            profileId,
            session: {
              claimedAtMs,
              resourceId: visitor.resourceId,
              tokenHash: input.connectTokenHash,
            },
          };
    }

    return yield* input.peal
      .RecordConnectLinkUse(
        new RecordConnectLinkUse({
          connectedLabel: input.connectedLabel,
          connectLinkId: ConnectLinkId.make(visitor.resourceId),
          tokenDigest: input.connectTokenHash,
        }),
        { headers: input.sysHeaders },
      )
      .pipe(
        Effect.match({
          onFailure: (error) => ({ ok: false as const, refusal: linkUseRefusal(error) }),
          onSuccess: () => ({ ok: true as const, profileId, session: null }),
        }),
      );
  }).pipe(
    Effect.catch((error) =>
      Effect.succeed({ ok: false as const, refusal: temporarilyUnavailable(error) }),
    ),
  );

const SESSION_REVOKE_RETRY_SCHEDULE = Schedule.exponential("100 millis").pipe(
  Schedule.upTo({ times: 3 }),
);

/**
 * Runs the connection a session was claimed for. A connected account uses the session up. Any
 * other end, a crash included, lets the visitor try again.
 */
const settleClaimedSession = <A, E>(
  input: {
    readonly session: ClaimedConnectSession | null;
    readonly store: OperationalStore["Service"];
    readonly workspaceId: string;
  },
  connect: Effect.Effect<A, E>,
): Effect.Effect<A, E> => {
  const { session, store, workspaceId } = input;
  if (session === null) {
    return connect;
  }

  return connect.pipe(
    Effect.onExit((exit) =>
      Exit.isSuccess(exit)
        ? store
            .revokeVisitorTokenByResource(workspaceId, "connect", session.resourceId)
            .pipe(Effect.retry(SESSION_REVOKE_RETRY_SCHEDULE), Effect.ignore)
        : store.releaseConnectSession(session.tokenHash, session.claimedAtMs).pipe(Effect.ignore),
    ),
  );
};

export type BlueskyConnectFlowError =
  | { readonly kind: "identity_mismatch"; readonly reason: string }
  | { readonly kind: "identity_unavailable" }
  | { readonly kind: "invalid_service_url"; readonly reason: string }
  | { readonly kind: "invalid_payload"; readonly reason: string }
  | { readonly kind: "invalid_credentials" }
  | { readonly kind: "upstream_error" }
  | { readonly kind: "plan_limit_reached"; readonly maxSocialAccounts: number }
  | { readonly kind: "plan_unavailable" }
  | { readonly kind: "vault_error"; readonly reason: string }
  | { readonly kind: "connect_failed" };

export interface BlueskyConnectFlowSuccess {
  readonly did: string;
  readonly displayName: string;
  readonly handle: string;
  readonly platform: "bluesky";
  readonly profileId: string | null;
  readonly reconnected: boolean;
  readonly serviceUrl: string;
  readonly socialAccountId: SocialAccountId;
}

const authenticateBlueskySession = (input: {
  readonly appPassword: string;
  readonly identifier: string;
  readonly publicHttp: PublicHttp["Service"];
  readonly serviceUrl?: string;
}): Effect.Effect<
  {
    readonly origin: string;
    readonly session: typeof BlueskySessionResponseSchema.Type;
  },
  BlueskyConnectFlowError
> =>
  Effect.gen(function* () {
    const rawService = stripTrailingSlashes((input.serviceUrl ?? "https://bsky.social").trim());
    const validated = yield* validateOutboundUrl(rawService).pipe(
      Effect.mapError((error): BlueskyConnectFlowError => ({
        kind: "invalid_service_url",
        reason: error.reason,
      })),
    );

    const sessionPayload = yield* Schema.encodeEffect(BlueskySessionRequestJson)({
      identifier: input.identifier.trim(),
      password: input.appPassword,
    }).pipe(
      Effect.mapError((): BlueskyConnectFlowError => ({
        kind: "invalid_payload",
        reason: "Invalid Bluesky credentials",
      })),
    );

    const sessionReq = HttpClientRequest.post(
      `${validated.origin}/xrpc/com.atproto.server.createSession`,
    ).pipe(
      HttpClientRequest.setHeader("content-type", "application/json"),
      HttpClientRequest.bodyText(sessionPayload, "application/json"),
    );

    const response = yield* input.publicHttp
      .execute(sessionReq)
      .pipe(Effect.orElseSucceed(() => null));
    if (response === null || response.status < 200 || response.status >= 300) {
      return yield* Effect.fail<BlueskyConnectFlowError>({ kind: "invalid_credentials" });
    }

    const text = yield* response.text.pipe(Effect.orElseSucceed(() => ""));
    const session = yield* decodeJsonResponse(text, BlueskySessionResponseSchema);
    if (session === null) {
      return yield* Effect.fail<BlueskyConnectFlowError>({ kind: "upstream_error" });
    }

    yield* verifyBlueskyIdentity({
      did: session.did,
      handle: session.handle,
      origin: validated.origin,
      publicHttp: input.publicHttp,
    }).pipe(
      Effect.mapError(({ kind, reason }): BlueskyConnectFlowError =>
        kind === "mismatch"
          ? { kind: "identity_mismatch", reason }
          : { kind: "identity_unavailable" },
      ),
    );

    return { origin: validated.origin, session };
  });

const recordBlueskyConnectTelemetry = (input: {
  readonly did: string;
  readonly handle: string;
  readonly maybePostHog: Option.Option<PostHogService["Service"]>;
  readonly posthogSessionId?: string;
  readonly reconnected: boolean;
  readonly socialAccountId: SocialAccountId;
  readonly store: OperationalStore["Service"];
  readonly userId: string;
  readonly workspaceId: string;
}): Effect.Effect<void> =>
  Effect.gen(function* () {
    yield* recordOwnerAudit({
      action: "connection.bluesky.connected",
      category: "workspace",
      metadata: {
        did: input.did,
        handle: input.handle,
        reconnected: input.reconnected,
        socialAccountId: input.socialAccountId,
      },
      store: input.store,
      targetId: input.socialAccountId,
      userId: input.userId,
      workspaceId: input.workspaceId,
    });

    if (Option.isSome(input.maybePostHog)) {
      yield* input.maybePostHog.value.capture({
        distinctId: input.workspaceId,
        event: "connection_connected",
        ...(input.posthogSessionId !== undefined
          ? { posthogSessionId: input.posthogSessionId }
          : {}),
        properties: {
          platform: "bluesky",
          via: "app_password",
        },
        workspaceId: WorkspaceId.make(input.workspaceId),
      });
    }
  });

/**
 * Shared Bluesky App-Password verification, reconnect reuse, plan-limit enforcement,
 * TokenVault persistence, and domain `ConnectSocialAccount` registration used by both
 * `/api/oauth/:workspaceId/social/bluesky/connect` and `/v1/connections/bluesky/app-password`.
 */
export const connectBlueskyAppPasswordAccount = (input: {
  readonly appPassword: string;
  readonly identifier: string;
  readonly posthogSessionId?: string;
  readonly profileId?: ProfileId;
  readonly serviceUrl?: string;
  readonly userId: string;
  readonly workspaceId: string;
}): Effect.Effect<
  BlueskyConnectFlowSuccess,
  BlueskyConnectFlowError,
  | ServerConfig
  | OperationalStore
  | TokenVault
  | AuthService
  | typeof PealApi.Client.Identifier
  | PublicHttp
> =>
  Effect.gen(function* () {
    const [publicHttp, config, store, vault, auth, peal, maybePostHog] = yield* Effect.all(
      [
        PublicHttp,
        ServerConfig,
        OperationalStore,
        TokenVault,
        AuthService,
        PealApi.Client,
        Effect.serviceOption(PostHogService),
      ],
      { concurrency: 1 },
    );

    const { origin, session } = yield* authenticateBlueskySession({
      appPassword: input.appPassword,
      identifier: input.identifier,
      publicHttp,
      ...(input.serviceUrl !== undefined ? { serviceUrl: input.serviceUrl } : {}),
    });

    const maxSocialAccounts = yield* resolveMaxSocialAccounts({
      config,
      store,
      workspaceId: input.workspaceId,
    }).pipe(
      Effect.tapError(({ reason }) =>
        Effect.logError("Could not read the plan of a workspace that connects an account").pipe(
          Effect.annotateLogs({ reason, workspaceId: input.workspaceId }),
        ),
      ),
      Effect.mapError((): BlueskyConnectFlowError => ({ kind: "plan_unavailable" })),
    );
    const handle = session.handle.startsWith("@") ? session.handle : `@${session.handle}`;
    const displayName = session.handle.replace(/^@/u, "");
    const blueskyExpiresAtMs = decodeJwtExpiryMs(session.accessJwt);

    // A request cut short here must not leave a login without its account.
    const { reconnected, socialAccountId } = yield* Effect.gen(function* () {
      const connected = yield* vault
        .connectSocialCredential(
          {
            accountRefId: `soc_bluesky_${randomTokenHex(6)}`,
            credentials: {
              accessToken: Redacted.make(session.accessJwt),
              externalAccountId: session.did,
              handle,
              serviceUrl: origin,
            },
            expiresAtMs: blueskyExpiresAtMs,
            platform: "bluesky",
            refreshToken:
              session.refreshJwt !== undefined ? Redacted.make(session.refreshJwt) : null,
            scopes: "atproto.app-password",
            workspaceId: input.workspaceId,
            xAnalyticsOptIn: false,
          },
          maxSocialAccounts,
        )
        .pipe(
          Effect.mapError((error): BlueskyConnectFlowError => ({
            kind: "vault_error",
            reason: error.reason,
          })),
        );
      if (connected._tag === "LimitReached") {
        return yield* Effect.fail<BlueskyConnectFlowError>({
          kind: "plan_limit_reached",
          maxSocialAccounts: maxSocialAccounts ?? 0,
        });
      }
      const socialAccountId = SocialAccountId.make(connected.record.accountRefId);
      const reconnected = connected.previous !== null;

      const sysHeaders = yield* auth.internalSystemHeaders("bluesky-connect");
      const connectOutcome = yield* peal
        .ConnectSocialAccount(
          new ConnectSocialAccount({
            displayName,
            externalAccountId: session.did,
            handle,
            loginKind: null,
            platform: "bluesky",
            ...(input.profileId !== undefined ? { profileId: input.profileId } : {}),
            socialAccountId,
            tokenExpiresAt:
              blueskyExpiresAtMs !== null ? DateTime.makeUnsafe(blueskyExpiresAtMs) : null,
            vaultRef: `vault:${input.workspaceId}:${socialAccountId}`,
            workspaceId: WorkspaceId.make(input.workspaceId),
          }),
          { headers: sysHeaders },
        )
        .pipe(Effect.result);

      if (Result.isFailure(connectOutcome)) {
        yield* rollbackCredentialOnConnectFailure({ connected, store });

        return yield* Effect.fail<BlueskyConnectFlowError>({ kind: "connect_failed" });
      }

      return { reconnected, socialAccountId };
    }).pipe(Effect.uninterruptible);

    yield* recordBlueskyConnectTelemetry({
      did: session.did,
      handle,
      maybePostHog,
      ...(input.posthogSessionId !== undefined ? { posthogSessionId: input.posthogSessionId } : {}),
      reconnected,
      socialAccountId,
      store,
      userId: input.userId,
      workspaceId: input.workspaceId,
    });

    return {
      did: session.did,
      displayName,
      handle,
      platform: "bluesky" as const,
      profileId: input.profileId ?? null,
      reconnected,
      serviceUrl: origin,
      socialAccountId,
    };
  });

const LINKEDIN_PAGE_STATE_PREFIX = "ost_linkedinPage_";

const resolveEffectiveSocialLoginKind = (
  config: ServerConfig["Service"],
  platform: SocialPlatform,
  requested: SocialLoginKind | null | undefined,
): Option.Option<SocialLoginKind | null> => {
  if (platform === "linkedin") {
    if (requested === undefined || requested === null) {
      const hasProfileCreds =
        resolveSocialAppCredentials(config, "linkedin", null, "linkedinProfile") !== null;
      const hasPagesCreds =
        resolveSocialAppCredentials(config, "linkedin", null, "linkedinPage") !== null;
      if (!hasProfileCreds && hasPagesCreds) {
        return Option.some("linkedinPage");
      }

      return Option.some("linkedinProfile");
    }
    if (requested === "linkedinProfile") {
      return Option.some("linkedinProfile");
    }
    if (requested === "linkedinPage") {
      return Option.some("linkedinPage");
    }
    return Option.none();
  }

  if (requested === undefined || requested === null) {
    return Option.some(null);
  }

  if ((platform === "facebook" || platform === "instagram") && requested === "facebookLogin") {
    return Option.some("facebookLogin");
  }

  return Option.none();
};

const extractLoginKindFromState = (
  platform: SocialPlatform,
  state: string,
): SocialLoginKind | null => {
  if (platform === "linkedin") {
    return state.startsWith(LINKEDIN_PAGE_STATE_PREFIX) ? "linkedinPage" : "linkedinProfile";
  }

  return null;
};

const ChooseAccountBodySchema = Schema.Struct({ externalAccountId: Schema.NonEmptyString });

const accountChoiceExpired = HttpServerResponse.jsonUnsafe(
  { error: "This choice expired. Connect the account again." },
  { status: 404 },
);

const accountsUnavailable = unavailableResponse(
  "Peal couldn't look them up right now. Reload this page.",
);

const BlueskyConnectBodySchema = Schema.Struct({
  appPassword: Schema.NonEmptyString,
  identifier: Schema.NonEmptyString,
  serviceUrl: Schema.optional(Schema.String),
});

const ByoXAppBodySchema = Schema.Struct({
  clientId: Schema.NonEmptyString,
  clientSecret: Schema.NonEmptyString,
});

const appendRedirectQuery = (
  targetUrl: string,
  params: Readonly<Record<string, string>>,
): string => {
  try {
    const parsed = new URL(targetUrl);
    for (const [key, value] of Object.entries(params)) {
      parsed.searchParams.set(key, value);
    }
    return parsed.toString();
  } catch {
    return targetUrl;
  }
};

const LOCAL_DEV_REDIRECT_HOSTS = new Set(["localhost", "127.0.0.1"]);

const resolveTrustedConnectSessionRedirectUrl = (candidate: string | undefined): string | null => {
  const trimmed = candidate?.trim() ?? "";
  if (trimmed.length === 0) {
    return null;
  }

  try {
    const parsed = new URL(trimmed);
    const hasCredentials = parsed.username.length > 0 || parsed.password.length > 0;
    const isAllowedScheme =
      parsed.protocol === "https:" ||
      (parsed.protocol === "http:" && LOCAL_DEV_REDIRECT_HOSTS.has(parsed.hostname));

    return !hasCredentials && isAllowedScheme ? parsed.toString() : null;
  } catch {
    return null;
  }
};

/** The owner to re-check in the callback. A visitor on a connect link has no account to check. */
const initiatorOf = (input: {
  readonly connectTokenHash?: string | null;
  readonly userId: string;
}): string | null => ((input.connectTokenHash ?? null) === null ? input.userId : null);

/**
 * Shared helper starting a Social OAuth 2.0 / PKCE flow for workspace owners or verified client connect links.
 */
export const startSocialOAuthFlow = (input: {
  readonly connectTokenHash?: string | null;
  readonly loginKind?: SocialLoginKind | null;
  readonly platform: SocialPlatform;
  readonly returnTo?: string;
  readonly trustedSessionRedirectUrl?: string;
  readonly userId: string;
  readonly workspaceId: string;
}): Effect.Effect<
  { readonly authorizationUrl: string; readonly state: string },
  HttpServerResponse.HttpServerResponse,
  ServerConfig | OperationalStore | TokenVault
> =>
  Effect.gen(function* () {
    const config = yield* ServerConfig;
    const store = yield* OperationalStore;
    const vault = yield* TokenVault;

    const effectiveLoginKindOpt = resolveEffectiveSocialLoginKind(
      config,
      input.platform,
      input.loginKind,
    );
    if (Option.isNone(effectiveLoginKindOpt)) {
      return yield* Effect.fail(
        HttpServerResponse.jsonUnsafe(
          {
            error: `Unsupported loginKind "${String(input.loginKind)}" for platform "${input.platform}"`,
          },
          { status: 400 },
        ),
      );
    }
    const effectiveLoginKind = effectiveLoginKindOpt.value;

    const byoXApp = yield* loadByoXAppForOAuth(vault, input.platform, input.workspaceId);
    const credentials = resolveSocialAppCredentials(
      config,
      input.platform,
      byoXApp !== null
        ? { clientId: byoXApp.clientId, clientSecret: Redacted.value(byoXApp.clientSecret) }
        : null,
      effectiveLoginKind,
    );
    if (credentials === null) {
      return yield* Effect.fail(
        HttpServerResponse.jsonUnsafe(
          {
            error:
              input.platform === "bluesky"
                ? "Bluesky OAuth client is not configured; use POST /api/oauth/:workspaceId/social/bluesky/connect with an App Password or set BLUESKY_OAUTH_CLIENT_ID"
                : `OAuth credentials for "${input.platform}" are not configured on this server`,
          },
          { status: 503 },
        ),
      );
    }

    const redirectReturnTo =
      input.trustedSessionRedirectUrl !== undefined
        ? resolveTrustedConnectSessionRedirectUrl(input.trustedSessionRedirectUrl)
        : resolveSafeAppRedirectUrl(input.returnTo, {
            fallbackPath: `/${encodeURIComponent(input.workspaceId)}/settings/connections?connected=${encodeURIComponent(input.platform)}`,
            appUrl: config.appUrl,
          });
    if (redirectReturnTo === null) {
      return yield* Effect.fail(
        HttpServerResponse.jsonUnsafe({ error: "Invalid returnTo redirect URL" }, { status: 400 }),
      );
    }

    const state =
      effectiveLoginKind === "linkedinPage"
        ? `${LINKEDIN_PAGE_STATE_PREFIX}${randomTokenHex(24)}`
        : `ost_${randomTokenHex(24)}`;
    const { codeChallenge } = yield* persistOAuthPkceState({
      connectTokenHash: input.connectTokenHash ?? null,
      initiatedByUserId: initiatorOf(input),
      kind: "social",
      provider: input.platform,
      redirectAfter: redirectReturnTo,
      state,
      store,
      workspaceId: input.workspaceId,
    });

    const callbackUrl = socialCallbackUrl(config, input.platform);
    const descriptor = SOCIAL_OAUTH_DESCRIPTORS[input.platform];
    const scopes = resolveSocialOAuthScopes(input.platform, effectiveLoginKind, config);
    const url = new URL(descriptor.authUrl);

    if (input.platform === "tiktok") {
      url.searchParams.set("client_key", credentials.clientId);
    } else {
      url.searchParams.set("client_id", credentials.clientId);
    }
    url.searchParams.set("redirect_uri", callbackUrl);
    url.searchParams.set("response_type", "code");
    url.searchParams.set("scope", scopes);
    url.searchParams.set("state", state);

    if (input.platform === "x" || input.platform === "bluesky") {
      url.searchParams.set("code_challenge", codeChallenge);
      url.searchParams.set("code_challenge_method", "S256");
    }

    if (input.platform === "youtube") {
      url.searchParams.set("access_type", "offline");
      url.searchParams.set("prompt", "consent");
    }

    return { authorizationUrl: url.toString(), state };
  });

const rollbackAdCredentialAndRevokeIfNeeded = (input: {
  readonly accessToken: string;
  readonly config: ServerConfig["Service"];
  readonly connected: ConnectedToken;
  readonly errorCode: string;
  readonly network: AdNetwork;
  readonly publicHttp: PublicHttp["Service"];
  readonly store: OperationalStore["Service"];
  readonly vault: TokenVault["Service"];
}) =>
  Effect.gen(function* () {
    yield* rollbackCredentialOnConnectFailure({ connected: input.connected, store: input.store });
    if (input.network === "tiktok" && input.connected.previous === null) {
      yield* revokeTikTokAdsTokenIfUnused({
        accessToken: Redacted.make(input.accessToken),
        config: input.config,
        publicHttp: input.publicHttp,
        store: input.store,
        vault: input.vault,
      });
    }
    yield* recordOAuthFailure({
      errorCode: input.errorCode,
      kind: "ad",
      provider: input.network,
    });
  });

const redirectAfterOAuthConnected = (
  redirectAfter: string,
  { accountId, connected }: { readonly accountId: string; readonly connected: string },
) =>
  HttpServerResponse.redirect(appendRedirectQuery(redirectAfter, { accountId, connected }), {
    status: 302,
  });

const formatAccountChoiceDetail = (
  candidate: PendingAccountChoice["candidates"][number],
): string => {
  if ("handle" in candidate) {
    return candidate.handle;
  }

  return candidate.loginCustomerId !== undefined
    ? `${candidate.externalAccountId} · via ${candidate.managerDisplayName ?? candidate.loginCustomerId}`
    : candidate.externalAccountId;
};

const persistOAuthPkceState = (input: {
  readonly codeVerifierOverride?: string;
  readonly connectTokenHash?: string | null;
  readonly initiatedByUserId: string | null;
  readonly kind: "ad" | "social";
  readonly provider: string;
  readonly redirectAfter: string;
  readonly state: string;
  readonly store: OperationalStore["Service"];
  readonly workspaceId: string;
}): Effect.Effect<{ readonly codeChallenge: string }, HttpServerResponse.HttpServerResponse> =>
  Effect.gen(function* () {
    const codeVerifier = input.codeVerifierOverride ?? randomBase64Url(48);
    const codeChallenge = yield* sha256Base64Url(codeVerifier);
    const nowMs = yield* Clock.currentTimeMillis;

    yield* input.store
      .saveOAuthState({
        codeVerifier,
        connectTokenHash: input.connectTokenHash ?? null,
        expiresAtMs: nowMs + OAUTH_STATE_TTL_MS,
        initiatedByUserId: input.initiatedByUserId,
        kind: input.kind,
        provider: input.provider,
        redirectAfter: input.redirectAfter,
        state: input.state,
        workspaceId: input.workspaceId,
      })
      .pipe(
        Effect.mapError((error) =>
          HttpServerResponse.jsonUnsafe({ error: error.reason }, { status: 500 }),
        ),
      );

    return { codeChallenge };
  });

const startXAdsOAuth1Flow = (input: {
  readonly callbackUrl: string;
  readonly connectTokenHash?: string | null;
  readonly creds: { readonly clientId: string; readonly clientSecret: string };
  readonly initiatedByUserId: string | null;
  readonly redirectAfter: string;
  readonly state: string;
  readonly store: OperationalStore["Service"];
  readonly workspaceId: string;
}): Effect.Effect<
  { readonly authorizationUrl: string; readonly state: string },
  HttpServerResponse.HttpServerResponse
> =>
  Effect.gen(function* () {
    const maybePublicHttp = yield* Effect.serviceOption(PublicHttp);
    if (Option.isNone(maybePublicHttp)) {
      return yield* Effect.fail(
        HttpServerResponse.jsonUnsafe(
          { error: "Outbound HTTP client unavailable for X Ads OAuth 1.0a" },
          { status: 503 },
        ),
      );
    }

    const xCallbackUrl = appendRedirectQuery(input.callbackUrl, { state: input.state });
    const requestToken = yield* requestXAdsOAuth1Token({
      callbackUrl: xCallbackUrl,
      consumerKey: input.creds.clientId,
      consumerSecret: input.creds.clientSecret,
      publicHttp: maybePublicHttp.value,
    }).pipe(
      Effect.mapError((error) =>
        HttpServerResponse.jsonUnsafe({ error: error.reason }, { status: 502 }),
      ),
    );

    yield* persistOAuthPkceState({
      codeVerifierOverride: `${requestToken.oauthToken}:${requestToken.oauthTokenSecret}`,
      connectTokenHash: input.connectTokenHash ?? null,
      initiatedByUserId: input.initiatedByUserId,
      kind: "ad",
      provider: "x",
      redirectAfter: input.redirectAfter,
      state: input.state,
      store: input.store,
      workspaceId: input.workspaceId,
    });

    const authUrl = new URL(X_ADS_AUTHORIZE_URL);
    authUrl.searchParams.set("oauth_token", requestToken.oauthToken);

    return { authorizationUrl: authUrl.toString(), state: input.state };
  });

const splitStoredXAdsRequestToken = (
  codeVerifier: string | undefined,
): { readonly expectedToken: string; readonly requestSecret: string } | null => {
  const storedVerifier = codeVerifier ?? "";
  const sep = storedVerifier.indexOf(":");
  if (sep <= 0 || sep >= storedVerifier.length - 1) {
    return null;
  }

  return {
    expectedToken: storedVerifier.slice(0, sep),
    requestSecret: storedVerifier.slice(sep + 1),
  };
};

const exchangeXAdsCallbackToken = (input: {
  readonly code: string;
  readonly codeVerifier?: string;
  readonly creds: { readonly clientId: string; readonly clientSecret: string };
  readonly oauthTokenParam?: string | null;
  readonly publicHttp: PublicHttp["Service"];
  readonly redirectAfter: string;
  readonly respond: (
    response: HttpServerResponse.HttpServerResponse,
  ) => HttpServerResponse.HttpServerResponse;
}): Effect.Effect<AdCallbackTokenOutcome> =>
  Effect.gen(function* () {
    const stored = splitStoredXAdsRequestToken(input.codeVerifier);
    if (
      stored === null ||
      input.oauthTokenParam === undefined ||
      input.oauthTokenParam === null ||
      !timingSafeEqualString(stored.expectedToken, input.oauthTokenParam)
    ) {
      const response = yield* redirectOAuthFailure({
        errorCode: "invalid_oauth_token",
        kind: "ad",
        provider: "x",
        reason: "X Ads OAuth 1.0a callback oauth_token did not match stored request token",
        redirectAfter: input.redirectAfter,
        respond: input.respond,
      });

      return { ok: false as const, response };
    }

    const exchanged = yield* exchangeXAdsOAuth1Token({
      consumerKey: input.creds.clientId,
      consumerSecret: input.creds.clientSecret,
      oauthToken: stored.expectedToken,
      oauthTokenSecret: stored.requestSecret,
      oauthVerifier: input.code,
      publicHttp: input.publicHttp,
    }).pipe(Effect.result);
    if (Result.isFailure(exchanged)) {
      const response = yield* redirectOAuthFailure({
        errorCode: exchanged.failure.code,
        kind: "ad",
        provider: "x",
        reason: exchanged.failure.reason,
        redirectAfter: input.redirectAfter,
        respond: input.respond,
      });

      return { ok: false as const, response };
    }

    return {
      accessToken: exchanged.success.accessToken,
      expiresAtMs: null,
      ok: true as const,
      refreshToken: null,
      scopes: AD_OAUTH_DESCRIPTORS.x.scopes,
      tiktokAdvertiserIds: [],
    };
  });

const AD_CALLBACK_CODE_PARAM: Readonly<Record<AdNetwork, string>> = {
  google: "code",
  meta: "code",
  tiktok: "auth_code",
  x: "oauth_verifier",
};

const resolveImplicitAdOAuthError = (
  network: AdNetwork,
  {
    parsedUrl,
    code,
    stateParam,
  }: { readonly parsedUrl: URL; readonly code: string | null; readonly stateParam: string | null },
): string | null => {
  if (network === "x" && parsedUrl.searchParams.get("denied") !== null) {
    return "access_denied";
  }
  if (network === "tiktok" && code === null && stateParam !== null) {
    return "access_denied";
  }

  return null;
};

const parseAdCallbackParams = (network: AdNetwork, parsedUrl: URL) => {
  const code = parsedUrl.searchParams.get(AD_CALLBACK_CODE_PARAM[network]);
  const oauthTokenParam = parsedUrl.searchParams.get("oauth_token");
  const stateParam = parsedUrl.searchParams.get("state");
  const oauthError =
    parsedUrl.searchParams.get("error") ??
    resolveImplicitAdOAuthError(network, { parsedUrl, code, stateParam });

  return { code, oauthError, oauthTokenParam, stateParam };
};

/**
 * Shared helper starting a Meta Ads or Google Ads OAuth 2.0 / PKCE flow.
 */
export const startAdOAuthFlow = (input: {
  readonly connectTokenHash?: string | null;
  readonly network: AdNetwork;
  readonly returnTo?: string;
  readonly trustedSessionRedirectUrl?: string;
  readonly userId: string;
  readonly workspaceId: string;
}): Effect.Effect<
  { readonly authorizationUrl: string; readonly state: string },
  HttpServerResponse.HttpServerResponse,
  ServerConfig | OperationalStore
> =>
  Effect.gen(function* () {
    const config = yield* ServerConfig;
    const store = yield* OperationalStore;

    const credentials = resolveAdAppCredentials(config, input.network);
    if (credentials === null) {
      return yield* Effect.fail(
        HttpServerResponse.jsonUnsafe(
          {
            error: `OAuth credentials for "${input.network}" Ads are not configured on this server`,
          },
          { status: 503 },
        ),
      );
    }

    const redirectReturnTo =
      input.trustedSessionRedirectUrl !== undefined
        ? resolveTrustedConnectSessionRedirectUrl(input.trustedSessionRedirectUrl)
        : resolveSafeAppRedirectUrl(input.returnTo, {
            fallbackPath: `/${encodeURIComponent(input.workspaceId)}/ads?connected=${encodeURIComponent(input.network)}`,
            appUrl: config.appUrl,
          });
    if (redirectReturnTo === null) {
      return yield* Effect.fail(
        HttpServerResponse.jsonUnsafe({ error: "Invalid returnTo redirect URL" }, { status: 400 }),
      );
    }

    const state = `oad_${randomTokenHex(24)}`;
    const apiBase = stripTrailingSlashes(config.apiUrl);
    const callbackUrl = `${apiBase}/api/oauth/ads/${input.network}/callback`;

    if (input.network === "x") {
      return yield* startXAdsOAuth1Flow({
        callbackUrl,
        ...(input.connectTokenHash !== undefined
          ? { connectTokenHash: input.connectTokenHash }
          : {}),
        creds: credentials,
        initiatedByUserId: initiatorOf(input),
        redirectAfter: redirectReturnTo,
        state,
        store,
        workspaceId: input.workspaceId,
      });
    }

    const { codeChallenge } = yield* persistOAuthPkceState({
      connectTokenHash: input.connectTokenHash ?? null,
      initiatedByUserId: initiatorOf(input),
      kind: "ad",
      provider: input.network,
      redirectAfter: redirectReturnTo,
      state,
      store,
      workspaceId: input.workspaceId,
    });

    const descriptor = AD_OAUTH_DESCRIPTORS[input.network];
    const url = new URL(descriptor.authUrl);
    if (input.network === "tiktok") {
      url.searchParams.set("app_id", credentials.clientId);
      url.searchParams.set("state", state);
      url.searchParams.set("redirect_uri", callbackUrl);

      return { authorizationUrl: url.toString(), state };
    }

    url.searchParams.set("client_id", credentials.clientId);
    url.searchParams.set("redirect_uri", callbackUrl);
    url.searchParams.set("response_type", "code");
    url.searchParams.set("scope", descriptor.scopes);
    url.searchParams.set("state", state);

    if (input.network === "google") {
      url.searchParams.set("access_type", "offline");
      url.searchParams.set("prompt", "consent");
      url.searchParams.set("code_challenge", codeChallenge);
      url.searchParams.set("code_challenge_method", "S256");
    }

    return { authorizationUrl: url.toString(), state };
  });

type AdCallbackTokenOutcome =
  | {
      readonly accessToken: string;
      readonly expiresAtMs: number | null;
      readonly ok: true;
      readonly refreshToken: string | null;
      readonly scopes: string;
      readonly tiktokAdvertiserIds: readonly string[];
    }
  | {
      readonly ok: false;
      readonly response: HttpServerResponse.HttpServerResponse;
    };

/** The scopes to store with an ad credential: what was granted, or what Peal asked for if unknown. */
const resolveAdGrantedScopes = (input: {
  readonly accessToken: string;
  readonly network: AdNetwork;
  readonly publicHttp: PublicHttp["Service"];
  readonly tokenScope: string | undefined;
}): Effect.Effect<string> => {
  const knownScopes = input.tokenScope ?? AD_OAUTH_DESCRIPTORS[input.network].scopes;

  // Meta leaves the granted scopes out of its token answer, and people can untick some of them.
  return input.network === "meta"
    ? resolveMetaGrantedPermissions(input.publicHttp, input.accessToken).pipe(
        Effect.map((granted) => granted ?? knownScopes),
      )
    : Effect.succeed(knownScopes);
};

const exchangeAdCallbackToken = (input: {
  readonly code: string;
  readonly codeVerifier?: string;
  readonly config: ServerConfig["Service"];
  readonly creds: { readonly clientId: string; readonly clientSecret: string };
  readonly network: AdNetwork;
  readonly nowMs: number;
  readonly oauthTokenParam?: string | null;
  readonly publicHttp: PublicHttp["Service"];
  readonly redirectAfter: string;
  readonly respond: (
    response: HttpServerResponse.HttpServerResponse,
  ) => HttpServerResponse.HttpServerResponse;
}): Effect.Effect<AdCallbackTokenOutcome> =>
  Effect.gen(function* () {
    if (input.network === "tiktok") {
      const exchanged = yield* exchangeTikTokAdsCode({
        authCode: input.code,
        clientId: input.creds.clientId,
        clientSecret: input.creds.clientSecret,
        publicHttp: input.publicHttp,
      }).pipe(Effect.result);
      if (Result.isFailure(exchanged)) {
        const response = yield* redirectOAuthFailure({
          errorCode: "token_exchange_failed",
          kind: "ad",
          provider: input.network,
          reason: exchanged.failure.reason,
          redirectAfter: input.redirectAfter,
          respond: input.respond,
        });

        return { ok: false as const, response };
      }

      return {
        accessToken: exchanged.success.accessToken,
        expiresAtMs: null,
        ok: true as const,
        refreshToken: null,
        scopes: AD_OAUTH_DESCRIPTORS.tiktok.scopes,
        tiktokAdvertiserIds: exchanged.success.advertiserIds,
      };
    }

    const apiBase = stripTrailingSlashes(input.config.apiUrl);
    const callbackUrl = `${apiBase}/api/oauth/ads/${input.network}/callback`;
    const descriptor = AD_OAUTH_DESCRIPTORS[input.network];
    const form = new URLSearchParams();
    form.set("grant_type", "authorization_code");
    form.set("code", input.code);
    form.set("redirect_uri", callbackUrl);
    form.set("client_id", input.creds.clientId);
    form.set("client_secret", input.creds.clientSecret);
    if (input.network === "google" && input.codeVerifier && input.codeVerifier.length > 0) {
      form.set("code_verifier", input.codeVerifier);
    }

    const tokenReq = HttpClientRequest.post(descriptor.tokenUrl).pipe(
      HttpClientRequest.setHeader("accept", "application/json"),
      HttpClientRequest.bodyText(form.toString(), "application/x-www-form-urlencoded"),
    );

    const tokenRes = yield* input.publicHttp
      .execute(tokenReq)
      .pipe(Effect.orElseSucceed(() => null));
    if (tokenRes === null || tokenRes.status < 200 || tokenRes.status >= 300) {
      return {
        ok: false as const,
        response: input.respond(
          HttpServerResponse.jsonUnsafe(
            { error: `Ad OAuth token exchange failed for "${input.network}"` },
            { status: 502 },
          ),
        ),
      };
    }

    const tokenText = yield* tokenRes.text.pipe(Effect.orElseSucceed(() => ""));
    const parsedToken = yield* parseOAuthTokenResponse({
      nowMs: input.nowMs,
      providerLabel: `${input.network} ads`,
      rawText: tokenText,
    }).pipe(Effect.orElseSucceed(() => null));
    if (parsedToken === null) {
      return {
        ok: false as const,
        response: input.respond(
          HttpServerResponse.jsonUnsafe(
            { error: `Ad OAuth provider "${input.network}" did not return a valid access_token` },
            { status: 502 },
          ),
        ),
      };
    }

    if (input.network === "google" && parsedToken.scope !== undefined) {
      const grantedScopes = new Set(
        parsedToken.scope.split(/[\s,]+/u).filter((token) => token.length > 0),
      );
      if (!grantedScopes.has(AD_OAUTH_DESCRIPTORS.google.scopes)) {
        const response = yield* redirectOAuthFailure({
          errorCode: "missing_required_scope",
          kind: "ad",
          provider: input.network,
          reason: `Google Ads OAuth response omitted required scope ${AD_OAUTH_DESCRIPTORS.google.scopes}`,
          redirectAfter: input.redirectAfter,
          respond: input.respond,
        });

        return { ok: false as const, response };
      }
    }

    let { accessToken, expiresAtMs } = parsedToken;
    if (input.network === "meta") {
      const upgraded = yield* upgradeMetaShortLivedToken({
        accessToken,
        clientId: input.creds.clientId,
        clientSecret: input.creds.clientSecret,
        nowMs: input.nowMs,
        publicHttp: input.publicHttp,
        tokenUrl: descriptor.tokenUrl,
      });
      if (upgraded !== null) {
        accessToken = upgraded.accessToken;
        expiresAtMs = upgraded.expiresAtMs;
      }
    }

    const scopes = yield* resolveAdGrantedScopes({
      accessToken,
      network: input.network,
      publicHttp: input.publicHttp,
      tokenScope: parsedToken.scope,
    });

    return {
      accessToken,
      expiresAtMs,
      ok: true as const,
      refreshToken: parsedToken.refreshToken,
      scopes,
      tiktokAdvertiserIds: [],
    };
  });

const resolveAdCallbackProfiles = (input: {
  readonly accessToken: string;
  readonly config: ServerConfig["Service"];
  readonly network: AdNetwork;
  readonly publicHttp: PublicHttp["Service"];
  readonly store: OperationalStore["Service"];
  readonly tiktokAdvertiserIds: readonly string[];
  readonly workspaceId: string;
}) =>
  Effect.gen(function* () {
    if (input.network !== "tiktok") {
      return yield* resolveAdAccountProfiles(
        input.publicHttp,
        input.network,
        input.accessToken,
        input.config.googleAdsDeveloperToken,
        input.network === "x" ? resolveAdAppCredentials(input.config, "x") : null,
      );
    }

    const connectedTikTokIds = new Set<string>();
    const adTokens = yield* input.store
      .listWorkspaceTokens(input.workspaceId, "ad")
      .pipe(Effect.orElseSucceed(() => [] as readonly EncryptedOAuthTokenRecord[]));
    for (const token of adTokens) {
      if (token.platform === "tiktok") {
        connectedTikTokIds.add(token.externalAccountId);
      }
    }

    // TikTok grants everything at once, so Peal connects one it doesn't have yet each time.
    const next = yield* resolveTikTokAdAccountProfile({
      accessToken: input.accessToken,
      advertiserIds: input.tiktokAdvertiserIds,
      connectedIds: connectedTikTokIds,
      publicHttp: input.publicHttp,
    });

    return Array.of(next);
  });

/**
 * Day-1 Social & Ads OAuth onboarding routes covering all 8 social platforms
 * (LinkedIn, X, Instagram, Facebook, TikTok, YouTube, Threads, Bluesky + Bluesky App Password + BYO X App)
 * and both Meta Ads & Google Ads (project-level GCP Access Levels; optional legacy `GOOGLE_ADS_DEVELOPER_TOKEN`).
 */
export const OAuthConnectRoutes = HttpRouter.use(
  Effect.fn(function* (router) {
    const [publicHttp, config, store, vault, auth, peal, maybePostHog] = yield* Effect.all(
      [
        PublicHttp,
        ServerConfig,
        OperationalStore,
        TokenVault,
        AuthService,
        PealApi.Client,
        Effect.serviceOption(PostHogService),
      ],
      { concurrency: 1 },
    );
    const answerOnce = yield* makeAnswerOnce;

    const withServices = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
      effect.pipe(
        Effect.provideService(ServerConfig, config),
        Effect.provideService(OperationalStore, store),
        Effect.provideService(TokenVault, vault),
        Effect.provideService(AuthService, auth),
        Effect.provideService(PealApi.Client, peal),
        Effect.provideService(PublicHttp, publicHttp),
      );

    const withClearedStateCookie = (response: HttpServerResponse.HttpServerResponse) =>
      clearOAuthStateCookie(response, { appUrl: config.appUrl, apiUrl: config.apiUrl });

    const maybeClearCookie = (
      response: HttpServerResponse.HttpServerResponse,
      shouldClear: boolean,
    ) => (shouldClear ? withClearedStateCookie(response) : response);

    /** Connects the account someone signed in with, or the one they picked among several Pages. */
    const finishSocialConnection = ({
      grant,
      oauthState,
      platform,
      profile,
    }: {
      readonly grant: SocialGrant;
      readonly oauthState: OAuthConnectStateRecord;
      readonly platform: SocialPlatform;
      readonly profile: ResolvedSocialProfile;
    }) =>
      Effect.gen(function* () {
        const nowMs = yield* Clock.currentTimeMillis;

        // Validate domain command payload before plan-limit/reconnect checks or Connect Link redemption.
        const maybeExternalAccountId = Schema.decodeOption(Schema.NonEmptyString)(
          profile.externalAccountId,
        );
        if (Option.isNone(maybeExternalAccountId)) {
          yield* recordOAuthFailure({
            errorCode: "profile_lookup_failed",
            kind: "social",
            provider: platform,
          });
          return withClearedStateCookie(
            HttpServerResponse.redirect(
              appendRedirectQuery(oauthState.redirectAfter, {
                oauth_error: "profile_lookup_failed",
              }),
              { status: 302 },
            ),
          );
        }

        const refusal = yield* findFlowRefusal(store, oauthState);
        if (refusal !== null) {
          return yield* redirectOAuthFailure({
            ...refusal,
            kind: "social",
            provider: platform,
            redirectAfter: oauthState.redirectAfter,
            respond: withClearedStateCookie,
          });
        }

        const refusePlanLimit = redirectOAuthFailure({
          errorCode: "plan_limit_reached",
          kind: "social",
          provider: platform,
          redirectAfter: oauthState.redirectAfter,
          respond: withClearedStateCookie,
        });

        // Refuse a new account over the plan limit before it uses up a connect link. Storing the
        // credential below makes the final check, so parallel connections can't all pass here.
        const roomCheck = yield* Effect.gen(function* () {
          const existingToken = yield* findExistingWorkspaceToken(store, {
            workspaceId: oauthState.workspaceId,
            accountKind: "social",
            provider: platform,
            externalAccountId: profile.externalAccountId,
          });
          const maxSocialAccounts = yield* resolveMaxSocialAccounts({
            config,
            store,
            workspaceId: oauthState.workspaceId,
          });
          const isFull =
            existingToken === undefined &&
            maxSocialAccounts !== null &&
            (yield* store.countWorkspaceTokens(oauthState.workspaceId, "social")) >=
              maxSocialAccounts;

          return { isFull, maxSocialAccounts };
        }).pipe(Effect.result);
        if (Result.isFailure(roomCheck)) {
          return yield* redirectOAuthFailure({
            ...temporarilyUnavailable(roomCheck.failure),
            kind: "social",
            provider: platform,
            redirectAfter: oauthState.redirectAfter,
            respond: withClearedStateCookie,
          });
        }
        const { isFull, maxSocialAccounts } = roomCheck.success;
        if (isFull) {
          return yield* refusePlanLimit;
        }

        const storedAccessToken = profile.effectiveAccessToken ?? grant.accessToken;
        // Meta Page Access Tokens derived from a long-lived User token do not expire.
        const storedExpiresAtMs =
          (platform === "facebook" || platform === "instagram") &&
          profile.effectiveAccessToken !== undefined &&
          grant.isLongLivedMetaToken
            ? null
            : grant.expiresAtMs;

        const sysHeaders = yield* auth.internalSystemHeaders("oauth-connect-callback");

        const visitorRedemption = yield* validateAndRedeemConnectVisitor({
          connectedLabel: `${platform}:${profile.handle}`,
          connectTokenHash: oauthState.connectTokenHash,
          kind: "social",
          nowMs,
          peal,
          provider: platform,
          store,
          sysHeaders,
        });
        if (!visitorRedemption.ok) {
          return yield* redirectOAuthFailure({
            ...visitorRedemption.refusal,
            kind: "social",
            provider: platform,
            redirectAfter: oauthState.redirectAfter,
            respond: withClearedStateCookie,
          });
        }
        const connectSessionProfileId = visitorRedemption.profileId;

        const { connected, socialAccountId } = yield* settleClaimedSession(
          { session: visitorRedemption.session, store, workspaceId: oauthState.workspaceId },
          Effect.gen(function* () {
            const connected = yield* vault
              .connectSocialCredential(
                {
                  accountRefId: `soc_${platform}_${randomTokenHex(6)}`,
                  credentials: {
                    accessToken: Redacted.make(storedAccessToken),
                    externalAccountId: profile.externalAccountId,
                    handle: profile.handle,
                  },
                  expiresAtMs: storedExpiresAtMs,
                  ...(grant.oauthClientId !== null ? { oauthClientId: grant.oauthClientId } : {}),
                  platform,
                  providerUserId: profile.providerUserId ?? null,
                  refreshToken:
                    grant.refreshToken !== null ? Redacted.make(grant.refreshToken) : null,
                  scopes: grant.scopes,
                  workspaceId: oauthState.workspaceId,
                  xAnalyticsOptIn: false,
                },
                maxSocialAccounts,
              )
              .pipe(
                Effect.mapError((error) =>
                  withClearedStateCookie(
                    HttpServerResponse.jsonUnsafe({ error: error.reason }, { status: 500 }),
                  ),
                ),
              );
            if (connected._tag === "LimitReached") {
              return yield* Effect.flatMap(refusePlanLimit, Effect.fail);
            }
            const socialAccountId = SocialAccountId.make(connected.record.accountRefId);

            const connectOutcome = yield* peal
              .ConnectSocialAccount(
                new ConnectSocialAccount({
                  displayName: profile.displayName,
                  externalAccountId: profile.externalAccountId,
                  handle: profile.handle,
                  loginKind: grant.loginKind,
                  platform,
                  ...(connectSessionProfileId !== undefined
                    ? { profileId: connectSessionProfileId }
                    : {}),
                  socialAccountId,
                  tokenExpiresAt:
                    storedExpiresAtMs !== null ? DateTime.makeUnsafe(storedExpiresAtMs) : null,
                  vaultRef: `vault:${oauthState.workspaceId}:${socialAccountId}`,
                  workspaceId: WorkspaceId.make(oauthState.workspaceId),
                }),
                { headers: sysHeaders },
              )
              .pipe(Effect.result);

            if (Result.isFailure(connectOutcome)) {
              yield* rollbackCredentialOnConnectFailure({
                connected,
                fallbackOAuthClientId: grant.oauthClientId,
                store,
              });
              yield* recordOAuthFailure({
                errorCode: "connect_failed",
                kind: "social",
                provider: platform,
              });

              return yield* Effect.fail(
                withClearedStateCookie(
                  HttpServerResponse.redirect(
                    appendRedirectQuery(oauthState.redirectAfter, {
                      oauth_error: "connect_failed",
                    }),
                    { status: 302 },
                  ),
                ),
              );
            }

            return { connected, socialAccountId };
          }),
        );

        yield* recordOwnerAudit({
          action: "connection.social.connected",
          category: "workspace",
          metadata: {
            handle: profile.handle,
            platform,
            reconnected: connected.previous !== null,
            socialAccountId,
          },
          store,
          targetId: socialAccountId,
          userId: "oauth-callback",
          workspaceId: oauthState.workspaceId,
        });

        if (Option.isSome(maybePostHog)) {
          // Use workspaceId as distinctId across OAuth and Bluesky connect paths because OAuth
          // callbacks do not carry a userId (and can run via visitor Connect Links).
          yield* maybePostHog.value.capture({
            distinctId: oauthState.workspaceId,
            event: "connection_connected",
            properties: {
              platform,
              via: oauthState.connectTokenHash !== null ? "connect_link" : "oauth",
            },
            workspaceId: WorkspaceId.make(oauthState.workspaceId),
          });
        }

        return withClearedStateCookie(
          redirectAfterOAuthConnected(oauthState.redirectAfter, {
            accountId: socialAccountId,
            connected: platform,
          }),
        );
      });

    /** Connects the ad account someone signed in with, or the one they picked among several. */
    const finishAdConnection = ({
      grant,
      network,
      oauthState,
      profile,
    }: {
      readonly grant: AdGrant;
      readonly network: AdNetwork;
      readonly oauthState: OAuthConnectStateRecord;
      readonly profile: ResolvedAdAccountProfile;
    }) =>
      Effect.gen(function* () {
        const nowMs = yield* Clock.currentTimeMillis;
        const { accessToken, expiresAtMs, refreshToken, scopes, tiktokAdvertiserIds } = grant;

        const refusal = yield* findFlowRefusal(store, oauthState);
        if (refusal !== null) {
          return yield* redirectOAuthFailure({
            ...refusal,
            kind: "ad",
            provider: network,
            redirectAfter: oauthState.redirectAfter,
            respond: withClearedStateCookie,
          });
        }

        const sysHeaders = yield* auth.internalSystemHeaders("ad-oauth-callback");

        const visitorRedemption = yield* validateAndRedeemConnectVisitor({
          connectedLabel: `${network}:${profile.displayName}`,
          connectTokenHash: oauthState.connectTokenHash,
          kind: "ad",
          nowMs,
          peal,
          provider: network,
          store,
          sysHeaders,
        });
        if (!visitorRedemption.ok) {
          return yield* redirectOAuthFailure({
            ...visitorRedemption.refusal,
            kind: "ad",
            provider: network,
            redirectAfter: oauthState.redirectAfter,
            respond: withClearedStateCookie,
          });
        }

        const { adAccountId, connected } = yield* settleClaimedSession(
          { session: visitorRedemption.session, store, workspaceId: oauthState.workspaceId },
          Effect.gen(function* () {
            // An account the workspace already has keeps its adAccountId, so reconnecting preserves
            // accumulated monthly spend ceilings and existing references.
            const connected = yield* vault
              .connectAdCredential({
                accountRefId: `ad_${network}_${randomTokenHex(6)}`,
                credentials: {
                  accessToken: Redacted.make(accessToken),
                  ...(profile.currency !== undefined ? { currency: profile.currency } : {}),
                  externalAccountId: profile.externalAccountId,
                  ...(profile.loginCustomerId !== undefined
                    ? { loginCustomerId: profile.loginCustomerId }
                    : {}),
                },
                expiresAtMs,
                network,
                providerUserId: profile.providerUserId ?? null,
                refreshToken: refreshToken !== null ? Redacted.make(refreshToken) : null,
                ...(scopes !== undefined ? { scopes } : {}),
                workspaceId: oauthState.workspaceId,
              })
              .pipe(
                Effect.mapError((error) =>
                  withClearedStateCookie(
                    HttpServerResponse.jsonUnsafe({ error: error.reason }, { status: 500 }),
                  ),
                ),
              );
            const adAccountId = AdAccountId.make(connected.record.accountRefId);

            if (network === "tiktok") {
              yield* repairTikTokSiblingTokens({
                accessToken,
                advertiserIds: tiktokAdvertiserIds,
                connectedAccountRefId: adAccountId,
                publicHttp,
                vault,
                workspaceId: oauthState.workspaceId,
              });
            }

            const connectOutcome = yield* peal
              .ConnectAdAccount(
                new ConnectAdAccount({
                  adAccountId,
                  ...(profile.currency !== undefined ? { currency: profile.currency } : {}),
                  defaultAttributionWindow: DEFAULT_AD_ATTRIBUTION_WINDOW[network],
                  displayName: profile.displayName,
                  externalAccountId: profile.externalAccountId,
                  ...(profile.loginCustomerId !== undefined
                    ? { loginCustomerId: profile.loginCustomerId }
                    : {}),
                  network,
                  vaultRef: `vault:${oauthState.workspaceId}:${adAccountId}`,
                  workspaceId: WorkspaceId.make(oauthState.workspaceId),
                }),
                { headers: sysHeaders },
              )
              .pipe(Effect.result);

            if (Result.isFailure(connectOutcome)) {
              const errorCode =
                connectOutcome.failure._tag === "WorkspaceListFull"
                  ? "ad_account_limit_reached"
                  : "connect_failed";
              yield* rollbackAdCredentialAndRevokeIfNeeded({
                accessToken,
                config,
                connected,
                errorCode,
                network,
                publicHttp,
                store,
                vault,
              });

              return yield* Effect.fail(
                withClearedStateCookie(
                  HttpServerResponse.redirect(
                    appendRedirectQuery(oauthState.redirectAfter, { oauth_error: errorCode }),
                    { status: 302 },
                  ),
                ),
              );
            }

            return { adAccountId, connected };
          }),
        );

        yield* recordOwnerAudit({
          action: "connection.ads.connected",
          category: "workspace",
          metadata: {
            adAccountId,
            externalAccountId: profile.externalAccountId,
            network,
            reconnected: connected.previous !== null,
          },
          store,
          targetId: adAccountId,
          userId: "ad-oauth-callback",
          workspaceId: oauthState.workspaceId,
        });

        if (Option.isSome(maybePostHog)) {
          yield* maybePostHog.value.capture({
            distinctId: oauthState.workspaceId,
            event: "ad_account_connected",
            properties: {
              network,
              via: oauthState.connectTokenHash !== null ? "connect_link" : "oauth",
            },
            workspaceId: WorkspaceId.make(oauthState.workspaceId),
          });
        }

        return withClearedStateCookie(
          redirectAfterOAuthConnected(oauthState.redirectAfter, {
            accountId: adAccountId,
            connected: network,
          }),
        );
      });

    const accountChoiceServices = { encryptionKey: config.encryptionKey, store };

    /** Sends the browser to the page that asks which of the sign-in's accounts to connect. */
    const askWhichAccount = (signIn: OAuthConnectStateRecord, pending: PendingAccountChoice) =>
      saveAccountChoice(accountChoiceServices, { pending, signIn }).pipe(
        Effect.map((state) =>
          HttpServerResponse.setHeader(
            HttpServerResponse.redirect(`${stripTrailingSlashes(config.appUrl)}/oauth/choose`, {
              status: 302,
            }),
            "set-cookie",
            formatOAuthStateSetCookie(state, { appUrl: config.appUrl, apiUrl: config.apiUrl }),
          ),
        ),
        Effect.catch((error) =>
          redirectOAuthFailure({
            ...temporarilyUnavailable(error),
            kind: pending.kind,
            provider: pending.provider,
            redirectAfter: signIn.redirectAfter,
            respond: withClearedStateCookie,
          }),
        ),
      );

    const loadAccountChoice = (cookieHeader: string | undefined) =>
      readAccountChoice(
        accountChoiceServices,
        readCookieValue(cookieHeader, OAUTH_STATE_COOKIE_NAME),
      ).pipe(
        Effect.mapError(() => accountsUnavailable),
        Effect.filterOrFail(
          (choice) => choice !== null,
          () => accountChoiceExpired,
        ),
      );

    // 1. Provider capability discovery (zero secrets)
    const oauthProvidersResponse = HttpServerResponse.jsonUnsafe({
      ads: {
        google: {
          configured: resolveAdAppCredentials(config, "google") !== null,
          developerTokenConfigured: Option.isSome(config.googleAdsDeveloperToken),
        },
        meta: {
          configured: resolveAdAppCredentials(config, "meta") !== null,
          developerTokenConfigured: true,
        },
        tiktok: {
          configured: resolveAdAppCredentials(config, "tiktok") !== null,
          developerTokenConfigured: true,
        },
      },
      social: {
        bluesky: {
          configured: true,
          mode: Option.isSome(config.blueskyOAuthClientId)
            ? "app_password_or_oauth"
            : "app_password",
        },
        facebook: {
          configured: resolveSocialAppCredentials(config, "facebook", null) !== null,
          mode: "oauth2",
        },
        instagram: {
          configured: resolveSocialAppCredentials(config, "instagram", null) !== null,
          mode: "oauth2",
        },
        linkedin: {
          configured:
            resolveSocialAppCredentials(config, "linkedin", null, "linkedinProfile") !== null ||
            resolveSocialAppCredentials(config, "linkedin", null, "linkedinPage") !== null,
          mode: "oauth2",
          pagesConfigured:
            resolveSocialAppCredentials(config, "linkedin", null, "linkedinPage") !== null,
          profileConfigured:
            resolveSocialAppCredentials(config, "linkedin", null, "linkedinProfile") !== null,
        },
        threads: {
          configured: resolveSocialAppCredentials(config, "threads", null) !== null,
          locationTaggingEnabled: config.threadsLocationTaggingEnabled,
          mode: "oauth2",
        },
        tiktok: {
          configured: resolveSocialAppCredentials(config, "tiktok", null) !== null,
          mode: "oauth2",
        },
        x: {
          configured: resolveSocialAppCredentials(config, "x", null) !== null,
          mode: "oauth2",
        },
        youtube: {
          configured: resolveSocialAppCredentials(config, "youtube", null) !== null,
          firstCommentEnabled: config.youtubeFirstCommentEnabled,
          mode: "oauth2",
        },
      },
    });
    yield* router.add("GET", "/api/oauth/providers", () => Effect.succeed(oauthProvidersResponse));

    // 2. Social OAuth start (all 8 platforms)
    yield* router.add("POST", "/api/oauth/:workspaceId/social/:platform/start", (request) =>
      Effect.gen(function* () {
        const params = yield* HttpRouter.params;
        const workspaceId = params["workspaceId"] ?? "";
        const rawPlatform = params["platform"] ?? "";
        const owner = yield* requireHumanOwnerActor(request.headers, workspaceId);

        const maybePlatform = Schema.decodeUnknownOption(SocialPlatform)(rawPlatform);
        if (Option.isNone(maybePlatform)) {
          return HttpServerResponse.jsonUnsafe(
            { error: `Unsupported social platform "${rawPlatform}"` },
            { status: 400 },
          );
        }

        const rawStartBody = yield* readBoundedRequestText(request, 64 * 1024);
        const body: typeof StartOAuthBodySchema.Type =
          rawStartBody.trim().length === 0
            ? {}
            : yield* Schema.decodeEffect(Schema.fromJsonString(StartOAuthBodySchema))(
                rawStartBody,
              ).pipe(
                Effect.mapError((error) =>
                  HttpServerResponse.jsonUnsafe(
                    { error: `Invalid OAuth start payload: ${String(error)}` },
                    { status: 400 },
                  ),
                ),
              );

        const entitlements = owner.actor._tag === "Member" ? owner.actor.entitlements : undefined;
        const maxSocialAccounts = entitlements?.maxSocialAccounts ?? null;
        const atPlanLimit =
          maxSocialAccounts !== null &&
          entitlements !== undefined &&
          entitlements.activeSocialAccountCount >= maxSocialAccounts;

        // Enforce plan social account limit before sending user through external OAuth consent,
        // while allowing reconnects of existing accounts in the workspace.
        const limitRejection = yield* enforceSocialStartPlanLimit({
          atPlanLimit,
          auth,
          maxSocialAccounts,
          peal,
          platform: maybePlatform.value,
          planLimitErrorMessage: accountLimitReason(maxSocialAccounts ?? 0),
          ...(body.reconnectAccountId !== undefined
            ? { reconnectAccountId: body.reconnectAccountId }
            : {}),
          store,
          workspaceId,
        });
        if (limitRejection !== null) {
          return limitRejection;
        }

        return yield* answerOnce(
          { caller: owner.userId, payload: body, request, scope: workspaceId },
          Effect.gen(function* () {
            const started = yield* startSocialOAuthFlow({
              ...(body.loginKind !== undefined ? { loginKind: body.loginKind } : {}),
              platform: maybePlatform.value,
              ...(body.returnTo !== undefined ? { returnTo: body.returnTo } : {}),
              userId: owner.userId,
              workspaceId,
            });

            return oauthStartedResponse(started, config);
          }),
        );
      }).pipe(
        Effect.catch((response) => Effect.succeed(response)),
        withServices,
      ),
    );

    // The state cookie belongs to the API's address, so the sign-in ends there.
    yield* router.add("GET", TIKTOK_SHORT_CALLBACK_PATH, (request) =>
      Effect.succeed(
        HttpServerResponse.redirect(
          `${stripTrailingSlashes(config.apiUrl)}/api/oauth/social/tiktok/callback${new URL(request.url, config.apiUrl).search}`,
        ),
      ),
    );

    // 3. Social OAuth callback (all 8 platforms)
    yield* router.add("GET", "/api/oauth/social/:platform/callback", (request) =>
      Effect.gen(function* () {
        const params = yield* HttpRouter.params;
        const rawPlatform = params["platform"] ?? "";
        const maybePlatform = Schema.decodeUnknownOption(SocialPlatform)(rawPlatform);
        if (Option.isNone(maybePlatform)) {
          return HttpServerResponse.jsonUnsafe({ error: "Unknown platform" }, { status: 400 });
        }
        const platform = maybePlatform.value;
        const parsedUrl = new URL(request.url, config.apiUrl);
        const oauthError = parsedUrl.searchParams.get("error");
        const code = parsedUrl.searchParams.get("code");
        const stateParam = parsedUrl.searchParams.get("state");
        const stateCookie = readCookieValue(request.headers["cookie"], OAUTH_STATE_COOKIE_NAME);
        const hasStateCookie = stateCookie !== null;

        if (oauthError !== null) {
          if (stateParam !== null) {
            if (stateCookie === null || !timingSafeEqualString(stateCookie, stateParam)) {
              return HttpServerResponse.jsonUnsafe(
                { error: "Invalid or missing OAuth state cookie" },
                { status: 400 },
              );
            }
            const consumed = yield* consumeCallbackState(store, stateParam, {
              kind: "social",
              provider: platform,
            });
            if (consumed !== null && consumed.kind === "social" && consumed.provider === platform) {
              yield* recordOAuthFailure({
                errorCode: oauthError,
                kind: "social",
                provider: platform,
              });
              return withClearedStateCookie(
                HttpServerResponse.redirect(
                  appendRedirectQuery(consumed.redirectAfter, { oauth_error: oauthError }),
                  { status: 302 },
                ),
              );
            }
          }

          return maybeClearCookie(
            HttpServerResponse.jsonUnsafe(
              { error: `OAuth provider returned error: ${oauthError}` },
              { status: 400 },
            ),
            hasStateCookie,
          );
        }

        if (code === null || stateParam === null) {
          return maybeClearCookie(
            HttpServerResponse.jsonUnsafe(
              { error: "Missing OAuth code or state parameter" },
              { status: 400 },
            ),
            hasStateCookie,
          );
        }

        if (stateCookie === null || !timingSafeEqualString(stateCookie, stateParam)) {
          return HttpServerResponse.jsonUnsafe(
            { error: "Invalid or missing OAuth state cookie" },
            { status: 400 },
          );
        }

        const oauthState = yield* consumeCallbackState(store, stateParam, {
          kind: "social",
          provider: platform,
        });
        if (
          oauthState === null ||
          oauthState.kind !== "social" ||
          oauthState.provider !== platform
        ) {
          return withClearedStateCookie(
            HttpServerResponse.jsonUnsafe(
              { error: "Invalid or expired OAuth state" },
              { status: 400 },
            ),
          );
        }

        const loginKind = extractLoginKindFromState(platform, oauthState.state);

        const byoResult = yield* loadByoXAppForOAuth(vault, platform, oauthState.workspaceId).pipe(
          Effect.result,
        );
        if (Result.isFailure(byoResult)) {
          return withClearedStateCookie(byoResult.failure);
        }
        const byoXApp = byoResult.success;
        const credentials = resolveSocialAppCredentials(
          config,
          platform,
          byoXApp !== null
            ? { clientId: byoXApp.clientId, clientSecret: Redacted.value(byoXApp.clientSecret) }
            : null,
          loginKind,
        );
        if (credentials === null) {
          return withClearedStateCookie(
            HttpServerResponse.jsonUnsafe(
              { error: `OAuth credentials for "${platform}" are not configured` },
              { status: 503 },
            ),
          );
        }

        const callbackUrl = socialCallbackUrl(config, platform);
        const descriptor = SOCIAL_OAUTH_DESCRIPTORS[platform];

        const form = new URLSearchParams();
        form.set("grant_type", "authorization_code");
        form.set("code", code);
        form.set("redirect_uri", callbackUrl);
        if (platform === "tiktok") {
          form.set("client_key", credentials.clientId);
          form.set("client_secret", credentials.clientSecret);
        } else {
          form.set("client_id", credentials.clientId);
          if (credentials.clientSecret.length > 0 && platform !== "x") {
            form.set("client_secret", credentials.clientSecret);
          }
        }
        if (platform === "x" || platform === "bluesky") {
          form.set("code_verifier", oauthState.codeVerifier);
        }

        let tokenReq = HttpClientRequest.post(descriptor.tokenUrl).pipe(
          HttpClientRequest.setHeader("accept", "application/json"),
          HttpClientRequest.bodyText(form.toString(), "application/x-www-form-urlencoded"),
        );
        if (platform === "x" && credentials.clientSecret.length > 0) {
          const basic = encodeBasicAuth(credentials.clientId, credentials.clientSecret);
          tokenReq = HttpClientRequest.setHeader(tokenReq, "authorization", `Basic ${basic}`);
        }

        const tokenRes = yield* publicHttp.execute(tokenReq).pipe(Effect.orElseSucceed(() => null));
        if (tokenRes === null || tokenRes.status < 200 || tokenRes.status >= 300) {
          return withClearedStateCookie(
            HttpServerResponse.jsonUnsafe(
              { error: `OAuth token exchange failed for "${platform}"` },
              { status: 502 },
            ),
          );
        }

        const nowMs = yield* Clock.currentTimeMillis;
        const tokenText = yield* tokenRes.text.pipe(Effect.orElseSucceed(() => ""));
        const parsedToken = yield* parseOAuthTokenResponse({
          nowMs,
          providerLabel: platform,
          rawText: tokenText,
        }).pipe(Effect.orElseSucceed(() => null));
        if (parsedToken === null) {
          return withClearedStateCookie(
            HttpServerResponse.jsonUnsafe(
              { error: `OAuth provider "${platform}" did not return a valid access_token` },
              { status: 502 },
            ),
          );
        }

        let accessToken = parsedToken.accessToken;
        let refreshToken = parsedToken.refreshToken;
        let expiresAtMs = parsedToken.expiresAtMs;
        let upgradedMetaLongLived = false;

        if (platform === "facebook" || platform === "instagram") {
          const upgraded = yield* upgradeMetaShortLivedToken({
            accessToken,
            clientId: credentials.clientId,
            clientSecret: credentials.clientSecret,
            nowMs,
            publicHttp,
            tokenUrl: descriptor.tokenUrl,
          });
          if (upgraded !== null) {
            accessToken = upgraded.accessToken;
            expiresAtMs = upgraded.expiresAtMs;
            upgradedMetaLongLived = upgraded.isLongLived;
          }
          refreshToken = accessToken;
        } else if (platform === "threads" && credentials.clientSecret.length > 0) {
          const upgraded = yield* upgradeThreadsShortLivedToken({
            accessToken,
            clientSecret: credentials.clientSecret,
            nowMs,
            publicHttp,
          });
          if (upgraded !== null) {
            accessToken = upgraded.accessToken;
            expiresAtMs = upgraded.expiresAtMs;
          }
        }

        const grantedMetaScopes =
          platform === "facebook" || platform === "instagram"
            ? yield* resolveMetaGrantedPermissions(publicHttp, accessToken)
            : null;
        const scopes =
          grantedMetaScopes ??
          parsedToken.scope ??
          resolveSocialOAuthScopes(platform, loginKind, config);

        const profileOutcome = yield* resolveSocialProfiles(
          publicHttp,
          platform,
          accessToken,
          parsedToken.data,
          loginKind,
          {
            grantedScopes: scopes,
            linkedinApiVersion: config.linkedinApiVersion,
          },
        ).pipe(Effect.result);
        if (Result.isFailure(profileOutcome)) {
          yield* recordOAuthFailure({
            errorCode: profileOutcome.failure.code,
            kind: "social",
            provider: platform,
            reason: profileOutcome.failure.reason,
          });
          return withClearedStateCookie(
            HttpServerResponse.redirect(
              appendRedirectQuery(oauthState.redirectAfter, {
                oauth_error: profileOutcome.failure.code,
              }),
              { status: 302 },
            ),
          );
        }
        const candidates = profileOutcome.success;
        const grant: SocialGrant = {
          accessToken,
          expiresAtMs,
          isLongLivedMetaToken: upgradedMetaLongLived,
          loginKind,
          oauthClientId: platform === "x" ? credentials.clientId : null,
          refreshToken,
          scopes,
        };

        return yield* candidates.length > 1
          ? askWhichAccount(oauthState, { candidates, grant, kind: "social", provider: platform })
          : finishSocialConnection({ grant, oauthState, platform, profile: candidates[0] });
      }).pipe(
        Effect.catch((response) => Effect.succeed(response)),
        // A closed tab must not leave a credential without its account, or a claimed connect session.
        Effect.uninterruptible,
        withServices,
      ),
    );

    // The accounts of a sign-in that reached several, for the browser that signed in
    yield* router.add("GET", "/api/oauth/choice", (request) =>
      Effect.gen(function* () {
        const { pending, record } = yield* loadAccountChoice(request.headers["cookie"]);
        const tokens = yield* store
          .listWorkspaceTokens(record.workspaceId, pending.kind)
          .pipe(Effect.mapError(() => accountsUnavailable));
        const isConnected = (externalAccountId: string): boolean =>
          tokens.some(
            (token) =>
              token.platform === pending.provider && token.externalAccountId === externalAccountId,
          );

        return HttpServerResponse.jsonUnsafe({
          accounts: pending.candidates.map((candidate) => ({
            connected: isConnected(candidate.externalAccountId),
            detail: formatAccountChoiceDetail(candidate),
            displayName: candidate.displayName,
            externalAccountId: candidate.externalAccountId,
          })),
          cancelUrl: appendRedirectQuery(record.redirectAfter, { oauth_error: "access_denied" }),
          provider: pending.provider,
        });
      }).pipe(Effect.catch((response) => Effect.succeed(response))),
    );

    /** Connects the picked account, or answers `null` when the sign-in doesn't reach it. */
    const finishChoice = (
      pending: PendingAccountChoice,
      externalAccountId: string,
    ):
      | ((
          oauthState: OAuthConnectStateRecord,
        ) => ReturnType<typeof finishAdConnection | typeof finishSocialConnection>)
      | null => {
      if (pending.kind === "ad") {
        const profile = pending.candidates.find(
          (candidate) => candidate.externalAccountId === externalAccountId,
        );

        return profile === undefined
          ? null
          : (oauthState) =>
              finishAdConnection({
                grant: pending.grant,
                network: pending.provider,
                oauthState,
                profile,
              });
      }

      const profile = pending.candidates.find(
        (candidate) => candidate.externalAccountId === externalAccountId,
      );

      return profile === undefined
        ? null
        : (oauthState) =>
            finishSocialConnection({
              grant: pending.grant,
              oauthState,
              platform: pending.provider,
              profile,
            });
    };

    yield* router.add("POST", "/api/oauth/choice", (request) =>
      Effect.gen(function* () {
        const { externalAccountId } = yield* readBoundedJsonBody(request, ChooseAccountBodySchema);
        const { pending, record } = yield* loadAccountChoice(request.headers["cookie"]);
        const finish = finishChoice(pending, externalAccountId);
        if (finish === null) {
          return HttpServerResponse.jsonUnsafe(
            { error: "This account isn't part of your sign-in" },
            { status: 400 },
          );
        }

        // Two clicks, or two tabs, connect one account.
        const oauthState = yield* consumeCallbackState(store, record.state, {
          kind: pending.kind,
          provider: pending.provider,
        });
        if (oauthState === null) {
          return accountChoiceExpired;
        }

        const finished = yield* finish(oauthState).pipe(
          Effect.catch((response) => Effect.succeed(response)),
        );
        const redirectUrl = finished.headers["location"];

        return redirectUrl === undefined
          ? finished
          : withClearedStateCookie(HttpServerResponse.jsonUnsafe({ redirectUrl }));
      }).pipe(
        Effect.catch((response) => Effect.succeed(response)),
        // A closed tab must not leave a credential without its account, or a claimed connect session.
        Effect.uninterruptible,
        withServices,
      ),
    );

    // 4. Bluesky App-Password direct connect (AT Protocol com.atproto.server.createSession)
    yield* router.add("POST", "/api/oauth/:workspaceId/social/bluesky/connect", (request) =>
      Effect.gen(function* () {
        const params = yield* HttpRouter.params;
        const workspaceId = params["workspaceId"] ?? "";
        const owner = yield* requireHumanOwnerActor(request.headers, workspaceId);
        const body = yield* readBoundedJsonBody(request, BlueskyConnectBodySchema);
        const posthogSessionId = extractPostHogSessionId(request.headers);

        return yield* answerOnce(
          { caller: owner.userId, payload: body, request, scope: workspaceId },
          Effect.gen(function* () {
            const connected = yield* connectBlueskyAppPasswordAccount({
              appPassword: body.appPassword,
              identifier: body.identifier,
              ...(posthogSessionId !== undefined ? { posthogSessionId } : {}),
              ...(body.serviceUrl !== undefined ? { serviceUrl: body.serviceUrl } : {}),
              userId: owner.userId,
              workspaceId,
            }).pipe(
              Effect.mapError((error) =>
                Match.value(error).pipe(
                  Match.when({ kind: "invalid_service_url" }, ({ reason }) =>
                    HttpServerResponse.jsonUnsafe(
                      { error: `Invalid Bluesky PDS URL: ${reason}` },
                      { status: 400 },
                    ),
                  ),
                  Match.when({ kind: "invalid_payload" }, ({ reason }) =>
                    HttpServerResponse.jsonUnsafe({ error: reason }, { status: 400 }),
                  ),
                  Match.when({ kind: "identity_mismatch" }, ({ reason }) =>
                    HttpServerResponse.jsonUnsafe({ error: reason }, { status: 400 }),
                  ),
                  Match.when({ kind: "identity_unavailable" }, () =>
                    HttpServerResponse.jsonUnsafe(
                      { error: "Could not verify this Bluesky account. Try again in a moment." },
                      { status: 503 },
                    ),
                  ),
                  Match.when({ kind: "invalid_credentials" }, () =>
                    HttpServerResponse.jsonUnsafe(
                      { error: "Bluesky rejected the identifier or App Password" },
                      { status: 401 },
                    ),
                  ),
                  Match.when({ kind: "plan_limit_reached" }, ({ maxSocialAccounts }) =>
                    HttpServerResponse.jsonUnsafe(
                      {
                        error: accountLimitReason(maxSocialAccounts ?? 0),
                      },
                      { status: 403 },
                    ),
                  ),
                  Match.when({ kind: "upstream_error" }, () =>
                    HttpServerResponse.jsonUnsafe(
                      { error: "Unexpected response from Bluesky PDS" },
                      { status: 502 },
                    ),
                  ),
                  Match.when({ kind: "plan_unavailable" }, () =>
                    unavailableResponse(ACCOUNTS_UNAVAILABLE),
                  ),
                  Match.when({ kind: "vault_error" }, ({ reason }) =>
                    HttpServerResponse.jsonUnsafe({ error: reason }, { status: 500 }),
                  ),
                  Match.when({ kind: "connect_failed" }, () =>
                    HttpServerResponse.jsonUnsafe(
                      { error: "Failed to register Bluesky account in workspace" },
                      { status: 400 },
                    ),
                  ),
                  Match.exhaustive,
                ),
              ),
            );

            return HttpServerResponse.jsonUnsafe(
              {
                did: connected.did,
                displayName: connected.displayName,
                handle: connected.handle,
                platform: "bluesky",
                socialAccountId: connected.socialAccountId,
              },
              { status: 201 },
            );
          }),
        );
      }).pipe(
        Effect.catch((response) => Effect.succeed(response)),
        withServices,
      ),
    );

    // 5. BYO X App credentials CRUD (enables verified `"byoApp"` X billing mode for link posts on Cloud)
    yield* router.add("GET", "/api/oauth/:workspaceId/social/x/byo-app", (request) =>
      Effect.gen(function* () {
        const params = yield* HttpRouter.params;
        const workspaceId = params["workspaceId"] ?? "";
        yield* requireHumanOwnerActor(request.headers, workspaceId);

        // Never answer `configured: false` on a failed read: the app would hide the BYO X state.
        const existing = yield* store
          .getByoXApp(workspaceId)
          .pipe(
            Effect.mapError(() =>
              HttpServerResponse.jsonUnsafe(
                { error: "Could not load the X app settings. Try again in a moment." },
                { status: 503 },
              ),
            ),
          );

        let connectionsOnOtherClient: number | undefined;
        if (existing !== null) {
          const tokensResult = yield* store
            .listWorkspaceTokens(workspaceId, "social")
            .pipe(Effect.result);
          if (Result.isSuccess(tokensResult)) {
            connectionsOnOtherClient = tokensResult.success.filter(
              (token) =>
                token.platform === "x" &&
                token.oauthClientId !== undefined &&
                token.oauthClientId !== null &&
                token.oauthClientId !== existing.clientId,
            ).length;
          }
        }

        return HttpServerResponse.jsonUnsafe({
          clientId: existing?.clientId ?? null,
          configured: existing !== null,
          ...(connectionsOnOtherClient !== undefined ? { connectionsOnOtherClient } : {}),
          updatedAtIso: existing?.updatedAtIso ?? null,
        });
      }).pipe(
        Effect.catch((response) => Effect.succeed(response)),
        withServices,
      ),
    );

    yield* router.add("PUT", "/api/oauth/:workspaceId/social/x/byo-app", (request) =>
      Effect.gen(function* () {
        const params = yield* HttpRouter.params;
        const workspaceId = params["workspaceId"] ?? "";
        const owner = yield* requireHumanOwnerActor(request.headers, workspaceId);
        const body = yield* readBoundedJsonBody(request, ByoXAppBodySchema);

        return yield* answerOnce(
          { caller: owner.userId, payload: body, request, scope: workspaceId },
          Effect.gen(function* () {
            const clientId = body.clientId.trim();
            const clientSecret = body.clientSecret.trim();

            if (clientId.length < 4 || clientSecret.length < 8) {
              return HttpServerResponse.jsonUnsafe(
                { error: "BYO X App requires a valid clientId and clientSecret" },
                { status: 400 },
              );
            }

            if (clientId === configuredXClientId(config)) {
              return HttpServerResponse.jsonUnsafe(
                {
                  error:
                    "This Client ID belongs to the X app Peal already uses. Enter the one from an app in your own X developer account.",
                },
                { status: 400 },
              );
            }

            const { platformXClientId, previousClientId } = yield* prepareByoXAppMutation({
              config,
              store,
              workspaceId,
            });

            yield* vault
              .storeByoXAppCredentials({
                clientId,
                clientSecret: Redacted.make(clientSecret),
                workspaceId,
              })
              .pipe(
                Effect.mapError((error) =>
                  HttpServerResponse.jsonUnsafe({ error: error.reason }, { status: 500 }),
                ),
              );

            const xTokens = yield* syncByoXAppChange({
              auth,
              configured: true,
              nextClientId: clientId,
              peal,
              platformXClientId,
              previousClientId,
              store,
              workspaceId,
            });
            const connectionsOnOtherClient = xTokens.filter(
              (token) => token.oauthClientId !== clientId,
            ).length;

            yield* recordOwnerAudit({
              action: "connection.x.byo_app_configured",
              category: "keys",
              metadata: { clientId },
              store,
              targetId: workspaceId,
              userId: owner.userId,
              workspaceId,
            });

            return HttpServerResponse.jsonUnsafe({
              clientId,
              configured: true,
              connectionsOnOtherClient,
            });
          }),
        );
      }).pipe(
        Effect.catch((response) => Effect.succeed(response)),
        withServices,
      ),
    );

    yield* router.add("DELETE", "/api/oauth/:workspaceId/social/x/byo-app", (request) =>
      Effect.gen(function* () {
        const params = yield* HttpRouter.params;
        const workspaceId = params["workspaceId"] ?? "";
        const owner = yield* requireHumanOwnerActor(request.headers, workspaceId);

        return yield* answerOnce(
          { caller: owner.userId, payload: null, request, scope: workspaceId },
          Effect.gen(function* () {
            const { platformXClientId, previousClientId } = yield* prepareByoXAppMutation({
              config,
              store,
              workspaceId,
            });

            yield* vault
              .deleteByoXAppCredentials(workspaceId)
              .pipe(
                Effect.mapError((error) =>
                  HttpServerResponse.jsonUnsafe({ error: error.reason }, { status: 500 }),
                ),
              );

            yield* syncByoXAppChange({
              auth,
              configured: false,
              nextClientId: null,
              peal,
              platformXClientId,
              previousClientId,
              store,
              workspaceId,
            });

            yield* recordOwnerAudit({
              action: "connection.x.byo_app_removed",
              category: "keys",
              metadata: { configured: false },
              store,
              targetId: workspaceId,
              userId: owner.userId,
              workspaceId,
            });

            return HttpServerResponse.jsonUnsafe({ configured: false });
          }),
        );
      }).pipe(
        Effect.catch((response) => Effect.succeed(response)),
        withServices,
      ),
    );

    // 6. Meta & Google Ads OAuth start
    yield* router.add("POST", "/api/oauth/:workspaceId/ads/:network/start", (request) =>
      Effect.gen(function* () {
        const params = yield* HttpRouter.params;
        const workspaceId = params["workspaceId"] ?? "";
        const rawNetwork = params["network"] ?? "";
        const owner = yield* requireHumanOwnerActor(request.headers, workspaceId);

        const maybeNetwork = Schema.decodeUnknownOption(AdNetwork)(rawNetwork);
        if (Option.isNone(maybeNetwork)) {
          return HttpServerResponse.jsonUnsafe(
            { error: `Unsupported ad network "${rawNetwork}"` },
            { status: 400 },
          );
        }

        const body = yield* readBoundedJsonBody(request, StartOAuthBodySchema).pipe(
          Effect.orElseSucceed(() => ({ returnTo: undefined })),
        );

        return yield* answerOnce(
          { caller: owner.userId, payload: body, request, scope: workspaceId },
          Effect.gen(function* () {
            const started = yield* startAdOAuthFlow({
              network: maybeNetwork.value,
              ...(body.returnTo !== undefined ? { returnTo: body.returnTo } : {}),
              userId: owner.userId,
              workspaceId,
            });

            return oauthStartedResponse(started, config);
          }),
        );
      }).pipe(
        Effect.catch((response) => Effect.succeed(response)),
        withServices,
      ),
    );

    // 7. Meta & Google Ads OAuth callback (always connects strictly in `connectedReadOnly` with $0 caps!)
    yield* router.add("GET", "/api/oauth/ads/:network/callback", (request) =>
      Effect.gen(function* () {
        const params = yield* HttpRouter.params;
        const rawNetwork = params["network"] ?? "";
        const maybeNetwork = Schema.decodeUnknownOption(AdNetwork)(rawNetwork);
        if (Option.isNone(maybeNetwork)) {
          return HttpServerResponse.jsonUnsafe({ error: "Unknown ad network" }, { status: 400 });
        }
        const network = maybeNetwork.value;
        const parsedUrl = new URL(request.url, config.apiUrl);
        const { code, oauthError, oauthTokenParam, stateParam } = parseAdCallbackParams(
          network,
          parsedUrl,
        );
        const stateCookie = readCookieValue(request.headers["cookie"], OAUTH_STATE_COOKIE_NAME);
        const hasStateCookie = stateCookie !== null;

        if (oauthError !== null) {
          if (stateParam !== null) {
            if (stateCookie === null || !timingSafeEqualString(stateCookie, stateParam)) {
              return HttpServerResponse.jsonUnsafe(
                { error: "Invalid or missing OAuth state cookie" },
                { status: 400 },
              );
            }
            const consumed = yield* consumeCallbackState(store, stateParam, {
              kind: "ad",
              provider: network,
            });
            if (consumed !== null && consumed.kind === "ad" && consumed.provider === network) {
              yield* recordOAuthFailure({
                errorCode: oauthError,
                kind: "ad",
                provider: network,
              });
              return withClearedStateCookie(
                HttpServerResponse.redirect(
                  appendRedirectQuery(consumed.redirectAfter, { oauth_error: oauthError }),
                  { status: 302 },
                ),
              );
            }
          }

          return maybeClearCookie(
            HttpServerResponse.jsonUnsafe(
              { error: `Ad OAuth provider returned error: ${oauthError}` },
              { status: 400 },
            ),
            hasStateCookie,
          );
        }

        if (code === null || stateParam === null) {
          return maybeClearCookie(
            HttpServerResponse.jsonUnsafe(
              { error: "Missing OAuth code or state parameter" },
              { status: 400 },
            ),
            hasStateCookie,
          );
        }

        if (stateCookie === null || !timingSafeEqualString(stateCookie, stateParam)) {
          return HttpServerResponse.jsonUnsafe(
            { error: "Invalid or missing OAuth state cookie" },
            { status: 400 },
          );
        }

        const oauthState = yield* consumeCallbackState(store, stateParam, {
          kind: "ad",
          provider: network,
        });
        if (oauthState === null || oauthState.kind !== "ad" || oauthState.provider !== network) {
          return withClearedStateCookie(
            HttpServerResponse.jsonUnsafe(
              { error: "Invalid or expired ad OAuth state" },
              { status: 400 },
            ),
          );
        }

        const credentials = resolveAdAppCredentials(config, network);
        if (credentials === null) {
          return withClearedStateCookie(
            HttpServerResponse.jsonUnsafe(
              { error: `OAuth credentials for "${network}" Ads are not configured` },
              { status: 503 },
            ),
          );
        }

        const nowMs = yield* Clock.currentTimeMillis;
        const tokenOutcome =
          network === "x"
            ? yield* exchangeXAdsCallbackToken({
                code,
                codeVerifier: oauthState.codeVerifier,
                creds: credentials,
                oauthTokenParam,
                publicHttp,
                redirectAfter: oauthState.redirectAfter,
                respond: withClearedStateCookie,
              })
            : yield* exchangeAdCallbackToken({
                code,
                codeVerifier: oauthState.codeVerifier,
                config,
                creds: credentials,
                network,
                nowMs,
                oauthTokenParam,
                publicHttp,
                redirectAfter: oauthState.redirectAfter,
                respond: withClearedStateCookie,
              });
        if (!tokenOutcome.ok) {
          return tokenOutcome.response;
        }
        const { accessToken, expiresAtMs, refreshToken, scopes, tiktokAdvertiserIds } =
          tokenOutcome;

        const profileOutcome = yield* resolveAdCallbackProfiles({
          accessToken,
          config,
          network,
          publicHttp,
          store,
          tiktokAdvertiserIds,
          workspaceId: oauthState.workspaceId,
        }).pipe(Effect.result);
        if (Result.isFailure(profileOutcome)) {
          yield* recordOAuthFailure({
            errorCode: profileOutcome.failure.code,
            kind: "ad",
            provider: network,
            reason: profileOutcome.failure.reason,
          });
          return withClearedStateCookie(
            HttpServerResponse.redirect(
              appendRedirectQuery(oauthState.redirectAfter, {
                oauth_error: profileOutcome.failure.code,
              }),
              { status: 302 },
            ),
          );
        }
        const candidates = profileOutcome.success;
        const grant: AdGrant = {
          accessToken,
          expiresAtMs,
          refreshToken,
          scopes,
          tiktokAdvertiserIds,
        };

        return yield* candidates.length > 1
          ? askWhichAccount(oauthState, { candidates, grant, kind: "ad", provider: network })
          : finishAdConnection({ grant, network, oauthState, profile: candidates[0] });
      }).pipe(
        Effect.catch((response) => Effect.succeed(response)),
        // A closed tab must not leave a credential without its account, or a claimed connect session.
        Effect.uninterruptible,
        withServices,
      ),
    );

    // Live TikTok creator_info query for Composer Direct Post UX Guidelines compliance
    yield* router.add(
      "GET",
      "/api/oauth/:workspaceId/social/:accountId/tiktok/creator-info",
      (request) =>
        Effect.gen(function* () {
          const params = yield* HttpRouter.params;
          const workspaceId = params["workspaceId"] ?? "";
          const accountId = params["accountId"] ?? "";
          if (workspaceId.length === 0 || accountId.length === 0) {
            return HttpServerResponse.jsonUnsafe(
              { error: "Missing workspaceId or accountId" },
              { status: 400 },
            );
          }

          yield* requireWorkspaceMemberActor(request.headers, workspaceId);

          const stored = yield* vault
            .getSocialCredential(accountId, { workspaceId })
            .pipe(
              Effect.mapError(() =>
                HttpServerResponse.jsonUnsafe(
                  { error: "TikTok connection not found in workspace" },
                  { status: 404 },
                ),
              ),
            );

          if (stored.platform !== "tiktok") {
            return HttpServerResponse.jsonUnsafe(
              { error: "Specified connection is not a TikTok account" },
              { status: 400 },
            );
          }

          const info = yield* queryTikTokCreatorInfo(
            publicHttp.client,
            stored.credentials.accessToken,
          ).pipe(
            Effect.mapError((error) =>
              HttpServerResponse.jsonUnsafe(
                { error: error.reason },
                { status: error.kind === "auth_expired" ? 401 : 502 },
              ),
            ),
          );

          return HttpServerResponse.jsonUnsafe({ creatorInfo: info });
        }).pipe(
          Effect.catch((response) => Effect.succeed(response)),
          withServices,
        ),
    );

    // Places a Threads post can be tagged with, for the composer
    yield* router.add(
      "GET",
      "/api/oauth/:workspaceId/social/:accountId/threads/places",
      (request) =>
        Effect.gen(function* () {
          const { accountId = "", workspaceId = "" } = yield* HttpRouter.params;
          yield* requireWorkspaceMemberActor(request.headers, workspaceId);

          const text =
            new URL(request.url, config.apiUrl).searchParams.get("q")?.trim().slice(0, 200) ?? "";
          if (!config.threadsLocationTaggingEnabled || text.length === 0) {
            return HttpServerResponse.jsonUnsafe(
              {
                error: config.threadsLocationTaggingEnabled
                  ? "Type the name of a place"
                  : "This server can't tag places on Threads",
              },
              { status: 400 },
            );
          }

          const maybeCredential = yield* vault
            .getSocialCredential(accountId, { workspaceId })
            .pipe(Effect.option);
          if (Option.isNone(maybeCredential) || maybeCredential.value.platform !== "threads") {
            return HttpServerResponse.jsonUnsafe(
              { error: "Threads account not found in this workspace" },
              { status: 404 },
            );
          }

          const places = yield* searchThreadsPlaces(
            publicHttp.client,
            maybeCredential.value.credentials.accessToken,
            text,
          ).pipe(
            Effect.mapError((error) =>
              HttpServerResponse.jsonUnsafe(
                { error: error.reason },
                { status: error.kind === "pre_publish_error" ? 502 : 409 },
              ),
            ),
          );

          return HttpServerResponse.jsonUnsafe({ places });
        }).pipe(
          Effect.catch((response) => Effect.succeed(response)),
          withServices,
        ),
    );
  }),
);
