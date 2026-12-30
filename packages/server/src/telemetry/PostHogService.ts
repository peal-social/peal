import * as PosthogCredentials from "@distilled.cloud/posthog/Credentials";
import { personsBulkDeleteCreate } from "@distilled.cloud/posthog/persons";
import type { CapabilitiesResponse } from "@peal/domain";
import { ErasureDeliveryFailed, ErasureNotifier } from "@peal/domain";
import type { WorkspaceId } from "@peal/shared/Ids";
import type { PlatformCapabilityState } from "@peal/shared/Platforms";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import type * as Headers from "effect/http/Headers";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Ref from "effect/Ref";
import * as Schema from "effect/Schema";
import type { ServerConfigValues } from "../config/ServerConfig.ts";
import {
  makeTestServerConfig,
  ServerConfig,
  resolvePostHogApiHost,
} from "../config/ServerConfig.ts";
import type { OperationalStoreShape } from "../db/OperationalStore.ts";
import { OperationalStore } from "../db/OperationalStore.ts";
import { PublicHttp } from "../outbound/PublicHttp.ts";

/** Canonical 9 Peal server funnel events. */
export const FunnelEventName = Schema.Literals([
  "user_signed_up",
  "connection_connected",
  "ad_account_connected",
  "mcp_connected",
  "first_post_scheduled",
  "review_batch_shared",
  "ad_change_approved",
  "plan_upgraded",
  "plan_canceled",
]);
export type FunnelEventName = typeof FunnelEventName.Type;

export interface FunnelEventInput {
  readonly distinctId: string;
  readonly event: FunnelEventName;
  readonly posthogSessionId?: string;
  readonly properties?: Readonly<Record<string, string | number | boolean | null>>;
  readonly workspaceId?: WorkspaceId;
}

export interface PostHogServiceShape {
  readonly capture: (input: FunnelEventInput) => Effect.Effect<void>;
  readonly erasePerson: (distinctId: string) => Effect.Effect<boolean, ErasureDeliveryFailed>;
  readonly erasePersons: (
    distinctIds: readonly string[],
  ) => Effect.Effect<boolean, ErasureDeliveryFailed>;
  readonly getCapabilities: (distinctId?: string) => Effect.Effect<CapabilitiesResponse>;
  readonly getCapturedEvents: Effect.Effect<readonly FunnelEventInput[]>;
  readonly getErasures: Effect.Effect<readonly string[]>;
}

const CapabilityFlagOverridesSchema = Schema.Struct({
  featureFlags: Schema.optionalKey(
    Schema.Record(Schema.String, Schema.Union([Schema.String, Schema.Boolean])),
  ),
});

const parseCapabilityState = (
  raw: string | boolean | undefined,
  fallback: PlatformCapabilityState,
): PlatformCapabilityState => {
  if (raw === "ga_cloud" || raw === "beta_testers" || raw === "byo_only" || raw === "disabled") {
    return raw;
  }

  if (raw === true) {
    return "ga_cloud";
  }

  if (raw === false) {
    return "disabled";
  }

  return fallback;
};

const hasCredentialPair = (
  maybeClientId: Option.Option<string>,
  maybeClientSecret: Option.Option<unknown>,
): boolean => Option.isSome(maybeClientId) && Option.isSome(maybeClientSecret);

type CapabilityPicker = (key: string, fallback: PlatformCapabilityState) => PlatformCapabilityState;

