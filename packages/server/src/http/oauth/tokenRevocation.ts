import * as Effect from "effect/Effect";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import type { TokenVaultShape } from "../../auth/TokenVault.ts";
import type { ServerConfig } from "../../config/ServerConfig.ts";
import type { OperationalStoreShape } from "../../db/OperationalStore.ts";
import type { PublicHttpShape } from "../../outbound/PublicHttp.ts";
import { validateOutboundUrl } from "../../outbound/PublicHttp.ts";
import { stripTrailingSlashes } from "../../shared/ServerHelpers.ts";
import {
  GOOGLE_OAUTH_REVOKE_URL,
  LINKEDIN_OAUTH_REVOKE_URL,
  TIKTOK_ORGANIC_REVOKE_URL,
  X_OAUTH_REVOKE_URL,
  encodeBasicAuth,
  inferLinkedInLoginKind,
  resolveIssuingXApp,
  resolveSocialAppCredentials,
} from "./descriptors.ts";

const OAUTH_REVOKE_BUDGET = "5 seconds";

export type OAuthRevokeOutcome = "failed" | "revoked" | "unconfigured";

const postRevokeForm = (input: {
  readonly authHeader?: string;
  readonly form: URLSearchParams;
  readonly providerLabel: string;
  readonly publicHttp: PublicHttpShape;
  readonly url: string;
}): Effect.Effect<OAuthRevokeOutcome> =>
  Effect.gen(function* () {
    let request = HttpClientRequest.post(input.url).pipe(
      HttpClientRequest.setHeader("accept", "application/json"),
      HttpClientRequest.bodyText(input.form.toString(), "application/x-www-form-urlencoded"),
    );
    if (input.authHeader !== undefined) {
      request = HttpClientRequest.setHeader(request, "authorization", input.authHeader);
    }

    const response = yield* input.publicHttp.execute(request);

    return response.status >= 200 && response.status < 300
      ? ("revoked" as const)
      : ("failed" as const);
  }).pipe(
    Effect.timeoutOption(OAUTH_REVOKE_BUDGET),
    Effect.map(Option.getOrElse((): OAuthRevokeOutcome => "failed")),
    Effect.orElseSucceed((): OAuthRevokeOutcome => "failed"),
    Effect.tap((outcome) =>
      outcome === "failed"
        ? Effect.logWarning(
            `${input.providerLabel} OAuth token was deleted in Peal but not revoked upstream`,
          ).pipe(Effect.annotateLogs({ outcome, provider: input.providerLabel }))
        : Effect.void,
    ),
  );

/** Best-effort Google OAuth 2.0 revocation for YouTube and Google Ads tokens. */
export const revokeGoogleOAuthToken = (input: {
  readonly publicHttp: PublicHttpShape;
  readonly token: Redacted.Redacted<string>;
}): Effect.Effect<OAuthRevokeOutcome> => {
  const rawToken = Redacted.value(input.token).trim();
  if (rawToken.length === 0) {
    return Effect.succeed("unconfigured" as const);
  }

  const form = new URLSearchParams();
  form.set("token", rawToken);

  return postRevokeForm({
    form,
    providerLabel: "google",
    publicHttp: input.publicHttp,
    url: GOOGLE_OAUTH_REVOKE_URL,
  });
};

/**
 * Best-effort LinkedIn OAuth 2.0 (RFC 7009) revocation on disconnect / erasure.
 * Selects either the personal-profile LinkedIn app or the Community Management Company Page app.
 */
export const revokeLinkedInOAuthToken = (input: {
  readonly config: ServerConfig["Service"];
  readonly externalAccountId?: string;
  readonly loginKind?: "linkedinPage" | "linkedinProfile" | null;
  readonly publicHttp: PublicHttpShape;
  readonly scopes?: string;
  readonly token: Redacted.Redacted<string>;
}): Effect.Effect<OAuthRevokeOutcome> => {
  const resolvedLoginKind =
    input.loginKind ??
    inferLinkedInLoginKind({
      externalAccountId: input.externalAccountId ?? "",
      scopes: input.scopes ?? "",
    });
  const credentials = resolveSocialAppCredentials(
    input.config,
    "linkedin",
    null,
    resolvedLoginKind,
  );
  const rawToken = Redacted.value(input.token).trim();
  if (credentials === null || rawToken.length === 0) {
    return Effect.succeed("unconfigured" as const);
  }

  const form = new URLSearchParams();
  form.set("client_id", credentials.clientId);
  form.set("client_secret", credentials.clientSecret);
  form.set("token", rawToken);

  return postRevokeForm({
    form,
    providerLabel: resolvedLoginKind === "linkedinPage" ? "linkedin_pages" : "linkedin",
    publicHttp: input.publicHttp,
    url: LINKEDIN_OAUTH_REVOKE_URL,
  });
};

