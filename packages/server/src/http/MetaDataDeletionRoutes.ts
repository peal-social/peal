import {
  DisconnectAdAccount,
  DisconnectSocialAccount,
  MarkNeedsReconnect,
  PealApi,
} from "@peal/domain";
import { AdAccountId, SocialAccountId, WorkspaceId } from "@peal/shared/Ids";
import * as Array from "effect/Array";
import * as Clock from "effect/Clock";
import * as Mac from "effect/crypto/Mac";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import type * as Headers from "effect/http/Headers";
import * as HttpRouter from "effect/http/HttpRouter";
import type * as HttpServerRequest from "effect/http/HttpServerRequest";
import * as HttpServerResponse from "effect/http/HttpServerResponse";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import { makeAdvisoryLock } from "../auth/AdvisoryLock.ts";
import { AuthService } from "../auth/AuthService.ts";
import { TokenVault } from "../auth/TokenVault.ts";
import { ServerConfig } from "../config/ServerConfig.ts";
import type {
  AuditEventRecord,
  EncryptedOAuthTokenRecord,
  MetaDeletionStatus,
  OperationalStoreError,
} from "../db/OperationalStore.ts";
import { OperationalStore, sha256Hex } from "../db/OperationalStore.ts";
import { compositeKey } from "../shared/CompositeKey.ts";
import { formatTaggedError } from "../workers/WorkerMetrics.ts";
import { orUnavailableResponse, readBoundedRequestText } from "./HttpHelpers.ts";

export type MetaComplianceProvider = "facebook" | "threads";

const MAX_DATA_DELETION_BODY_BYTES = 64 * 1024;
const HMAC_SHA256_TAG_BYTES = 32;
const BASE64URL_RE = /^[A-Za-z0-9_-]+$/u;
const SAFE_CODE_RE = /^[A-Za-z0-9_-]{4,96}$/u;
const utf8Encoder = new TextEncoder();
const utf8Decoder = new TextDecoder();

const MetaCryptoLayer = Mac.layerWebCrypto.pipe(Layer.provideMerge(SecureRandom.layerWebCrypto));

const MetaSignedRequestPayloadSchema = Schema.Struct({
  algorithm: Schema.optional(Schema.String),
  expires: Schema.optional(Schema.Finite),
  issued_at: Schema.optional(Schema.Finite),
  user_id: Schema.optional(Schema.Union([Schema.String, Schema.Finite])),
});

const MetaSignedRequestPayloadJson = Schema.fromJsonString(MetaSignedRequestPayloadSchema);

const MetaSignedRequestBodySchema = Schema.fromJsonString(
  Schema.Struct({
    signed_request: Schema.NonEmptyString,
  }),
);

const MetaComplianceAuditMetadataJson = Schema.fromJsonString(
  Schema.Struct({
    accountKind: Schema.optional(Schema.Literals(["ad", "social"])),
    action: Schema.Literals(["data_deletion", "deauthorize"]),
    asidHash: Schema.optional(Schema.String),
    confirmationCode: Schema.optional(Schema.String),
    platform: Schema.String,
    provider: Schema.Literals(["facebook", "threads"]),
  }),
);

const computeKeyedAsidHash = (
  secret: string,
  provider: MetaComplianceProvider,
  userId: string,
): Effect.Effect<string> =>
  Effect.gen(function* () {
    const mac = yield* Mac.Mac;
    const key = yield* Mac.key(Mac.hmacSha256, utf8Encoder.encode(secret));
    const tag = yield* mac.sign(key, utf8Encoder.encode(`${provider}:asid:${userId}`));

    return bytesToHex(tag);
  }).pipe(Effect.provide(MetaCryptoLayer), Effect.orDie);

export class MetaSignedRequestError extends Schema.TaggedError<
  MetaSignedRequestError,
  { readonly brand: unique symbol }
>()("MetaSignedRequestError", {
  code: Schema.Literals([
    "crypto_error",
    "invalid_payload",
    "invalid_signature",
    "malformed_signed_request",
    "missing_secret",
    "unsupported_algorithm",
  ]),
  reason: Schema.String,
  status: Schema.Literals([400, 401]),
}) {}

export interface VerifiedMetaSignedRequest {
  readonly algorithm: "HMAC-SHA256";
  readonly issuedAt: number | null;
  readonly userId: string;
}

const bytesToHex = (bytes: Uint8Array): string =>
  globalThis.Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");

const encodeBase64UrlBytes = (bytes: Uint8Array): string => {
  let binary = "";
  for (const byte of bytes) {
    binary += String.fromCharCode(byte);
  }

  return globalThis.btoa(binary).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/u, "");
};

const decodeBase64UrlBytes = (encoded: string): Uint8Array | null => {
  if (encoded.length === 0 || !BASE64URL_RE.test(encoded) || encoded.length % 4 === 1) {
    return null;
  }

  const standard = encoded.replaceAll("-", "+").replaceAll("_", "/");
  const padLen = (4 - (standard.length % 4)) % 4;
  const padded = `${standard}${"=".repeat(padLen)}`;

  try {
    const binary = globalThis.atob(padded);
    const bytes = new Uint8Array(binary.length);
    for (let index = 0; index < binary.length; index += 1) {
      bytes[index] = binary.codePointAt(index) ?? 0;
    }

    return bytes;
  } catch {
    return null;
  }
};

