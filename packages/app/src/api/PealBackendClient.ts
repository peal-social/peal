import { AdNetwork } from "@peal/shared/Ads";
import { AnalyticsTimeSeries } from "@peal/shared/AnalyticsTimeSeries";
import type { CalendarDay } from "@peal/shared/CalendarDay";
import type { SocialLoginKind } from "@peal/shared/Platforms";
import { SocialPlatform } from "@peal/shared/Platforms";
import * as Effect from "effect/Effect";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as Headers from "effect/http/Headers";
import * as HttpBody from "effect/http/HttpBody";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { ReviewAnswer } from "../state/ReviewBatchDetail.ts";
import { stripTrailingSlashes } from "../state/WorkspaceData.ts";
import { configurePostHog, currentPostHogSessionHeader } from "../telemetry/PostHogClient.ts";
import type {} from "../vite-env.d.ts";
import { reviewAnswerLimitError } from "./InputLimits.ts";
import { sendKeyed } from "./RequestKeys.ts";

export type RemoteResult<T> =
  | { readonly data: T; readonly ok: true }
  | { readonly error: string; readonly ok: false; readonly status: number };

const ErrorBodySchema = Schema.Struct({
  error: Schema.optional(Schema.String),
  error_description: Schema.optional(Schema.String),
  message: Schema.optional(Schema.String),
});

const RuntimePublicConfigSchema = Schema.Struct({
  apiUrl: Schema.String,
  appUrl: Schema.String,
  billingEnabled: Schema.Boolean,
  posthogHost: Schema.String,
  posthogProxyPath: Schema.String,
  posthogPublicKey: Schema.NullOr(Schema.String),
  providers: Schema.Struct({
    github: Schema.Boolean,
    google: Schema.Boolean,
    saml: Schema.Boolean,
  }),
});

type RuntimePublicConfig = typeof RuntimePublicConfigSchema.Type;

const EnterpriseBackendSamlSchema = Schema.Struct({
  acsUrl: Schema.String,
  certificate: Schema.optional(Schema.String),
  domain: Schema.String,
  domainVerified: Schema.Boolean,
  enabled: Schema.Boolean,
  entityId: Schema.String,
  entryPoint: Schema.optional(Schema.String),
  issuer: Schema.optional(Schema.String),
  metadataUrl: Schema.String,
  providerId: Schema.optional(Schema.String),
  verificationToken: Schema.optional(Schema.String),
});

const EnterpriseBackendScimSchema = Schema.Struct({
  connectionId: Schema.String,
  enabled: Schema.Boolean,
  endpointUrl: Schema.String,
  lastSyncedAt: Schema.String,
  syncedMembersCount: Schema.Finite,
  tokenPrefix: Schema.String,
});

type EnterpriseBackendScim = typeof EnterpriseBackendScimSchema.Type;

const EnterpriseBackendOAuthAppSchema = Schema.Struct({
  clientId: Schema.String,
  createdAtIso: Schema.String,
  id: Schema.String,
  name: Schema.String,
  redirectUri: Schema.String,
  scopes: Schema.Array(Schema.String),
  status: Schema.Literals(["active", "revoked"]),
});

type EnterpriseBackendOAuthApp = typeof EnterpriseBackendOAuthAppSchema.Type;

/** An app or agent holding access that someone approved on the consent page. */
export const OAuthGrantRemoteSchema = Schema.Struct({
  clientId: Schema.String,
  clientName: Schema.String,
  createdAtIso: Schema.NullOr(Schema.String),
  id: Schema.String,
  memberEmail: Schema.String,
  scopes: Schema.Array(Schema.String),
  selfRegistered: Schema.Boolean,
  workspaceId: Schema.String,
});

export type OAuthGrantRemote = typeof OAuthGrantRemoteSchema.Type;

const OAuthGrantListSchema = Schema.Struct({ grants: Schema.Array(OAuthGrantRemoteSchema) });

/** Who asks for access, as the server reads it from the signed authorization request. */
export const OAuthConsentDetailsSchema = Schema.Struct({
  clientName: Schema.String,
  redirectHost: Schema.String,
  scopes: Schema.Array(Schema.String),
  selfRegistered: Schema.Boolean,
  workspaceIds: Schema.Array(Schema.String),
});

/** The accounts one sign-in reached, for the person to pick which to connect. */
export const AccountChoiceSchema = Schema.Struct({
  accounts: Schema.Array(
    Schema.Struct({
      connected: Schema.Boolean,
      /** The handle, or the ID of an ad account. */
      detail: Schema.String,
      displayName: Schema.String,
      externalAccountId: Schema.String,
    }),
  ),
  cancelUrl: Schema.String,
  provider: Schema.Literals(["facebook", "google", "instagram", "linkedin", "meta"]),
});

export type AccountChoice = typeof AccountChoiceSchema.Type;

export type OAuthConsentDetails = typeof OAuthConsentDetailsSchema.Type;

const EnterpriseBackendAuditEventSchema = Schema.Struct({
  action: Schema.String,
  actorId: Schema.String,
  actorKind: Schema.Literals(["human", "agent", "system"]),
  actorLabel: Schema.String,
  category: Schema.Literals(["ads", "auth", "keys", "connections", "workspace"]),
  createdAtIso: Schema.String,
  id: Schema.String,
  ipAddress: Schema.String,
  targetId: Schema.String,
});

const EnterpriseBackendDeveloperLogSchema = Schema.Struct({
  createdAtIso: Schema.String,
  endpoint: Schema.String,
  id: Schema.String,
  kind: Schema.Literals(["api", "webhook"]),
  latencyMs: Schema.Finite,
  method: Schema.String,
  requestSummary: Schema.String,
  responseSummary: Schema.String,
  statusCode: Schema.Finite,
});

const EnterpriseBackendApiKeySchema = Schema.Struct({
  createdAtIso: Schema.String,
  id: Schema.String,
  lastUsedAtIso: Schema.NullOr(Schema.String),
  name: Schema.String,
  prefix: Schema.String,
  scopes: Schema.Array(Schema.String),
});

const EnterpriseBackendMemberSchema = Schema.Struct({
  email: Schema.String,
  id: Schema.String,
  name: Schema.String,
});

type EnterpriseBackendApiKey = typeof EnterpriseBackendApiKeySchema.Type;

export const EnterpriseBackendStateSchema = Schema.Struct({
  apiKeys: Schema.optional(Schema.Array(EnterpriseBackendApiKeySchema)),
  auditLogs: Schema.Array(EnterpriseBackendAuditEventSchema),
  boughtAsBusiness: Schema.optional(Schema.Boolean),
  developerLogs: Schema.Array(EnterpriseBackendDeveloperLogSchema),
  freeAllowanceTaken: Schema.optional(Schema.Boolean),
  members: Schema.optional(Schema.Array(EnterpriseBackendMemberSchema)),
  oauthApps: Schema.Array(EnterpriseBackendOAuthAppSchema),
  saml: EnterpriseBackendSamlSchema,
  scim: EnterpriseBackendScimSchema,
});

export type EnterpriseBackendState = typeof EnterpriseBackendStateSchema.Type;

const SamlSaveResponseSchema = Schema.Struct({
  registrationWarning: Schema.optional(Schema.String),
  saml: EnterpriseBackendSamlSchema,
});

const SamlVerifyDomainResponseSchema = Schema.Struct({
  domain: Schema.String,
  reason: Schema.optional(Schema.String),
  saml: Schema.optional(EnterpriseBackendSamlSchema),
  txtHost: Schema.optional(Schema.String),
  verificationToken: Schema.optional(Schema.String),
  verified: Schema.Boolean,
});

type SamlVerifyDomainResponse = typeof SamlVerifyDomainResponseSchema.Type;

const ScimToggleResponseSchema = Schema.Struct({
  scim: EnterpriseBackendScimSchema,
});

const ScimRotateResponseSchema = Schema.Struct({
  scim: EnterpriseBackendScimSchema,
  token: Schema.String,
});

const RegisterOAuthAppResponseSchema = Schema.Struct({
  app: EnterpriseBackendOAuthAppSchema,
  clientSecret: Schema.NullOr(Schema.String),
});

const CreateApiKeyResponseSchema = Schema.Struct({
  apiKey: EnterpriseBackendApiKeySchema,
  secret: Schema.String,
});

