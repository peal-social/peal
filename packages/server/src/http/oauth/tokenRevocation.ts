import * as Effect from "effect/Effect";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import type { ServerConfig } from "../../config/ServerConfig.ts";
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
  const creds = resolveSocialAppCredentials(input.config, "linkedin", null, resolvedLoginKind);
  const rawToken = Redacted.value(input.token).trim();
  if (creds === null || rawToken.length === 0) {
    return Effect.succeed("unconfigured" as const);
  }

  const form = new URLSearchParams();
  form.set("client_id", creds.clientId);
  form.set("client_secret", creds.clientSecret);
  form.set("token", rawToken);

  return postRevokeForm({
    form,
    providerLabel: resolvedLoginKind === "linkedinPage" ? "linkedin_pages" : "linkedin",
    publicHttp: input.publicHttp,
    url: LINKEDIN_OAUTH_REVOKE_URL,
  });
};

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
  const creds = resolveSocialAppCredentials(input.config, "tiktok", null);
  const rawToken = Redacted.value(input.accessToken).trim();
  if (creds === null || rawToken.length === 0) {
    return Effect.succeed("unconfigured" as const);
  }

  const form = new URLSearchParams();
  form.set("client_key", creds.clientId);
  form.set("client_secret", creds.clientSecret);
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
  const creds = resolveIssuingXApp(input.config, input.oauthClientId, input.byoXApp ?? null);
  const rawToken = Redacted.value(input.token).trim();
  if (creds === null || rawToken.length === 0) {
    return Effect.succeed("unconfigured" as const);
  }

  const form = new URLSearchParams();
  form.set("token", rawToken);
  form.set("token_type_hint", input.tokenTypeHint);
  if (creds.clientSecret.length === 0) {
    form.set("client_id", creds.clientId);
  }

  return postRevokeForm({
    ...(creds.clientSecret.length > 0
      ? { authHeader: `Basic ${encodeBasicAuth(creds.clientId, creds.clientSecret)}` }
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
    const validated = yield* validateOutboundUrl(rawService).pipe(Effect.option);
    if (Option.isNone(validated)) {
      yield* Effect.logWarning(
        "bluesky session was deleted in Peal but not revoked upstream because serviceUrl is unsafe",
      ).pipe(Effect.annotateLogs({ outcome: "failed", provider: "bluesky" }));

      return "failed" as const;
    }

    return yield* postRevokeEmpty({
      authHeader: `Bearer ${rawRefresh}`,
      providerLabel: "bluesky",
      publicHttp: input.publicHttp,
      url: `${validated.value.origin}/xrpc/com.atproto.server.deleteSession`,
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
