import * as Effect from "effect/Effect";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import type { TokenVaultShape } from "../../auth/TokenVault.ts";
import type { ServerConfig } from "../../config/ServerConfig.ts";
import type { OperationalStoreShape } from "../../db/OperationalStore.ts";
import type { PublicHttpShape } from "../../outbound/PublicHttp.ts";
import {
  AD_OAUTH_DESCRIPTORS,
  TIKTOK_ADS_REVOKE_URL,
  decodeJsonResponse,
  resolveAdAppCredentials,
} from "./descriptors.ts";

const TIKTOK_REVOKE_BUDGET = "5 seconds";

/** TikTok answers these when the token is already expired, empty, or invalid. */
const TIKTOK_DEAD_TOKEN_CODES = new Set([40_102, 40_104, 40_105]);

const TikTokTokenRequestJson = Schema.fromJsonString(
  Schema.Struct({ app_id: Schema.String, auth_code: Schema.String, secret: Schema.String }),
);

const TikTokRevokeRequestJson = Schema.fromJsonString(
  Schema.Struct({ access_token: Schema.String, app_id: Schema.String, secret: Schema.String }),
);

const TikTokTokenResponseSchema = Schema.Struct({
  code: Schema.Finite,
  data: Schema.optional(
    Schema.Struct({
      access_token: Schema.optional(Schema.String),
      advertiser_ids: Schema.optional(Schema.Array(Schema.String)),
    }),
  ),
});

const TikTokRevokeResponseSchema = Schema.Struct({ code: Schema.Finite });

class TikTokAdsTokenError extends Schema.TaggedError<
  TikTokAdsTokenError,
  { readonly brand: unique symbol }
>()("TikTokAdsTokenError", {
  reason: Schema.String,
}) {}

interface TikTokAdsGrant {
  readonly accessToken: string;
  readonly advertiserIds: readonly string[];
}

const postTikTokJson = <S extends Schema.Decoder<unknown, never>>(input: {
  readonly accessToken?: string;
  readonly body: string;
  readonly publicHttp: PublicHttpShape;
  readonly responseSchema: S;
  readonly url: string;
}): Effect.Effect<S["Type"], TikTokAdsTokenError> =>
  Effect.gen(function* () {
    const request = HttpClientRequest.post(input.url).pipe(
      HttpClientRequest.setHeader("accept", "application/json"),
      HttpClientRequest.bodyText(input.body, "application/json"),
    );
    const response = yield* input.publicHttp
      .execute(
        input.accessToken === undefined
          ? request
          : HttpClientRequest.setHeader(request, "access-token", input.accessToken),
      )
      .pipe(Effect.mapError(() => new TikTokAdsTokenError({ reason: "network_error" })));
    if (response.status < 200 || response.status >= 300) {
      return yield* new TikTokAdsTokenError({ reason: `HTTP ${String(response.status)}` });
    }

    const text = yield* response.text.pipe(Effect.orElseSucceed(() => ""));
    const decoded = yield* decodeJsonResponse(text, input.responseSchema);
    if (decoded === null) {
      return yield* new TikTokAdsTokenError({ reason: "invalid response body" });
    }

    return decoded;
  });

/**
 * Swaps TikTok's `auth_code` (one hour, single use) for a long-term token that does not expire.
 * Never retried: a second attempt with the same code always fails.
 */
export const exchangeTikTokAdsCode = (input: {
  readonly authCode: string;
  readonly clientId: string;
  readonly clientSecret: string;
  readonly publicHttp: PublicHttpShape;
}): Effect.Effect<TikTokAdsGrant, TikTokAdsTokenError> =>
  Effect.gen(function* () {
    const body = yield* Schema.encodeEffect(TikTokTokenRequestJson)({
      app_id: input.clientId,
      auth_code: input.authCode,
      secret: input.clientSecret,
    }).pipe(Effect.mapError(() => new TikTokAdsTokenError({ reason: "invalid request body" })));
    const response = yield* postTikTokJson({
      body,
      publicHttp: input.publicHttp,
      responseSchema: TikTokTokenResponseSchema,
      url: AD_OAUTH_DESCRIPTORS.tiktok.tokenUrl,
    });
    const accessToken = response.data?.access_token?.trim() ?? "";
    if (response.code !== 0 || accessToken.length === 0) {
      return yield* new TikTokAdsTokenError({
        reason: `TikTok return code ${String(response.code)}`,
      });
    }

    return { accessToken, advertiserIds: response.data?.advertiser_ids ?? [] };
  });

