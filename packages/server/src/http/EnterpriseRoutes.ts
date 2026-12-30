import { PealApi } from "@peal/domain";
import { ApiKeyId, MediaAssetId, WorkspaceId } from "@peal/shared/Ids";
import { ApiScope } from "@peal/shared/Roles";
import * as Clock from "effect/Clock";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Equal from "effect/Equal";
import * as Cookies from "effect/http/Cookies";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as HttpRouter from "effect/http/HttpRouter";
import type * as HttpServerRequest from "effect/http/HttpServerRequest";
import * as HttpServerResponse from "effect/http/HttpServerResponse";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import { SqlClient } from "effect/sql/SqlClient";
import { registerLocalMediaResolver } from "../adapters/social/MediaFetch.ts";
import { AdvisoryLockError, makeAdvisoryLock } from "../auth/AdvisoryLock.ts";
import { AuthService } from "../auth/AuthService.ts";
import { CLIENT_ADDRESS_HEADER } from "../auth/ClientAddressHeader.ts";
import { directoryConnectionId } from "../auth/DirectoryErasure.ts";
import {
  adoptDirectoryMembers,
  makeDirectoryMembers,
  removeMembersWithoutAccount,
} from "../auth/DirectoryMembers.ts";
import { PEAL_OAUTH_SCOPES, PealBetterAuth } from "../auth/EnterpriseAuth.ts";
import type { OAuthGrant, OAuthGrantOwner } from "../auth/OAuthGrants.ts";
import { processStripeWebhook } from "../billing/StripeWebhook.ts";
import { ServerConfig } from "../config/ServerConfig.ts";
import type {
  EnterpriseOAuthAppRecord,
  EnterpriseSamlRecord,
  EnterpriseScimRecord,
} from "../db/OperationalStore.ts";
import { OperationalStore, sha256Hex } from "../db/OperationalStore.ts";
import { makeMemoryPlatformStore, PlatformStore } from "../db/PlatformStore.ts";
import { Mailer } from "../mail/Mailer.ts";
import { getLocalMedia, putLocalMedia } from "../media/LocalMedia.ts";
import { withIngestSlot } from "../media/MediaIngest.ts";
import {
  ALLOWED_MEDIA_MIME_TYPES,
  hasS3Credentials,
  losesLocalMedia,
  MEDIA_STORAGE_REQUIRED,
  MediaStorage,
  isSafeMediaObjectKey,
  sanitizeFilename,
  validateMediaUpload,
} from "../media/MediaStorage.ts";
import { PublicHttp, validateOutboundUrl } from "../outbound/PublicHttp.ts";
import {
  stripTrailingDots,
  stripTrailingSlashes,
  timingSafeEqualHex,
} from "../shared/ServerHelpers.ts";
import { PostHogService } from "../telemetry/PostHogService.ts";
import { makeAnswerOnce } from "./AnswerOnce.ts";
import { clientAddressOf } from "./ClientAddress.ts";
import {
  isSafeIdentifier,
  orUnavailableResponse,
  randomTokenHex,
  readBoundedJsonBody,
  readBoundedRequestBytes,
  readBoundedRequestText,
  recordOwnerAudit,
  requireHumanOwnerActor,
  requireSignedInHumanActor,
  requireWorkspaceMemberActor,
} from "./HttpHelpers.ts";

const isAdvisoryLockError = Schema.is(AdvisoryLockError);

const MAX_AUTH_BODY_BYTES = 512 * 1024;
const MAX_STRIPE_WEBHOOK_BYTES = 256 * 1024;
const MAX_LOCAL_MEDIA_BYTES = 50 * 1024 * 1024;
/** How long one file may take to arrive, so nobody keeps a place that others wait for. */
const LOCAL_UPLOAD_TIMEOUT = "2 minutes";
const MAX_MEDIA_LOOKUP_IDS = 100;
const MAX_POSTHOG_RELAY_BYTES = 1024 * 1024;
const ALLOWED_OAUTH_SCOPE_SET = new Set<string>(PEAL_OAUTH_SCOPES);
const VALID_DOMAIN_RE =
  /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/u;

const BLOCKED_BETTER_AUTH_SSO_PATHS = new Set([
  "/api/auth/sso/register",
  "/api/auth/sso/update-provider",
  "/api/auth/sso/delete-provider",
  "/api/auth/sso/request-domain-verification",
  "/api/auth/sso/verify-domain",
  "/api/auth/sso/providers",
  "/api/auth/sso/get-provider",
]);

const normalizeAuthPath = (rawUrl: string, baseUrl: string): string => {
  let pathname = new URL(rawUrl, baseUrl).pathname;
  try {
    pathname = decodeURIComponent(pathname);
  } catch {
    // Keep raw pathname if percent-encoding is malformed
  }
  return stripTrailingSlashes(pathname.replace(/\/+/gu, "/")).toLowerCase();
};

// Allow social adapters to resolve signed `/api/media/local/:workspaceId/:assetId` uploads
// in-process without hitting outbound SSRF loopback blocks.
registerLocalMediaResolver(
  (workspaceId, assetId) => getLocalMedia(workspaceId, assetId)?.bytes ?? null,
);

const POSTHOG_BUNDLE_PATH_RE = /^\/static\/[A-Za-z0-9._/-]+$/u;

/**
 * The content type to give a relayed PostHog response. The relay answers on Peal's own origin, and
 * other PostHog customers shape some pages and scripts on the same host, so only JSON and PostHog's
 * own script bundles keep their type. A browser downloads anything else instead of running it.
 */
const relayedContentType = (pathname: string, upstream: string | undefined): string => {
  const mediaType = upstream?.split(";")[0]?.trim().toLowerCase();
  const isScript = mediaType === "text/javascript" || mediaType === "application/javascript";

  return upstream !== undefined &&
    (mediaType === "application/json" || (isScript && POSTHOG_BUNDLE_PATH_RE.test(pathname)))
    ? upstream
    : "application/octet-stream";
};

const isValidOAuthRedirectUri = (rawUri: string): boolean => {
  let parsed: URL;

  try {
    parsed = new URL(rawUri);
  } catch {
    return false;
  }

  if (parsed.username.length > 0 || parsed.password.length > 0 || parsed.hash.length > 0) {
    return false;
  }

  const normalizedHost = stripTrailingDots(parsed.hostname.toLowerCase());

  if (parsed.protocol === "https:") {
    return normalizedHost.length > 0;
  }

  if (parsed.protocol === "http:") {
    return (
      normalizedHost === "localhost" || normalizedHost === "127.0.0.1" || normalizedHost === "[::1]"
    );
  }

  return false;
};

const utf8Encoder = new TextEncoder();
const localMediaHmacKeyCache = new Map<string, Promise<CryptoKey>>();

const getLocalMediaHmacKey = (secret: string): Promise<CryptoKey> => {
  const existing = localMediaHmacKeyCache.get(secret);
  if (existing !== undefined) {
    return existing;
  }

  const created = globalThis.crypto.subtle.importKey(
    "raw",
    utf8Encoder.encode(secret),
    { hash: "SHA-256", name: "HMAC" },
    false,
    ["sign"],
  );
  if (localMediaHmacKeyCache.size >= 16) {
    localMediaHmacKeyCache.clear();
  }
  localMediaHmacKeyCache.set(secret, created);
  return created;
};

const signLocalMediaToken = (
  secret: string,
  {
    action,
    workspaceId,
    assetId,
    expMs,
    binding,
  }: {
    readonly action: "put" | "get";
    readonly workspaceId: string;
    readonly assetId: string;
    readonly expMs: number;
    readonly binding?: { readonly byteSize: number; readonly contentType: string };
  },
): Effect.Effect<string> =>
  Effect.promise(async () => {
    const key = await getLocalMediaHmacKey(secret);
    const payload =
      binding !== undefined
        ? `${action}|${workspaceId}|${assetId}|${binding.contentType}|${String(binding.byteSize)}|${String(expMs)}`
        : `${action}|${workspaceId}|${assetId}|${String(expMs)}`;
    const sig = await globalThis.crypto.subtle.sign("HMAC", key, utf8Encoder.encode(payload));

    return Buffer.from(sig).toString("hex");
  });

const verifyLocalMediaSignature = (
  secret: string,
  {
    action,
    workspaceId,
    assetId,
    requestUrl,
    nowMs,
  }: {
    readonly action: "put" | "get";
    readonly workspaceId: string;
    readonly assetId: string;
    readonly requestUrl: string;
    readonly nowMs: number;
  },
): Effect.Effect<{
  readonly maxBytes?: number;
  readonly mimeType?: string;
  readonly valid: boolean;
}> =>
  Effect.gen(function* () {
    const parsed = new URL(requestUrl, "http://peal.local");
    const expParam = parsed.searchParams.get("exp");
    const sigParam = parsed.searchParams.get("sig");

    if (expParam === null || sigParam === null || !/^[0-9]+$/u.test(expParam)) {
      return { valid: false };
    }

    const expMs = Number(expParam);

    if (!Number.isSafeInteger(expMs) || nowMs > expMs) {
      return { valid: false };
    }

    if (action === "put") {
      const ctParam = parsed.searchParams.get("ct");
      const szParam = parsed.searchParams.get("sz");
      if (ctParam === null || szParam === null || !/^[0-9]+$/u.test(szParam)) {
        return { valid: false };
      }

      const byteSize = Number(szParam);
      if (!Number.isSafeInteger(byteSize) || byteSize <= 0 || byteSize > MAX_LOCAL_MEDIA_BYTES) {
        return { valid: false };
      }

      const expected = yield* signLocalMediaToken(secret, {
        action: "put",
        workspaceId,
        assetId,
        expMs,
        binding: {
          byteSize,
          contentType: ctParam,
        },
      });

      return timingSafeEqualHex(expected, sigParam)
        ? { maxBytes: byteSize, mimeType: ctParam, valid: true }
        : { valid: false };
    }

    const expected = yield* signLocalMediaToken(secret, {
      action: "get",
      workspaceId,
      assetId,
      expMs,
    });

    return { valid: timingSafeEqualHex(expected, sigParam) };
  });