const resolveLinkedInMemberGrantId = (
  loginKind: "linkedinPage" | "linkedinProfile",
  {
    providerUserId,
    externalAccountId,
  }: { readonly providerUserId: string | null | undefined; readonly externalAccountId: string },
): string => {
  const trimmedProviderUserId = (providerUserId ?? "").trim();
  if (trimmedProviderUserId.length > 0) {
    return trimmedProviderUserId;
  }

  const trimmedExternalId = externalAccountId.trim();
  if (loginKind === "linkedinProfile" && trimmedExternalId.startsWith("urn:li:person:")) {
    return trimmedExternalId;
  }

  return "";
};

interface LinkedInUsageState {
  accessInUse: boolean;
  memberGrantInUse: boolean;
  refreshInUse: boolean;
}

const matchesSharedLinkedInGrant = (input: {
  readonly otherLoginKind: "linkedinPage" | "linkedinProfile";
  readonly otherMemberGrantId: string;
  readonly resolvedLoginKind: "linkedinPage" | "linkedinProfile";
  readonly targetMemberGrantId: string;
}): boolean =>
  input.otherLoginKind === input.resolvedLoginKind &&
  (input.targetMemberGrantId.length === 0 ||
    input.otherMemberGrantId.length === 0 ||
    input.otherMemberGrantId === input.targetMemberGrantId);

const isExcludedLinkedInRow = (input: {
  readonly accountRefId: string;
  readonly excludeAccountRefId: string | undefined;
  readonly platform: string;
  readonly targetWorkspaceId: string | undefined;
  readonly workspaceId: string;
}): boolean =>
  input.platform !== "linkedin" ||
  (input.excludeAccountRefId !== undefined &&
    input.accountRefId === input.excludeAccountRefId &&
    (input.targetWorkspaceId === undefined || input.workspaceId === input.targetWorkspaceId));

const recordSiblingLinkedInTokenMatch = (input: {
  readonly otherAccess: string;
  readonly otherRefresh: string;
  readonly rawAccess: string;
  readonly rawRefresh: string;
  readonly state: LinkedInUsageState;
}): void => {
  if (
    input.rawAccess.length > 0 &&
    (input.otherAccess === input.rawAccess || input.otherRefresh === input.rawAccess)
  ) {
    input.state.accessInUse = true;
  }
  if (
    input.rawRefresh.length > 0 &&
    (input.otherRefresh === input.rawRefresh || input.otherAccess === input.rawRefresh)
  ) {
    input.state.refreshInUse = true;
  }
};

const inspectLinkedInWorkspaceRows = (input: {
  readonly excludeAccountRefId: string | undefined;
  readonly rawAccess: string;
  readonly rawRefresh: string;
  readonly resolvedLoginKind: "linkedinPage" | "linkedinProfile";
  readonly state: LinkedInUsageState;
  readonly store: OperationalStoreShape;
  readonly targetMemberGrantId: string;
  readonly targetWorkspaceId: string | undefined;
  readonly vault: TokenVaultShape;
  readonly workspaceId: string;
}) =>
  Effect.gen(function* () {
    const rows = yield* input.store.listWorkspaceTokens(input.workspaceId, "social");
    for (const row of rows) {
      if (
        isExcludedLinkedInRow({
          accountRefId: row.accountRefId,
          excludeAccountRefId: input.excludeAccountRefId,
          platform: row.platform,
          targetWorkspaceId: input.targetWorkspaceId,
          workspaceId: input.workspaceId,
        })
      ) {
        continue;
      }

      const stored = yield* input.vault
        .getSocialCredential(row.accountRefId, { workspaceId: input.workspaceId })
        .pipe(
          Effect.tapError((error) =>
            Effect.logWarning(
              `Failed inspecting sibling linkedin credential ${row.accountRefId} in workspace ${input.workspaceId}: ${error.reason}`,
            ),
          ),
        );
      const otherLoginKind = inferLinkedInLoginKind({
        externalAccountId: stored.credentials.externalAccountId,
        scopes: stored.scopes,
      });
      const otherMemberGrantId = resolveLinkedInMemberGrantId(otherLoginKind, {
        providerUserId: row.providerUserId ?? stored.providerUserId,
        externalAccountId: stored.credentials.externalAccountId,
      });

      if (
        matchesSharedLinkedInGrant({
          otherLoginKind,
          otherMemberGrantId,
          resolvedLoginKind: input.resolvedLoginKind,
          targetMemberGrantId: input.targetMemberGrantId,
        })
      ) {
        input.state.memberGrantInUse = true;
        return;
      }

      recordSiblingLinkedInTokenMatch({
        otherAccess: Redacted.value(stored.credentials.accessToken).trim(),
        otherRefresh:
          stored.refreshToken === null ? "" : Redacted.value(stored.refreshToken).trim(),
        rawAccess: input.rawAccess,
        rawRefresh: input.rawRefresh,
        state: input.state,
      });
    }
  });