const WorkspaceMediaAssetRemoteSchema = Schema.Struct({
  byteSize: Schema.Finite,
  contentType: Schema.String,
  createdAtIso: Schema.String,
  fileName: Schema.String,
  id: Schema.String,
  objectKey: Schema.String,
  publicUrl: Schema.String,
});

const WorkspaceMediaListResponseSchema = Schema.Struct({
  mediaAssets: Schema.Array(WorkspaceMediaAssetRemoteSchema),
});

export type WorkspaceMediaAssetRemote = typeof WorkspaceMediaAssetRemoteSchema.Type;

const PresignResponseSchema = Schema.Struct({
  headers: Schema.Record(Schema.String, Schema.String),
  mediaAssetId: Schema.String,
  objectKey: Schema.optional(Schema.String),
  publicUrl: Schema.String,
  uploadUrl: Schema.String,
});

const AuthSignInResponseSchema = Schema.Struct({
  redirect: Schema.optional(Schema.Boolean),
  token: Schema.optional(Schema.NullOr(Schema.String)),
  twoFactorRedirect: Schema.optional(Schema.Boolean),
  url: Schema.optional(Schema.String),
  user: Schema.optional(
    Schema.Struct({
      email: Schema.String,
      id: Schema.optional(Schema.String),
      name: Schema.String,
    }),
  ),
});

const RedirectUrlResponseSchema = Schema.Struct({
  redirect: Schema.optional(Schema.Boolean),
  redirectURI: Schema.optional(Schema.String),
  url: Schema.optional(Schema.String),
});

const OkAckSchema = Schema.Unknown;

const BrowserSessionResponseSchema = Schema.Struct({
  authenticated: Schema.Boolean,
  currentSessionId: Schema.optional(Schema.NullOr(Schema.String)),
  currentSessionToken: Schema.optional(Schema.NullOr(Schema.String)),
  linkedProviders: Schema.optional(Schema.Array(Schema.String)),
  user: Schema.NullOr(
    Schema.Struct({
      email: Schema.String,
      emailVerified: Schema.optional(Schema.Boolean),
      id: Schema.String,
      name: Schema.String,
      twoFactorEnabled: Schema.Boolean,
    }),
  ),
  workspaces: Schema.Array(
    Schema.Struct({
      id: Schema.String,
      role: Schema.String,
    }),
  ),
});

export type BrowserSessionState = typeof BrowserSessionResponseSchema.Type;

const BootstrapWorkspaceResponseSchema = Schema.Struct({
  billingEnabled: Schema.Boolean,
  name: Schema.String,
  role: Schema.String,
  slug: Schema.String,
  timeZone: Schema.String,
  workspaceId: Schema.String,
});

type BootstrapWorkspaceResponse = typeof BootstrapWorkspaceResponseSchema.Type;

const BillingUrlResponseSchema = Schema.Struct({
  sessionId: Schema.optional(Schema.String),
  url: Schema.NullOr(Schema.String),
});

const BillingWithdrawResponseSchema = Schema.Struct({
  acknowledgedEmail: Schema.String,
  emailDelivered: Schema.Boolean,
  planTier: Schema.String,
  referenceId: Schema.String,
  refundedAmountFormatted: Schema.optional(Schema.String),
  refundedCents: Schema.Finite,
  refundIds: Schema.Array(Schema.String),
  subscriptionId: Schema.String,
  withdrawnAtIso: Schema.String,
});

export const LinkedInLoginKind = Schema.Literals(["linkedinProfile", "linkedinPage"]);
export type LinkedInLoginKind = typeof LinkedInLoginKind.Type;

export const isLinkedInLoginKind = (
  value: SocialLoginKind | null | undefined,
): value is LinkedInLoginKind => value === "linkedinProfile" || value === "linkedinPage";

const OAuthProviderEntrySchema = Schema.Struct({
  configured: Schema.Boolean,
  firstCommentEnabled: Schema.optional(Schema.Boolean),
  locationTaggingEnabled: Schema.optional(Schema.Boolean),
  mode: Schema.String,
  pagesConfigured: Schema.optional(Schema.Boolean),
  profileConfigured: Schema.optional(Schema.Boolean),
});

const AdProviderEntrySchema = Schema.Struct({
  configured: Schema.Boolean,
  developerTokenConfigured: Schema.Boolean,
});

export const OAuthProvidersResponseSchema = Schema.Struct({
  ads: Schema.Struct({
    google: AdProviderEntrySchema,
    meta: AdProviderEntrySchema,
    // Absent on servers older than the TikTok Ads release.
    tiktok: Schema.optionalKey(AdProviderEntrySchema),
  }),
  social: Schema.Struct({
    bluesky: OAuthProviderEntrySchema,
    facebook: OAuthProviderEntrySchema,
    instagram: OAuthProviderEntrySchema,
    linkedin: OAuthProviderEntrySchema,
    threads: OAuthProviderEntrySchema,
    tiktok: OAuthProviderEntrySchema,
    x: OAuthProviderEntrySchema,
    youtube: OAuthProviderEntrySchema,
  }),
});

export type OAuthProvidersStatus = typeof OAuthProvidersResponseSchema.Type;

export const isTikTokAdsConfigured = (
  providers: OAuthProvidersStatus | null | undefined,
): boolean => providers?.ads.tiktok?.configured === true;

const OAuthStartResponseSchema = Schema.Struct({
  authorizationUrl: Schema.String,
  state: Schema.String,
});

const BlueskyConnectResponseSchema = Schema.Struct({
  did: Schema.String,
  displayName: Schema.String,
  handle: Schema.String,
  platform: Schema.Literal("bluesky"),
  socialAccountId: Schema.String,
});

export const ByoXAppResponseSchema = Schema.Struct({
  clientId: Schema.optional(Schema.NullOr(Schema.String)),
  configured: Schema.Boolean,
  connectionsOnOtherClient: Schema.optional(Schema.Finite),
  updatedAtIso: Schema.optional(Schema.NullOr(Schema.String)),
});

type ByoXAppState = typeof ByoXAppResponseSchema.Type;

const CreateReviewBatchResponseSchema = Schema.Struct({
  expiresAtIso: Schema.String,
  reviewBatchId: Schema.String,
  reviewUrl: Schema.String,
  token: Schema.String,
});

const CreateConnectLinkResponseSchema = Schema.Struct({
  connectLinkId: Schema.String,
  connectUrl: Schema.String,
  expiresAtIso: Schema.String,
  token: Schema.String,
});

const PublicReviewMediaSchema = Schema.Struct({
  altText: Schema.optional(Schema.NullOr(Schema.String)),
  contentType: Schema.optional(Schema.NullOr(Schema.String)),
  dimensions: Schema.optional(Schema.NullOr(Schema.String)),
  fileName: Schema.optional(Schema.NullOr(Schema.String)),
  id: Schema.String,
  publicUrl: Schema.optional(Schema.NullOr(Schema.String)),
});

const PublicReviewPartSchema = Schema.Struct({
  altTextByMediaId: Schema.optional(Schema.Record(Schema.String, Schema.String)),
  mediaIds: Schema.Array(Schema.String),
  text: Schema.String,
});

const PublicReviewPostSchema = Schema.Struct({
  contentDigest: Schema.optional(Schema.String),
  media: Schema.optional(Schema.Array(PublicReviewMediaSchema)),
  partCount: Schema.Finite,
  parts: Schema.optional(Schema.Array(PublicReviewPartSchema)),
  postId: Schema.String,
  previewText: Schema.String,
  scheduledAt: Schema.NullOr(Schema.String),
  status: Schema.String,
  targetCount: Schema.Finite,
  targets: Schema.optional(
    Schema.Array(
      Schema.Struct({
        accountHandle: Schema.optional(Schema.String),
        accountName: Schema.optional(Schema.String),
        firstComment: Schema.optional(Schema.String),
        // Read without a schema, so a setting this version doesn't know is still shown.
        options: Schema.optional(Schema.Record(Schema.String, Schema.Json)),
        overrideParts: Schema.optional(Schema.Array(PublicReviewPartSchema)),
        platform: SocialPlatform,
        socialAccountId: Schema.String,
        targetId: Schema.String,
      }),
    ),
  ),
  timeZone: Schema.optional(Schema.NullOr(Schema.String)),
  title: Schema.optional(Schema.String),
});