const buildOAuthSocialCapability = (input: {
  readonly apiVersion: string;
  readonly baseDefault: PlatformCapabilityState;
  readonly configured: boolean;
  readonly draftInboxAllowsApiPublish?: true;
  readonly flagKey: string;
  readonly missingReason: string;
  readonly pick: CapabilityPicker;
  readonly requiresHumanApprovalOnApiPublish?: true;
}) => ({
  apiVersion: input.apiVersion,
  configured: input.configured,
  credentialsModesSupported: ["managed_oauth" as const],
  ...(input.draftInboxAllowsApiPublish !== undefined
    ? { draftInboxAllowsApiPublish: input.draftInboxAllowsApiPublish }
    : {}),
  flagState: input.configured
    ? input.pick(input.flagKey, input.baseDefault)
    : ("disabled" as const),
  ...(input.configured ? {} : { reason: input.missingReason }),
  ...(input.requiresHumanApprovalOnApiPublish !== undefined
    ? { requiresHumanApprovalOnApiPublish: input.requiresHumanApprovalOnApiPublish }
    : {}),
});

const buildStandardAdCapability = (input: {
  readonly apiVersion: string;
  readonly baseDefault: PlatformCapabilityState;
  readonly configured: boolean;
  readonly developerTokenRequired?: false;
  readonly flagKey: string;
  readonly missingReason: string;
  readonly pick: CapabilityPicker;
}) => ({
  apiVersion: input.apiVersion,
  configured: input.configured,
  ...(input.developerTokenRequired !== undefined
    ? { developerTokenRequired: input.developerTokenRequired }
    : {}),
  flagState: input.configured
    ? input.pick(input.flagKey, input.baseDefault)
    : ("disabled" as const),
  nativeDryRun: false,
  pausedByDefault: true as const,
  ...(input.configured ? {} : { reason: input.missingReason }),
});

const buildAdCapabilities = (input: {
  readonly baseDefault: PlatformCapabilityState;
  readonly config: ServerConfigValues;
  readonly metaConfigured: boolean;
  readonly pick: CapabilityPicker;
}): CapabilitiesResponse["ads"] => {
  const { baseDefault, config, metaConfigured, pick } = input;
  // Google Ads checks OAuth credentials ONLY; GOOGLE_ADS_DEVELOPER_TOKEN is an optional legacy header.
  const googleAdsConfigured =
    hasCredentialPair(config.googleAdsClientId, config.googleAdsClientSecret) ||
    hasCredentialPair(config.googleClientId, config.googleClientSecret);
  const tiktokAdsConfigured = hasCredentialPair(config.tiktokAdsAppId, config.tiktokAdsAppSecret);
  const xAdsConfigured =
    config.xAdsEnabled && hasCredentialPair(config.xAdsConsumerKey, config.xAdsConsumerSecret);
  const xAdsReason = config.xAdsEnabled
    ? "Requires X_ADS_CONSUMER_KEY and X_ADS_CONSUMER_SECRET for BYO OAuth 1.0a X Ads (OAuth 1.0a retires 2027-03-31)."
    : "X_ADS_ENABLED=false; requires manually approved BYO OAuth 1.0a X Ads app (OAuth 1.0a retires 2027-03-31).";

  return {
    google: buildStandardAdCapability({
      apiVersion: "v26.3",
      baseDefault,
      configured: googleAdsConfigured,
      developerTokenRequired: false,
      flagKey: "ads_google",
      missingReason:
        "Set GOOGLE_ADS_CLIENT_ID and GOOGLE_ADS_CLIENT_SECRET (or GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET).",
      pick,
    }),
    meta: buildStandardAdCapability({
      apiVersion: "v27.0",
      baseDefault,
      configured: metaConfigured,
      flagKey: "ads_meta",
      missingReason: "Set META_APP_ID and META_APP_SECRET.",
      pick,
    }),
    tiktok: buildStandardAdCapability({
      apiVersion: "v1.3",
      baseDefault,
      configured: tiktokAdsConfigured,
      flagKey: "ads_tiktok",
      missingReason: "Set TIKTOK_ADS_APP_ID and TIKTOK_ADS_APP_SECRET.",
      pick,
    }),
    x: {
      apiVersion: "v12",
      configured: xAdsConfigured,
      flagState: xAdsConfigured ? pick("ads_x", "byo_only") : "disabled",
      nativeDryRun: false,
      pausedByDefault: true,
      ...(xAdsConfigured ? {} : { reason: xAdsReason }),
    },
  };
};