/**
 * Resolves the public marketing/legal site origin corresponding to `PEAL_APP_URL` so Meta's
 * Data Deletion status URL always points to a live `/legal/data-deletion` page.
 */
export const resolveDataDeletionSiteOrigin = (appUrl: string): string => {
  try {
    const parsed = new URL(appUrl);
    if (parsed.hostname === "app.peal.social") {
      return "https://peal.social";
    }
    if (parsed.hostname === "staging-app.peal.social") {
      return "https://staging.peal.social";
    }

    return parsed.origin;
  } catch {
    return "https://peal.social";
  }
};

/**
 * Creates a Meta/Threads `signed_request` (`<base64url(hmac_sha256)>.<base64url(json)>`)
 * using `effect/crypto/Mac` (useful for tests and local verification).
 */
export const signMetaSignedRequest = (
  payload: {
    readonly algorithm?: string;
    readonly issued_at?: number;
    readonly user_id: string;
  },
  secret: string,
): Effect.Effect<string, MetaSignedRequestError> =>
  Effect.gen(function* () {
    if (secret.trim().length === 0) {
      return yield* new MetaSignedRequestError({
        code: "missing_secret",
        reason: "Cannot sign Meta signed_request with an empty secret",
        status: 401,
      });
    }

    const encodedJson = yield* Schema.encodeEffect(MetaSignedRequestPayloadJson)({
      algorithm: payload.algorithm ?? "HMAC-SHA256",
      ...(payload.issued_at !== undefined ? { issued_at: payload.issued_at } : {}),
      user_id: payload.user_id,
    }).pipe(
      Effect.mapError(
        () =>
          new MetaSignedRequestError({
            code: "invalid_payload",
            reason: "Failed to encode Meta signed_request JSON payload",
            status: 400,
          }),
      ),
    );

    const encodedPayload = encodeBase64UrlBytes(utf8Encoder.encode(encodedJson));
    const mac = yield* Mac.Mac;
    const key = yield* Mac.key(Mac.hmacSha256, utf8Encoder.encode(secret)).pipe(
      Effect.mapError(
        () =>
          new MetaSignedRequestError({
            code: "crypto_error",
            reason: "Failed to initialize HMAC-SHA256 key",
            status: 401,
          }),
      ),
    );
    const tag = yield* mac.sign(key, utf8Encoder.encode(encodedPayload)).pipe(
      Effect.mapError(
        () =>
          new MetaSignedRequestError({
            code: "crypto_error",
            reason: "Failed to sign Meta signed_request payload",
            status: 401,
          }),
      ),
    );

    return `${encodeBase64UrlBytes(tag)}.${encodedPayload}`;
  }).pipe(Effect.provide(MetaCryptoLayer));

/**
 * Verifies a Meta/Threads `signed_request` using `effect/crypto/Mac` HMAC-SHA256 and
 * constant-time byte comparison (`Mac.timingSafeEqual`). Fails closed on any mismatch.
 */
export const verifyMetaSignedRequest = (
  signedRequest: string,
  secret: string,
): Effect.Effect<VerifiedMetaSignedRequest, MetaSignedRequestError> =>
  Effect.gen(function* () {
    if (secret.trim().length === 0) {
      return yield* new MetaSignedRequestError({
        code: "missing_secret",
        reason: "Meta/Threads signing secret is not configured",
        status: 401,
      });
    }

    const trimmed = signedRequest.trim();
    const parts = trimmed.split(".");
    if (parts.length !== 2) {
      return yield* new MetaSignedRequestError({
        code: "malformed_signed_request",
        reason: "Malformed Meta signed_request (expected <sig>.<payload>)",
        status: 400,
      });
    }

    const [encodedSig, encodedPayload] = parts;
    if (
      encodedSig === undefined ||
      encodedPayload === undefined ||
      encodedSig.length === 0 ||
      encodedPayload.length === 0
    ) {
      return yield* new MetaSignedRequestError({
        code: "malformed_signed_request",
        reason: "Malformed Meta signed_request segments",
        status: 400,
      });
    }

    const receivedSig = decodeBase64UrlBytes(encodedSig);
    if (receivedSig === null || receivedSig.byteLength !== HMAC_SHA256_TAG_BYTES) {
      return yield* new MetaSignedRequestError({
        code: "invalid_signature",
        reason: "Invalid Meta signed_request signature encoding",
        status: 401,
      });
    }

    const mac = yield* Mac.Mac;
    const key = yield* Mac.key(Mac.hmacSha256, utf8Encoder.encode(secret)).pipe(
      Effect.mapError(
        () =>
          new MetaSignedRequestError({
            code: "crypto_error",
            reason: "Failed to initialize HMAC-SHA256 verification key",
            status: 401,
          }),
      ),
    );
    const expectedTag = yield* mac.sign(key, utf8Encoder.encode(encodedPayload)).pipe(
      Effect.mapError(
        () =>
          new MetaSignedRequestError({
            code: "crypto_error",
            reason: "Failed to verify Meta signed_request signature",
            status: 401,
          }),
      ),
    );

    if (!Mac.timingSafeEqual(expectedTag, receivedSig)) {
      return yield* new MetaSignedRequestError({
        code: "invalid_signature",
        reason: "Meta signed_request HMAC-SHA256 signature verification failed",
        status: 401,
      });
    }

    const payloadBytes = decodeBase64UrlBytes(encodedPayload);
    if (payloadBytes === null) {
      return yield* new MetaSignedRequestError({
        code: "invalid_payload",
        reason: "Meta signed_request payload is not valid base64url",
        status: 400,
      });
    }

    const payload = yield* Schema.decodeEffect(MetaSignedRequestPayloadJson)(
      utf8Decoder.decode(payloadBytes),
    ).pipe(
      Effect.mapError(
        () =>
          new MetaSignedRequestError({
            code: "invalid_payload",
            reason: "Meta signed_request payload is not valid JSON",
            status: 400,
          }),
      ),
    );

    if (payload.algorithm?.trim().toUpperCase() !== "HMAC-SHA256") {
      return yield* new MetaSignedRequestError({
        code: "unsupported_algorithm",
        reason: `Unsupported Meta signed_request algorithm "${payload.algorithm ?? "missing"}"`,
        status: 400,
      });
    }

    const rawUserId = payload.user_id !== undefined ? String(payload.user_id).trim() : "";
    if (rawUserId.length === 0) {
      return yield* new MetaSignedRequestError({
        code: "invalid_payload",
        reason: "Meta signed_request payload did not include a non-empty user_id",
        status: 400,
      });
    }

    return {
      algorithm: "HMAC-SHA256" as const,
      issuedAt: payload.issued_at ?? null,
      userId: rawUserId,
    };
  }).pipe(Effect.provide(MetaCryptoLayer));