const PublicReviewBatchResponseSchema = Schema.Struct({
  expiresAtIso: Schema.String,
  /** Each file once. A post names its files by id, with its own alt text. */
  media: Schema.optional(Schema.Array(PublicReviewMediaSchema)),
  posts: Schema.Array(PublicReviewPostSchema),
  reviewBatchId: Schema.String,
  timeZone: Schema.optional(Schema.NullOr(Schema.String)),
  title: Schema.String,
  workspaceId: Schema.String,
});

export type PublicReviewBatchPayload = typeof PublicReviewBatchResponseSchema.Type;

const PublicConnectLinkResponseSchema = Schema.Struct({
  allowedAdNetworks: Schema.Array(AdNetwork),
  allowedPlatforms: Schema.Array(SocialPlatform),
  connectLinkId: Schema.String,
  expiresAtIso: Schema.String,
  label: Schema.String,
  maxUses: Schema.Finite,
  workspaceId: Schema.String,
});

export type PublicConnectLinkPayload = typeof PublicConnectLinkResponseSchema.Type;

const BetterAuthSessionItemSchema = Schema.Struct({
  createdAt: Schema.optional(Schema.String),
  expiresAt: Schema.optional(Schema.String),
  id: Schema.optional(Schema.String),
  ipAddress: Schema.optional(Schema.NullOr(Schema.String)),
  token: Schema.String,
  updatedAt: Schema.optional(Schema.String),
  userAgent: Schema.optional(Schema.NullOr(Schema.String)),
});

export type BetterAuthSessionItem = typeof BetterAuthSessionItemSchema.Type;

const BetterAuthTwoFactorEnableResponseSchema = Schema.Struct({
  backupCodes: Schema.optional(Schema.Array(Schema.String)),
  totpURI: Schema.optional(Schema.String),
});

const BetterAuthBackupCodesResponseSchema = Schema.Struct({
  backupCodes: Schema.optional(Schema.Array(Schema.String)),
});

const AUTH_COOKIE_SESSION_KEY = "peal.v2.authCookieActive";
let activeWorkspaceHeaderId = "";
let authCookieSessionMemory = false;

const normalizeOrigin = (raw: string | undefined): string =>
  stripTrailingSlashes((raw ?? "").trim());

const envApiBaseUrl = (): string => normalizeOrigin(import.meta.env.VITE_PEAL_API_URL);

const envAppBaseUrl = (): string => normalizeOrigin(import.meta.env.VITE_PEAL_APP_URL);

let runtimeApiBaseUrl = "";
let runtimeAppBaseUrl = "";

const resolveApiBaseUrl = (): string => {
  if (runtimeApiBaseUrl.length > 0) {
    return runtimeApiBaseUrl;
  }

  const fromEnv = envApiBaseUrl();
  if (fromEnv.length > 0) {
    return fromEnv;
  }

  return "";
};

const resolveAppBaseUrl = (): string => {
  if (runtimeAppBaseUrl.length > 0) {
    return runtimeAppBaseUrl;
  }

  const fromEnv = envAppBaseUrl();
  if (fromEnv.length > 0) {
    return fromEnv;
  }

  const browserOrigin = globalThis.window?.location?.origin ?? "";
  if (browserOrigin.length > 0 && browserOrigin !== "null") {
    return normalizeOrigin(browserOrigin);
  }

  return "https://app.peal.social";
};

export const apiUrl = (path: string): string => {
  if (/^https?:\/\//u.test(path)) {
    return path;
  }

  const normalizedPath = path.startsWith("/") ? path : `/${path}`;
  const base = resolveApiBaseUrl();

  return base.length > 0 ? `${base}${normalizedPath}` : normalizedPath;
};

export const appUrl = (path: string): string => {
  const normalizedPath = path.startsWith("/") ? path : `/${path}`;

  return `${resolveAppBaseUrl()}${normalizedPath}`;
};

export const mcpEndpointForRuntime = (): string => {
  const apiBase = resolveApiBaseUrl();

  return apiBase.length > 0 ? `${apiBase}/api/mcp` : `${resolveAppBaseUrl()}/api/mcp`;
};

export const hostDisplayForRuntime = (): string => {
  const base = resolveAppBaseUrl();

  try {
    return new URL(base).host;
  } catch {
    return "app.peal.social";
  }
};

export const setActiveBackendWorkspaceId = (workspaceId: string): void => {
  activeWorkspaceHeaderId = workspaceId;
};

const isCookieSessionActive = (): boolean => {
  if (authCookieSessionMemory) {
    return true;
  }

  try {
    return globalThis.window?.sessionStorage?.getItem(AUTH_COOKIE_SESSION_KEY) === "1";
  } catch {
    return false;
  }
};

const setCookieSessionActive = (active: boolean): void => {
  authCookieSessionMemory = active;

  try {
    if (active) {
      globalThis.window?.sessionStorage?.setItem(AUTH_COOKIE_SESSION_KEY, "1");
    } else {
      globalThis.window?.sessionStorage?.removeItem(AUTH_COOKIE_SESSION_KEY);
    }
  } catch {
    // Ignore storage quota / privacy mode restrictions.
  }
};

export const isLiveBrowserSession = (): boolean => {
  const protocol = globalThis.window?.location?.protocol ?? "";

  return /^https?:$/u.test(protocol);
};

export const defaultApiHeaders = (workspaceId?: string): Headers.Headers => {
  let headers = Headers.fromInput({
    "content-type": "application/json",
    ...currentPostHogSessionHeader(),
  });
  const workspace = workspaceId ?? activeWorkspaceHeaderId;

  if (workspace.length > 0) {
    headers = Headers.set(headers, "x-peal-workspace-id", workspace);
  }

  // Local dev opt-in only; dot-access `import.meta.env.DEV` guarantees Vite strips this branch from production bundles.
  if (import.meta.env.DEV && !isCookieSessionActive()) {
    const devBearer = import.meta.env.VITE_PEAL_DEV_BEARER_TOKEN?.trim() ?? "";
    if (devBearer.length > 0) {
      headers = Headers.set(headers, "authorization", `Bearer ${devBearer}`);
    }
  }

  return headers;
};

/**
 * Browser HTTP client layer for Peal API requests:
 * - Passes `credentials: "include"` so split-origin `app.peal.social` -> `api.peal.social` carries Better Auth cookies.
 * - Disables trace propagation headers (`b3`/`traceparent`) so CORS preflights strictly match server `allowedHeaders`.
 */
export const BrowserApiHttpLayer = FetchHttpClient.layer.pipe(
  Layer.provide(Layer.succeed(FetchHttpClient.RequestInit, { credentials: "include" })),
  Layer.provide(Layer.succeed(HttpClient.TracerPropagationEnabled, false)),
);

const ExternalUploadHttpLayer = FetchHttpClient.layer.pipe(
  Layer.provide(Layer.succeed(HttpClient.TracerPropagationEnabled, false)),
);

/** What to say about an answer that carries no message of its own. */
const plainStatusError = (status: number): string =>
  status >= 500
    ? `Something went wrong on our side (HTTP ${String(status)}). Try again.`
    : `Peal refused this request (HTTP ${String(status)}).`;

const extractErrorFromParsedBody = (
  parsed: Option.Option<typeof ErrorBodySchema.Type>,
  status: number,
) => {
  if (Option.isSome(parsed)) {
    const candidate = parsed.value.error ?? parsed.value.message ?? parsed.value.error_description;
    if (candidate !== undefined && candidate.trim().length > 0) {
      return candidate.trim();
    }
  }

  return plainStatusError(status);
};