const resolveXSocialFlagState = (input: {
  readonly configured: boolean;
  readonly pick: CapabilityPicker;
  readonly xSocialDefault: PlatformCapabilityState;
}): PlatformCapabilityState => {
  if (input.configured) {
    return input.pick("social_x", input.xSocialDefault);
  }

  return input.pick("social_x", "byo_only") === "disabled" ? "disabled" : "byo_only";
};

const buildSocialCapabilities = (input: {
  readonly baseDefault: PlatformCapabilityState;
  readonly config: ServerConfigValues;
  readonly metaConfigured: boolean;
  readonly pick: CapabilityPicker;
  readonly xSocialDefault: PlatformCapabilityState;
}): CapabilitiesResponse["social"] => {
  const { baseDefault, config, metaConfigured, pick, xSocialDefault } = input;
  const linkedinConfigured =
    hasCredentialPair(config.linkedinClientId, config.linkedinClientSecret) ||
    hasCredentialPair(config.linkedinPagesClientId, config.linkedinPagesClientSecret);
  const threadsConfigured = hasCredentialPair(config.threadsAppId, config.threadsAppSecret);
  const tiktokConfigured = hasCredentialPair(config.tiktokClientKey, config.tiktokClientSecret);
  const youtubeConfigured =
    hasCredentialPair(config.youtubeClientId, config.youtubeClientSecret) ||
    hasCredentialPair(config.googleClientId, config.googleClientSecret);
  const xSocialConfigured = hasCredentialPair(config.xClientId, config.xClientSecret);

  return {
    bluesky: {
      apiVersion: "atproto",
      configured: true,
      credentialsModesSupported: Option.isSome(config.blueskyOAuthClientId)
        ? ["managed_oauth", "app_password"]
        : ["app_password"],
      flagState: pick("social_bluesky", "ga_cloud"),
    },
    facebook: buildOAuthSocialCapability({
      apiVersion: "v27.0",
      baseDefault,
      configured: metaConfigured,
      flagKey: "social_facebook",
      missingReason: "Set META_APP_ID and META_APP_SECRET.",
      pick,
    }),
    instagram: buildOAuthSocialCapability({
      apiVersion: "v27.0",
      baseDefault,
      configured: metaConfigured,
      flagKey: "social_instagram",
      missingReason: "Set META_APP_ID and META_APP_SECRET.",
      pick,
    }),
    linkedin: buildOAuthSocialCapability({
      apiVersion: config.linkedinApiVersion,
      baseDefault,
      configured: linkedinConfigured,
      flagKey: "social_linkedin",
      missingReason:
        "Set LINKEDIN_CLIENT_ID and LINKEDIN_CLIENT_SECRET (or LINKEDIN_PAGES_CLIENT_ID and LINKEDIN_PAGES_CLIENT_SECRET).",
      pick,
    }),
    threads: buildOAuthSocialCapability({
      apiVersion: "v1.0",
      baseDefault,
      configured: threadsConfigured,
      flagKey: "social_threads",
      missingReason: "Set THREADS_APP_ID and THREADS_APP_SECRET.",
      pick,
    }),
    tiktok: buildOAuthSocialCapability({
      apiVersion: "v2",
      baseDefault,
      configured: tiktokConfigured,
      draftInboxAllowsApiPublish: true,
      flagKey: "social_tiktok",
      missingReason: "Set TIKTOK_CLIENT_KEY and TIKTOK_CLIENT_SECRET.",
      pick,
      requiresHumanApprovalOnApiPublish: true,
    }),
    x: {
      analyticsOptInDefault: false,
      apiVersion: "v2",
      configured: xSocialConfigured,
      credentialsModesSupported: xSocialConfigured
        ? ["managed_oauth", "byo_credentials"]
        : ["byo_credentials"],
      flagState: resolveXSocialFlagState({
        configured: xSocialConfigured,
        pick,
        xSocialDefault,
      }),
    },
    youtube: buildOAuthSocialCapability({
      apiVersion: "v3",
      baseDefault,
      configured: youtubeConfigured,
      flagKey: "social_youtube",
      missingReason:
        "Set YOUTUBE_CLIENT_ID and YOUTUBE_CLIENT_SECRET (or GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET).",
      pick,
      requiresHumanApprovalOnApiPublish: true,
    }),
  };
};