/** True when any stored TikTok ad account, in any workspace, still uses this exact token. */
const isTokenStillStored = (input: {
  readonly accessToken: Redacted.Redacted<string>;
  readonly excludeWorkspaceId?: string;
  readonly store: OperationalStoreShape;
  readonly vault: TokenVaultShape;
}) =>
  Effect.gen(function* () {
    const target = Redacted.value(input.accessToken);
    const workspaceIds = yield* input.store.listDistinctTokenWorkspaces;
    for (const workspaceId of workspaceIds) {
      if (workspaceId === input.excludeWorkspaceId) {
        continue;
      }
      const rows = yield* input.store.listWorkspaceTokens(workspaceId, "ad");
      for (const row of rows) {
        if (row.platform !== "tiktok") {
          continue;
        }
        const stored = yield* input.vault.getAdCredential(row.accountRefId, { workspaceId });
        if (Redacted.value(stored.credentials.accessToken) === target) {
          return true;
        }
      }
    }

    return false;
  });

type TikTokRevokeOutcome =
  | "already_invalid"
  | "failed"
  | "revoked"
  | "still_in_use"
  | "unconfigured"
  | "unconfirmed";

/**
 * Best-effort revocation, called after the account's own row is deleted. A disconnect must never
 * fail or wait on TikTok, and a token that another account may still use is never revoked.
 */
export const revokeTikTokAdsTokenIfUnused = (input: {
  readonly accessToken: Redacted.Redacted<string>;
  readonly config: ServerConfig["Service"];
  readonly excludeWorkspaceId?: string;
  readonly publicHttp: PublicHttpShape;
  readonly store: OperationalStoreShape;
  readonly vault: TokenVaultShape;
}): Effect.Effect<TikTokRevokeOutcome> =>
  Effect.gen(function* () {
    const credentials = resolveAdAppCredentials(input.config, "tiktok");
    if (credentials === null) {
      return "unconfigured" as const;
    }

    const maybeStillStored = yield* isTokenStillStored(input).pipe(Effect.option);
    if (Option.isNone(maybeStillStored)) {
      return "unconfirmed" as const;
    }
    if (maybeStillStored.value) {
      return "still_in_use" as const;
    }

    const accessToken = Redacted.value(input.accessToken);
    const body = yield* Schema.encodeEffect(TikTokRevokeRequestJson)({
      access_token: accessToken,
      app_id: credentials.clientId,
      secret: credentials.clientSecret,
    });
    const { code } = yield* postTikTokJson({
      accessToken,
      body,
      publicHttp: input.publicHttp,
      responseSchema: TikTokRevokeResponseSchema,
      url: TIKTOK_ADS_REVOKE_URL,
    });
    if (code === 0) {
      return "revoked" as const;
    }

    return TIKTOK_DEAD_TOKEN_CODES.has(code) ? ("already_invalid" as const) : ("failed" as const);
  }).pipe(
    Effect.timeoutOption(TIKTOK_REVOKE_BUDGET),
    Effect.map(Option.getOrElse((): TikTokRevokeOutcome => "failed")),
    Effect.orElseSucceed((): TikTokRevokeOutcome => "failed"),
    Effect.tap((outcome) =>
      outcome === "failed" || outcome === "unconfirmed"
        ? Effect.logWarning("TikTok Ads token was deleted in Peal but not revoked at TikTok").pipe(
            Effect.annotateLogs({ network: "tiktok", outcome }),
          )
        : Effect.void,
    ),
  );
