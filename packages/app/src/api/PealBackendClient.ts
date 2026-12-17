import * as DomainEffectUI from "@alchemy.run/domain/EffectUI";
import { PealApi } from "@peal/domain";
import { AdNetwork } from "@peal/shared/Ads";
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
import { pealDomainUi } from "../persistence/DomainClients.ts";
import { stripTrailingSlashes } from "../state/WorkspaceData.ts";
import { currentPostHogSessionHeader, initPostHog } from "../telemetry/PostHogClient.ts";
import type {} from "../vite-env.d.ts";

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

export type RuntimePublicConfig = typeof RuntimePublicConfigSchema.Type;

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

export type EnterpriseBackendSaml = typeof EnterpriseBackendSamlSchema.Type;

const EnterpriseBackendScimSchema = Schema.Struct({
  connectionId: Schema.String,
  enabled: Schema.Boolean,
  endpointUrl: Schema.String,
  lastSyncedAt: Schema.String,
  syncedMembersCount: Schema.Finite,
  tokenPrefix: Schema.String,
});

export type EnterpriseBackendScim = typeof EnterpriseBackendScimSchema.Type;

const EnterpriseBackendOAuthAppSchema = Schema.Struct({
  clientId: Schema.String,
  createdAtIso: Schema.String,
  id: Schema.String,
  name: Schema.String,
  redirectUri: Schema.String,
  scopes: Schema.Array(Schema.String),
  status: Schema.Literals(["active", "revoked"]),
});

export type EnterpriseBackendOAuthApp = typeof EnterpriseBackendOAuthAppSchema.Type;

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

export type EnterpriseBackendAuditEvent = typeof EnterpriseBackendAuditEventSchema.Type;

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

export type EnterpriseBackendDeveloperLog = typeof EnterpriseBackendDeveloperLogSchema.Type;

const EnterpriseBackendApiKeySchema = Schema.Struct({
  createdAtIso: Schema.String,
  id: Schema.String,
  lastUsedAtIso: Schema.NullOr(Schema.String),
  name: Schema.String,
  prefix: Schema.String,
  scopes: Schema.Array(Schema.String),
});

export type EnterpriseBackendApiKey = typeof EnterpriseBackendApiKeySchema.Type;