/**
 * Pure capabilities resolver:
 * - Self-host (`billingEnabled === false` or PostHog unconfigured): fail-open (`ga_cloud`)
 *   for configured social & core ads platforms; unconfigured platforms report `configured: false`
 *   and `flagState: "disabled"` (except Bluesky App Password and BYO X App).
 * - Cloud (`billingEnabled === true`): fail-closed Day-1 defaults (`bluesky=ga_cloud`,
 *   `x=byo_only`, `x` ads=`byo_only` when configured else `disabled`, configured others=`beta_testers`),
 *   optionally overridden by PostHog flags.
 * - Google Ads checks OAuth client credentials ONLY (`developerTokenRequired: false` permanently
 *   after Google's Sep 9, 2026 developer-token sunset).
 */
export const buildCapabilitiesFromConfig = (
  config: ServerConfigValues,
  flagOverrides?: Readonly<Record<string, string | boolean>>,
): CapabilitiesResponse => {
  const posthogConfigured = Option.isSome(config.posthogPublicKey);
  const isCloud = config.billingEnabled;
  const selfHostFailOpenApplied = !isCloud || !posthogConfigured;
  const baseDefault: PlatformCapabilityState = selfHostFailOpenApplied
    ? "ga_cloud"
    : "beta_testers";
  const xSocialDefault: PlatformCapabilityState = selfHostFailOpenApplied ? "ga_cloud" : "byo_only";
  const metaConfigured = hasCredentialPair(config.metaAppId, config.metaAppSecret);

  const pick: CapabilityPicker = (key, fallback) =>
    selfHostFailOpenApplied ? fallback : parseCapabilityState(flagOverrides?.[key], fallback);

  return {
    ads: buildAdCapabilities({ baseDefault, config, metaConfigured, pick }),
    mode: isCloud ? "cloud" : "self_hosted",
    posthogConfigured,
    selfHostFailOpenApplied,
    social: buildSocialCapabilities({
      baseDefault,
      config,
      metaConfigured,
      pick,
      xSocialDefault,
    }),
  };
};

export class PostHogService extends Context.Service<PostHogService, PostHogServiceShape>()(
  "Peal/PostHogService",
) {}

/**
 * Extracts `x-posthog-session-id` from incoming headers and annotates the active Effect span
 * so browser sessions correlate 1-to-1 with server Effect traces.
 */
export const extractPostHogSessionId = (headers: Headers.Headers): string | undefined => {
  const raw = headers["x-posthog-session-id"];
  if (raw === undefined) {
    return undefined;
  }

  const trimmed = raw.trim();
  return trimmed.length > 0 && trimmed.length <= 128 ? trimmed : undefined;
};

export const annotatePostHogSession = (
  headers: Headers.Headers,
): Effect.Effect<string | undefined> =>
  Effect.gen(function* () {
    const sessionId = extractPostHogSessionId(headers);
    if (sessionId !== undefined) {
      yield* Effect.annotateCurrentSpan("posthog.session_id", sessionId);
    }

    return sessionId;
  });

const isFunnelEventSuppressed = (
  maybeStore: Option.Option<OperationalStoreShape>,
  input: FunnelEventInput,
): Effect.Effect<boolean> => {
  if (Option.isNone(maybeStore)) {
    return Effect.succeed(false);
  }

  const subjectIds =
    input.workspaceId !== undefined && input.workspaceId !== input.distinctId
      ? [input.distinctId, input.workspaceId]
      : [input.distinctId];

  return maybeStore.value
    .isAnalyticsOptedOut(subjectIds)
    .pipe(
      Effect.catchCause(() =>
        Effect.logWarning(
          "Analytics opt-out lookup failed; suppressing server-side PostHog event (fail-closed)",
        ).pipe(Effect.annotateLogs({ event: input.event }), Effect.as(true)),
      ),
    );
};

