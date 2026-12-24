import * as Effect from "effect/Effect";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import type { ServerConfig } from "../../config/ServerConfig.ts";
import type { PublicHttpShape } from "../../outbound/PublicHttp.ts";
import {
  GOOGLE_OAUTH_REVOKE_URL,
  TIKTOK_ORGANIC_REVOKE_URL,
  X_OAUTH_REVOKE_URL,
  encodeBasicAuth,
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