export const EnterpriseBackendStateSchema = Schema.Struct({
  apiKeys: Schema.optional(Schema.Array(EnterpriseBackendApiKeySchema)),
  auditLogs: Schema.Array(EnterpriseBackendAuditEventSchema),
  developerLogs: Schema.Array(EnterpriseBackendDeveloperLogSchema),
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

export type SamlVerifyDomainResponse = typeof SamlVerifyDomainResponseSchema.Type;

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

export type BootstrapWorkspaceResponse = typeof BootstrapWorkspaceResponseSchema.Type;

const BillingUrlResponseSchema = Schema.Struct({
  sessionId: Schema.optional(Schema.String),
  url: Schema.NullOr(Schema.String),
});

const OAuthProviderEntrySchema = Schema.Struct({
  configured: Schema.Boolean,
  mode: Schema.String,
});

const AdProviderEntrySchema = Schema.Struct({
  configured: Schema.Boolean,
  developerTokenConfigured: Schema.Boolean,
});

const OAuthProvidersResponseSchema = Schema.Struct({
  ads: Schema.Struct({
    google: AdProviderEntrySchema,
    meta: AdProviderEntrySchema,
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

const ByoXAppResponseSchema = Schema.Struct({
  clientId: Schema.optional(Schema.NullOr(Schema.String)),
  configured: Schema.Boolean,
  updatedAtIso: Schema.optional(Schema.NullOr(Schema.String)),
});

export type ByoXAppState = typeof ByoXAppResponseSchema.Type;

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

const PublicReviewPostSchema = Schema.Struct({
  partCount: Schema.Finite,
  parts: Schema.optional(
    Schema.Array(
      Schema.Struct({
        mediaIds: Schema.Array(Schema.String),
        text: Schema.String,
      }),
    ),
  ),
  postId: Schema.String,
  previewText: Schema.String,
  scheduledAt: Schema.NullOr(Schema.String),
  status: Schema.String,
  targetCount: Schema.Finite,
  targets: Schema.optional(
    Schema.Array(
      Schema.Struct({
        platform: SocialPlatform,
        socialAccountId: Schema.String,
        targetId: Schema.String,
      }),
    ),
  ),
});

const PublicReviewBatchResponseSchema = Schema.Struct({
  expiresAtIso: Schema.String,
  posts: Schema.Array(PublicReviewPostSchema),
  reviewBatchId: Schema.String,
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

export const resolveApiBaseUrl = (): string => {
  if (runtimeApiBaseUrl.length > 0) {
    return runtimeApiBaseUrl;
  }

  const fromEnv = envApiBaseUrl();
  if (fromEnv.length > 0) {
    return fromEnv;
  }

  return "";
};

export const resolveAppBaseUrl = (): string => {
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

export const getActiveBackendWorkspaceId = (): string => activeWorkspaceHeaderId;

export const isCookieSessionActive = (): boolean => {
  if (authCookieSessionMemory) {
    return true;
  }

  try {
    return globalThis.window?.sessionStorage?.getItem(AUTH_COOKIE_SESSION_KEY) === "1";
  } catch {
    return false;
  }
};

export const setCookieSessionActive = (active: boolean): void => {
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
  const ws = workspaceId ?? activeWorkspaceHeaderId;

  if (ws.length > 0) {
    headers = Headers.set(headers, "x-peal-workspace-id", ws);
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

/**
 * Live `@alchemy.run/domain/EffectUI` RPC layer talking to `/rpc` (or split-origin `VITE_PEAL_API_URL/rpc`),
 * automatically injecting `x-peal-workspace-id`, `x-posthog-session-id`, and `credentials: "include"`.
 */
export const LiveDomainUiLayer = Layer.suspend(() =>
  pealDomainUi.layer.pipe(
    Layer.provide(
      Layer.succeed(DomainEffectUI.CommandHeaders, {
        get: () => Effect.sync(() => defaultApiHeaders()),
      }),
    ),
    Layer.provide(PealApi.layerClientHttp(apiUrl("/rpc"))),
    Layer.provide(BrowserApiHttpLayer),
  ),
);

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

  return `Request failed with HTTP ${String(status)}`;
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
          : fallbackText.trim() || `Request failed with HTTP ${String(response.status)}`;

      return {
        error: message,
        ok: false as const,
        status: response.status,
      };
    }

    if (response.status === 204) {
      const decoded = yield* Schema.decodeEffect(schema)({});

      return { data: decoded, ok: true as const };
    }

    const body = yield* response.json.pipe(Effect.orElseSucceed(() => ({})));
    const decoded = yield* Schema.decodeEffect(schema)(body);

    return { data: decoded, ok: true as const };
  }).pipe(
    Effect.provide(BrowserApiHttpLayer),
    Effect.orElseSucceed(() => ({
      error: "Could not reach the Peal API server. Check your network connection and try again.",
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
  const res = await runBrowserRequestResult(makeRequest, schema);

  return res.ok ? res.data : null;
};

let cachedRuntimeConfigPromise: Promise<RuntimePublicConfig | null> | null = null;
let lastRuntimeConfig: RuntimePublicConfig | null = null;

export const getCachedRuntimeConfig = (): RuntimePublicConfig | null => lastRuntimeConfig;

/**
 * Fetches `/api/config` once per page load, locks runtime API/App origins for split-origin deployments,
 * and activates the first-party EU PostHog relay when `POSTHOG_PUBLIC_KEY` is configured on the server.
 */
export const bootRuntimeConfig = (): Promise<RuntimePublicConfig | null> => {
  if (cachedRuntimeConfigPromise !== null) {
    return cachedRuntimeConfigPromise;
  }

  cachedRuntimeConfigPromise = (async () => {
    const cfg = await runBrowserRequest(
      () => HttpClientRequest.get(apiUrl("/api/config")),
      RuntimePublicConfigSchema,
    );

    if (cfg === null) {
      cachedRuntimeConfigPromise = null;
      return null;
    }

    lastRuntimeConfig = cfg;
    if (cfg.apiUrl.trim().length > 0 && envApiBaseUrl().length === 0) {
      runtimeApiBaseUrl = normalizeOrigin(cfg.apiUrl);
    }
    if (cfg.appUrl.trim().length > 0 && envAppBaseUrl().length === 0) {
      runtimeAppBaseUrl = normalizeOrigin(cfg.appUrl);
    }

    if (cfg.posthogPublicKey !== null) {
      const normalizedProxy = stripTrailingSlashes(cfg.posthogProxyPath);
      const relayHost = normalizedProxy.startsWith("/")
        ? `${apiUrl(normalizedProxy)}/`
        : `${normalizedProxy}/`;
      void initPostHog({
        apiKey: cfg.posthogPublicKey,
        relayHost,
      });
    }

    return cfg;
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
  runBrowserRequestResult(
    () =>
      HttpClientRequest.put(apiUrl(`/api/enterprise/${encodeURIComponent(workspaceId)}/saml`)).pipe(
        HttpClientRequest.setHeaders(defaultApiHeaders(workspaceId)),
        HttpClientRequest.bodyJsonUnsafe(body),
      ),
    SamlSaveResponseSchema,
  );

export const verifySamlDomainRemote = (
  workspaceId: string,
): Promise<RemoteResult<SamlVerifyDomainResponse>> =>
  runBrowserRequestResult(
    () =>
      HttpClientRequest.post(
        apiUrl(`/api/enterprise/${encodeURIComponent(workspaceId)}/saml/verify-domain`),
      ).pipe(HttpClientRequest.setHeaders(defaultApiHeaders(workspaceId))),
    SamlVerifyDomainResponseSchema,
  );

export const toggleScimRemote = (
  workspaceId: string,
  enabled: boolean,
): Promise<RemoteResult<{ readonly scim: EnterpriseBackendScim }>> =>
  runBrowserRequestResult(
    () =>
      HttpClientRequest.post(
        apiUrl(`/api/enterprise/${encodeURIComponent(workspaceId)}/scim/toggle`),
      ).pipe(
        HttpClientRequest.setHeaders(defaultApiHeaders(workspaceId)),
        HttpClientRequest.bodyJsonUnsafe({ enabled }),
      ),
    ScimToggleResponseSchema,
  );

export const rotateScimTokenRemote = (
  workspaceId: string,
): Promise<RemoteResult<{ readonly scim: EnterpriseBackendScim; readonly token: string }>> =>
  runBrowserRequestResult(
    () =>
      HttpClientRequest.post(
        apiUrl(`/api/enterprise/${encodeURIComponent(workspaceId)}/scim/rotate-token`),
      ).pipe(HttpClientRequest.setHeaders(defaultApiHeaders(workspaceId))),
    ScimRotateResponseSchema,
  );

export const registerOAuthAppRemote = (
  workspaceId: string,
  body: { readonly name: string; readonly redirectUri: string; readonly scopes: readonly string[] },
): Promise<
  RemoteResult<{
    readonly app: EnterpriseBackendOAuthApp;
    readonly clientSecret: string | null;
  }>
> =>
  runBrowserRequestResult(
    () =>
      HttpClientRequest.post(
        apiUrl(`/api/enterprise/${encodeURIComponent(workspaceId)}/oauth-apps`),
      ).pipe(
        HttpClientRequest.setHeaders(defaultApiHeaders(workspaceId)),
        HttpClientRequest.bodyJsonUnsafe(body),
      ),
    RegisterOAuthAppResponseSchema,
  );

export const revokeOAuthAppRemote = (
  workspaceId: string,
  appId: string,
): Promise<RemoteResult<unknown>> =>
  runBrowserRequestResult(
    () =>
      HttpClientRequest.post(
        apiUrl(
          `/api/enterprise/${encodeURIComponent(workspaceId)}/oauth-apps/${encodeURIComponent(appId)}/revoke`,
        ),
      ).pipe(HttpClientRequest.setHeaders(defaultApiHeaders(workspaceId))),
    OkAckSchema,
  );

export const deleteOAuthAppRemote = (
  workspaceId: string,
  appId: string,
): Promise<RemoteResult<unknown>> =>
  runBrowserRequestResult(
    () =>
      HttpClientRequest.delete(
        apiUrl(
          `/api/enterprise/${encodeURIComponent(workspaceId)}/oauth-apps/${encodeURIComponent(appId)}`,
        ),
      ).pipe(HttpClientRequest.setHeaders(defaultApiHeaders(workspaceId))),
    OkAckSchema,
  );

export const createApiKeyRemote = (
  workspaceId: string,
  body: { readonly name: string; readonly scopes: readonly string[] },
): Promise<
  RemoteResult<{
    readonly apiKey: EnterpriseBackendApiKey;
    readonly secret: string;
  }>
> =>
  runBrowserRequestResult(
    () =>
      HttpClientRequest.post(
        apiUrl(`/api/enterprise/${encodeURIComponent(workspaceId)}/api-keys`),
      ).pipe(
        HttpClientRequest.setHeaders(defaultApiHeaders(workspaceId)),
        HttpClientRequest.bodyJsonUnsafe(body),
      ),
    CreateApiKeyResponseSchema,
  );

export const revokeApiKeyRemote = (
  workspaceId: string,
  keyId: string,
): Promise<RemoteResult<unknown>> =>
  runBrowserRequestResult(
    () =>
      HttpClientRequest.delete(
        apiUrl(
          `/api/enterprise/${encodeURIComponent(workspaceId)}/api-keys/${encodeURIComponent(keyId)}`,
        ),
      ).pipe(HttpClientRequest.setHeaders(defaultApiHeaders(workspaceId))),
    OkAckSchema,
  );

export const bootstrapWorkspaceRemote = (body: {
  readonly name: string;
  readonly slug: string;
  readonly timeZone?: string;
}): Promise<RemoteResult<BootstrapWorkspaceResponse>> =>
  runBrowserRequestResult(
    () =>
      HttpClientRequest.post(apiUrl("/api/workspaces/bootstrap")).pipe(
        HttpClientRequest.setHeaders(defaultApiHeaders("")),
        HttpClientRequest.bodyJsonUnsafe(body),
      ),
    BootstrapWorkspaceResponseSchema,
  );

export const startBillingCheckoutRemote = (
  workspaceId: string,
  body: {
    readonly cancelUrl?: string;
    readonly successUrl?: string;
    readonly tier: "pro" | "agency" | "scale";
  },
): Promise<RemoteResult<typeof BillingUrlResponseSchema.Type>> =>
  runBrowserRequestResult(
    () =>
      HttpClientRequest.post(
        apiUrl(`/api/billing/${encodeURIComponent(workspaceId)}/checkout`),
      ).pipe(
        HttpClientRequest.setHeaders(defaultApiHeaders(workspaceId)),
        HttpClientRequest.bodyJsonUnsafe(body),
      ),
    BillingUrlResponseSchema,
  );

export const openBillingPortalRemote = (
  workspaceId: string,
  returnUrl?: string,
): Promise<RemoteResult<typeof BillingUrlResponseSchema.Type>> =>
  runBrowserRequestResult(
    () =>
      HttpClientRequest.post(apiUrl(`/api/billing/${encodeURIComponent(workspaceId)}/portal`)).pipe(
        HttpClientRequest.setHeaders(defaultApiHeaders(workspaceId)),
        HttpClientRequest.bodyJsonUnsafe(returnUrl !== undefined ? { returnUrl } : {}),
      ),
    BillingUrlResponseSchema,
  );

export const startSocialOAuthRemote = (
  workspaceId: string,
  platform: SocialPlatform,
  returnTo?: string,
): Promise<RemoteResult<{ readonly authorizationUrl: string; readonly state: string }>> =>
  runBrowserRequestResult(
    () =>
      HttpClientRequest.post(
        apiUrl(`/api/oauth/${encodeURIComponent(workspaceId)}/social/${platform}/start`),
      ).pipe(
        HttpClientRequest.setHeaders(defaultApiHeaders(workspaceId)),
        HttpClientRequest.bodyJsonUnsafe(returnTo !== undefined ? { returnTo } : {}),
      ),
    OAuthStartResponseSchema,
  );

export const connectBlueskyRemote = (
  workspaceId: string,
  body: { readonly appPassword: string; readonly identifier: string; readonly serviceUrl?: string },
): Promise<RemoteResult<typeof BlueskyConnectResponseSchema.Type>> =>
  runBrowserRequestResult(
    () =>
      HttpClientRequest.post(
        apiUrl(`/api/oauth/${encodeURIComponent(workspaceId)}/social/bluesky/connect`),
      ).pipe(
        HttpClientRequest.setHeaders(defaultApiHeaders(workspaceId)),
        HttpClientRequest.bodyJsonUnsafe(body),
      ),
    BlueskyConnectResponseSchema,
  );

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
  runBrowserRequestResult(
    () =>
      HttpClientRequest.put(
        apiUrl(`/api/oauth/${encodeURIComponent(workspaceId)}/social/x/byo-app`),
      ).pipe(
        HttpClientRequest.setHeaders(defaultApiHeaders(workspaceId)),
        HttpClientRequest.bodyJsonUnsafe(body),
      ),
    ByoXAppResponseSchema,
  );

export const deleteByoXAppRemote = (workspaceId: string): Promise<RemoteResult<ByoXAppState>> =>
  runBrowserRequestResult(
    () =>
      HttpClientRequest.delete(
        apiUrl(`/api/oauth/${encodeURIComponent(workspaceId)}/social/x/byo-app`),
      ).pipe(HttpClientRequest.setHeaders(defaultApiHeaders(workspaceId))),
    ByoXAppResponseSchema,
  );

export const startAdOAuthRemote = (
  workspaceId: string,
  network: AdNetwork,
  returnTo?: string,
): Promise<RemoteResult<{ readonly authorizationUrl: string; readonly state: string }>> =>
  runBrowserRequestResult(
    () =>
      HttpClientRequest.post(
        apiUrl(`/api/oauth/${encodeURIComponent(workspaceId)}/ads/${network}/start`),
      ).pipe(
        HttpClientRequest.setHeaders(defaultApiHeaders(workspaceId)),
        HttpClientRequest.bodyJsonUnsafe(returnTo !== undefined ? { returnTo } : {}),
      ),
    OAuthStartResponseSchema,
  );

export const createReviewBatchRemote = (
  workspaceId: string,
  body: {
    readonly expiresInDays?: number;
    readonly postIds: readonly string[];
    readonly recipientEmail?: string;
    readonly title: string;
  },
): Promise<RemoteResult<typeof CreateReviewBatchResponseSchema.Type>> =>
  runBrowserRequestResult(
    () =>
      HttpClientRequest.post(
        apiUrl(`/api/workspaces/${encodeURIComponent(workspaceId)}/review-batches`),
      ).pipe(
        HttpClientRequest.setHeaders(defaultApiHeaders(workspaceId)),
        HttpClientRequest.bodyJsonUnsafe(body),
      ),
    CreateReviewBatchResponseSchema,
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
  runBrowserRequestResult(
    () =>
      HttpClientRequest.post(
        apiUrl(`/api/workspaces/${encodeURIComponent(workspaceId)}/connect-links`),
      ).pipe(
        HttpClientRequest.setHeaders(defaultApiHeaders(workspaceId)),
        HttpClientRequest.bodyJsonUnsafe(body),
      ),
    CreateConnectLinkResponseSchema,
  );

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
    readonly decision: "approved" | "changesRequested";
    readonly postId: string;
    readonly reviewerName: string;
  },
): Promise<RemoteResult<unknown>> =>
  runBrowserRequestResult(
    () =>
      HttpClientRequest.post(
        apiUrl(`/api/public/review/${encodeURIComponent(token)}/decisions`),
      ).pipe(
        HttpClientRequest.setHeader("content-type", "application/json"),
        HttpClientRequest.bodyJsonUnsafe(body),
      ),
    OkAckSchema,
  );

export const fetchPublicConnectLinkRemote = (
  token: string,
): Promise<RemoteResult<PublicConnectLinkPayload>> =>
  runBrowserRequestResult(
    () => HttpClientRequest.get(apiUrl(`/api/public/connect/${encodeURIComponent(token)}`)),
    PublicConnectLinkResponseSchema,
  );

export const startPublicConnectSocialRemote = (
  token: string,
  platform: SocialPlatform,
): Promise<RemoteResult<{ readonly authorizationUrl: string; readonly state: string }>> =>
  runBrowserRequestResult(
    () =>
      HttpClientRequest.post(
        apiUrl(`/api/public/connect/${encodeURIComponent(token)}/social/${platform}/start`),
      ),
    OAuthStartResponseSchema,
  );

export const startPublicConnectAdRemote = (
  token: string,
  network: AdNetwork,
): Promise<RemoteResult<{ readonly authorizationUrl: string; readonly state: string }>> =>
  runBrowserRequestResult(
    () =>
      HttpClientRequest.post(
        apiUrl(`/api/public/connect/${encodeURIComponent(token)}/ads/${network}/start`),
      ),
    OAuthStartResponseSchema,
  );

export interface PresignedUploadOutcome {
  readonly byteSize: number;
  readonly filename: string;
  readonly mediaAssetId: string;
  readonly mimeType: string;
  readonly objectKey: string;
  readonly publicUrl: string;
}

const isApiOriginUrl = (rawUrl: string): boolean => {
  if (rawUrl.startsWith("/")) {
    return true;
  }

  const base = resolveApiBaseUrl();
  if (base.length === 0) {
    const winOrigin = globalThis.window?.location?.origin ?? "";
    return winOrigin.length > 0 && rawUrl.startsWith(winOrigin);
  }

  return rawUrl.startsWith(base);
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
  const presignedRes = await runBrowserRequestResult(
    () =>
      HttpClientRequest.post(apiUrl("/api/media/presign")).pipe(
        HttpClientRequest.setHeaders(defaultApiHeaders(workspaceId)),
        HttpClientRequest.bodyJsonUnsafe({
          byteSize: file.size,
          filename: file.name,
          mimeType,
          workspaceId,
        }),
      ),
    PresignResponseSchema,
  );

  if (!presignedRes.ok) {
    return presignedRes;
  }

  const presigned = presignedRes.data;
  const resolvedUploadUrl = presigned.uploadUrl.startsWith("/")
    ? apiUrl(presigned.uploadUrl)
    : presigned.uploadUrl;
  const resolvedPublicUrl = presigned.publicUrl.startsWith("/")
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
      const req = HttpClientRequest.put(resolvedUploadUrl).pipe(
        HttpClientRequest.setHeaders(Headers.fromInput(safeHeaders)),
        HttpClientRequest.setBody(
          HttpBody.raw(file, {
            contentLength: file.size,
            contentType: mimeType,
          }),
        ),
      );
      const res = yield* client.execute(req);

      if (res.status >= 200 && res.status < 300) {
        return { ok: true as const };
      }

      const body = yield* res.json.pipe(Effect.orElseSucceed(() => null));

      return {
        error:
          body !== null
            ? extractErrorFromParsedBody(
                Schema.decodeUnknownOption(ErrorBodySchema)(body),
                res.status,
              )
            : `Upload failed with HTTP ${String(res.status)}`,
        ok: false as const,
        status: res.status,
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

export const fetchBrowserSessionRemote = async (): Promise<BrowserSessionState | null> => {
  const result = await runBrowserRequest(
    () => HttpClientRequest.get(apiUrl("/api/session")),
    BrowserSessionResponseSchema,
  );

  if (result?.authenticated === true) {
    setCookieSessionActive(true);
  } else if (result?.authenticated === false) {
    setCookieSessionActive(false);
  }

  return result;
};

export const signInWithEmailRemote = async (
  email: string,
  password: string,
  oauthQuery?: string,
): Promise<RemoteResult<typeof AuthSignInResponseSchema.Type>> => {
  const trimmedOAuth = oauthQuery?.trim() ?? "";
  const result = await runBrowserRequestResult(
    () =>
      HttpClientRequest.post(apiUrl("/api/auth/sign-in/email")).pipe(
        HttpClientRequest.setHeader("content-type", "application/json"),
        HttpClientRequest.bodyJsonUnsafe({
          email,
          ...(trimmedOAuth.length > 0 ? { oauth_query: trimmedOAuth } : {}),
          password,
        }),
      ),
    AuthSignInResponseSchema,
  );

  if (result.ok && (result.data.user !== undefined || result.data.redirect === true)) {
    setCookieSessionActive(true);
  }

  return result;
};

export const verifyTwoFactorTotpRemote = async (
  code: string,
  oauthQuery?: string,
): Promise<RemoteResult<typeof AuthSignInResponseSchema.Type>> => {
  const trimmedOAuth = oauthQuery?.trim() ?? "";
  const result = await runBrowserRequestResult(
    () =>
      HttpClientRequest.post(apiUrl("/api/auth/two-factor/verify-totp")).pipe(
        HttpClientRequest.setHeader("content-type", "application/json"),
        HttpClientRequest.bodyJsonUnsafe({
          code,
          ...(trimmedOAuth.length > 0 ? { oauth_query: trimmedOAuth } : {}),
          trustDevice: true,
        }),
      ),
    AuthSignInResponseSchema,
  );

  if (result.ok) {
    setCookieSessionActive(true);
  }

  return result;
};

export const verifyTwoFactorBackupCodeRemote = async (
  code: string,
  oauthQuery?: string,
): Promise<RemoteResult<typeof AuthSignInResponseSchema.Type>> => {
  const trimmedOAuth = oauthQuery?.trim() ?? "";
  const result = await runBrowserRequestResult(
    () =>
      HttpClientRequest.post(apiUrl("/api/auth/two-factor/verify-backup-code")).pipe(
        HttpClientRequest.setHeader("content-type", "application/json"),
        HttpClientRequest.bodyJsonUnsafe({
          code,
          ...(trimmedOAuth.length > 0 ? { oauth_query: trimmedOAuth } : {}),
          trustDevice: true,
        }),
      ),
    AuthSignInResponseSchema,
  );

  if (result.ok) {
    setCookieSessionActive(true);
  }

  return result;
};

export const signUpWithEmailRemote = async (
  name: string,
  email: string,
  password: string,
  callbackURL?: string,
  oauthQuery?: string,
): Promise<RemoteResult<typeof AuthSignInResponseSchema.Type>> => {
  const trimmedOAuth = oauthQuery?.trim() ?? "";
  const result = await runBrowserRequestResult(
    () =>
      HttpClientRequest.post(apiUrl("/api/auth/sign-up/email")).pipe(
        HttpClientRequest.setHeader("content-type", "application/json"),
        HttpClientRequest.bodyJsonUnsafe({
          ...(callbackURL !== undefined ? { callbackURL } : {}),
          email,
          name,
          ...(trimmedOAuth.length > 0 ? { oauth_query: trimmedOAuth } : {}),
          password,
        }),
      ),
    AuthSignInResponseSchema,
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
  callbackURL: string,
  oauthQuery?: string,
): Promise<RemoteResult<typeof RedirectUrlResponseSchema.Type>> => {
  const trimmedOAuth = oauthQuery?.trim() ?? "";

  return runBrowserRequestResult(
    () =>
      HttpClientRequest.post(apiUrl("/api/auth/sign-in/social")).pipe(
        HttpClientRequest.setHeader("content-type", "application/json"),
        HttpClientRequest.bodyJsonUnsafe({
          callbackURL,
          ...(trimmedOAuth.length > 0 ? { oauth_query: trimmedOAuth } : {}),
          provider,
        }),
      ),
    RedirectUrlResponseSchema,
  );
};

export const initiateSamlSsoRemote = (
  domain: string,
  callbackURL: string,
  oauthQuery?: string,
): Promise<RemoteResult<typeof RedirectUrlResponseSchema.Type>> => {
  const trimmedOAuth = oauthQuery?.trim() ?? "";

  return runBrowserRequestResult(
    () =>
      HttpClientRequest.post(apiUrl("/api/auth/sign-in/sso")).pipe(
        HttpClientRequest.setHeader("content-type", "application/json"),
        HttpClientRequest.bodyJsonUnsafe({
          callbackURL,
          domain,
          ...(trimmedOAuth.length > 0 ? { oauth_query: trimmedOAuth } : {}),
        }),
      ),
    RedirectUrlResponseSchema,
  );
};

export const continueOAuthAuthorizeRemote = (
  oauthQuery: string,
): Promise<RemoteResult<typeof RedirectUrlResponseSchema.Type>> =>
  runBrowserRequestResult(
    () =>
      HttpClientRequest.post(apiUrl("/api/auth/oauth2/continue")).pipe(
        HttpClientRequest.setHeader("content-type", "application/json"),
        HttpClientRequest.bodyJsonUnsafe({
          oauth_query: oauthQuery,
        }),
      ),
    RedirectUrlResponseSchema,
  );

export const submitOAuthConsentRemote = (
  accept: boolean,
  oauthQuery: string,
): Promise<RemoteResult<typeof RedirectUrlResponseSchema.Type>> =>
  runBrowserRequestResult(
    () =>
      HttpClientRequest.post(apiUrl("/api/auth/oauth2/consent")).pipe(
        HttpClientRequest.setHeader("content-type", "application/json"),
        HttpClientRequest.bodyJsonUnsafe({
          accept,
          oauth_query: oauthQuery,
        }),
      ),
    RedirectUrlResponseSchema,
  );

export const updateAccountProfileRemote = (name: string): Promise<RemoteResult<unknown>> =>
  runBrowserRequestResult(
    () =>
      HttpClientRequest.post(apiUrl("/api/auth/update-user")).pipe(
        HttpClientRequest.setHeader("content-type", "application/json"),
        HttpClientRequest.bodyJsonUnsafe({ name }),
      ),
    OkAckSchema,
  );

export const changeAccountEmailRemote = (
  newEmail: string,
  callbackURL: string,
): Promise<RemoteResult<unknown>> =>
  runBrowserRequestResult(
    () =>
      HttpClientRequest.post(apiUrl("/api/auth/change-email")).pipe(
        HttpClientRequest.setHeader("content-type", "application/json"),
        HttpClientRequest.bodyJsonUnsafe({ callbackURL, newEmail }),
      ),
    OkAckSchema,
  );

export const listAccountSessionsRemote = (): Promise<readonly BetterAuthSessionItem[] | null> =>
  runBrowserRequest(
    () => HttpClientRequest.get(apiUrl("/api/auth/list-sessions")),
    Schema.Array(BetterAuthSessionItemSchema),
  );

export const revokeAccountSessionRemote = (token: string): Promise<RemoteResult<unknown>> =>
  runBrowserRequestResult(
    () =>
      HttpClientRequest.post(apiUrl("/api/auth/revoke-session")).pipe(
        HttpClientRequest.setHeader("content-type", "application/json"),
        HttpClientRequest.bodyJsonUnsafe({ token }),
      ),
    OkAckSchema,
  );

export const revokeOtherAccountSessionsRemote = (): Promise<RemoteResult<unknown>> =>
  runBrowserRequestResult(
    () =>
      HttpClientRequest.post(apiUrl("/api/auth/revoke-other-sessions")).pipe(
        HttpClientRequest.setHeader("content-type", "application/json"),
        HttpClientRequest.bodyJsonUnsafe({}),
      ),
    OkAckSchema,
  );

export const enableTwoFactorRemote = (
  password: string,
): Promise<RemoteResult<typeof BetterAuthTwoFactorEnableResponseSchema.Type>> =>
  runBrowserRequestResult(
    () =>
      HttpClientRequest.post(apiUrl("/api/auth/two-factor/enable")).pipe(
        HttpClientRequest.setHeader("content-type", "application/json"),
        HttpClientRequest.bodyJsonUnsafe({ password }),
      ),
    BetterAuthTwoFactorEnableResponseSchema,
  );

export const disableTwoFactorRemote = (password: string): Promise<RemoteResult<unknown>> =>
  runBrowserRequestResult(
    () =>
      HttpClientRequest.post(apiUrl("/api/auth/two-factor/disable")).pipe(
        HttpClientRequest.setHeader("content-type", "application/json"),
        HttpClientRequest.bodyJsonUnsafe({ password }),
      ),
    OkAckSchema,
  );

export const generateBackupCodesRemote = (
  password: string,
): Promise<RemoteResult<typeof BetterAuthBackupCodesResponseSchema.Type>> =>
  runBrowserRequestResult(
    () =>
      HttpClientRequest.post(apiUrl("/api/auth/two-factor/generate-backup-codes")).pipe(
        HttpClientRequest.setHeader("content-type", "application/json"),
        HttpClientRequest.bodyJsonUnsafe({ password }),
      ),
    BetterAuthBackupCodesResponseSchema,
  );

export const deleteUserAccountRemote = (password?: string): Promise<RemoteResult<unknown>> =>
  runBrowserRequestResult(
    () =>
      HttpClientRequest.post(apiUrl("/api/auth/delete-user")).pipe(
        HttpClientRequest.setHeader("content-type", "application/json"),
        HttpClientRequest.bodyJsonUnsafe(password !== undefined ? { password } : {}),
      ),
    OkAckSchema,
  );

export const signOutRemote = async (): Promise<RemoteResult<unknown>> => {
  setCookieSessionActive(false);

  return await runBrowserRequestResult(
    () =>
      HttpClientRequest.post(apiUrl("/api/auth/sign-out")).pipe(
        HttpClientRequest.setHeader("content-type", "application/json"),
        HttpClientRequest.bodyJsonUnsafe({}),
      ),
    OkAckSchema,
  );
};