const collectUnusedLinkedInTokens = ({
  rawAccess,
  rawRefresh,
  usage,
}: {
  readonly rawAccess: string;
  readonly rawRefresh: string;
  readonly usage: LinkedInUsageState;
}): readonly Redacted.Redacted<string>[] => {
  const tokens: Redacted.Redacted<string>[] = [];
  if (rawRefresh.length > 0 && !usage.refreshInUse) {
    tokens.push(Redacted.make(rawRefresh));
  }
  if (rawAccess.length > 0 && rawAccess !== rawRefresh && !usage.accessInUse) {
    tokens.push(Redacted.make(rawAccess));
  }

  return tokens;
};

/**
 * Best-effort revocation of LinkedIn tokens ONLY when no other stored LinkedIn connection
 * (in this workspace or another workspace) still shares the same token or `(loginKind, providerUserId)`
 * grant. Fails closed on store/vault lookup errors, timeouts, or unknown member identities so
 * sibling LinkedIn connections are never broken.
 */
export const revokeLinkedInCredentialTokensIfUnused = (input: {
  readonly accessToken: Redacted.Redacted<string>;
  readonly config: ServerConfig["Service"];
  readonly excludeAccountRefId?: string;
  readonly excludeWorkspaceId?: string;
  readonly externalAccountId: string;
  readonly loginKind?: "linkedinPage" | "linkedinProfile" | null;
  readonly providerUserId?: string | null;
  readonly publicHttp: PublicHttpShape;
  readonly refreshToken: Redacted.Redacted<string> | null;
  readonly scopes: string;
  readonly store: OperationalStoreShape;
  readonly vault: TokenVaultShape;
  readonly workspaceId?: string;
}): Effect.Effect<void> =>
  Effect.gen(function* () {
    const resolvedLoginKind =
      input.loginKind ??
      inferLinkedInLoginKind({
        externalAccountId: input.externalAccountId,
        scopes: input.scopes,
      });
    const rawAccess = Redacted.value(input.accessToken).trim();
    const rawRefresh = input.refreshToken === null ? "" : Redacted.value(input.refreshToken).trim();
    if (rawAccess.length === 0 && rawRefresh.length === 0) {
      return;
    }

    const targetMemberGrantId = resolveLinkedInMemberGrantId(resolvedLoginKind, {
      providerUserId: input.providerUserId,
      externalAccountId: input.externalAccountId,
    });

    const inspectUsage = Effect.gen(function* () {
      const state: LinkedInUsageState = {
        accessInUse: false,
        memberGrantInUse: false,
        refreshInUse: false,
      };
      const workspaceIds = yield* input.store.listDistinctTokenWorkspaces;
      for (const workspaceId of workspaceIds) {
        if (workspaceId === input.excludeWorkspaceId) {
          continue;
        }
        yield* inspectLinkedInWorkspaceRows({
          excludeAccountRefId: input.excludeAccountRefId,
          rawAccess,
          rawRefresh,
          resolvedLoginKind,
          state,
          store: input.store,
          targetMemberGrantId,
          targetWorkspaceId: input.workspaceId,
          vault: input.vault,
          workspaceId,
        });
        if (state.memberGrantInUse) {
          break;
        }
      }

      return state;
    });

    const usageOpt = yield* inspectUsage.pipe(
      Effect.option,
      Effect.timeoutOption("5 seconds"),
      Effect.map(Option.flatten),
    );
    if (Option.isNone(usageOpt)) {
      yield* Effect.logWarning(
        "linkedin OAuth token was deleted in Peal but not revoked upstream because sibling token usage could not be confirmed",
      ).pipe(Effect.annotateLogs({ outcome: "unconfirmed", provider: "linkedin" }));
      return;
    }

    if (usageOpt.value.memberGrantInUse) {
      return;
    }

    const tokensToRevoke = collectUnusedLinkedInTokens({
      rawAccess,
      rawRefresh,
      usage: usageOpt.value,
    });

    yield* Effect.forEach(
      tokensToRevoke,
      (token) =>
        revokeLinkedInOAuthToken({
          config: input.config,
          externalAccountId: input.externalAccountId,
          loginKind: resolvedLoginKind,
          publicHttp: input.publicHttp,
          scopes: input.scopes,
          token,
        }),
      { concurrency: 2, discard: true },
    );
  });