const runBrowserRequestResult = <A>(
  makeRequest: () => HttpClientRequest.HttpClientRequest,
  schema: Schema.Decoder<A, never>,
): Promise<RemoteResult<A>> => {
  if (!isLiveBrowserSession()) {
    return Promise.resolve({
      error: "Offline non-browser environment",
      ok: false,
      status: 0,
    });
  }

  const program = Effect.gen(function* () {
    const client = yield* HttpClient.HttpClient;
    const response = yield* client.execute(makeRequest());

    if (response.status < 200 || response.status >= 300) {
      const errorBody = yield* response.json.pipe(Effect.orElseSucceed(() => null));
      const fallbackText =
        errorBody === null ? yield* response.text.pipe(Effect.orElseSucceed(() => "")) : "";
      const message =
        errorBody !== null
          ? extractErrorFromParsedBody(
              Schema.decodeUnknownOption(ErrorBodySchema)(errorBody),
              response.status,
            )
          : fallbackText.trim() || plainStatusError(response.status);

      return {
        error: message,
        ok: false as const,
        status: response.status,
      };
    }

    const body =
      response.status === 204 ? {} : yield* response.json.pipe(Effect.orElseSucceed(() => ({})));
    const decoded = yield* Schema.decodeEffect(schema)(body).pipe(
      Effect.map((data) => ({ data, ok: true as const })),
      Effect.orElseSucceed(() => ({
        error: "Received an unexpected response format from the Peal API server.",
        ok: false as const,
        status: response.status,
      })),
    );

    return decoded;
  }).pipe(
    Effect.provide(BrowserApiHttpLayer),
    Effect.orElseSucceed(() => ({
      error: "Peal can't be reached. Check your connection and try again.",
      ok: false as const,
      status: 0,
    })),
  );

  return Effect.runPromise(program);
};

const runBrowserRequest = async <A>(
  makeRequest: () => HttpClientRequest.HttpClientRequest,
  schema: Schema.Decoder<A, never>,
): Promise<A | null> => {
  const result = await runBrowserRequestResult(makeRequest, schema);

  return result.ok ? result.data : null;
};

const postAuthJson = <A, Body>(
  path: string,
  body: Body,
  schema: Schema.Decoder<A, never>,
  extraHeaders?: Readonly<Record<string, string>>,
): Promise<RemoteResult<A>> =>
  runBrowserRequestResult(() => {
    const request = HttpClientRequest.post(apiUrl(path)).pipe(
      HttpClientRequest.setHeader("content-type", "application/json"),
      HttpClientRequest.bodyJsonUnsafe(body),
    );

    return extraHeaders !== undefined
      ? HttpClientRequest.setHeaders(request, extraHeaders)
      : request;
  }, schema);

const workspaceRequest = <A, Body = never>(
  workspaceId: string,
  {
    body,
    method,
    path,
    schema,
  }: {
    readonly body?: Body | undefined;
    readonly method: "DELETE" | "GET" | "POST" | "PUT";
    readonly path: string;
    readonly schema: Schema.Decoder<A, never>;
  },
  idempotencyKey?: string,
): Promise<RemoteResult<A>> =>
  runBrowserRequestResult(() => {
    const url = apiUrl(path);
    let base: HttpClientRequest.HttpClientRequest;
    if (method === "GET") {
      base = HttpClientRequest.get(url);
    } else if (method === "PUT") {
      base = HttpClientRequest.put(url);
    } else if (method === "DELETE") {
      base = HttpClientRequest.delete(url);
    } else {
      base = HttpClientRequest.post(url);
    }

    const withHeaders = base.pipe(
      HttpClientRequest.setHeaders(defaultApiHeaders(workspaceId)),
      HttpClientRequest.setHeaders(
        idempotencyKey === undefined ? {} : { "idempotency-key": idempotencyKey },
      ),
    );

    return body === undefined
      ? withHeaders
      : withHeaders.pipe(HttpClientRequest.bodyJsonUnsafe(body));
  }, schema);

/** A workspace request that changes something, and does it once however often it is clicked. */
const workspaceChange = <A, Body = never>(
  workspaceId: string,
  request: {
    readonly body?: Body | undefined;
    readonly method: "DELETE" | "POST" | "PUT";
    readonly path: string;
    readonly schema: Schema.Decoder<A, never>;
  },
): Promise<RemoteResult<A>> =>
  sendKeyed({ body: request.body, method: request.method, path: request.path }, (key) =>
    workspaceRequest(workspaceId, request, key),
  );

let cachedRuntimeConfigPromise: Promise<RuntimePublicConfig | null> | null = null;

/** Resets cached runtime API/App origin overrides (used by tests to avoid cross-test state leaks). */
export const resetRuntimeConfig = (): void => {
  cachedRuntimeConfigPromise = null;
  runtimeApiBaseUrl = "";
  runtimeAppBaseUrl = "";
};

/**
 * Fetches `/api/config` once per page load, locks runtime API/App origins for split-origin deployments,
 * and stores the first-party EU PostHog relay configuration when `POSTHOG_PUBLIC_KEY` is configured on
 * the server (PostHog itself stays unloaded until the signed-in user grants consent).
 */
export const bootRuntimeConfig = (): Promise<RuntimePublicConfig | null> => {
  if (cachedRuntimeConfigPromise !== null) {
    return cachedRuntimeConfigPromise;
  }

  cachedRuntimeConfigPromise = (async () => {
    const configUrl =
      resolveApiBaseUrl().length > 0 ? apiUrl("/api/config") : appUrl("/api/config");
    const config = await runBrowserRequest(
      () => HttpClientRequest.get(configUrl),
      RuntimePublicConfigSchema,
    );

    if (config === null) {
      cachedRuntimeConfigPromise = null;
      return null;
    }

    if (config.apiUrl.trim().length > 0 && envApiBaseUrl().length === 0) {
      runtimeApiBaseUrl = normalizeOrigin(config.apiUrl);
    }
    if (config.appUrl.trim().length > 0 && envAppBaseUrl().length === 0) {
      runtimeAppBaseUrl = normalizeOrigin(config.appUrl);
    }

    if (config.posthogPublicKey !== null) {
      const normalizedProxy = stripTrailingSlashes(config.posthogProxyPath);
      const relayHost = normalizedProxy.startsWith("/")
        ? `${apiUrl(normalizedProxy)}/`
        : `${normalizedProxy}/`;
      configurePostHog({
        apiKey: config.posthogPublicKey,
        relayHost,
      });
    }

    return config;
  })();

  return cachedRuntimeConfigPromise;
};

export const fetchOAuthProvidersRemote = (): Promise<OAuthProvidersStatus | null> =>
  runBrowserRequest(
    () => HttpClientRequest.get(apiUrl("/api/oauth/providers")),
    OAuthProvidersResponseSchema,
  );

export const fetchEnterpriseState = (workspaceId: string): Promise<EnterpriseBackendState | null> =>
  runBrowserRequest(
    () =>
      HttpClientRequest.get(
        apiUrl(`/api/enterprise/${encodeURIComponent(workspaceId)}/state`),
      ).pipe(HttpClientRequest.setHeaders(defaultApiHeaders(workspaceId))),
    EnterpriseBackendStateSchema,
  );

export const fetchWorkspaceMediaRemote = async (
  workspaceId: string,
): Promise<readonly WorkspaceMediaAssetRemote[] | null> => {
  const result = await runBrowserRequest(
    () =>
      HttpClientRequest.get(apiUrl(`/api/media/${encodeURIComponent(workspaceId)}`)).pipe(
        HttpClientRequest.setHeaders(defaultApiHeaders(workspaceId)),
      ),
    WorkspaceMediaListResponseSchema,
  );

  return result === null ? null : result.mediaAssets;
};

/** Most files one lookup by ID may ask for. */
const maxMediaLookupIds = 100;

/** Finds media files by ID, including ones too old for `fetchWorkspaceMediaRemote`. */
export const fetchMediaByIdRemote = async (
  workspaceId: string,
  mediaIds: readonly string[],
): Promise<readonly WorkspaceMediaAssetRemote[] | null> => {
  const batches = Array.from(
    { length: Math.ceil(mediaIds.length / maxMediaLookupIds) },
    (_, index) => mediaIds.slice(index * maxMediaLookupIds, (index + 1) * maxMediaLookupIds),
  );
  const results = await Promise.all(
    batches.map((ids) =>
      runBrowserRequest(
        () =>
          HttpClientRequest.get(
            apiUrl(
              `/api/media/${encodeURIComponent(workspaceId)}?ids=${encodeURIComponent(ids.join(","))}`,
            ),
          ).pipe(HttpClientRequest.setHeaders(defaultApiHeaders(workspaceId))),
        WorkspaceMediaListResponseSchema,
      ),
    ),
  );

  return results.some((result) => result === null)
    ? null
    : results.flatMap((result) => result?.mediaAssets ?? []);
};