const ALREADY_UPLOADED = { error: "This media was already uploaded; start a new upload" };

const uploadNotReserved = orUnavailableResponse(
  "Peal couldn't record this upload. Try again in a moment.",
);

const toWebRequest = (
  request: HttpServerRequest.HttpServerRequest,
  baseUrl: string,
  maxBytes = MAX_AUTH_BODY_BYTES,
): Effect.Effect<Request, HttpServerResponse.HttpServerResponse> =>
  Effect.gen(function* () {
    const resolvedUrl = new URL(request.url, baseUrl).toString();
    const webHeaders = new globalThis.Headers();

    for (const [key, value] of Object.entries(request.headers)) {
      webHeaders.set(key, value);
    }

    const hasBody =
      request.method !== "GET" && request.method !== "HEAD" && request.method !== "OPTIONS";

    if (!hasBody) {
      return new Request(resolvedUrl, {
        headers: webHeaders,
        method: request.method,
      });
    }

    const bodyBytes = yield* readBoundedRequestBytes(request, maxBytes);

    return bodyBytes.byteLength > 0
      ? new Request(resolvedUrl, {
          body: bodyBytes,
          headers: webHeaders,
          method: request.method,
        })
      : new Request(resolvedUrl, {
          headers: webHeaders,
          method: request.method,
        });
  });

const fromWebResponse = (
  webResponse: Response,
): Effect.Effect<HttpServerResponse.HttpServerResponse> =>
  Effect.promise(async () => {
    const status = webResponse.status;
    const isEmpty = status === 204 || status === 205 || status === 304;
    const contentType = webResponse.headers.get("content-type") ?? undefined;
    const cookies = Cookies.fromSetCookie(webResponse.headers.getSetCookie());

    let response: HttpServerResponse.HttpServerResponse;
    if (isEmpty) {
      response = HttpServerResponse.empty({ cookies, status });
    } else {
      const bodyBytes = new Uint8Array(await webResponse.arrayBuffer());
      response =
        bodyBytes.byteLength === 0 && contentType === undefined
          ? HttpServerResponse.empty({ cookies, status })
          : HttpServerResponse.uint8Array(bodyBytes, {
              ...(contentType !== undefined ? { contentType } : {}),
              cookies,
              status,
            });
    }

    webResponse.headers.forEach((value, key) => {
      const lower = key.toLowerCase();
      if (lower === "set-cookie" || lower === "content-length" || lower === "content-type") {
        return;
      }
      response = HttpServerResponse.setHeader(response, key, value);
    });

    return response;
  });

const SamlUpdateBodySchema = Schema.Struct({
  certificate: Schema.optional(Schema.String),
  domain: Schema.optional(Schema.String),
  enabled: Schema.Boolean,
  entityId: Schema.optional(Schema.String),
  entryPoint: Schema.optional(Schema.String),
  issuer: Schema.optional(Schema.String),
  metadataUrl: Schema.optional(Schema.String),
});

const ScimToggleBodySchema = Schema.Struct({
  enabled: Schema.Boolean,
});

const CreateOAuthAppBodySchema = Schema.Struct({
  name: Schema.String,
  redirectUri: Schema.String,
  scopes: Schema.Array(Schema.String),
});

const CreateApiKeyBodySchema = Schema.Struct({
  name: Schema.String,
  scopes: Schema.Array(ApiScope),
});

const PresignMediaBodySchema = Schema.Struct({
  byteSize: Schema.Finite,
  filename: Schema.String.check(Schema.isMaxLength(256)),
  mimeType: Schema.String.check(Schema.isMaxLength(256)),
  workspaceId: Schema.String,
});

const defaultSamlConfig = (workspaceId: string, apiUrl: string): EnterpriseSamlRecord => {
  const base = stripTrailingSlashes(apiUrl);
  const providerId = `peal_${workspaceId}`;

  return {
    acsUrl: `${base}/api/auth/sso/saml2/sp/acs/${providerId}`,
    certificate: "",
    domain: "",
    domainVerified: false,
    enabled: false,
    entityId: `${base}/api/auth/sso/saml2/sp/${providerId}`,
    entryPoint: "",
    issuer: "",
    metadataUrl: "",
    providerId,
    verificationToken: "",
    workspaceId,
  };
};

const defaultScimConfig = (workspaceId: string, apiUrl: string): EnterpriseScimRecord => {
  const base = stripTrailingSlashes(apiUrl);

  return {
    connectionId: directoryConnectionId(workspaceId),
    enabled: false,
    endpointUrl: `${base}/api/auth/scim/v2`,
    lastSyncedAt: "Never synced",
    syncedMembersCount: 0,
    tokenHash: "",
    tokenPrefix: "",
    workspaceId,
  };
};

const oauthGrantsResponse = (
  grants: readonly OAuthGrant[],
): HttpServerResponse.HttpServerResponse =>
  HttpServerResponse.jsonUnsafe({
    grants: grants.map((grant) => ({
      clientId: grant.clientId,
      clientName: grant.clientName,
      createdAtIso:
        grant.createdAtMs !== null
          ? DateTime.formatIso(DateTime.makeUnsafe(grant.createdAtMs))
          : null,
      id: grant.id,
      memberEmail: grant.memberEmail,
      scopes: grant.scopes,
      selfRegistered: grant.selfRegistered,
      workspaceId: grant.workspaceId,
    })),
  });

const STORAGE_UNAVAILABLE = "Peal couldn't reach its file storage. Try again in a moment.";
const SESSION_UNAVAILABLE = "Peal couldn't check your session. Try again in a moment.";
const FILES_UNAVAILABLE = "Peal couldn't load this workspace's files. Try again in a moment.";
const SETTINGS_UNAVAILABLE = "Peal couldn't load these settings. Try again in a moment.";
/** Only for changes that can be sent again, whether or not the first try went through. */
const CHANGE_UNFINISHED = "Peal couldn't finish this change. Try again in a moment.";

/** The identity provider settings after a save. A field the form leaves out stays as it was. */
const samlFieldsAfter = (
  body: typeof SamlUpdateBodySchema.Type,
  { base, existing }: SamlBefore,
) => {
  const metadataUrl = (body.metadataUrl ?? existing?.metadataUrl ?? "").trim();

  return {
    certificate: body.certificate?.trim() ?? existing?.certificate ?? "",
    domain: (body.domain ?? existing?.domain ?? "").trim().toLowerCase(),
    entityId: body.entityId?.trim() || existing?.entityId || base.entityId,
    entryPoint: (body.entryPoint ?? existing?.entryPoint ?? "").trim(),
    issuer: body.issuer?.trim() ?? (existing?.issuer || metadataUrl),
    metadataUrl,
  };
};

interface SamlBefore {
  readonly base: EnterpriseSamlRecord;
  readonly existing: EnterpriseSamlRecord | null;
}

/**
 * A TXT record vouches for one identity provider. Pointing the domain at another one needs a new
 * record, so an owner without DNS access can't sign in as someone else.
 */
const samlAfter = (
  body: typeof SamlUpdateBodySchema.Type,
  before: SamlBefore,
): EnterpriseSamlRecord => {
  const { base, existing } = before;
  const fields = samlFieldsAfter(body, before);
  const isProven =
    existing !== null &&
    existing.domain === fields.domain &&
    existing.certificate === fields.certificate &&
    existing.issuer === fields.issuer &&
    (existing.entryPoint ?? "") === fields.entryPoint;
  const keptToken = isProven ? existing.verificationToken : "";
  const newToken = () => keptToken || `peal-sso-verify=${randomTokenHex(16)}`;

  return {
    ...fields,
    acsUrl: base.acsUrl,
    domainVerified: isProven && existing.domainVerified,
    enabled: body.enabled,
    providerId: base.providerId,
    verificationToken: fields.domain.length === 0 ? "" : newToken(),
    workspaceId: base.workspaceId,
  };
};

const checkSamlAddress = (label: string, url: string) =>
  url.length === 0
    ? Effect.void
    : validateOutboundUrl(url).pipe(
        Effect.mapError(({ reason }) =>
          HttpServerResponse.jsonUnsafe(
            { error: `Invalid SAML ${label} URL: ${reason}` },
            { status: 400 },
          ),
        ),
        Effect.asVoid,
      );

/** Refuses a domain that isn't one, and addresses Peal must not call. */
const checkSamlAddresses = ({ domain, entryPoint, metadataUrl }: EnterpriseSamlRecord) =>
  domain.length > 0 && !VALID_DOMAIN_RE.test(domain)
    ? Effect.fail(
        HttpServerResponse.jsonUnsafe(
          { error: `Invalid SAML domain "${domain}"` },
          { status: 400 },
        ),
      )
    : checkSamlAddress("metadata", metadataUrl).pipe(
        Effect.andThen(checkSamlAddress("SSO entryPoint", entryPoint ?? "")),
      );