const extractSignedRequestFromBody = (
  request: HttpServerRequest.HttpServerRequest,
): Effect.Effect<string, HttpServerResponse.HttpServerResponse> =>
  Effect.gen(function* () {
    const rawBody = yield* readBoundedRequestText(request, MAX_DATA_DELETION_BODY_BYTES);
    const trimmed = rawBody.trim();
    if (trimmed.length === 0) {
      return yield* Effect.fail(
        HttpServerResponse.jsonUnsafe({ error: "Missing signed_request payload" }, { status: 400 }),
      );
    }

    const contentType = (request.headers["content-type"] ?? "").toLowerCase();
    if (contentType.includes("application/json") || trimmed.startsWith("{")) {
      const decoded = yield* Schema.decodeEffect(MetaSignedRequestBodySchema)(trimmed).pipe(
        Effect.mapError(() =>
          HttpServerResponse.jsonUnsafe(
            { error: "Missing or invalid signed_request JSON field" },
            { status: 400 },
          ),
        ),
      );

      return decoded.signed_request;
    }

    const formValue = new URLSearchParams(rawBody).get("signed_request");
    if (formValue === null || formValue.trim().length === 0) {
      return yield* Effect.fail(
        HttpServerResponse.jsonUnsafe(
          { error: "Missing signed_request form parameter" },
          { status: 400 },
        ),
      );
    }

    return formValue;
  });

const tokenMatchesMetaUser = (
  provider: MetaComplianceProvider,
  token: EncryptedOAuthTokenRecord,
  userId: string,
): boolean => {
  const providerUserId = token.providerUserId?.trim() ?? "";

  if (provider === "threads") {
    if (token.accountKind !== "social" || token.platform !== "threads") {
      return false;
    }

    return providerUserId.length > 0
      ? providerUserId === userId
      : token.externalAccountId === userId;
  }

  if (
    token.accountKind === "social" &&
    (token.platform === "facebook" || token.platform === "instagram")
  ) {
    return providerUserId.length > 0 && providerUserId === userId;
  }

  if (token.accountKind === "ad" && token.platform === "meta") {
    return providerUserId.length > 0 && providerUserId === userId;
  }

  return false;
};

interface ComplianceAccount {
  readonly accountKind: "ad" | "social";
  readonly accountRefId: string;
  readonly platform: string;
  readonly workspaceId: string;
}

const resolveProviderSecret = (
  config: ServerConfig["Service"],
  provider: MetaComplianceProvider,
): Option.Option<Redacted.Redacted<string>> =>
  provider === "threads" ? config.threadsAppSecret : config.metaAppSecret;

const resolveComplianceAuditAction = (
  provider: MetaComplianceProvider,
  action: "data_deletion" | "deauthorize",
): string => {
  const namespace = provider === "threads" ? "threads" : "meta";
  const verb = action === "data_deletion" ? "data_deletion" : "deauthorized";

  return `compliance.${namespace}.${verb}`;
};

const randomHex: Effect.Effect<string> = SecureRandom.SecureRandom.pipe(
  Effect.flatMap((random) => random.randomBytes(32)),
  Effect.map(bytesToHex),
  Effect.provide(SecureRandom.layerWebCrypto),
  Effect.orDie,
);

/**
 * Names one callback, so the same one sent again gets the answer of the first. It is keyed, so nobody
 * can work out a confirmation code. A callback without a time can't be told from a later one about
 * the same person, so each of those has a name of its own.
 */