export const saveSamlConfigRemote = (
  workspaceId: string,
  body: {
    readonly certificate?: string;
    readonly domain: string;
    readonly enabled: boolean;
    readonly entityId?: string;
    readonly entryPoint?: string;
    readonly issuer?: string;
    readonly metadataUrl: string;
  },
): Promise<RemoteResult<typeof SamlSaveResponseSchema.Type>> =>
  workspaceChange(workspaceId, {
    body,
    method: "PUT",
    path: `/api/enterprise/${encodeURIComponent(workspaceId)}/saml`,
    schema: SamlSaveResponseSchema,
  });

export const verifySamlDomainRemote = (
  workspaceId: string,
): Promise<RemoteResult<SamlVerifyDomainResponse>> =>
  workspaceChange(workspaceId, {
    method: "POST",
    path: `/api/enterprise/${encodeURIComponent(workspaceId)}/saml/verify-domain`,
    schema: SamlVerifyDomainResponseSchema,
  });

export const toggleScimRemote = (
  workspaceId: string,
  enabled: boolean,
): Promise<RemoteResult<{ readonly scim: EnterpriseBackendScim }>> =>
  workspaceChange(workspaceId, {
    body: { enabled },
    method: "POST",
    path: `/api/enterprise/${encodeURIComponent(workspaceId)}/scim/toggle`,
    schema: ScimToggleResponseSchema,
  });

export const rotateScimTokenRemote = (
  workspaceId: string,
): Promise<RemoteResult<{ readonly scim: EnterpriseBackendScim; readonly token: string }>> =>
  workspaceChange(workspaceId, {
    method: "POST",
    path: `/api/enterprise/${encodeURIComponent(workspaceId)}/scim/rotate-token`,
    schema: ScimRotateResponseSchema,
  });

export const registerOAuthAppRemote = (
  workspaceId: string,
  body: { readonly name: string; readonly redirectUri: string; readonly scopes: readonly string[] },
): Promise<
  RemoteResult<{
    readonly app: EnterpriseBackendOAuthApp;
    readonly clientSecret: string | null;
  }>
> =>
  workspaceChange(workspaceId, {
    body,
    method: "POST",
    path: `/api/enterprise/${encodeURIComponent(workspaceId)}/oauth-apps`,
    schema: RegisterOAuthAppResponseSchema,
  });

export const revokeOAuthAppRemote = (
  workspaceId: string,
  appId: string,
): Promise<RemoteResult<unknown>> =>
  workspaceChange(workspaceId, {
    method: "POST",
    path: `/api/enterprise/${encodeURIComponent(workspaceId)}/oauth-apps/${encodeURIComponent(appId)}/revoke`,
    schema: OkAckSchema,
  });

export const deleteOAuthAppRemote = (
  workspaceId: string,
  appId: string,
): Promise<RemoteResult<unknown>> =>
  workspaceChange(workspaceId, {
    method: "DELETE",
    path: `/api/enterprise/${encodeURIComponent(workspaceId)}/oauth-apps/${encodeURIComponent(appId)}`,
    schema: OkAckSchema,
  });

export const createApiKeyRemote = (
  workspaceId: string,
  body: { readonly name: string; readonly scopes: readonly string[] },
): Promise<
  RemoteResult<{
    readonly apiKey: EnterpriseBackendApiKey;
    readonly secret: string;
  }>
> =>
  workspaceChange(workspaceId, {
    body,
    method: "POST",
    path: `/api/enterprise/${encodeURIComponent(workspaceId)}/api-keys`,
    schema: CreateApiKeyResponseSchema,
  });

export const revokeApiKeyRemote = (
  workspaceId: string,
  keyId: string,
): Promise<RemoteResult<unknown>> =>
  workspaceChange(workspaceId, {
    method: "DELETE",
    path: `/api/enterprise/${encodeURIComponent(workspaceId)}/api-keys/${encodeURIComponent(keyId)}`,
    schema: OkAckSchema,
  });

export const bootstrapWorkspaceRemote = (body: {
  readonly name: string;
  readonly slug: string;
  readonly timeZone?: string;
}): Promise<RemoteResult<BootstrapWorkspaceResponse>> =>
  workspaceChange("", {
    body,
    method: "POST",
    path: "/api/workspaces/bootstrap",
    schema: BootstrapWorkspaceResponseSchema,
  });

export const startBillingCheckoutRemote = (
  workspaceId: string,
  body: {
    readonly cancelUrl?: string;
    readonly successUrl?: string;
    readonly termsAcceptedVersion?: string;
    readonly tier: "pro" | "agency" | "scale";
  },
): Promise<RemoteResult<typeof BillingUrlResponseSchema.Type>> =>
  workspaceChange(workspaceId, {
    body,
    method: "POST",
    path: `/api/billing/${encodeURIComponent(workspaceId)}/checkout`,
    schema: BillingUrlResponseSchema,
  });

export const saveKeptAccountsRemote = (
  workspaceId: string,
  accountIds: readonly string[],
): Promise<RemoteResult<unknown>> =>
  workspaceChange(workspaceId, {
    body: { accountIds },
    method: "POST",
    path: `/api/billing/${encodeURIComponent(workspaceId)}/keep-accounts`,
    schema: OkAckSchema,
  });

export const openBillingPortalRemote = (
  workspaceId: string,
  returnUrl?: string,
): Promise<RemoteResult<typeof BillingUrlResponseSchema.Type>> =>
  workspaceChange(workspaceId, {
    body: returnUrl !== undefined ? { returnUrl } : {},
    method: "POST",
    path: `/api/billing/${encodeURIComponent(workspaceId)}/portal`,
    schema: BillingUrlResponseSchema,
  });

export const withdrawBillingContractRemote = (
  workspaceId: string,
  body: {
    readonly consumerEmail: string;
    readonly consumerName: string;
  },
): Promise<RemoteResult<typeof BillingWithdrawResponseSchema.Type>> =>
  workspaceChange(workspaceId, {
    body,
    method: "POST",
    path: `/api/billing/${encodeURIComponent(workspaceId)}/withdraw`,
    schema: BillingWithdrawResponseSchema,
  });

export const startSocialOAuthRemote = (
  workspaceId: string,
  platform: SocialPlatform,
  returnTo?: string,
  loginKind?: LinkedInLoginKind,
): Promise<RemoteResult<{ readonly authorizationUrl: string; readonly state: string }>> =>
  workspaceChange(workspaceId, {
    body: {
      ...(loginKind !== undefined ? { loginKind } : {}),
      ...(returnTo !== undefined ? { returnTo } : {}),
    },
    method: "POST",
    path: `/api/oauth/${encodeURIComponent(workspaceId)}/social/${platform}/start`,
    schema: OAuthStartResponseSchema,
  });

export const connectBlueskyRemote = (
  workspaceId: string,
  body: { readonly appPassword: string; readonly identifier: string; readonly serviceUrl?: string },
): Promise<RemoteResult<typeof BlueskyConnectResponseSchema.Type>> =>
  workspaceChange(workspaceId, {
    body,
    method: "POST",
    path: `/api/oauth/${encodeURIComponent(workspaceId)}/social/bluesky/connect`,
    schema: BlueskyConnectResponseSchema,
  });

export const getByoXAppRemote = (workspaceId: string): Promise<ByoXAppState | null> =>
  runBrowserRequest(
    () =>
      HttpClientRequest.get(
        apiUrl(`/api/oauth/${encodeURIComponent(workspaceId)}/social/x/byo-app`),
      ).pipe(HttpClientRequest.setHeaders(defaultApiHeaders(workspaceId))),
    ByoXAppResponseSchema,
  );

export const saveByoXAppRemote = (
  workspaceId: string,
  body: { readonly clientId: string; readonly clientSecret: string },
): Promise<RemoteResult<ByoXAppState>> =>
  workspaceChange(workspaceId, {
    body,
    method: "PUT",
    path: `/api/oauth/${encodeURIComponent(workspaceId)}/social/x/byo-app`,
    schema: ByoXAppResponseSchema,
  });

export const deleteByoXAppRemote = (workspaceId: string): Promise<RemoteResult<ByoXAppState>> =>
  workspaceChange(workspaceId, {
    method: "DELETE",
    path: `/api/oauth/${encodeURIComponent(workspaceId)}/social/x/byo-app`,
    schema: ByoXAppResponseSchema,
  });