/**
 * Enterprise HTTP routes layer:
 * - Better Auth handler (`/api/auth/*`) with unprivileged `/api/auth/sso/register` blocked (`403`)
 * - OAuth 2.1 Authorization Server & OIDC discovery (`/.well-known/oauth-authorization-server`, `/.well-known/openid-configuration`)
 * - Stripe billing webhook (`POST /webhooks/stripe`) with bounded body streaming
 * - Public runtime config (`GET /api/config`) + PostHog EU relay (`* /pulse/site/e/*`)
 * - Media presign (`POST /api/media/presign`) + HMAC content-type/byteSize-bound local upload (`PUT/GET /api/media/local/:workspaceId/:assetId`)
 * - Enterprise Settings API (`/api/enterprise/:workspaceId/*`) backing SAML (+ DNS verification), SCIM, OAuth Apps, API Keys, Audit Logs, and Developer Logs
 */
export const EnterpriseRoutes = HttpRouter.use(
  Effect.fn(function* (router) {
    const config = yield* ServerConfig;
    const betterAuth = yield* PealBetterAuth;
    const store = yield* OperationalStore;
    const mediaStorage = yield* MediaStorage;
    const fallbackUploadSessions = yield* makeMemoryPlatformStore;
    const auth = yield* AuthService;
    const peal = yield* PealApi.Client;
    const maybePublicHttp = yield* Effect.serviceOption(PublicHttp);
    const maybePostHog = yield* Effect.serviceOption(PostHogService);
    const maybeMailer = yield* Effect.serviceOption(Mailer);
    const maybePlatformStore = yield* Effect.serviceOption(PlatformStore);
    const maybeSql = yield* Effect.serviceOption(SqlClient);
    const uploadSessions = Option.getOrElse(maybePlatformStore, () => fallbackUploadSessions);

    const withRouteServices = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
      effect.pipe(
        Effect.provideService(ServerConfig, config),
        Effect.provideService(AuthService, auth),
        Effect.provideService(PealApi.Client, peal),
        Effect.provideService(OperationalStore, store),
      );

    const answerOnce = yield* makeAnswerOnce;
    const withLock = yield* makeAdvisoryLock;

    const lockUnavailable = <A, R>(
      locked: Effect.Effect<A, AdvisoryLockError | HttpServerResponse.HttpServerResponse, R>,
    ): Effect.Effect<A, HttpServerResponse.HttpServerResponse, R> =>
      locked.pipe(
        Effect.catchIf(isAdvisoryLockError, (error) =>
          Effect.fail(error).pipe(orUnavailableResponse(CHANGE_UNFINISHED)),
        ),
      );

    /**
     * One change to a workspace's settings at a time. Each reads what is stored, then writes: two at
     * once would answer with a DNS token that isn't the stored one, or report one change twice.
     */
    const changeSettings = <R>(
      workspaceId: string,
      change: Effect.Effect<
        HttpServerResponse.HttpServerResponse,
        HttpServerResponse.HttpServerResponse,
        R
      >,
    ) => withLock(`workspace-settings:${workspaceId}`, change).pipe(lockUnavailable);
    const directoryMembers = yield* makeDirectoryMembers;
    betterAuth.bindDirectoryMembers(directoryMembers);
    yield* betterAuth.listDirectoryMembers.pipe(
      Effect.flatMap((listed) => adoptDirectoryMembers(directoryMembers, listed)),
      Effect.catchCause((cause) =>
        Effect.logError("Could not list earlier directory members", cause),
      ),
      Effect.forkScoped,
    );
    if (Option.isSome(maybeSql)) {
      yield* removeMembersWithoutAccount(directoryMembers, maybeSql.value).pipe(
        Effect.catchCause((cause) =>
          Effect.logError("Could not look for members without an account", cause),
        ),
        Effect.forkScoped,
      );
    }

    const requireVerifiedDomain = (workspaceId: string) =>
      store.getSamlConfig(workspaceId).pipe(
        orUnavailableResponse(SETTINGS_UNAVAILABLE),
        Effect.flatMap((saml) =>
          saml !== null && saml.domainVerified && saml.domain.length > 0
            ? Effect.void
            : Effect.fail(
                HttpServerResponse.jsonUnsafe(
                  { error: "Verify this workspace's domain before you turn on directory sync." },
                  { status: 409 },
                ),
              ),
        ),
      );

    // 1. Better Auth Enterprise mount + session discovery + OAuth 2.1 / OIDC discovery
    yield* router.add("GET", "/api/session", (request) =>
      Effect.gen(function* () {
        const webHeaders = new globalThis.Headers();

        for (const [key, value] of Object.entries(request.headers)) {
          webHeaders.set(key, value);
        }

        const session = yield* betterAuth
          .getSession(webHeaders)
          .pipe(orUnavailableResponse(SESSION_UNAVAILABLE));

        if (session === null) {
          return HttpServerResponse.jsonUnsafe({
            authenticated: false,
            user: null,
            workspaces: [],
          });
        }

        const [memberships, linkedProviders] = yield* Effect.all(
          [
            store
              .listMembershipsForUser(session.userId)
              .pipe(orUnavailableResponse(SESSION_UNAVAILABLE)),
            // Only the account page shows these, as sign-in methods that can be added. The person can
            // still work without them.
            betterAuth.listLinkedProviders(session.userId).pipe(
              Effect.tapError(({ reason }) =>
                Effect.logWarning("Could not list a user's sign-in providers").pipe(
                  Effect.annotateLogs({ reason }),
                ),
              ),
              Effect.orElseSucceed(() => []),
            ),
          ],
          { concurrency: "unbounded" },
        );

        return HttpServerResponse.jsonUnsafe({
          authenticated: true,
          currentSessionId: session.sessionId,
          currentSessionToken: session.sessionToken,
          linkedProviders,
          user: {
            email: session.email,
            emailVerified: session.emailVerified,
            id: session.userId,
            name: session.name,
            twoFactorEnabled: session.twoFactorEnabled,
          },
          workspaces: memberships.map((item) => ({
            id: item.workspaceId,
            role: item.role,
          })),
        });
      }).pipe(Effect.catch((response) => Effect.succeed(response))),
    );

    yield* router.add("*", "/api/auth/*", (request) =>
      Effect.gen(function* () {
        const normalizedPath = normalizeAuthPath(request.url, config.apiUrl);
        if (BLOCKED_BETTER_AUTH_SSO_PATHS.has(normalizedPath)) {
          return HttpServerResponse.jsonUnsafe(
            {
              error:
                "Direct SSO provider management is disabled; workspace owners must configure SAML via /api/enterprise/:workspaceId/saml",
            },
            { status: 403 },
          );
        }

        const webReq = yield* toWebRequest(request, config.apiUrl, MAX_AUTH_BODY_BYTES);
        webReq.headers.delete(CLIENT_ADDRESS_HEADER);
        const maybeAddress = clientAddressOf(request, config.trustProxyHeader);
        if (Option.isSome(maybeAddress)) {
          webReq.headers.set(CLIENT_ADDRESS_HEADER, maybeAddress.value);
        }
        const webRes = yield* Effect.promise(() => betterAuth.handler(webReq));

        return yield* fromWebResponse(webRes);
      }).pipe(Effect.catch((response) => Effect.succeed(response))),
    );

    yield* router.add("GET", "/.well-known/oauth-authorization-server", (request) =>
      Effect.gen(function* () {
        const webReq = yield* toWebRequest(request, config.apiUrl, MAX_AUTH_BODY_BYTES);
        const webRes = yield* Effect.promise(() => betterAuth.authServerMetadata(webReq));

        return yield* fromWebResponse(webRes);
      }).pipe(Effect.catch((response) => Effect.succeed(response))),
    );

    yield* router.add("GET", "/.well-known/openid-configuration", (request) =>
      Effect.gen(function* () {
        const webReq = yield* toWebRequest(request, config.apiUrl, MAX_AUTH_BODY_BYTES);
        const webRes = yield* Effect.promise(() => betterAuth.openIdConfigMetadata(webReq));

        return yield* fromWebResponse(webRes);
      }).pipe(Effect.catch((response) => Effect.succeed(response))),
    );

    // 2. Stripe billing webhook (bounded streaming read)
    yield* router.add("POST", "/webhooks/stripe", (request) =>
      Effect.gen(function* () {
        const rawBody = yield* readBoundedRequestText(request, MAX_STRIPE_WEBHOOK_BYTES);
        const signatureHeader = request.headers["stripe-signature"];

        let webhookEffect = withRouteServices(processStripeWebhook({ rawBody, signatureHeader }));
        if (Option.isSome(maybePublicHttp)) {
          webhookEffect = Effect.provideService(webhookEffect, PublicHttp, maybePublicHttp.value);
        }
        if (Option.isSome(maybePostHog)) {
          webhookEffect = Effect.provideService(webhookEffect, PostHogService, maybePostHog.value);
        }
        if (Option.isSome(maybeMailer)) {
          webhookEffect = Effect.provideService(webhookEffect, Mailer, maybeMailer.value);
        }
        if (Option.isSome(maybeSql)) {
          webhookEffect = Effect.provideService(webhookEffect, SqlClient, maybeSql.value);
        }

        return yield* webhookEffect.pipe(
          Effect.map((outcome) => HttpServerResponse.jsonUnsafe(outcome)),
          Effect.catchTag("StripeWebhookError", (error) =>
            Effect.succeed(
              HttpServerResponse.jsonUnsafe({ error: error.reason }, { status: error.status }),
            ),
          ),
        );
      }).pipe(Effect.catch((response) => Effect.succeed(response))),
    );

    // 3. Public runtime config (EU PostHog + enabled auth providers; zero secrets)
    const publicConfigResponse = HttpServerResponse.jsonUnsafe({
      apiUrl: config.apiUrl,
      appUrl: config.appUrl,
      billingEnabled: config.billingEnabled,
      posthogHost: config.posthogHost,
      posthogProxyPath: "/pulse/site/e",
      posthogPublicKey: Option.getOrNull(config.posthogPublicKey),
      providers: {
        github: Option.isSome(config.githubClientId),
        google: Option.isSome(config.googleClientId),
        saml: true,
      },
    });
    yield* router.add("GET", "/api/config", () => Effect.succeed(publicConfigResponse));

    // 4. PostHog EU first-party relay (`/pulse/site/e/*` -> `${POSTHOG_HOST}/*`) with bounded body streaming
    yield* router.add("*", "/pulse/site/e/*", (request) =>
      Effect.gen(function* () {
        if (Option.isNone(config.posthogPublicKey) || Option.isNone(maybePublicHttp)) {
          return HttpServerResponse.empty({ status: 204 });
        }

        if (request.method !== "GET" && request.method !== "POST") {
          return HttpServerResponse.empty({ status: 405 });
        }

        const incomingUrl = new URL(request.url, config.apiUrl);
        const suffix = incomingUrl.pathname.replace(/^\/pulse\/site\/e/u, "") || "/";
        const upstreamBase = stripTrailingSlashes(config.posthogHost);
        const parsedBase = new URL(upstreamBase);
        const resolvedTarget = new URL(`${suffix}${incomingUrl.search}`, parsedBase);

        if (resolvedTarget.origin !== parsedBase.origin) {
          return HttpServerResponse.jsonUnsafe({ error: "Invalid relay path" }, { status: 400 });
        }

        const targetUrl = resolvedTarget.toString();
        const ct = request.headers["content-type"] ?? "application/json";
        const body =
          request.method === "POST"
            ? yield* readBoundedRequestBytes(request, MAX_POSTHOG_RELAY_BYTES)
            : undefined;

        let upstreamReq =
          request.method === "GET"
            ? HttpClientRequest.get(targetUrl)
            : HttpClientRequest.post(targetUrl);
        upstreamReq = HttpClientRequest.setHeader(
          upstreamReq,
          "x-forwarded-for",
          Option.getOrElse(clientAddressOf(request, config.trustProxyHeader), () => "127.0.0.1"),
        );

        if (body !== undefined && body.byteLength > 0) {
          upstreamReq = HttpClientRequest.bodyUint8Array(upstreamReq, body, ct);
        }

        const upstreamRes = yield* maybePublicHttp.value
          .execute(upstreamReq)
          .pipe(Effect.orElseSucceed(() => null));

        if (upstreamRes === null) {
          return HttpServerResponse.empty({ status: 204 });
        }

        const rawBytes = yield* upstreamRes.arrayBuffer.pipe(
          Effect.map((buf) => new Uint8Array(buf)),
          Effect.orElseSucceed(() => new Uint8Array(0)),
        );

        return upstreamRes.status === 204
          ? HttpServerResponse.empty({ status: 204 })
          : HttpServerResponse.uint8Array(rawBytes, {
              contentType: relayedContentType(
                resolvedTarget.pathname,
                upstreamRes.headers["content-type"],
              ),
              headers: {
                "content-security-policy": "default-src 'none'; sandbox",
                "x-content-type-options": "nosniff",
              },
              status: upstreamRes.status,
            });
      }).pipe(Effect.catch((response) => Effect.succeed(response))),
    );

    // 5. Media presign + HMAC-bound local zero-recompression binary upload fallback
    yield* router.add("POST", "/api/media/presign", (request) =>
      Effect.gen(function* () {
        const body = yield* readBoundedJsonBody(request, PresignMediaBodySchema);
        const member = yield* requireWorkspaceMemberActor(request.headers, body.workspaceId, {
          requiredApiScope: "workspace:write",
          requiredCapability: "media:write",
        });

        return yield* answerOnce(
          { caller: member.userId, payload: body, request, scope: body.workspaceId },
          Effect.gen(function* () {
            const validationError = yield* validateMediaUpload({
              byteSize: body.byteSize,
              mimeType: body.mimeType,
            }).pipe(
              Effect.as(null),
              Effect.catch((error) => Effect.succeed(error.reason)),
            );

            if (validationError !== null) {
              return HttpServerResponse.jsonUnsafe({ error: validationError }, { status: 400 });
            }

            // Always a new id: posts refer to media by id, so a caller must not be able to pick one.
            const assetId = MediaAssetId.make(`med_${randomTokenHex(10)}`);
            const apiBase = config.apiUrl.replace(/\/+$/u, "");
            const buildPrivateMediaViewUrl = (wsId: string, id: string): string =>
              `${apiBase}/api/media/view/${encodeURIComponent(wsId)}/${encodeURIComponent(id)}`;

            if (losesLocalMedia(config)) {
              return HttpServerResponse.jsonUnsafe(
                { error: MEDIA_STORAGE_REQUIRED },
                { status: 503 },
              );
            }

            if (hasS3Credentials(config)) {
              const presigned = yield* mediaStorage
                .presignUpload({
                  byteSize: body.byteSize,
                  filename: body.filename,
                  mediaAssetId: assetId,
                  mimeType: body.mimeType,
                  workspaceId: WorkspaceId.make(body.workspaceId),
                })
                .pipe(
                  Effect.catchTags({
                    MediaStorageError: (error) =>
                      Effect.fail(
                        HttpServerResponse.jsonUnsafe({ error: error.reason }, { status: 400 }),
                      ),
                    MediaStorageUnavailableError: (error) =>
                      Effect.fail(error).pipe(orUnavailableResponse(STORAGE_UNAVAILABLE)),
                  }),
                );

              // Private S3/R2 buckets without a configured public CDN reject unsigned GETs with 400.
              // Route browser previews through the authenticated `/api/media/view/:workspaceId/:assetId`
              // presigned-GET redirect while keeping `objectKey` intact for `PostDispatchWorker`.
              const browserPublicUrl = Option.isSome(config.s3PublicBaseUrl)
                ? presigned.publicUrl
                : buildPrivateMediaViewUrl(body.workspaceId, assetId);

              const nowMs = yield* Clock.currentTimeMillis;
              yield* store
                .saveMediaAsset({
                  byteSize: Math.trunc(body.byteSize),
                  contentType: body.mimeType,
                  createdAtIso: DateTime.formatIso(DateTime.makeUnsafe(nowMs)),
                  fileName: body.filename,
                  mediaAssetId: assetId,
                  objectKey: presigned.objectKey,
                  publicUrl: browserPublicUrl,
                  workspaceId: body.workspaceId,
                })
                .pipe(uploadNotReserved);

              return HttpServerResponse.jsonUnsafe({
                mediaAssetId: assetId,
                ...presigned,
                publicUrl: browserPublicUrl,
              });
            }

            if (body.byteSize > MAX_LOCAL_MEDIA_BYTES) {
              return HttpServerResponse.jsonUnsafe(
                {
                  error: "File exceeds 50 MB local upload limit; configure S3/R2 for larger media",
                },
                { status: 400 },
              );
            }

            const nowMs = yield* Clock.currentTimeMillis;
            const secret = Redacted.value(config.authSecret);
            const putExpMs = nowMs + 900_000;
            const getExpMs = nowMs + 86_400_000;
            const declaredBytes = Math.trunc(body.byteSize);
            const localPath = `/api/media/local/${encodeURIComponent(body.workspaceId)}/${encodeURIComponent(assetId)}`;
            const putSig = yield* signLocalMediaToken(secret, {
              action: "put",
              workspaceId: body.workspaceId,
              assetId,
              expMs: putExpMs,
              binding: { byteSize: declaredBytes, contentType: body.mimeType },
            });
            const getSig = yield* signLocalMediaToken(secret, {
              action: "get",
              workspaceId: body.workspaceId,
              assetId,
              expMs: getExpMs,
            });
            const objectKey = `workspaces/${body.workspaceId}/media/${assetId}/${sanitizeFilename(body.filename)}`;
            const publicUrl = `${localPath}?exp=${String(getExpMs)}&sig=${getSig}`;

            yield* store
              .saveMediaAsset({
                byteSize: declaredBytes,
                contentType: body.mimeType,
                createdAtIso: DateTime.formatIso(DateTime.makeUnsafe(nowMs)),
                fileName: body.filename,
                mediaAssetId: assetId,
                objectKey,
                publicUrl,
                workspaceId: body.workspaceId,
              })
              .pipe(uploadNotReserved);
            yield* uploadSessions
              .createUploadSession({
                byteSize: declaredBytes,
                fileName: body.filename,
                mediaId: assetId,
                mimeType: body.mimeType,
                objectKey,
                publicUrl,
                uploadId: undefined,
                workspaceId: body.workspaceId,
              })
              .pipe(uploadNotReserved);

            return HttpServerResponse.jsonUnsafe({
              bucket: "peal-local-media",
              expiresInSeconds: 900,
              headers: {
                "content-length": String(declaredBytes),
                "content-type": body.mimeType,
              },
              mediaAssetId: assetId,
              objectKey,
              publicUrl,
              uploadUrl: `${localPath}?exp=${String(putExpMs)}&ct=${encodeURIComponent(body.mimeType)}&sz=${String(declaredBytes)}&sig=${putSig}`,
              zeroRecompression: true as const,
            });
          }),
        );
      }).pipe(
        Effect.catch((response) => Effect.succeed(response)),
        withRouteServices,
      ),
    );

    /** Reads a file into memory and answers its size, for a few senders at a time. */
    const receiveLocalMedia = (input: {
      readonly contentType: string;
      readonly maxBytes: number;
      readonly mediaId: string;
      readonly request: HttpServerRequest.HttpServerRequest;
      readonly workspaceId: string;
    }) =>
      Effect.gen(function* () {
        const { contentType, mediaId, workspaceId } = input;
        const bytes = yield* readBoundedRequestBytes(input.request, input.maxBytes).pipe(
          Effect.timeoutOrElse({
            duration: LOCAL_UPLOAD_TIMEOUT,
            orElse: () =>
              Effect.fail(
                HttpServerResponse.jsonUnsafe(
                  { error: "The file took too long to arrive" },
                  { status: 408 },
                ),
              ),
          }),
        );
        if (bytes.byteLength === 0) {
          return yield* Effect.fail(
            HttpServerResponse.jsonUnsafe({ error: "Empty media body" }, { status: 400 }),
          );
        }

        // One request wins the open upload, so a stored file is never written twice. It keeps going
        // when the sender leaves, or the upload would stay claimed without its file.
        yield* Effect.gen(function* () {
          const claimed = yield* uploadSessions
            .claimUploadSessionTransition({ mediaId, targetStatus: "completing", workspaceId })
            .pipe(uploadNotReserved);
          if (claimed.kind !== "claimed") {
            return yield* Effect.fail(
              HttpServerResponse.jsonUnsafe(ALREADY_UPLOADED, { status: 409 }),
            );
          }

          putLocalMedia({ workspaceId, mediaAssetId: mediaId, entry: { bytes, contentType } });
          yield* uploadSessions
            .finalizeUploadSession({ mediaId, nextStatus: "completed", workspaceId })
            .pipe(Effect.ignore);
        }).pipe(Effect.uninterruptible);

        return bytes.byteLength;
      }).pipe(
        (receive) =>
          store.getShareHolder(input.workspaceId).pipe(
            Effect.mapError(() =>
              HttpServerResponse.jsonUnsafe(
                { error: "Peal couldn't receive the file. Try again in a moment." },
                { status: 503 },
              ),
            ),
            Effect.flatMap((holder) => withIngestSlot(holder, receive, input.maxBytes)),
          ),
        Effect.catchTag("MediaIngestBusyError", () =>
          Effect.fail(
            HttpServerResponse.jsonUnsafe(
              { error: "Peal is still receiving other files. Try again in a moment." },
              { status: 503 },
            ),
          ),
        ),
      );

    yield* router.add("PUT", "/api/media/local/:workspaceId/:assetId", (request) =>
      Effect.gen(function* () {
        // With S3, files go straight to storage: here they would only fill this process's memory.
        if (hasS3Credentials(config)) {
          return HttpServerResponse.jsonUnsafe(
            { error: "Send the file to the uploadUrl you got when you started the upload" },
            { status: 404 },
          );
        }
        if (losesLocalMedia(config)) {
          return HttpServerResponse.jsonUnsafe({ error: MEDIA_STORAGE_REQUIRED }, { status: 503 });
        }

        const params = yield* HttpRouter.params;
        const workspaceId = params["workspaceId"] ?? "";
        const assetId = params["assetId"] ?? "";

        if (!isSafeIdentifier(workspaceId) || !isSafeIdentifier(assetId)) {
          return HttpServerResponse.jsonUnsafe(
            { error: "Invalid workspace or asset identifier" },
            { status: 400 },
          );
        }

        const nowMs = yield* Clock.currentTimeMillis;
        const secret = Redacted.value(config.authSecret);
        const sigCheck = yield* verifyLocalMediaSignature(secret, {
          action: "put",
          workspaceId,
          assetId,
          requestUrl: request.url,
          nowMs,
        });

        if (!sigCheck.valid) {
          yield* requireWorkspaceMemberActor(request.headers, workspaceId, {
            requiredApiScope: "workspace:write",
            requiredCapability: "media:write",
          });
        }

        const reserved = yield* uploadSessions
          .getUploadSession(workspaceId, assetId)
          .pipe(uploadNotReserved);
        if (Option.isNone(reserved)) {
          return HttpServerResponse.jsonUnsafe(
            { error: "No upload was started for this media" },
            { status: 404 },
          );
        }
        if (reserved.value.status !== "open") {
          return HttpServerResponse.jsonUnsafe(ALREADY_UPLOADED, { status: 409 });
        }

        const contentType = request.headers["content-type"] ?? "application/octet-stream";

        if (!ALLOWED_MEDIA_MIME_TYPES.has(contentType)) {
          return HttpServerResponse.jsonUnsafe(
            { error: `Unsupported media MIME type "${contentType}"` },
            { status: 400 },
          );
        }

        const declaredType = sigCheck.mimeType ?? reserved.value.mimeType;
        if (declaredType !== undefined && declaredType !== contentType) {
          return HttpServerResponse.jsonUnsafe(
            {
              error: `Content-Type "${contentType}" does not match signed upload type "${declaredType}"`,
            },
            { status: 400 },
          );
        }

        const maxAllowedBytes = Math.min(
          sigCheck.maxBytes ?? reserved.value.byteSize ?? MAX_LOCAL_MEDIA_BYTES,
          MAX_LOCAL_MEDIA_BYTES,
        );
        const byteSize = yield* receiveLocalMedia({
          contentType,
          maxBytes: maxAllowedBytes,
          mediaId: assetId,
          request,
          workspaceId,
        });

        return HttpServerResponse.jsonUnsafe({
          byteSize,
          contentType,
          mediaAssetId: assetId,
          stored: true,
          zeroRecompression: true,
        });
      }).pipe(
        Effect.catch((response) => Effect.succeed(response)),
        withRouteServices,
      ),
    );

    yield* router.add("GET", "/api/media/local/:workspaceId/:assetId", (request) =>
      Effect.gen(function* () {
        const params = yield* HttpRouter.params;
        const workspaceId = params["workspaceId"] ?? "";
        const assetId = params["assetId"] ?? "";

        if (!isSafeIdentifier(workspaceId) || !isSafeIdentifier(assetId)) {
          return HttpServerResponse.jsonUnsafe(
            { error: "Invalid workspace or asset identifier" },
            { status: 400 },
          );
        }

        const nowMs = yield* Clock.currentTimeMillis;
        const secret = Redacted.value(config.authSecret);
        const sigCheck = yield* verifyLocalMediaSignature(secret, {
          action: "get",
          workspaceId,
          assetId,
          requestUrl: request.url,
          nowMs,
        });

        if (!sigCheck.valid) {
          yield* requireWorkspaceMemberActor(request.headers, workspaceId, {
            requiredApiScope: "workspace:read",
            requiredCapability: "workspace:read",
          });
        }

        const stored = getLocalMedia(workspaceId, assetId);

        if (stored === undefined) {
          return HttpServerResponse.jsonUnsafe(
            { error: "Media object not found" },
            { status: 404 },
          );
        }

        return HttpServerResponse.uint8Array(stored.bytes, {
          contentType: stored.contentType,
          status: 200,
        });
      }).pipe(
        Effect.catch((response) => Effect.succeed(response)),
        withRouteServices,
      ),
    );

    const resolveBrowserMediaUrl = (record: {
      readonly mediaAssetId: string;
      readonly publicUrl: string;
      readonly workspaceId: string;
    }): string => {
      const hasS3 = hasS3Credentials(config);
      const s3EndpointPrefix = Option.isSome(config.s3Endpoint)
        ? config.s3Endpoint.value.replace(/\/+$/u, "")
        : null;
      const isPrivateS3EndpointUrl =
        hasS3 &&
        Option.isNone(config.s3PublicBaseUrl) &&
        s3EndpointPrefix !== null &&
        record.publicUrl.startsWith(s3EndpointPrefix);

      if (isPrivateS3EndpointUrl) {
        const apiBase = config.apiUrl.replace(/\/+$/u, "");
        return `${apiBase}/api/media/view/${encodeURIComponent(record.workspaceId)}/${encodeURIComponent(record.mediaAssetId)}`;
      }

      return record.publicUrl;
    };

    const isOwnedMediaAsset = (
      asset: { readonly objectKey: string } | null,
      workspaceId: string,
    ): asset is { readonly objectKey: string } =>
      asset !== null && isSafeMediaObjectKey(asset.objectKey, workspaceId);

    yield* router.add("GET", "/api/media/view/:workspaceId/:assetId", (request) =>
      Effect.gen(function* () {
        const params = yield* HttpRouter.params;
        const workspaceId = params["workspaceId"] ?? "";
        const assetId = params["assetId"] ?? "";

        if (!isSafeIdentifier(workspaceId) || !isSafeIdentifier(assetId)) {
          return HttpServerResponse.jsonUnsafe(
            { error: "Invalid workspace or asset identifier" },
            { status: 400 },
          );
        }

        yield* requireWorkspaceMemberActor(request.headers, workspaceId, {
          requiredApiScope: "workspace:read",
          requiredCapability: "workspace:read",
        });

        const asset = yield* store
          .getMediaAsset(workspaceId, assetId)
          .pipe(orUnavailableResponse(FILES_UNAVAILABLE));

        if (!isOwnedMediaAsset(asset, workspaceId)) {
          return HttpServerResponse.jsonUnsafe({ error: "Media asset not found" }, { status: 404 });
        }

        if (hasS3Credentials(config)) {
          const signedUrl = yield* mediaStorage
            .presignDownload(asset.objectKey, 900)
            .pipe(orUnavailableResponse(STORAGE_UNAVAILABLE));

          return HttpServerResponse.empty({ status: 302 }).pipe(
            HttpServerResponse.setHeader("location", signedUrl),
            HttpServerResponse.setHeader("cache-control", "private, max-age=600"),
          );
        }

        const stored = getLocalMedia(workspaceId, assetId);
        if (stored === undefined) {
          return HttpServerResponse.jsonUnsafe(
            { error: "Media object not found" },
            { status: 404 },
          );
        }

        return HttpServerResponse.uint8Array(stored.bytes, {
          contentType: stored.contentType,
          status: 200,
        }).pipe(HttpServerResponse.setHeader("cache-control", "private, max-age=600"));
      }).pipe(
        Effect.catch((response) => Effect.succeed(response)),
        withRouteServices,
      ),
    );

    yield* router.add("GET", "/api/media/:workspaceId", (request) =>
      Effect.gen(function* () {
        const params = yield* HttpRouter.params;
        const workspaceId = params["workspaceId"] ?? "";

        if (!isSafeIdentifier(workspaceId)) {
          return HttpServerResponse.jsonUnsafe(
            { error: "Invalid workspace identifier" },
            { status: 400 },
          );
        }

        yield* requireWorkspaceMemberActor(request.headers, workspaceId, {
          requiredApiScope: "workspace:read",
          requiredCapability: "workspace:read",
        });

        // `?ids=` finds files by ID, for posts whose media is older than the list below.
        const rawIds = new URL(request.url, "http://localhost").searchParams.get("ids");
        const lookupIds =
          rawIds === null ? null : [...new Set(rawIds.split(","))].filter(isSafeIdentifier);
        if (lookupIds !== null && lookupIds.length > MAX_MEDIA_LOOKUP_IDS) {
          return HttpServerResponse.jsonUnsafe(
            { error: `Ask for at most ${String(MAX_MEDIA_LOOKUP_IDS)} files at a time` },
            { status: 400 },
          );
        }

        const assets = yield* (
          lookupIds === null
            ? store.listMediaAssets(workspaceId, 200)
            : store.listMediaAssetsByIds(workspaceId, lookupIds)
        ).pipe(orUnavailableResponse(FILES_UNAVAILABLE));

        return HttpServerResponse.jsonUnsafe({
          mediaAssets: assets.map((record) => ({
            byteSize: record.byteSize,
            contentType: record.contentType,
            createdAtIso: record.createdAtIso,
            fileName: record.fileName,
            id: record.mediaAssetId,
            objectKey: record.objectKey,
            publicUrl: resolveBrowserMediaUrl(record),
          })),
        });
      }).pipe(
        Effect.catch((response) => Effect.succeed(response)),
        withRouteServices,
      ),
    );

    // 6. Enterprise Settings API: SAML 2.0 (+ DNS verification), SCIM 2.0, OAuth 2.1 Apps, API Keys, Audit & Developer Logs
    yield* router.add("GET", "/api/enterprise/:workspaceId/state", (request) =>
      Effect.gen(function* () {
        const params = yield* HttpRouter.params;
        const workspaceId = params["workspaceId"] ?? "";
        const member = yield* requireWorkspaceMemberActor(request.headers, workspaceId, {
          requiredApiScope: "workspace:read",
          requiredCapability: "workspace:write",
        });

        const [saml, scimCfg, oauthApps, apiKeys, auditLogs, developerLogs, memberships, billing] =
          yield* Effect.all(
            [
              store.getSamlConfig(workspaceId),
              store.getScimConfig(workspaceId),
              store.listOAuthApps(workspaceId),
              store.listApiKeys(workspaceId),
              member.isOwner ? store.listAuditEvents(workspaceId, 100) : Effect.succeed([]),
              store.listDeveloperLogs(workspaceId, 100),
              member.isOwner ? store.listWorkspaceMembers(workspaceId) : Effect.succeed([]),
              store.getWorkspaceBilling(workspaceId),
            ],
            { concurrency: 8 },
          ).pipe(orUnavailableResponse(SETTINGS_UNAVAILABLE));

        const resolvedSaml = saml ?? defaultSamlConfig(workspaceId, config.apiUrl);
        const resolvedScim = scimCfg ?? defaultScimConfig(workspaceId, config.apiUrl);

        return HttpServerResponse.jsonUnsafe({
          apiKeys: apiKeys.map((key) => ({
            createdAtIso: key.createdAtIso,
            id: key.id,
            lastUsedAtIso: key.lastUsedAtIso,
            name: key.name,
            prefix: key.prefix,
            scopes: key.scopes,
          })),
          auditLogs: member.isOwner ? auditLogs : [],
          boughtAsBusiness: billing?.boughtAsBusiness === true,
          developerLogs: member.isOwner
            ? developerLogs
            : developerLogs.filter((log) => log.endpoint !== "/webhooks/stripe"),
          freeAllowanceTaken: billing?.freeAllowanceTaken === true,
          // Names and addresses are for owners, who decide who stays.
          members: memberships.map(({ email, name, userId }) => ({ email, id: userId, name })),
          oauthApps,
          saml: member.isOwner
            ? resolvedSaml
            : {
                acsUrl: resolvedSaml.acsUrl,
                certificate: "",
                domain: resolvedSaml.domain,
                domainVerified: resolvedSaml.domainVerified,
                enabled: resolvedSaml.enabled,
                entityId: resolvedSaml.entityId,
                entryPoint: "",
                issuer: "",
                metadataUrl: "",
                providerId: resolvedSaml.providerId,
                workspaceId: resolvedSaml.workspaceId,
              },
          scim: {
            connectionId: resolvedScim.connectionId,
            enabled: resolvedScim.enabled,
            endpointUrl: resolvedScim.endpointUrl,
            lastSyncedAt: resolvedScim.lastSyncedAt,
            syncedMembersCount: resolvedScim.syncedMembersCount,
            tokenPrefix: member.isOwner ? resolvedScim.tokenPrefix : "",
          },
        });
      }).pipe(
        Effect.catch((response) => Effect.succeed(response)),
        withRouteServices,
      ),
    );

    /** Signs people in through the saved provider, or stops it. Answers why it was refused, if it was. */
    const applySamlProvider = (saml: EnterpriseSamlRecord, ownerUserId: string) => {
      const disable = betterAuth
        .disableSamlProvider(saml.providerId)
        .pipe(orUnavailableResponse(CHANGE_UNFINISHED));

      return !saml.enabled || saml.domain.length === 0
        ? Effect.as(disable, null)
        : betterAuth
            .registerSamlProvider({
              acsUrl: saml.acsUrl,
              certificate: saml.certificate,
              domain: saml.domain,
              domainVerified: saml.domainVerified,
              entityId: saml.entityId,
              entryPoint: saml.entryPoint ?? "",
              issuer: saml.issuer,
              ownerUserId,
              providerId: saml.providerId,
              workspaceId: saml.workspaceId,
            })
            .pipe(
              Effect.as(null),
              Effect.catch(({ reason }) => Effect.as(disable, reason)),
            );
    };

    yield* router.add("PUT", "/api/enterprise/:workspaceId/saml", (request) =>
      Effect.gen(function* () {
        const params = yield* HttpRouter.params;
        const workspaceId = params["workspaceId"] ?? "";
        const owner = yield* requireHumanOwnerActor(request.headers, workspaceId);
        const body = yield* readBoundedJsonBody(request, SamlUpdateBodySchema);

        return yield* changeSettings(
          workspaceId,
          Effect.gen(function* () {
            const base = defaultSamlConfig(workspaceId, config.apiUrl);
            const existing = yield* store
              .getSamlConfig(workspaceId)
              .pipe(orUnavailableResponse(SETTINGS_UNAVAILABLE));

            const updated = samlAfter(body, { base, existing });
            yield* checkSamlAddresses(updated);
            const registrationError = yield* applySamlProvider(updated, owner.userId);

            yield* store.upsertSamlConfig(updated).pipe(orUnavailableResponse(CHANGE_UNFINISHED));

            if (existing === null || !Equal.equals(existing, updated)) {
              yield* recordOwnerAudit({
                action: updated.enabled ? "security.saml.enabled" : "security.saml.updated",
                category: "auth",
                metadata: {
                  domain: updated.domain,
                  domainVerified: updated.domainVerified,
                  enabled: updated.enabled,
                },
                store,
                targetId: updated.providerId,
                userId: owner.userId,
                workspaceId,
              });
            }

            return HttpServerResponse.jsonUnsafe({
              ...(registrationError !== null ? { registrationWarning: registrationError } : {}),
              saml: updated,
            });
          }),
        );
      }).pipe(
        Effect.catch((response) => Effect.succeed(response)),
        withRouteServices,
      ),
    );

    yield* router.add("POST", "/api/enterprise/:workspaceId/saml/verify-domain", (request) =>
      Effect.gen(function* () {
        const params = yield* HttpRouter.params;
        const workspaceId = params["workspaceId"] ?? "";
        const owner = yield* requireHumanOwnerActor(request.headers, workspaceId);

        return yield* changeSettings(
          workspaceId,
          Effect.gen(function* () {
            const existing = yield* store
              .getSamlConfig(workspaceId)
              .pipe(orUnavailableResponse(SETTINGS_UNAVAILABLE));

            if (existing === null || existing.domain.length === 0 || !existing.verificationToken) {
              return HttpServerResponse.jsonUnsafe(
                { error: "Configure a SAML domain first before verifying DNS ownership" },
                { status: 400 },
              );
            }

            const dnsResult = yield* betterAuth.verifySamlDomainDns({
              domain: existing.domain,
              expectedToken: existing.verificationToken,
            });

            if (!dnsResult.verified) {
              return HttpServerResponse.jsonUnsafe({
                domain: existing.domain,
                reason:
                  dnsResult.reason ??
                  `Add a DNS TXT record on ${existing.domain} (or _peal-sso-verify.${existing.domain}) containing "${existing.verificationToken}"`,
                txtHost: `_peal-sso-verify.${existing.domain}`,
                verificationToken: existing.verificationToken,
                verified: false,
              });
            }

            const updated: EnterpriseSamlRecord = {
              ...existing,
              domainVerified: true,
            };

            let registrationError: string | null = null;
            if (
              updated.enabled &&
              updated.certificate.length > 0 &&
              (updated.entryPoint ?? "").length > 0
            ) {
              const regOutcome = yield* betterAuth
                .registerSamlProvider({
                  acsUrl: updated.acsUrl,
                  certificate: updated.certificate,
                  domain: updated.domain,
                  domainVerified: true,
                  entityId: updated.entityId,
                  entryPoint: updated.entryPoint ?? "",
                  issuer: updated.issuer,
                  ownerUserId: owner.userId,
                  providerId: updated.providerId,
                  workspaceId,
                })
                .pipe(
                  Effect.as(null as string | null),
                  Effect.catch((error) => Effect.succeed(error.reason)),
                );
              if (regOutcome !== null) {
                registrationError = regOutcome;
                yield* betterAuth
                  .disableSamlProvider(updated.providerId)
                  .pipe(orUnavailableResponse(CHANGE_UNFINISHED));
              }
            } else {
              yield* betterAuth
                .disableSamlProvider(updated.providerId)
                .pipe(orUnavailableResponse(CHANGE_UNFINISHED));
            }

            yield* store.upsertSamlConfig(updated).pipe(orUnavailableResponse(CHANGE_UNFINISHED));

            if (!existing.domainVerified) {
              yield* recordOwnerAudit({
                action: "security.saml.domain_verified",
                category: "auth",
                metadata: { domain: updated.domain, verified: true },
                store,
                targetId: updated.providerId,
                userId: owner.userId,
                workspaceId,
              });
            }

            return HttpServerResponse.jsonUnsafe({
              ...(registrationError !== null ? { registrationWarning: registrationError } : {}),
              domain: updated.domain,
              saml: updated,
              verified: true,
            });
          }),
        );
      }).pipe(
        Effect.catch((response) => Effect.succeed(response)),
        withRouteServices,
      ),
    );

    yield* router.add("POST", "/api/enterprise/:workspaceId/scim/toggle", (request) =>
      Effect.gen(function* () {
        const params = yield* HttpRouter.params;
        const workspaceId = params["workspaceId"] ?? "";
        const owner = yield* requireHumanOwnerActor(request.headers, workspaceId);
        const body = yield* readBoundedJsonBody(request, ScimToggleBodySchema);

        return yield* changeSettings(
          workspaceId,
          Effect.gen(function* () {
            if (body.enabled) {
              yield* requireVerifiedDomain(workspaceId);
            }
            const existingRow = yield* store
              .getScimConfig(workspaceId)
              .pipe(orUnavailableResponse(SETTINGS_UNAVAILABLE));
            const existing = existingRow ?? defaultScimConfig(workspaceId, config.apiUrl);

            const updated: EnterpriseScimRecord = {
              ...existing,
              enabled: body.enabled,
            };

            yield* store.upsertScimConfig(updated).pipe(orUnavailableResponse(CHANGE_UNFINISHED));

            if (existingRow === null || existingRow.enabled !== updated.enabled) {
              yield* recordOwnerAudit({
                action: updated.enabled ? "security.scim.enabled" : "security.scim.disabled",
                category: "auth",
                metadata: { enabled: updated.enabled },
                store,
                targetId: updated.connectionId,
                userId: owner.userId,
                workspaceId,
              });
            }

            return HttpServerResponse.jsonUnsafe({
              scim: {
                connectionId: updated.connectionId,
                enabled: updated.enabled,
                endpointUrl: updated.endpointUrl,
                lastSyncedAt: updated.lastSyncedAt,
                syncedMembersCount: updated.syncedMembersCount,
                tokenPrefix: updated.tokenPrefix,
              },
            });
          }),
        );
      }).pipe(
        Effect.catch((response) => Effect.succeed(response)),
        withRouteServices,
      ),
    );

    yield* router.add("POST", "/api/enterprise/:workspaceId/scim/rotate-token", (request) =>
      Effect.gen(function* () {
        const params = yield* HttpRouter.params;
        const workspaceId = params["workspaceId"] ?? "";
        const owner = yield* requireHumanOwnerActor(request.headers, workspaceId);

        return yield* answerOnce(
          { caller: owner.userId, payload: null, request, scope: workspaceId },
          changeSettings(
            workspaceId,
            Effect.gen(function* () {
              yield* requireVerifiedDomain(workspaceId);
              const existingRow = yield* store
                .getScimConfig(workspaceId)
                .pipe(orUnavailableResponse(SETTINGS_UNAVAILABLE));
              const existing = existingRow ?? defaultScimConfig(workspaceId, config.apiUrl);

              const rawToken = `peal_scim_${randomTokenHex(24)}`;
              const tokenHash = yield* sha256Hex(rawToken);
              const tokenPrefix = `${rawToken.slice(0, 18)}••••`;
              const nowMs = yield* Clock.currentTimeMillis;
              const nowIso = DateTime.formatIso(DateTime.makeUnsafe(nowMs));

              const updated: EnterpriseScimRecord = {
                ...existing,
                enabled: true,
                lastSyncedAt: nowIso,
                tokenHash,
                tokenPrefix,
              };

              yield* store.upsertScimConfig(updated).pipe(orUnavailableResponse(CHANGE_UNFINISHED));

              yield* recordOwnerAudit({
                action: "security.scim.token_rotated",
                category: "keys",
                metadata: { tokenPrefix },
                store,
                targetId: updated.connectionId,
                userId: owner.userId,
                workspaceId,
              });

              return HttpServerResponse.jsonUnsafe({
                scim: {
                  connectionId: updated.connectionId,
                  enabled: updated.enabled,
                  endpointUrl: updated.endpointUrl,
                  lastSyncedAt: updated.lastSyncedAt,
                  syncedMembersCount: updated.syncedMembersCount,
                  tokenPrefix: updated.tokenPrefix,
                },
                token: rawToken,
              });
            }),
          ),
        );
      }).pipe(
        Effect.catch((response) => Effect.succeed(response)),
        withRouteServices,
      ),
    );

    yield* router.add("POST", "/api/enterprise/:workspaceId/oauth-apps", (request) =>
      Effect.gen(function* () {
        const params = yield* HttpRouter.params;
        const workspaceId = params["workspaceId"] ?? "";
        const owner = yield* requireHumanOwnerActor(request.headers, workspaceId);
        const body = yield* readBoundedJsonBody(request, CreateOAuthAppBodySchema);

        return yield* answerOnce(
          { caller: owner.userId, payload: body, request, scope: workspaceId },
          Effect.gen(function* () {
            const name = body.name.trim();
            const redirectUri = body.redirectUri.trim();

            if (name.length < 2 || !isValidOAuthRedirectUri(redirectUri)) {
              return HttpServerResponse.jsonUnsafe(
                {
                  error:
                    "OAuth app requires a name and a valid https:// (or http://localhost / http://127.0.0.1 / http://[::1]) redirect URI without credentials or fragments",
                },
                { status: 400 },
              );
            }

            const scopes = body.scopes.length > 0 ? body.scopes : ["workspace:read"];
            const invalidScope = scopes.find((scope) => !ALLOWED_OAUTH_SCOPE_SET.has(scope));

            if (invalidScope !== undefined) {
              return HttpServerResponse.jsonUnsafe(
                { error: `Unsupported OAuth scope "${invalidScope}"` },
                { status: 400 },
              );
            }
            const registered = yield* betterAuth
              .registerOAuthApp({ name, redirectUri, scopes })
              .pipe(orUnavailableResponse(CHANGE_UNFINISHED));

            const nowMs = yield* Clock.currentTimeMillis;
            const nowIso = DateTime.formatIso(DateTime.makeUnsafe(nowMs));
            const app: EnterpriseOAuthAppRecord = {
              clientId: registered.clientId,
              createdAtIso: nowIso,
              createdByUserId: owner.userId,
              id: `oapp_${randomTokenHex(8)}`,
              name,
              redirectUri,
              scopes,
              status: "active",
              workspaceId,
            };

            yield* store.createOAuthApp(app).pipe(
              Effect.tapError(() =>
                betterAuth
                  .revokeOAuthClient(registered.clientId)
                  .pipe(
                    Effect.catchCause((cause) =>
                      Effect.logError(
                        `Failed to revoke orphaned OAuth client "${registered.clientId}" after store.createOAuthApp failure`,
                        cause,
                      ),
                    ),
                  ),
              ),
              orUnavailableResponse(CHANGE_UNFINISHED),
            );

            yield* recordOwnerAudit({
              action: "oauth_app.created",
              category: "keys",
              metadata: { clientId: app.clientId, name: app.name, scopes },
              store,
              targetId: app.id,
              userId: owner.userId,
              workspaceId,
            });

            return HttpServerResponse.jsonUnsafe(
              {
                app,
                clientSecret: registered.clientSecret,
              },
              { status: 201 },
            );
          }),
        );
      }).pipe(
        Effect.catch((response) => Effect.succeed(response)),
        withRouteServices,
      ),
    );

    yield* router.add("POST", "/api/enterprise/:workspaceId/oauth-apps/:appId/revoke", (request) =>
      Effect.gen(function* () {
        const params = yield* HttpRouter.params;
        const workspaceId = params["workspaceId"] ?? "";
        const appId = params["appId"] ?? "";
        const owner = yield* requireHumanOwnerActor(request.headers, workspaceId);

        return yield* changeSettings(
          workspaceId,
          Effect.gen(function* () {
            const apps = yield* store
              .listOAuthApps(workspaceId)
              .pipe(orUnavailableResponse(SETTINGS_UNAVAILABLE));
            const existingApp = apps.find((entry) => entry.id === appId);
            if (existingApp === undefined) {
              return HttpServerResponse.jsonUnsafe(
                { error: "OAuth app not found in this workspace" },
                { status: 404 },
              );
            }

            yield* betterAuth
              .revokeOAuthClientStrict(existingApp.clientId)
              .pipe(orUnavailableResponse(CHANGE_UNFINISHED));
            yield* store
              .revokeOAuthApp(workspaceId, appId)
              .pipe(orUnavailableResponse(CHANGE_UNFINISHED));

            if (existingApp.status !== "revoked") {
              yield* recordOwnerAudit({
                action: "oauth_app.revoked",
                category: "keys",
                metadata: { appId, clientId: existingApp.clientId },
                store,
                targetId: appId,
                userId: owner.userId,
                workspaceId,
              });
            }

            return HttpServerResponse.jsonUnsafe({ appId, status: "revoked" });
          }),
        );
      }).pipe(
        Effect.catch((response) => Effect.succeed(response)),
        withRouteServices,
      ),
    );

    yield* router.add("DELETE", "/api/enterprise/:workspaceId/oauth-apps/:appId", (request) =>
      Effect.gen(function* () {
        const params = yield* HttpRouter.params;
        const workspaceId = params["workspaceId"] ?? "";
        const appId = params["appId"] ?? "";
        const owner = yield* requireHumanOwnerActor(request.headers, workspaceId);

        return yield* changeSettings(
          workspaceId,
          Effect.gen(function* () {
            const apps = yield* store
              .listOAuthApps(workspaceId)
              .pipe(orUnavailableResponse(SETTINGS_UNAVAILABLE));
            const existingApp = apps.find((entry) => entry.id === appId);
            if (existingApp === undefined) {
              return HttpServerResponse.jsonUnsafe(
                { error: "OAuth app not found in this workspace" },
                { status: 404 },
              );
            }

            yield* betterAuth
              .revokeOAuthClientStrict(existingApp.clientId)
              .pipe(orUnavailableResponse(CHANGE_UNFINISHED));
            yield* store
              .deleteOAuthApp(workspaceId, appId)
              .pipe(orUnavailableResponse(CHANGE_UNFINISHED));

            yield* recordOwnerAudit({
              action: "oauth_app.deleted",
              category: "keys",
              metadata: { appId, clientId: existingApp.clientId },
              store,
              targetId: appId,
              userId: owner.userId,
              workspaceId,
            });

            return HttpServerResponse.jsonUnsafe({ appId, deleted: true });
          }),
        );
      }).pipe(
        Effect.catch((response) => Effect.succeed(response)),
        withRouteServices,
      ),
    );

    // Grants given on the consent page: a person's own, and for owners every agent in the workspace.
    const listGrants = (owner: OAuthGrantOwner) =>
      betterAuth
        .listOAuthGrants(owner)
        .pipe(orUnavailableResponse(SETTINGS_UNAVAILABLE), Effect.map(oauthGrantsResponse));

    const revokeGrant = (
      grantId: string,
      { userId, owner }: { readonly userId: string; readonly owner: OAuthGrantOwner },
    ) =>
      // The second of two finds the grant gone, and records nothing.
      withLock(
        `oauth-grant:${grantId}`,
        Effect.gen(function* () {
          const revoked = yield* betterAuth
            .revokeOAuthGrant(grantId, owner)
            .pipe(orUnavailableResponse(CHANGE_UNFINISHED));
          if (revoked === null) {
            return HttpServerResponse.jsonUnsafe(
              { error: "Connected app not found" },
              { status: 404 },
            );
          }

          yield* recordOwnerAudit({
            action: "oauth_grant.revoked",
            category: "keys",
            metadata: { clientId: revoked.clientId, grantId },
            store,
            targetId: grantId,
            userId,
            workspaceId: revoked.workspaceId,
          });

          return HttpServerResponse.jsonUnsafe({ grantId, status: "revoked" });
        }),
      ).pipe(lockUnavailable);

    const workspaceGrantOwner = (request: HttpServerRequest.HttpServerRequest) =>
      Effect.gen(function* () {
        const params = yield* HttpRouter.params;
        const workspaceId = params["workspaceId"] ?? "";
        const { actor, isOwner, userId } = yield* requireWorkspaceMemberActor(
          request.headers,
          workspaceId,
        );
        if (actor._tag !== "Member" || actor.via._tag !== "Session") {
          return yield* Effect.fail(
            HttpServerResponse.jsonUnsafe(
              { error: "Interactive human session required" },
              { status: 403 },
            ),
          );
        }
        const owner: OAuthGrantOwner = isOwner ? { workspaceId } : { userId, workspaceId };

        return { grantId: params["grantId"] ?? "", owner, userId };
      });

    yield* router.add("GET", "/api/oauth-grants", (request) =>
      requireSignedInHumanActor(request.headers).pipe(
        Effect.flatMap(({ userId }) => listGrants({ userId })),
        Effect.catch((response) => Effect.succeed(response)),
        withRouteServices,
      ),
    );

    yield* router.add("DELETE", "/api/oauth-grants/:grantId", (request) =>
      Effect.gen(function* () {
        const params = yield* HttpRouter.params;
        const { userId } = yield* requireSignedInHumanActor(request.headers);

        return yield* revokeGrant(params["grantId"] ?? "", { userId, owner: { userId } });
      }).pipe(
        Effect.catch((response) => Effect.succeed(response)),
        withRouteServices,
      ),
    );

    yield* router.add("GET", "/api/enterprise/:workspaceId/oauth-grants", (request) =>
      workspaceGrantOwner(request).pipe(
        Effect.flatMap(({ owner }) => listGrants(owner)),
        Effect.catch((response) => Effect.succeed(response)),
        withRouteServices,
      ),
    );

    yield* router.add("DELETE", "/api/enterprise/:workspaceId/oauth-grants/:grantId", (request) =>
      workspaceGrantOwner(request).pipe(
        Effect.flatMap(({ grantId, owner, userId }) => revokeGrant(grantId, { userId, owner })),
        Effect.catch((response) => Effect.succeed(response)),
        withRouteServices,
      ),
    );

    yield* router.add("POST", "/api/enterprise/:workspaceId/api-keys", (request) =>
      Effect.gen(function* () {
        const params = yield* HttpRouter.params;
        const workspaceId = params["workspaceId"] ?? "";
        const owner = yield* requireHumanOwnerActor(request.headers, workspaceId);
        const body = yield* readBoundedJsonBody(request, CreateApiKeyBodySchema);

        return yield* answerOnce(
          { caller: owner.userId, payload: body, request, scope: workspaceId },
          Effect.gen(function* () {
            const name = body.name.trim();

            if (name.length < 2 || body.scopes.length === 0) {
              return HttpServerResponse.jsonUnsafe(
                { error: "API key requires a name (min 2 chars) and at least one valid scope" },
                { status: 400 },
              );
            }

            const keyId = `key_${randomTokenHex(8)}`;
            const rawSecret = `peal_sk_${randomTokenHex(24)}`;
            const secretHash = yield* sha256Hex(rawSecret);
            const prefix = `${rawSecret.slice(0, 14)}••••`;
            const nowMs = yield* Clock.currentTimeMillis;
            const createdAtIso = DateTime.formatIso(DateTime.makeUnsafe(nowMs));

            yield* store
              .saveApiKey({
                createdAtIso,
                id: keyId,
                lastUsedAtIso: null,
                name,
                prefix,
                revoked: false,
                role: "editor",
                scopes: [...body.scopes],
                secretHash,
                userId: owner.userId,
                workspaceId,
              })
              .pipe(orUnavailableResponse(CHANGE_UNFINISHED));

            yield* recordOwnerAudit({
              action: "api_key.created",
              category: "keys",
              metadata: { name, prefix, scopes: body.scopes },
              store,
              targetId: keyId,
              userId: owner.userId,
              workspaceId,
            });

            return HttpServerResponse.jsonUnsafe(
              {
                apiKey: {
                  createdAtIso,
                  id: keyId,
                  lastUsedAtIso: null,
                  name,
                  prefix,
                  scopes: [...body.scopes],
                },
                secret: rawSecret,
              },
              { status: 201 },
            );
          }),
        );
      }).pipe(
        Effect.catch((response) => Effect.succeed(response)),
        withRouteServices,
      ),
    );

    yield* router.add("DELETE", "/api/enterprise/:workspaceId/api-keys/:keyId", (request) =>
      Effect.gen(function* () {
        const params = yield* HttpRouter.params;
        const workspaceId = params["workspaceId"] ?? "";
        const keyId = params["keyId"] ?? "";
        const owner = yield* requireHumanOwnerActor(request.headers, workspaceId);

        return yield* changeSettings(
          workspaceId,
          Effect.gen(function* () {
            const existingKeys = yield* store
              .listApiKeys(workspaceId)
              .pipe(orUnavailableResponse(SETTINGS_UNAVAILABLE));

            if (!existingKeys.some((item) => item.id === keyId)) {
              return HttpServerResponse.jsonUnsafe(
                { error: "API key not found in this workspace" },
                { status: 404 },
              );
            }

            yield* auth
              .revokeApiKey(WorkspaceId.make(workspaceId), ApiKeyId.make(keyId))
              .pipe(orUnavailableResponse(CHANGE_UNFINISHED));

            yield* recordOwnerAudit({
              action: "api_key.revoked",
              category: "keys",
              metadata: { keyId },
              store,
              targetId: keyId,
              userId: owner.userId,
              workspaceId,
            });

            return HttpServerResponse.jsonUnsafe({ keyId, revoked: true });
          }),
        );
      }).pipe(
        Effect.catch((response) => Effect.succeed(response)),
        withRouteServices,
      ),
    );
  }),
);