/** Best-effort revocation of both refresh and access tokens held for a LinkedIn connection. */
export const revokeLinkedInCredentialTokens = (input: {
  readonly accessToken: Redacted.Redacted<string>;
  readonly config: ServerConfig["Service"];
  readonly externalAccountId: string;
  readonly loginKind?: "linkedinPage" | "linkedinProfile" | null;
  readonly publicHttp: PublicHttpShape;
  readonly refreshToken: Redacted.Redacted<string> | null;
  readonly scopes: string;
}): Effect.Effect<void> => {
  const rawAccess = Redacted.value(input.accessToken).trim();
  const rawRefresh = input.refreshToken !== null ? Redacted.value(input.refreshToken).trim() : "";
  const tokens: Redacted.Redacted<string>[] = [];
  if (rawRefresh.length > 0) {
    tokens.push(Redacted.make(rawRefresh));
  }
  if (rawAccess.length > 0 && rawAccess !== rawRefresh) {
    tokens.push(Redacted.make(rawAccess));
  }

  return Effect.forEach(
    tokens,
    (token) =>
      revokeLinkedInOAuthToken({
        config: input.config,
        externalAccountId: input.externalAccountId,
        ...(input.loginKind !== undefined ? { loginKind: input.loginKind } : {}),
        publicHttp: input.publicHttp,
        scopes: input.scopes,
        token,
      }),
    { concurrency: 2, discard: true },
  );
};

/** Best-effort TikTok Organic (Open API v2) revocation on disconnect. */
export const revokeTikTokOrganicToken = (input: {
  readonly accessToken: Redacted.Redacted<string>;
  readonly config: ServerConfig["Service"];
  readonly publicHttp: PublicHttpShape;
}): Effect.Effect<OAuthRevokeOutcome> => {
  const credentials = resolveSocialAppCredentials(input.config, "tiktok", null);
  const rawToken = Redacted.value(input.accessToken).trim();
  if (credentials === null || rawToken.length === 0) {
    return Effect.succeed("unconfigured" as const);
  }

  const form = new URLSearchParams();
  form.set("client_key", credentials.clientId);
  form.set("client_secret", credentials.clientSecret);
  form.set("token", rawToken);

  return postRevokeForm({
    form,
    providerLabel: "tiktok",
    publicHttp: input.publicHttp,
    url: TIKTOK_ORGANIC_REVOKE_URL,
  });
};

/** Best-effort X OAuth 2.0 revocation on disconnect. */
export const revokeXOAuthToken = (input: {
  readonly byoXApp?: { readonly clientId: string; readonly clientSecret: string } | null;
  readonly config: ServerConfig["Service"];
  /** The client ID of the app that issued the token, if Peal recorded it. */
  readonly oauthClientId?: string | null;
  readonly publicHttp: PublicHttpShape;
  readonly token: Redacted.Redacted<string>;
  readonly tokenTypeHint: "access_token" | "refresh_token";
}): Effect.Effect<OAuthRevokeOutcome> => {
  const credentials = resolveIssuingXApp(input.config, input.oauthClientId, input.byoXApp ?? null);
  const rawToken = Redacted.value(input.token).trim();
  if (credentials === null || rawToken.length === 0) {
    return Effect.succeed("unconfigured" as const);
  }

  const form = new URLSearchParams();
  form.set("token", rawToken);
  form.set("token_type_hint", input.tokenTypeHint);
  if (credentials.clientSecret.length === 0) {
    form.set("client_id", credentials.clientId);
  }

  return postRevokeForm({
    ...(credentials.clientSecret.length > 0
      ? { authHeader: `Basic ${encodeBasicAuth(credentials.clientId, credentials.clientSecret)}` }
      : {}),
    form,
    providerLabel: "x",
    publicHttp: input.publicHttp,
    url: X_OAUTH_REVOKE_URL,
  });
};