export const startAdOAuthRemote = (
  workspaceId: string,
  network: AdNetwork,
  returnTo?: string,
): Promise<RemoteResult<{ readonly authorizationUrl: string; readonly state: string }>> =>
  workspaceChange(workspaceId, {
    body: returnTo !== undefined ? { returnTo } : {},
    method: "POST",
    path: `/api/oauth/${encodeURIComponent(workspaceId)}/ads/${network}/start`,
    schema: OAuthStartResponseSchema,
  });

export const createReviewBatchRemote = (
  workspaceId: string,
  body: {
    readonly expiresInDays?: number;
    readonly postIds: readonly string[];
    readonly recipientEmail?: string;
    readonly title: string;
  },
): Promise<RemoteResult<typeof CreateReviewBatchResponseSchema.Type>> =>
  workspaceChange(workspaceId, {
    body,
    method: "POST",
    path: `/api/workspaces/${encodeURIComponent(workspaceId)}/review-batches`,
    schema: CreateReviewBatchResponseSchema,
  });

const ReviewBatchDetailResponseSchema = Schema.Struct({
  decisions: Schema.Record(Schema.String, ReviewAnswer),
  /** `null` when the link is closed, or when this person can't share it. */
  reviewUrl: Schema.NullOr(Schema.String),
});

/** A review batch with every answer in full, and the link that was sent to the client. */
export const fetchReviewBatchDetailRemote = (
  workspaceId: string,
  reviewBatchId: string,
): Promise<RemoteResult<typeof ReviewBatchDetailResponseSchema.Type>> =>
  runBrowserRequestResult(
    () =>
      HttpClientRequest.get(
        apiUrl(
          `/api/workspaces/${encodeURIComponent(workspaceId)}/review-batches/${encodeURIComponent(reviewBatchId)}`,
        ),
      ).pipe(HttpClientRequest.setHeaders(defaultApiHeaders(workspaceId))),
    ReviewBatchDetailResponseSchema,
  );

const AnalyticsTimeSeriesResponseSchema = Schema.Struct({ data: AnalyticsTimeSeries });

/** Daily results between two days, for organic posts or for ads. */
export const fetchAnalyticsTimeSeriesRemote = (
  workspaceId: string,
  query: {
    readonly from: CalendarDay;
    readonly scope: "organic" | "paid";
    readonly to: CalendarDay;
  },
): Promise<RemoteResult<{ readonly data: AnalyticsTimeSeries }>> =>
  runBrowserRequestResult(
    () =>
      HttpClientRequest.get(apiUrl("/v1/analytics/timeseries")).pipe(
        HttpClientRequest.setUrlParams({ from: query.from, scope: query.scope, to: query.to }),
        HttpClientRequest.setHeaders(defaultApiHeaders(workspaceId)),
      ),
    AnalyticsTimeSeriesResponseSchema,
  );

export const createConnectLinkRemote = (
  workspaceId: string,
  body: {
    readonly allowedAdNetworks: readonly AdNetwork[];
    readonly allowedPlatforms: readonly SocialPlatform[];
    readonly expiresInDays?: number;
    readonly label: string;
    readonly maxUses?: number;
  },
): Promise<RemoteResult<typeof CreateConnectLinkResponseSchema.Type>> =>
  workspaceChange(workspaceId, {
    body,
    method: "POST",
    path: `/api/workspaces/${encodeURIComponent(workspaceId)}/connect-links`,
    schema: CreateConnectLinkResponseSchema,
  });

export const fetchPublicReviewBatchRemote = (
  token: string,
): Promise<RemoteResult<PublicReviewBatchPayload>> =>
  runBrowserRequestResult(
    () => HttpClientRequest.get(apiUrl(`/api/public/review/${encodeURIComponent(token)}`)),
    PublicReviewBatchResponseSchema,
  );

export const submitPublicReviewDecisionRemote = (
  token: string,
  body: {
    readonly comment?: string | null;
    readonly contentDigest: string;
    readonly decision: "approved" | "changesRequested";
    readonly postId: string;
    readonly reviewerName: string;
  },
): Promise<RemoteResult<unknown>> => {
  const limitError = reviewAnswerLimitError(body);
  if (limitError !== undefined) {
    return Promise.resolve({ error: limitError, ok: false, status: 400 });
  }

  return runBrowserRequestResult(
    () =>
      HttpClientRequest.post(
        apiUrl(`/api/public/review/${encodeURIComponent(token)}/decisions`),
      ).pipe(
        HttpClientRequest.setHeader("content-type", "application/json"),
        HttpClientRequest.bodyJsonUnsafe(body),
      ),
    OkAckSchema,
  );
};

export const fetchPublicConnectLinkRemote = (
  token: string,
): Promise<RemoteResult<PublicConnectLinkPayload>> =>
  runBrowserRequestResult(
    () => HttpClientRequest.get(apiUrl(`/api/public/connect/${encodeURIComponent(token)}`)),
    PublicConnectLinkResponseSchema,
  );

/** Starts a sign-in from a connect link, where there is no session to send. */
const startPublicConnect = (
  path: string,
  body?: { readonly loginKind: LinkedInLoginKind },
): Promise<RemoteResult<{ readonly authorizationUrl: string; readonly state: string }>> =>
  sendKeyed({ body, method: "POST", path }, (key) =>
    runBrowserRequestResult(() => {
      const request = HttpClientRequest.post(apiUrl(path)).pipe(
        HttpClientRequest.setHeader("idempotency-key", key),
      );

      return body === undefined
        ? request
        : request.pipe(
            HttpClientRequest.setHeader("content-type", "application/json"),
            HttpClientRequest.bodyJsonUnsafe(body),
          );
    }, OAuthStartResponseSchema),
  );

export const startPublicConnectSocialRemote = (
  token: string,
  platform: SocialPlatform,
  loginKind?: LinkedInLoginKind,
): Promise<RemoteResult<{ readonly authorizationUrl: string; readonly state: string }>> =>
  startPublicConnect(
    `/api/public/connect/${encodeURIComponent(token)}/social/${platform}/start`,
    loginKind === undefined ? undefined : { loginKind },
  );

export const startPublicConnectAdRemote = (
  token: string,
  network: AdNetwork,
): Promise<RemoteResult<{ readonly authorizationUrl: string; readonly state: string }>> =>
  startPublicConnect(`/api/public/connect/${encodeURIComponent(token)}/ads/${network}/start`);

interface PresignedUploadOutcome {
  readonly byteSize: number;
  readonly filename: string;
  readonly mediaAssetId: string;
  readonly mimeType: string;
  readonly objectKey: string;
  readonly publicUrl: string;
}

const SENTINEL_API_ORIGIN = "https://peal.invalid";

const isRelativeApiPath = (rawUrl: string): boolean => {
  if (!rawUrl.startsWith("/") || rawUrl.startsWith("//") || rawUrl.startsWith("/\\")) {
    return false;
  }

  const parsed = URL.parse(rawUrl, SENTINEL_API_ORIGIN);

  return parsed !== null && parsed.origin === SENTINEL_API_ORIGIN;
};

export const isApiOriginUrl = (rawUrl: string): boolean => {
  if (rawUrl.startsWith("/")) {
    return isRelativeApiPath(rawUrl);
  }

  const parsed = URL.parse(rawUrl);
  if (parsed === null) {
    return false;
  }

  const base = resolveApiBaseUrl();
  const expectedBase = base.length > 0 ? base : (globalThis.window?.location?.origin ?? "");
  const expected =
    expectedBase.length > 0 && expectedBase !== "null" ? URL.parse(expectedBase) : null;

  return expected !== null && parsed.origin === expected.origin;
};

/**
 * Presigns and directly streams untouched `File` bytes to S3/R2 EU (or local server storage)
 * without buffering the entire file via `file.arrayBuffer()`, preserving zero recompression.
 */