const callbackId = (
  secret: string,
  verified: VerifiedMetaSignedRequest,
  about: { readonly action: string; readonly provider: MetaComplianceProvider },
): Effect.Effect<string> =>
  verified.issuedAt === null
    ? randomHex
    : sha256Hex(
        compositeKey(
          secret,
          about.provider,
          about.action,
          verified.userId,
          String(verified.issuedAt),
        ),
      );

const confirmationCodeOf = (provider: MetaComplianceProvider, id: string): string =>
  `${provider === "threads" ? "delth" : "delfb"}${id.slice(0, 24)}`;

interface DeletionReadyResponse {
  readonly ok: true;
  readonly provider: MetaComplianceProvider;
  readonly status: "ready";
  readonly url: string;
}

interface DeletionStatusRecordResponse {
  readonly accounts_disconnected: number;
  readonly completed_at: string | null;
  readonly confirmation_code: string;
  readonly ok: true;
  readonly provider: MetaComplianceProvider;
  readonly received_at: string;
  readonly status: "pending_purge" | "completed";
  readonly url: string;
}

interface DeletionNotFoundResponse {
  readonly confirmation_code: string;
  readonly ok: false;
  readonly provider?: MetaComplianceProvider;
  readonly status: "not_found";
}

interface DeletionErrorResponse {
  readonly error: string;
  readonly ok: false;
}

type DeletionStatusResponseBody =
  | DeletionReadyResponse
  | DeletionStatusRecordResponse
  | DeletionNotFoundResponse
  | DeletionErrorResponse;

/**
 * Meta (Facebook, Instagram, Meta Ads) and Threads Data Deletion & Deauthorize Callbacks:
 * - `POST /api/data-deletion/facebook` — verifies `signed_request` with `META_APP_SECRET`,
 *   revokes matching Facebook/Instagram/Meta Ads credentials, returns `{ url, confirmation_code }`.
 * - `POST /api/data-deletion/facebook/deauthorize` — verifies `signed_request`, marks matching
 *   credentials `needsReconnect` (social) / disconnected (ads) and purges stored tokens, returns `{ ok: true }`.
 * - `POST /api/data-deletion/threads` and `/deauthorize` — same using `THREADS_APP_SECRET`.
 * - `GET /api/data-deletion/status?code=...` and `GET /api/data-deletion/{facebook,threads}?code=...`
 *   look up persisted non-PII confirmation status (`pending_purge` | `completed`), returning HTTP 404
 *   for unknown codes. `GET /api/data-deletion/{facebook,threads}` without `code` returns HTTP 200
 *   `status: "ready"` for Meta URL validators.
 */