const postRevokeEmpty = (input: {
  readonly authHeader: string;
  readonly providerLabel: string;
  readonly publicHttp: PublicHttpShape;
  readonly url: string;
}): Effect.Effect<OAuthRevokeOutcome> =>
  Effect.gen(function* () {
    const request = HttpClientRequest.post(input.url).pipe(
      HttpClientRequest.setHeader("accept", "application/json"),
      HttpClientRequest.setHeader("authorization", input.authHeader),
    );
    const response = yield* input.publicHttp.execute(request);

    return response.status >= 200 && response.status < 300
      ? ("revoked" as const)
      : ("failed" as const);
  }).pipe(
    Effect.timeoutOption(OAUTH_REVOKE_BUDGET),
    Effect.map(Option.getOrElse((): OAuthRevokeOutcome => "failed")),
    Effect.orElseSucceed((): OAuthRevokeOutcome => "failed"),
    Effect.tap((outcome) =>
      outcome === "failed"
        ? Effect.logWarning(
            `${input.providerLabel} session was deleted in Peal but not revoked upstream`,
          ).pipe(Effect.annotateLogs({ outcome, provider: input.providerLabel }))
        : Effect.void,
    ),
  );

/** Best-effort Bluesky (ATProto) session deletion on disconnect or workspace erasure. */
export const revokeBlueskySession = (input: {
  readonly publicHttp: PublicHttpShape;
  readonly refreshToken: Redacted.Redacted<string> | null;
  readonly serviceUrl?: string | null;
}): Effect.Effect<OAuthRevokeOutcome> =>
  Effect.gen(function* () {
    const rawRefresh = input.refreshToken !== null ? Redacted.value(input.refreshToken).trim() : "";
    if (rawRefresh.length === 0) {
      return "unconfigured" as const;
    }

    const trimmedService = (input.serviceUrl ?? "").trim();
    const rawService = stripTrailingSlashes(
      trimmedService.length > 0 ? trimmedService : "https://bsky.social",
    );
    const maybeSafeUrl = yield* validateOutboundUrl(rawService).pipe(Effect.option);
    if (Option.isNone(maybeSafeUrl)) {
      yield* Effect.logWarning(
        "bluesky session was deleted in Peal but not revoked upstream because serviceUrl is unsafe",
      ).pipe(Effect.annotateLogs({ outcome: "failed", provider: "bluesky" }));

      return "failed" as const;
    }

    return yield* postRevokeEmpty({
      authHeader: `Bearer ${rawRefresh}`,
      providerLabel: "bluesky",
      publicHttp: input.publicHttp,
      url: `${maybeSafeUrl.value.origin}/xrpc/com.atproto.server.deleteSession`,
    });
  });

/** Best-effort upstream revocation for a disconnected or erased social account token. */
export const revokeSocialTokenUpstream = (input: {
  readonly byoXApp: {
    readonly clientId: string;
    readonly clientSecret: Redacted.Redacted<string>;
  } | null;
  readonly config: ServerConfig["Service"];
  readonly credentials: {
    readonly accessToken: Redacted.Redacted<string>;
    readonly serviceUrl?: string;
  };
  readonly oauthClientId?: string | null;
  readonly platform: string;
  readonly publicHttp: PublicHttpShape;
  readonly refreshToken: Redacted.Redacted<string> | null;
}): Effect.Effect<OAuthRevokeOutcome> => {
  if (input.platform === "youtube") {
    return revokeGoogleOAuthToken({
      publicHttp: input.publicHttp,
      token: input.refreshToken ?? input.credentials.accessToken,
    });
  }
  if (input.platform === "tiktok") {
    return revokeTikTokOrganicToken({
      accessToken: input.credentials.accessToken,
      config: input.config,
      publicHttp: input.publicHttp,
    });
  }
  if (input.platform === "x") {
    return revokeXOAuthToken({
      byoXApp:
        input.byoXApp !== null
          ? {
              clientId: input.byoXApp.clientId,
              clientSecret: Redacted.value(input.byoXApp.clientSecret),
            }
          : null,
      config: input.config,
      ...(input.oauthClientId !== undefined ? { oauthClientId: input.oauthClientId } : {}),
      publicHttp: input.publicHttp,
      token: input.refreshToken ?? input.credentials.accessToken,
      tokenTypeHint: input.refreshToken !== null ? "refresh_token" : "access_token",
    });
  }
  if (input.platform === "bluesky") {
    return revokeBlueskySession({
      publicHttp: input.publicHttp,
      refreshToken: input.refreshToken,
      serviceUrl: input.credentials.serviceUrl ?? null,
    });
  }

  return Effect.succeed("unconfigured" as const);
};