/**
 * In-memory `PostHogService` capturing funnel events and GDPR person deletions for tests & self-hosting.
 */
export const PostHogServiceMemory: Layer.Layer<PostHogService> = Layer.effect(
  PostHogService,
  Effect.gen(function* () {
    const maybeConfig = yield* Effect.serviceOption(ServerConfig);
    const maybeStore = yield* Effect.serviceOption(OperationalStore);
    const eventsRef = yield* Ref.make<readonly FunnelEventInput[]>([]);
    const erasuresRef = yield* Ref.make<readonly string[]>([]);

    const erasePersons: PostHogServiceShape["erasePersons"] = (distinctIds) =>
      Effect.gen(function* () {
        if (distinctIds.length === 0) {
          return true;
        }
        yield* Ref.update(erasuresRef, (items) => [...items, ...distinctIds]);

        return true;
      });

    return {
      capture: Effect.fn(function* (input) {
        if (yield* isFunnelEventSuppressed(maybeStore, input)) {
          return;
        }

        yield* Ref.update(eventsRef, (items) => [...items, input]);
      }),
      erasePerson: (distinctId) => erasePersons([distinctId]),
      erasePersons,
      getCapabilities: () =>
        Effect.succeed(
          buildCapabilitiesFromConfig(
            Option.isSome(maybeConfig) ? maybeConfig.value : makeTestServerConfig(),
          ),
        ),
      getCapturedEvents: Ref.get(eventsRef),
      getErasures: Ref.get(erasuresRef),
    };
  }),
);

/**
 * Live `PostHogService`:
 * - Sends funnel events to `${posthogHost}/capture/` through SSRF-guarded `PublicHttp`, in the
 *   background: `capture` never waits for PostHog, and closing the layer stops unfinished sends
 * - Executes GDPR person + event erasure via `@distilled.cloud/posthog/persons` (`personsBulkDeleteCreate`)
 * - Drops funnel capture when `POSTHOG_PUBLIC_KEY` is omitted (logging once in production)
 * - Never reports a person purge as succeeded without calling PostHog: fails with
 *   `ErasureDeliveryFailed` if `POSTHOG_PUBLIC_KEY` is set without `POSTHOG_API_KEY`/`POSTHOG_PROJECT_ID`,
 *   and logs a warning and returns `false` when PostHog is completely unconfigured.
 */
export const PostHogServiceLive: Layer.Layer<
  PostHogService,
  never,
  ServerConfig | PublicHttp | HttpClient.HttpClient