export const presignAndUploadMediaFile = async (
  workspaceId: string,
  file: File,
): Promise<RemoteResult<PresignedUploadOutcome>> => {
  const mimeType = file.type || "application/octet-stream";
  // Not keyed by its content: two files can share a name and a size.
  const presignedRes = await workspaceRequest(workspaceId, {
    body: {
      byteSize: file.size,
      filename: file.name,
      mimeType,
      workspaceId,
    },
    method: "POST",
    path: "/api/media/presign",
    schema: PresignResponseSchema,
  });

  if (!presignedRes.ok) {
    return presignedRes;
  }

  const presigned = presignedRes.data;
  const resolvedUploadUrl = isRelativeApiPath(presigned.uploadUrl)
    ? apiUrl(presigned.uploadUrl)
    : presigned.uploadUrl;
  const resolvedPublicUrl = isRelativeApiPath(presigned.publicUrl)
    ? apiUrl(presigned.publicUrl)
    : presigned.publicUrl;

  const safeHeaders: Record<string, string> = {};
  for (const [key, value] of Object.entries(presigned.headers)) {
    if (key.toLowerCase() !== "content-length") {
      safeHeaders[key] = value;
    }
  }
  safeHeaders["content-type"] = mimeType;

  const uploadLayer = isApiOriginUrl(presigned.uploadUrl)
    ? BrowserApiHttpLayer
    : ExternalUploadHttpLayer;

  const uploadResult = await Effect.runPromise(
    Effect.gen(function* () {
      const client = yield* HttpClient.HttpClient;
      const request = HttpClientRequest.put(resolvedUploadUrl).pipe(
        HttpClientRequest.setHeaders(Headers.fromInput(safeHeaders)),
        HttpClientRequest.setBody(
          HttpBody.raw(file, {
            contentLength: file.size,
            contentType: mimeType,
          }),
        ),
      );
      const response = yield* client.execute(request);

      if (response.status >= 200 && response.status < 300) {
        return { ok: true as const };
      }

      const body = yield* response.json.pipe(Effect.orElseSucceed(() => null));

      return {
        error:
          body !== null
            ? extractErrorFromParsedBody(
                Schema.decodeUnknownOption(ErrorBodySchema)(body),
                response.status,
              )
            : `Upload failed with HTTP ${String(response.status)}`,
        ok: false as const,
        status: response.status,
      };
    }).pipe(
      Effect.provide(uploadLayer),
      Effect.orElseSucceed(() => ({
        error: `Could not upload "${file.name}". Check file type, size limit, and server connection.`,
        ok: false as const,
        status: 0,
      })),
    ),
  );

  if (!uploadResult.ok) {
    return uploadResult;
  }

  return {
    data: {
      byteSize: file.size,
      filename: file.name,
      mediaAssetId: presigned.mediaAssetId,
      mimeType,
      objectKey:
        presigned.objectKey ??
        `workspaces/${workspaceId}/media/${presigned.mediaAssetId}/${file.name}`,
      publicUrl: resolvedPublicUrl,
    },
    ok: true,
  };
};

export const fetchBrowserSessionResultRemote = async (): Promise<
  RemoteResult<BrowserSessionState>
> => {
  const result = await runBrowserRequestResult(
    () => HttpClientRequest.get(apiUrl("/api/session")),
    BrowserSessionResponseSchema,
  );

  if (result.ok) {
    setCookieSessionActive(result.data.authenticated === true);
  } else if (result.status === 401) {
    setCookieSessionActive(false);
  }

  return result;
};

export const fetchBrowserSessionRemote = async (): Promise<BrowserSessionState | null> => {
  const result = await fetchBrowserSessionResultRemote();

  return result.ok ? result.data : null;
};

export const signInWithEmailRemote = async ({
  email,
  oauthQuery,
  password,
}: {
  readonly email: string;
  readonly oauthQuery?: string | undefined;
  readonly password: string;
}): Promise<RemoteResult<typeof AuthSignInResponseSchema.Type>> => {
  const trimmedOAuth = oauthQuery?.trim() ?? "";
  const result = await postAuthJson(
    "/api/auth/sign-in/email",
    {
      email,
      ...(trimmedOAuth.length > 0 ? { oauth_query: trimmedOAuth } : {}),
      password,
    },
    AuthSignInResponseSchema,
  );

  if (result.ok && (result.data.user !== undefined || result.data.redirect === true)) {
    setCookieSessionActive(true);
  }

  return result;
};

interface TwoFactorVerifyOptions {
  readonly oauthQuery?: string;
  /** Skips the code on this browser for 30 days. Off unless the person asks for it. */
  readonly trustDevice?: boolean;
}

export const verifyTwoFactorTotpRemote = async (
  code: string,
  { oauthQuery, trustDevice = false }: TwoFactorVerifyOptions = {},
): Promise<RemoteResult<typeof AuthSignInResponseSchema.Type>> => {
  const trimmedOAuth = oauthQuery?.trim() ?? "";
  const result = await postAuthJson(
    "/api/auth/two-factor/verify-totp",
    {
      code,
      ...(trimmedOAuth.length > 0 ? { oauth_query: trimmedOAuth } : {}),
      trustDevice,
    },
    AuthSignInResponseSchema,
  );

  if (result.ok) {
    setCookieSessionActive(true);
  }

  return result;
};

export const verifyTwoFactorBackupCodeRemote = async (
  code: string,
  { oauthQuery, trustDevice = false }: TwoFactorVerifyOptions = {},
): Promise<RemoteResult<typeof AuthSignInResponseSchema.Type>> => {
  const trimmedOAuth = oauthQuery?.trim() ?? "";
  const result = await postAuthJson(
    "/api/auth/two-factor/verify-backup-code",
    {
      code,
      ...(trimmedOAuth.length > 0 ? { oauth_query: trimmedOAuth } : {}),
      trustDevice,
    },
    AuthSignInResponseSchema,
  );

  if (result.ok) {
    setCookieSessionActive(true);
  }

  return result;
};

export const signUpWithEmailRemote = async ({
  callbackURL,
  email,
  name,
  oauthQuery,
  password,
  termsAcceptedVersion,
}: {
  readonly callbackURL?: string | undefined;
  readonly email: string;
  readonly name: string;
  readonly oauthQuery?: string | undefined;
  readonly password: string;
  readonly termsAcceptedVersion?: string | undefined;
}): Promise<RemoteResult<typeof AuthSignInResponseSchema.Type>> => {
  const trimmedOAuth = oauthQuery?.trim() ?? "";
  const trimmedTermsVersion = termsAcceptedVersion?.trim() ?? "";
  const result = await postAuthJson(
    "/api/auth/sign-up/email",
    {
      ...(callbackURL !== undefined ? { callbackURL } : {}),
      email,
      name,
      ...(trimmedOAuth.length > 0 ? { oauth_query: trimmedOAuth } : {}),
      password,
    },
    AuthSignInResponseSchema,
    trimmedTermsVersion.length > 0 ? { "x-peal-terms-version": trimmedTermsVersion } : undefined,
  );

  if (
    result.ok &&
    ((result.data.token !== null &&
      result.data.token !== undefined &&
      result.data.token.length > 0) ||
      result.data.redirect === true)
  ) {
    setCookieSessionActive(true);
  }

  return result;
};

export const initiateSocialSignInRemote = (
  provider: "google" | "github",
  {
    callbackURL,
    oauthQuery,
  }: { readonly callbackURL: string; readonly oauthQuery?: string | undefined },
): Promise<RemoteResult<typeof RedirectUrlResponseSchema.Type>> => {
  const trimmedOAuth = oauthQuery?.trim() ?? "";

  return postAuthJson(
    "/api/auth/sign-in/social",
    {
      callbackURL,
      ...(trimmedOAuth.length > 0 ? { oauth_query: trimmedOAuth } : {}),
      provider,
    },
    RedirectUrlResponseSchema,
  );
};

/** Adds a provider to the account that is signed in. Signing in with it would open another account. */
export const initiateSocialLinkRemote = (
  provider: "google" | "github",
  callbackURL: string,
): Promise<RemoteResult<typeof RedirectUrlResponseSchema.Type>> =>
  postAuthJson(
    "/api/auth/link-social",
    { callbackURL, errorCallbackURL: callbackURL, provider },
    RedirectUrlResponseSchema,
  );

export const initiateSamlSsoRemote = (
  domain: string,
  {
    callbackURL,
    oauthQuery,
  }: { readonly callbackURL: string; readonly oauthQuery?: string | undefined },
): Promise<RemoteResult<typeof RedirectUrlResponseSchema.Type>> => {
  const trimmedOAuth = oauthQuery?.trim() ?? "";

  return postAuthJson(
    "/api/auth/sign-in/sso",
    {
      callbackURL,
      domain,
      ...(trimmedOAuth.length > 0 ? { oauth_query: trimmedOAuth } : {}),
    },
    RedirectUrlResponseSchema,
  );
};