export const MetaDataDeletionRoutes = HttpRouter.use(
  Effect.fn(function* (router) {
    const config = yield* ServerConfig;
    const store = yield* OperationalStore;
    const vault = yield* TokenVault;
    const auth = yield* AuthService;
    const peal = yield* PealApi.Client;
    const withLock = yield* makeAdvisoryLock;

    const withServices = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
      effect.pipe(
        Effect.provideService(ServerConfig, config),
        Effect.provideService(OperationalStore, store),
        Effect.provideService(TokenVault, vault),
        Effect.provideService(AuthService, auth),
        Effect.provideService(PealApi.Client, peal),
      );

    const siteOrigin = resolveDataDeletionSiteOrigin(config.appUrl);

    const collectMatchedTokens = (input: {
      readonly action: "data_deletion" | "deauthorize";
      readonly provider: MetaComplianceProvider;
      readonly userId: string;
    }): Effect.Effect<
      readonly EncryptedOAuthTokenRecord[],
      HttpServerResponse.HttpServerResponse
    > =>
      Effect.gen(function* () {
        const workspaceIds = yield* store.listDistinctTokenWorkspaces.pipe(
          Effect.tapError((error) =>
            Effect.logWarning(
              `Failed listing token workspaces for ${input.provider} ${input.action}: ${error.reason}`,
            ),
          ),
          Effect.mapError(() =>
            HttpServerResponse.jsonUnsafe(
              { error: "Unable to list token workspaces for compliance revocation" },
              { status: 503 },
            ),
          ),
        );

        const matched: EncryptedOAuthTokenRecord[] = [];
        for (const workspaceId of workspaceIds) {
          const tokens = yield* store.listWorkspaceTokens(workspaceId).pipe(
            Effect.tapError((error) =>
              Effect.logWarning(
                `Failed listing tokens for workspace ${workspaceId} during ${input.provider} ${input.action}: ${error.reason}`,
              ),
            ),
            Effect.mapError(() =>
              HttpServerResponse.jsonUnsafe(
                { error: "Unable to list workspace tokens for compliance revocation" },
                { status: 503 },
              ),
            ),
          );
          for (const token of tokens) {
            if (tokenMatchesMetaUser(input.provider, token, input.userId)) {
              matched.push(token);
            }
          }
        }

        return matched;
      });

    const matchDeauthorizedAuditEvent = (
      event: AuditEventRecord,
      provider: MetaComplianceProvider,
      asidHash: string,
    ): ComplianceAccount | null => {
      if (event.targetId.length === 0) {
        return null;
      }
      const maybeMetadata = Schema.decodeOption(MetaComplianceAuditMetadataJson)(
        event.metadataJson,
      );
      if (Option.isNone(maybeMetadata)) {
        return null;
      }
      const meta = maybeMetadata.value;
      if (
        meta.action !== "deauthorize" ||
        meta.provider !== provider ||
        meta.asidHash !== asidHash
      ) {
        return null;
      }

      return {
        accountKind: meta.accountKind ?? ("social" as const),
        accountRefId: event.targetId,
        platform: meta.platform,
        workspaceId: event.workspaceId,
      };
    };

    const collectPreviouslyDeauthorizedAccounts = (input: {
      readonly alreadyHandledKeys: ReadonlySet<string>;
      readonly asidHash: string;
      readonly provider: MetaComplianceProvider;
    }): Effect.Effect<readonly ComplianceAccount[], HttpServerResponse.HttpServerResponse> =>
      Effect.gen(function* () {
        const lookupFailed = (error: OperationalStoreError) =>
          Effect.logWarning(
            `Failed looking up earlier ${input.provider} deauthorizations: ${error.reason}`,
          ).pipe(
            Effect.andThen(
              Effect.fail(
                HttpServerResponse.jsonUnsafe(
                  { error: "Unable to look up deauthorized accounts for compliance revocation" },
                  { status: 503 },
                ),
              ),
            ),
          );
        const events = yield* store
          .listDeauthorizations(
            input.provider === "threads"
              ? "compliance.threads.deauthorized"
              : "compliance.meta.deauthorized",
            input.asidHash,
          )
          .pipe(Effect.catch(lookupFailed));
        const found: ComplianceAccount[] = [];
        const seen = new Set(input.alreadyHandledKeys);

        for (const event of events) {
          const matched = matchDeauthorizedAuditEvent(event, input.provider, input.asidHash);
          const dedupeKey = `${event.workspaceId}:${event.targetId}`;
          if (matched === null || seen.has(dedupeKey)) {
            continue;
          }
          seen.add(dedupeKey);

          // A login that isn't this person's means someone else connected the account since.
          const login = yield* store
            .getEncryptedToken(matched.accountRefId)
            .pipe(Effect.catch(lookupFailed));
          if (login === null) {
            found.push(matched);
          }
        }

        return found;
      });

    const collectComplianceAccounts = (input: {
      readonly action: "data_deletion" | "deauthorize";
      readonly asidHash: string;
      readonly provider: MetaComplianceProvider;
      readonly userId: string;
    }): Effect.Effect<readonly ComplianceAccount[], HttpServerResponse.HttpServerResponse> =>
      Effect.gen(function* () {
        const matched = yield* collectMatchedTokens(input);
        const handledKeys = new Set(
          matched.map((token) => `${token.workspaceId}:${token.accountRefId}`),
        );
        const priorDeauthorized =
          input.action === "data_deletion"
            ? yield* collectPreviouslyDeauthorizedAccounts({
                alreadyHandledKeys: handledKeys,
                asidHash: input.asidHash,
                provider: input.provider,
              })
            : [];

        return [...matched, ...priorDeauthorized];
      });

    const scrubPriorDeauthorizations = (input: {
      readonly action: "data_deletion" | "deauthorize";
      readonly asidHash: string;
      readonly provider: MetaComplianceProvider;
    }) =>
      input.action === "data_deletion"
        ? store
            .scrubDeauthorizationAsidHash(
              input.provider === "threads"
                ? "compliance.threads.deauthorized"
                : "compliance.meta.deauthorized",
              input.asidHash,
            )
            .pipe(
              Effect.tapError((error) =>
                Effect.logWarning(
                  `Failed scrubbing ${input.provider} deauthorization asidHash: ${error.reason}`,
                ),
              ),
              Effect.mapError(() =>
                HttpServerResponse.jsonUnsafe(
                  { error: "Failed to scrub prior deauthorization records; please retry" },
                  { status: 503 },
                ),
              ),
              Effect.asVoid,
            )
        : Effect.void;

    const recordComplianceAudit = (input: {
      readonly action: "data_deletion" | "deauthorize";
      readonly asidHash: string;
      readonly confirmationCode?: string;
      readonly createdAtIso: string;
      readonly entry: ComplianceAccount;
      readonly provider: MetaComplianceProvider;
      readonly requestId: string;
    }) =>
      Effect.gen(function* () {
        const auditAction = resolveComplianceAuditAction(input.provider, input.action);
        const metadataJson = yield* Schema.encodeEffect(MetaComplianceAuditMetadataJson)({
          accountKind: input.entry.accountKind,
          action: input.action,
          ...(input.action === "deauthorize" ? { asidHash: input.asidHash } : {}),
          ...(input.confirmationCode !== undefined
            ? { confirmationCode: input.confirmationCode }
            : {}),
          platform: input.entry.platform,
          provider: input.provider,
        }).pipe(Effect.orElseSucceed(() => "{}"));

        // The callback names the entry, so sending it again adds none.
        const entryId = yield* sha256Hex(
          compositeKey(input.requestId, input.entry.workspaceId, input.entry.accountRefId),
        );

        yield* store.recordAuditEvent({
          action: auditAction,
          actorId: `system:${input.provider}-compliance`,
          actorKind: "system",
          actorLabel:
            input.provider === "threads"
              ? "Threads Compliance Callback"
              : "Meta Compliance Callback",
          category: "connections",
          createdAtIso: input.createdAtIso,
          id: `aud_meta_${entryId.slice(0, 32)}`,
          ipAddress: `${input.provider}-callback`,
          metadataJson,
          targetId: input.entry.accountRefId,
          workspaceId: input.entry.workspaceId,
        });
      });

    /** Takes the account out of use. One the workspace doesn't have is out of use already. */
    const detachComplianceAccount = (input: {
      readonly action: "data_deletion" | "deauthorize";
      readonly entry: ComplianceAccount;
      readonly provider: MetaComplianceProvider;
      readonly sysHeaders: Headers.Headers;
    }) => {
      const workspaceId = WorkspaceId.make(input.entry.workspaceId);
      const options = { headers: input.sysHeaders };

      if (input.entry.accountKind === "ad") {
        const adAccountId = AdAccountId.make(input.entry.accountRefId);

        return peal
          .DisconnectAdAccount(new DisconnectAdAccount({ adAccountId, workspaceId }), options)
          .pipe(Effect.catchTag("AdAccountNotFound", () => Effect.void));
      }

      const socialAccountId = SocialAccountId.make(input.entry.accountRefId);
      const reconnectReason =
        input.provider === "threads"
          ? "Peal's access was removed in this account's Threads settings."
          : "Peal's access was removed in this account's Facebook or Instagram settings.";

      return input.action === "data_deletion"
        ? peal
            .DisconnectSocialAccount(
              new DisconnectSocialAccount({ socialAccountId, workspaceId }),
              options,
            )
            .pipe(Effect.catchTag("ConnectionNotFound", () => Effect.void))
        : peal
            .MarkNeedsReconnect(
              new MarkNeedsReconnect({ reason: reconnectReason, socialAccountId, workspaceId }),
              options,
            )
            .pipe(
              Effect.catchTag(["ConnectionDisconnected", "ConnectionNotFound"], () => Effect.void),
            );
    };

    const revokeComplianceAccounts = (input: {
      readonly accounts: readonly ComplianceAccount[];
      readonly action: "data_deletion" | "deauthorize";
      readonly asidHash: string;
      readonly confirmationCode?: string;
      readonly provider: MetaComplianceProvider;
      readonly requestId: string;
    }): Effect.Effect<
      number,
      HttpServerResponse.HttpServerResponse,
      OperationalStore | TokenVault | AuthService | typeof PealApi.Client.Identifier
    > =>
      Effect.gen(function* () {
        if (Array.isReadonlyArrayEmpty(input.accounts)) {
          yield* scrubPriorDeauthorizations(input);

          return 0;
        }

        const sysHeaders = yield* auth.internalSystemHeaders(
          input.action === "data_deletion"
            ? `${input.provider}-data-deletion`
            : `${input.provider}-deauthorize`,
        );
        const nowMs = yield* Clock.currentTimeMillis;
        const createdAtIso = DateTime.formatIso(DateTime.makeUnsafe(nowMs));

        // The login goes last: until then, a repeated callback finds the account by it. After a
        // deauthorization only the audit event leads there, so that is written first.
        const revokeAccount = (entry: ComplianceAccount) =>
          Effect.gen(function* () {
            if (input.action === "deauthorize") {
              yield* recordComplianceAudit({
                action: "deauthorize",
                asidHash: input.asidHash,
                createdAtIso,
                entry,
                provider: input.provider,
                requestId: input.requestId,
              });
            }
            yield* detachComplianceAccount({
              action: input.action,
              entry,
              provider: input.provider,
              sysHeaders,
            });
            yield* vault.deleteCredential(entry.workspaceId, entry.accountRefId);
            if (input.action === "data_deletion") {
              yield* recordComplianceAudit({
                action: "data_deletion",
                asidHash: input.asidHash,
                ...(input.confirmationCode !== undefined
                  ? { confirmationCode: input.confirmationCode }
                  : {}),
                createdAtIso,
                entry,
                provider: input.provider,
                requestId: input.requestId,
              }).pipe(Effect.ignore);
            }
          });

        let unfinished = 0;
        for (const entry of input.accounts) {
          yield* revokeAccount(entry).pipe(
            Effect.catch((error) => {
              unfinished += 1;

              return Effect.logWarning(
                `Failed ${input.provider} ${input.action} for account ${entry.accountRefId} in workspace ${entry.workspaceId}: ${formatTaggedError(error).reason}`,
              );
            }),
          );
        }

        if (unfinished > 0) {
          return yield* Effect.fail(
            HttpServerResponse.jsonUnsafe(
              { error: "Failed to delete one or more matched credentials; please retry" },
              { status: 503 },
            ),
          );
        }

        yield* scrubPriorDeauthorizations(input);

        return input.accounts.length;
      });

    const deletionConfirmation = (confirmationCode: string) =>
      HttpServerResponse.jsonUnsafe({
        confirmation_code: confirmationCode,
        url: `${siteOrigin}/legal/data-deletion?code=${encodeURIComponent(confirmationCode)}`,
      });

    const handleSignedPost = (
      provider: MetaComplianceProvider,
      action: "data_deletion" | "deauthorize",
      request: HttpServerRequest.HttpServerRequest,
    ) =>
      Effect.gen(function* () {
        const secretOpt = resolveProviderSecret(config, provider);
        if (Option.isNone(secretOpt)) {
          return HttpServerResponse.jsonUnsafe(
            {
              error:
                provider === "threads"
                  ? "THREADS_APP_SECRET is not configured on this server"
                  : "META_APP_SECRET is not configured on this server",
            },
            { status: 401 },
          );
        }

        const rawSecret = Redacted.value(secretOpt.value);
        const rawSignedRequest = yield* extractSignedRequestFromBody(request);
        const verified = yield* verifyMetaSignedRequest(rawSignedRequest, rawSecret).pipe(
          Effect.mapError((error) =>
            HttpServerResponse.jsonUnsafe({ error: error.reason }, { status: error.status }),
          ),
        );
        const asidHash = yield* computeKeyedAsidHash(rawSecret, provider, verified.userId);
        const requestId = yield* callbackId(rawSecret, verified, { action, provider });

        // One callback about a person at a time, so each finds what the one before it left.
        return yield* withLock(
          `meta-compliance:${provider}:${asidHash}`,
          Effect.gen(function* () {
            if (action === "deauthorize") {
              const accounts = yield* collectComplianceAccounts({
                action: "deauthorize",
                asidHash,
                provider,
                userId: verified.userId,
              });
              const affectedCount = yield* revokeComplianceAccounts({
                accounts,
                action: "deauthorize",
                asidHash,
                provider,
                requestId,
              });
              yield* Effect.logInfo(
                `Processed ${provider} deauthorize callback (revoked=${String(affectedCount)})`,
              );

              return HttpServerResponse.jsonUnsafe({ ok: true });
            }

            const accounts = yield* collectComplianceAccounts({
              action: "data_deletion",
              asidHash,
              provider,
              userId: verified.userId,
            });
            const repeatedCode = confirmationCodeOf(provider, requestId);
            const recorded = yield* store
              .getMetaDeletionRequest(repeatedCode)
              .pipe(orUnavailableResponse("Unable to look up this data deletion; please retry"));
            const isFinished = recorded !== null && recorded.status !== "revoking";
            if (isFinished && Array.isReadonlyArrayEmpty(accounts)) {
              return deletionConfirmation(repeatedCode);
            }

            // An account that came back since needs a deletion of its own, still to be completed.
            const confirmationCode = isFinished
              ? yield* Effect.map(randomHex, (id) => confirmationCodeOf(provider, id))
              : repeatedCode;
            const recordedAtMs = yield* Clock.currentTimeMillis;
            const createdAtIso = DateTime.formatIso(DateTime.makeUnsafe(recordedAtMs));
            const initialStatus: MetaDeletionStatus =
              accounts.length === 0 ? "pending_purge" : "revoking";

            // 1. Persist the confirmation row BEFORE revoking credentials:
            //    - If the DB write fails, we return 503 with zero accounts disconnected and zero
            //      tokens deleted, so Meta's retry still discovers every account.
            //    - Writing `status: "revoking"` when accounts must be revoked ensures no concurrent
            //      retention sweep can mark the row `"completed"` while revocation is still in flight.
            //    - Recording zero-account requests as `"pending_purge"` (rather than `"completed"`
            //      immediately) ensures a retry after a crash/activation outage or a duplicate request
            //      before the hourly sweep never reports `"completed"` before remaining data is purged.
            yield* store
              .recordMetaDeletionRequest({
                accountsDisconnected: accounts.length,
                completedAtIso: null,
                confirmationCode,
                createdAtIso,
                provider,
                status: initialStatus,
              })
              .pipe(
                Effect.catch((error) =>
                  Effect.logWarning(
                    `Failed recording ${provider} data deletion status for ${confirmationCode}: ${error.reason}`,
                  ).pipe(
                    Effect.andThen(
                      Effect.fail(
                        HttpServerResponse.jsonUnsafe(
                          { error: "Unable to record data deletion confirmation; please retry" },
                          { status: 503 },
                        ),
                      ),
                    ),
                  ),
                ),
              );

            if (accounts.length > 0) {
              // 2. Disconnect all matched accounts and delete stored credentials. On failure, clean up
              //    the unconfirmed `revoking` row (which is never eligible for sweep completion) and
              //    return 503 so Meta retries.
              yield* revokeComplianceAccounts({
                accounts,
                action: "data_deletion",
                asidHash,
                confirmationCode,
                provider,
                requestId,
              }).pipe(
                Effect.tapError(() =>
                  store.deleteMetaDeletionRequest(confirmationCode).pipe(Effect.ignore),
                ),
              );

              // 3. Promote to `pending_purge` with a post-revocation timestamp so only a retention
              //    sweep that starts strictly AFTER revocation completed can mark it `completed`.
              const readyAtMs = yield* Clock.currentTimeMillis;
              const readyAtIso = DateTime.formatIso(DateTime.makeUnsafe(readyAtMs));
              yield* store.activateMetaDeletionRequest(confirmationCode, readyAtIso).pipe(
                Effect.catch((error) =>
                  Effect.logWarning(
                    `Failed activating ${provider} data deletion status for ${confirmationCode}: ${error.reason}`,
                  ).pipe(
                    Effect.andThen(
                      Effect.fail(
                        HttpServerResponse.jsonUnsafe(
                          {
                            error: "Unable to finalize data deletion confirmation; please retry",
                          },
                          { status: 503 },
                        ),
                      ),
                    ),
                  ),
                ),
              );
            } else {
              yield* scrubPriorDeauthorizations({
                action: "data_deletion",
                asidHash,
                provider,
              }).pipe(
                Effect.tapError(() =>
                  store.deleteMetaDeletionRequest(confirmationCode).pipe(Effect.ignore),
                ),
              );
            }

            yield* Effect.logInfo(
              `Processed ${provider} data deletion callback (code=${confirmationCode}, revoked=${String(accounts.length)}, status=pending_purge)`,
            );

            return deletionConfirmation(confirmationCode);
          }),
        ).pipe(
          Effect.catchTag("AdvisoryLockError", (error) =>
            Effect.fail(error).pipe(
              orUnavailableResponse("Unable to start on this callback; please retry"),
            ),
          ),
        );
      }).pipe(
        Effect.catch((response) => Effect.succeed(response)),
        withServices,
      );

    const noStoreJson = (body: DeletionStatusResponseBody, status = 200) =>
      HttpServerResponse.jsonUnsafe(body, { status }).pipe(
        HttpServerResponse.setHeader("cache-control", "no-store"),
      );

    const notFoundStatusResponse = (
      confirmationCode: string,
      provider: MetaComplianceProvider | null,
    ) =>
      noStoreJson(
        {
          confirmation_code: confirmationCode,
          ok: false,
          ...(provider !== null ? { provider } : {}),
          status: "not_found",
        },
        404,
      );

    const lookupStatusResponse = (rawCode: string, provider: MetaComplianceProvider | null) =>
      store.getMetaDeletionRequest(rawCode).pipe(
        Effect.map((record) => {
          if (
            record === null ||
            record.status === "revoking" ||
            (provider !== null && record.provider !== provider)
          ) {
            return notFoundStatusResponse(rawCode, provider);
          }

          return noStoreJson({
            accounts_disconnected: record.accountsDisconnected,
            completed_at: record.completedAtIso,
            confirmation_code: record.confirmationCode,
            ok: true,
            provider: record.provider,
            received_at: record.createdAtIso,
            status: record.status,
            url: `${siteOrigin}/legal/data-deletion?code=${encodeURIComponent(record.confirmationCode)}`,
          });
        }),
        Effect.catch((error) =>
          Effect.logWarning(
            `Failed looking up data deletion status for ${rawCode}: ${error.reason}`,
          ).pipe(
            Effect.as(
              noStoreJson({ error: "Unable to look up data deletion status", ok: false }, 503),
            ),
          ),
        ),
      );

    const handleStatusGet = (
      provider: MetaComplianceProvider | null,
      request: HttpServerRequest.HttpServerRequest,
    ) => {
      const parsedUrl = new URL(request.url, config.apiUrl);

      if (!parsedUrl.searchParams.has("code")) {
        return Effect.succeed(
          provider === null
            ? noStoreJson({ error: "Missing confirmation code", ok: false }, 400)
            : noStoreJson({
                ok: true,
                provider,
                status: "ready",
                url: `${siteOrigin}/legal/data-deletion`,
              }),
        );
      }

      const rawCode = parsedUrl.searchParams.get("code")?.trim() ?? "";

      if (!SAFE_CODE_RE.test(rawCode)) {
        return Effect.succeed(notFoundStatusResponse(rawCode.slice(0, 96), provider));
      }

      return lookupStatusResponse(rawCode, provider);
    };

    // Provider-agnostic public status lookup used by the `/legal/data-deletion?code=...` page
    yield* router.add("GET", "/api/data-deletion/status", (request) =>
      handleStatusGet(null, request),
    );

    // Facebook / Instagram / Meta Ads Data Deletion & Deauthorize callbacks
    yield* router.add("POST", "/api/data-deletion/facebook", (request) =>
      handleSignedPost("facebook", "data_deletion", request),
    );
    yield* router.add("POST", "/api/data-deletion/facebook/deauthorize", (request) =>
      handleSignedPost("facebook", "deauthorize", request),
    );
    yield* router.add("GET", "/api/data-deletion/facebook", (request) =>
      handleStatusGet("facebook", request),
    );
    yield* router.add("GET", "/api/data-deletion/facebook/deauthorize", () =>
      Effect.succeed(
        HttpServerResponse.jsonUnsafe({
          ok: true,
          provider: "facebook",
          status: "ready",
        }),
      ),
    );

    // Threads Data Deletion & Deauthorize callbacks
    yield* router.add("POST", "/api/data-deletion/threads", (request) =>
      handleSignedPost("threads", "data_deletion", request),
    );
    yield* router.add("POST", "/api/data-deletion/threads/deauthorize", (request) =>
      handleSignedPost("threads", "deauthorize", request),
    );
    yield* router.add("GET", "/api/data-deletion/threads", (request) =>
      handleStatusGet("threads", request),
    );
    yield* router.add("GET", "/api/data-deletion/threads/deauthorize", () =>
      Effect.succeed(
        HttpServerResponse.jsonUnsafe({
          ok: true,
          provider: "threads",
          status: "ready",
        }),
      ),
    );
  }),
);