> = Layer.effect(
  PostHogService,
  Effect.gen(function* () {
    const config = yield* ServerConfig;
    const publicHttp = yield* PublicHttp;
    const httpClient = yield* HttpClient.HttpClient;
    const maybeStore = yield* Effect.serviceOption(OperationalStore);
    const scope = yield* Effect.scope;
    const MAX_RING_ENTRIES = 200;
    const eventsRef = yield* Ref.make<readonly FunnelEventInput[]>([]);
    const erasuresRef = yield* Ref.make<readonly string[]>([]);
    const captureDisabledWarnedRef = yield* Ref.make(false);
    const isProduction = config.nodeEnv.trim().toLowerCase() === "production";
    const captureUrl = `${config.posthogHost.replace(/\/+$/, "")}/capture/`;
    const flagsUrl = `${config.posthogHost.replace(/\/+$/, "")}/flags/?v=2`;
    const flagCacheRef = yield* Ref.make<
      ReadonlyMap<
        string,
        {
          readonly expiresAtMs: number;
          readonly flags: Readonly<Record<string, string | boolean>>;
          readonly staleUntilMs: number;
        }
      >
    >(new Map());
    const CACHE_TTL_MS = 60_000;
    const SWR_TTL_MS = 300_000;
    const posthogCredsLayer =
      Option.isSome(config.posthogApiKey) && Option.isSome(config.posthogProjectId)
        ? PosthogCredentials.credentials({
            apiBaseUrl: resolvePostHogApiHost(config),
            apiKey: config.posthogApiKey.value,
          })
        : null;

    const capture: PostHogServiceShape["capture"] = Effect.fn(function* (input) {
      if (yield* isFunnelEventSuppressed(maybeStore, input)) {
        return;
      }

      yield* Ref.update(eventsRef, (items) => [...items.slice(-(MAX_RING_ENTRIES - 1)), input]);
      if (Option.isNone(config.posthogPublicKey)) {
        if (isProduction) {
          const alreadyWarned = yield* Ref.getAndSet(captureDisabledWarnedRef, true);
          if (!alreadyWarned) {
            yield* Effect.logWarning(
              "PostHog funnel capture dropped because POSTHOG_PUBLIC_KEY is unset in production",
            ).pipe(
              Effect.annotateLogs({
                event: input.event,
                nodeEnv: config.nodeEnv,
              }),
            );
          }
        }
        return;
      }

      const nowMs = yield* Clock.currentTimeMillis;
      // Never set `$process_person_profile: false` when attaching `$groups`:
      // PostHog drops `$groupidentify` and skips `$groups` linkage in personless mode.
      const payload = {
        api_key: config.posthogPublicKey.value,
        distinct_id: input.distinctId,
        event: input.event,
        properties: {
          ...input.properties,
          ...(input.posthogSessionId !== undefined ? { $session_id: input.posthogSessionId } : {}),
          ...(input.workspaceId !== undefined
            ? {
                $groups: { workspace: input.workspaceId },
                workspace_id: input.workspaceId,
              }
            : {}),
        },
        // Background sends can arrive late or out of order, so PostHog gets the time of the event.
        timestamp: DateTime.formatIso(DateTime.makeUnsafe(nowMs)),
      };

      const maybeRequest = yield* HttpClientRequest.post(captureUrl).pipe(
        HttpClientRequest.bodyJson(payload),
        Effect.option,
      );
      if (Option.isNone(maybeRequest)) {
        return;
      }

      // Telemetry capture must never fail or delay product mutations. The send starts before
      // `capture` returns: a fork that starts later sends nothing if the layer closes right after.
      yield* publicHttp.execute(maybeRequest.value).pipe(
        Effect.tapError((error) =>
          Effect.logWarning("PostHog funnel event was not sent").pipe(
            Effect.annotateLogs({ errorTag: error._tag, event: input.event }),
          ),
        ),
        Effect.ignoreCause,
        Effect.forkIn(scope, { startImmediately: true }),
      );
    });

    const erasePersons: PostHogServiceShape["erasePersons"] = Effect.fn(function* (distinctIds) {
      if (distinctIds.length === 0) {
        return true;
      }

      if (posthogCredsLayer === null || Option.isNone(config.posthogProjectId)) {
        const missingParts: string[] = [];
        if (Option.isNone(config.posthogApiKey)) {
          missingParts.push("POSTHOG_API_KEY");
        }
        if (Option.isNone(config.posthogProjectId)) {
          missingParts.push("POSTHOG_PROJECT_ID");
        }
        const missing = missingParts.join(" and ");

        if (Option.isSome(config.posthogPublicKey)) {
          return yield* new ErasureDeliveryFailed({
            reason: `PostHog erasure cannot run: POSTHOG_PUBLIC_KEY is configured but ${missing} is unset`,
          });
        }

        yield* Effect.logWarning(
          `PostHog person erasure skipped because ${missing} is unset; returning purged=false`,
        ).pipe(
          Effect.annotateLogs({
            distinctIdCount: distinctIds.length,
            nodeEnv: config.nodeEnv,
          }),
        );

        return false;
      }

      yield* personsBulkDeleteCreate({
        delete_events: true,
        delete_recordings: true,
        distinct_ids: [...distinctIds],
        project_id: config.posthogProjectId.value,
      }).pipe(
        Effect.provide(posthogCredsLayer),
        Effect.provideService(HttpClient.HttpClient, httpClient),
        Effect.mapError(
          (error) =>
            new ErasureDeliveryFailed({ reason: `PostHog erasure failed: ${String(error)}` }),
        ),
      );

      yield* Ref.update(erasuresRef, (items) => {
        const merged = [...items, ...distinctIds];
        return merged.length > MAX_RING_ENTRIES ? merged.slice(-MAX_RING_ENTRIES) : merged;
      });

      return true;
    });

    const getCapabilities: PostHogServiceShape["getCapabilities"] = Effect.fn(
      function* (distinctId) {
        if (!config.billingEnabled || Option.isNone(config.posthogPublicKey)) {
          return buildCapabilitiesFromConfig(config);
        }

        const cacheKey = distinctId ?? "peal_anonymous";
        const nowMs = yield* Clock.currentTimeMillis;
        const cache = yield* Ref.get(flagCacheRef);
        const cached = cache.get(cacheKey);
        if (cached !== undefined && nowMs < cached.expiresAtMs) {
          return buildCapabilitiesFromConfig(config, cached.flags);
        }

        const maybeRequest = yield* HttpClientRequest.post(flagsUrl).pipe(
          HttpClientRequest.bodyJson({
            api_key: config.posthogPublicKey.value,
            distinct_id: cacheKey,
          }),
          Effect.option,
        );
        if (Option.isNone(maybeRequest)) {
          return buildCapabilitiesFromConfig(
            config,
            cached !== undefined && nowMs < cached.staleUntilMs ? cached.flags : undefined,
          );
        }

        const fetched = yield* publicHttp.execute(maybeRequest.value).pipe(
          Effect.flatMap((response) =>
            response.status >= 200 && response.status < 300
              ? response.json.pipe(
                  Effect.flatMap((json) =>
                    Schema.decodeUnknownEffect(CapabilityFlagOverridesSchema)(json),
                  ),
                  Effect.option,
                )
              : Effect.succeedNone,
          ),
          Effect.orElseSucceed(() => Option.none()),
          Effect.timeoutOption(Duration.millis(1500)),
        );

        if (Option.isSome(fetched) && Option.isSome(fetched.value)) {
          const flags = fetched.value.value.featureFlags ?? {};
          yield* Ref.update(flagCacheRef, (current) => {
            const next = new Map(current);
            next.set(cacheKey, {
              expiresAtMs: nowMs + CACHE_TTL_MS,
              flags,
              staleUntilMs: nowMs + SWR_TTL_MS,
            });
            return next;
          });

          return buildCapabilitiesFromConfig(config, flags);
        }

        // Cloud fail-closed: reuse stale cache within SWR window, otherwise static Day-1 defaults.
        return buildCapabilitiesFromConfig(
          config,
          cached !== undefined && nowMs < cached.staleUntilMs ? cached.flags : undefined,
        );
      },
    );

    return {
      capture,
      erasePerson: (distinctId) => erasePersons([distinctId]),
      erasePersons,
      getCapabilities,
      getCapturedEvents: Ref.get(eventsRef),
      getErasures: Ref.get(erasuresRef),
    };
  }),
);

/**
 * Domain `ErasureNotifier` ExternalSystem implementation backed by `PostHogService`.
 */
export const ErasureNotifierLive = ErasureNotifier.toLayer(
  Effect.gen(function* () {
    const posthog = yield* PostHogService;

    return {
      purgeWorkspace: Effect.fn(function* (args) {
        const erased = yield* posthog.erasePersons([args.workspaceId, args.erasedBy]);

        return { purged: erased };
      }),
    };
  }),
);