export const continueOAuthAuthorizeRemote = (
  oauthQuery: string,
): Promise<RemoteResult<typeof RedirectUrlResponseSchema.Type>> =>
  postAuthJson("/api/auth/oauth2/continue", { oauth_query: oauthQuery }, RedirectUrlResponseSchema);

export const fetchOAuthConsentDetailsRemote = (
  oauthQuery: string,
): Promise<RemoteResult<OAuthConsentDetails>> =>
  postAuthJson(
    "/api/auth/oauth2/consent-details",
    { oauth_query: oauthQuery },
    OAuthConsentDetailsSchema,
  );

export const submitOAuthConsentRemote = ({
  accept,
  oauthQuery,
  workspaceId,
}: {
  readonly accept: boolean;
  readonly oauthQuery: string;
  readonly workspaceId: string;
}): Promise<RemoteResult<typeof RedirectUrlResponseSchema.Type>> =>
  postAuthJson(
    "/api/auth/oauth2/consent",
    { accept, oauth_query: oauthQuery, ...(accept ? { workspace_id: workspaceId } : {}) },
    RedirectUrlResponseSchema,
  );

const ACCOUNT_CHOICE_PATH = "/api/oauth/choice";

/** Opens a page of its own, so it first has to learn where the API is. */
export const fetchAccountChoiceRemote = async (): Promise<RemoteResult<AccountChoice>> => {
  await bootRuntimeConfig();

  return await runBrowserRequestResult(
    () => HttpClientRequest.get(apiUrl(ACCOUNT_CHOICE_PATH)),
    AccountChoiceSchema,
  );
};

export const connectChosenAccountRemote = (
  externalAccountId: string,
): Promise<RemoteResult<{ readonly redirectUrl: string }>> =>
  postAuthJson(
    ACCOUNT_CHOICE_PATH,
    { externalAccountId },
    Schema.Struct({ redirectUrl: Schema.String }),
  );

const oauthGrantsPath = (workspaceId: string): string =>
  workspaceId.length === 0
    ? "/api/oauth-grants"
    : `/api/enterprise/${encodeURIComponent(workspaceId)}/oauth-grants`;

/** Lists a workspace's connected apps, or the signed-in person's own when `workspaceId` is empty. */
export const fetchOAuthGrantsRemote = (
  workspaceId: string,
): Promise<RemoteResult<{ readonly grants: readonly OAuthGrantRemote[] }>> =>
  workspaceRequest(workspaceId, {
    method: "GET",
    path: oauthGrantsPath(workspaceId),
    schema: OAuthGrantListSchema,
  });

export const revokeOAuthGrantRemote = (
  workspaceId: string,
  grantId: string,
): Promise<RemoteResult<unknown>> =>
  workspaceChange(workspaceId, {
    method: "DELETE",
    path: `${oauthGrantsPath(workspaceId)}/${encodeURIComponent(grantId)}`,
    schema: OkAckSchema,
  });

export const updateAccountProfileRemote = (name: string): Promise<RemoteResult<unknown>> =>
  postAuthJson("/api/auth/update-user", { name }, OkAckSchema);

export const changeAccountEmailRemote = (
  newEmail: string,
  callbackURL: string,
): Promise<RemoteResult<unknown>> =>
  postAuthJson("/api/auth/change-email", { callbackURL, newEmail }, OkAckSchema);

export const listAccountSessionsRemote = (): Promise<readonly BetterAuthSessionItem[] | null> =>
  runBrowserRequest(
    () => HttpClientRequest.get(apiUrl("/api/auth/list-sessions")),
    Schema.Array(BetterAuthSessionItemSchema),
  );

export const revokeAccountSessionRemote = (token: string): Promise<RemoteResult<unknown>> =>
  postAuthJson("/api/auth/revoke-session", { token }, OkAckSchema);

export const revokeOtherAccountSessionsRemote = (): Promise<RemoteResult<unknown>> =>
  postAuthJson("/api/auth/revoke-other-sessions", {}, OkAckSchema);

export const enableTwoFactorRemote = (
  password: string,
): Promise<RemoteResult<typeof BetterAuthTwoFactorEnableResponseSchema.Type>> =>
  postAuthJson(
    "/api/auth/two-factor/enable",
    { password },
    BetterAuthTwoFactorEnableResponseSchema,
  );

export const disableTwoFactorRemote = (password: string): Promise<RemoteResult<unknown>> =>
  postAuthJson("/api/auth/two-factor/disable", { password }, OkAckSchema);

export const generateBackupCodesRemote = (
  password: string,
): Promise<RemoteResult<typeof BetterAuthBackupCodesResponseSchema.Type>> =>
  postAuthJson(
    "/api/auth/two-factor/generate-backup-codes",
    { password },
    BetterAuthBackupCodesResponseSchema,
  );

export const deleteUserAccountRemote = (password?: string): Promise<RemoteResult<unknown>> =>
  postAuthJson("/api/auth/delete-user", password !== undefined ? { password } : {}, OkAckSchema);

export const signOutRemote = async (): Promise<RemoteResult<unknown>> => {
  const result = await postAuthJson("/api/auth/sign-out", {}, OkAckSchema);
  if (result.ok || result.status === 401) {
    setCookieSessionActive(false);
  }

  return result;
};

const TestWebhookDeliveryResponseSchema = Schema.Struct({
  data: Schema.Struct({
    deliveryId: Schema.String,
    endpointId: Schema.String,
    eventType: Schema.String,
    status: Schema.Literals(["queued", "delivered", "failed"]),
    statusCode: Schema.NullOr(Schema.Int),
  }),
});

export const sendTestWebhookRemote = (
  workspaceId: string,
  {
    endpointId,
    eventType = "post.published",
  }: { readonly endpointId: string; readonly eventType?: string | undefined },
): Promise<RemoteResult<typeof TestWebhookDeliveryResponseSchema.Type>> =>
  workspaceChange(workspaceId, {
    body: { eventType },
    method: "POST",
    path: `/v1/webhooks/endpoints/${encodeURIComponent(endpointId)}/test`,
    schema: TestWebhookDeliveryResponseSchema,
  });

export const TikTokCreatorInfoSchema = Schema.Struct({
  canPost: Schema.Boolean,
  cannotPostReason: Schema.optional(Schema.NullOr(Schema.String)),
  commentDisabled: Schema.Boolean,
  creatorNickname: Schema.NullOr(Schema.String),
  creatorUsername: Schema.NullOr(Schema.String),
  duetDisabled: Schema.Boolean,
  maxVideoPostDurationSec: Schema.NullOr(Schema.Finite),
  privacyLevelOptions: Schema.Array(Schema.String),
  stitchDisabled: Schema.Boolean,
});

const TikTokCreatorInfoResponseSchema = Schema.Struct({
  creatorInfo: TikTokCreatorInfoSchema,
});

export const ThreadsPlaceSchema = Schema.Struct({
  address: Schema.String,
  id: Schema.String,
  name: Schema.String,
});
export type ThreadsPlace = typeof ThreadsPlaceSchema.Type;

const ThreadsPlacesResponseSchema = Schema.Struct({ places: Schema.Array(ThreadsPlaceSchema) });

export const fetchThreadsPlacesRemote = (
  workspaceId: string,
  { query, socialAccountId }: { readonly query: string; readonly socialAccountId: string },
): Promise<RemoteResult<typeof ThreadsPlacesResponseSchema.Type>> =>
  workspaceRequest(workspaceId, {
    method: "GET",
    path: `/api/oauth/${encodeURIComponent(workspaceId)}/social/${encodeURIComponent(socialAccountId)}/threads/places?q=${encodeURIComponent(query)}`,
    schema: ThreadsPlacesResponseSchema,
  });

export const fetchTikTokCreatorInfoRemote = (
  workspaceId: string,
  socialAccountId: string,
): Promise<RemoteResult<typeof TikTokCreatorInfoResponseSchema.Type>> =>
  workspaceRequest(workspaceId, {
    method: "GET",
    path: `/api/oauth/${encodeURIComponent(workspaceId)}/social/${encodeURIComponent(socialAccountId)}/tiktok/creator-info`,
    schema: TikTokCreatorInfoResponseSchema,
  });
