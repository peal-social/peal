import { AdExecutionError, AdExecutor, PublishDispatchFailed } from "@peal/domain";
import type { AdNetwork } from "@peal/shared/Ads";
import type { SocialPlatform } from "@peal/shared/Platforms";
import { entitlementsFor } from "@peal/shared/Pricing";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as Layer from "effect/Layer";
import * as Match from "effect/Match";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import { ServerConfig } from "../config/ServerConfig.ts";
import { OperationalStore } from "../db/OperationalStore.ts";
import { PublicHttp, tracedByHost } from "../outbound/PublicHttp.ts";
import type { AdAdapterError } from "./ads/AdAdapter.ts";
import {
  AdAdapterRegistry,
  AdCredentialStore,
  previousValueBeforeAnyRun,
} from "./ads/AdAdapter.ts";
import { makeGoogleAdsAdapter } from "./ads/GoogleAdsAdapter.ts";
import { makeMetaAdsAdapter } from "./ads/MetaAdsAdapter.ts";
import { makeTikTokAdsAdapter } from "./ads/TikTokAdsAdapter.ts";
import { makeXAdsAdapter } from "./ads/XAdsAdapter.ts";
import { makeBlueskyAdapter } from "./social/BlueskyAdapter.ts";
import { makeFacebookAdapter } from "./social/FacebookAdapter.ts";
import { makeInstagramAdapter } from "./social/InstagramAdapter.ts";
import { makeLinkedInAdapter } from "./social/LinkedInAdapter.ts";
import { MAX_SOCIAL_MEDIA_BYTES } from "./social/MediaFetch.ts";
import type { NativePostMetricRow, SocialCredentials } from "./social/SocialAdapter.ts";
import { SocialAdapterRegistry } from "./social/SocialAdapter.ts";
import { makeThreadsAdapter } from "./social/ThreadsAdapter.ts";
import { isUnverifiedTikTokPullUrl, makeTikTokAdapter } from "./social/TikTokAdapter.ts";
import { makeXAdapter } from "./social/XAdapter.ts";
import { makeYouTubeAdapter } from "./social/YouTubeAdapter.ts";

const BLUESKY_REPLY_MAX_BYTES = 2 * 1024 * 1024;

/**
 * Provides all 8 Effect-native `@distilled.cloud/*` social platform adapters wired through `PublicHttp`.
 */
export const SocialAdapterRegistryLive: Layer.Layer<
  SocialAdapterRegistry,
  never,
  PublicHttp | HttpClient.HttpClient
> = Layer.effect(
  SocialAdapterRegistry,
  Effect.gen(function* () {
    const publicHttp = yield* PublicHttp;
    const httpClient = yield* HttpClient.HttpClient;
    const maybeConfig = yield* Effect.serviceOption(ServerConfig);
    // Large-payload SSRF-guarded client for binary media downloads/uploads (videos, PDFs > 5 MiB)
    const mediaHttpClient = publicHttp.clientWithPolicy({
      maxBytes: MAX_SOCIAL_MEDIA_BYTES,
      timeoutMs: 120_000,
    });

    let verifiedTikTokPullOrigins: readonly string[] | undefined;
    if (Option.isSome(maybeConfig)) {
      const publicBaseUrl = maybeConfig.value.s3PublicBaseUrl;
      verifiedTikTokPullOrigins =
        Option.isSome(publicBaseUrl) && !isUnverifiedTikTokPullUrl(publicBaseUrl.value)
          ? [publicBaseUrl.value]
          : [];
    }

    const linkedinApiVersion = Option.isSome(maybeConfig)
      ? maybeConfig.value.linkedinApiVersion
      : undefined;
    const linkedin = makeLinkedInAdapter(
      mediaHttpClient,
      linkedinApiVersion !== undefined ? { apiVersion: linkedinApiVersion } : undefined,
    );
    const x = makeXAdapter(mediaHttpClient);
    const instagram = makeInstagramAdapter(httpClient);
    const facebook = makeFacebookAdapter(httpClient);
    const tiktok = makeTikTokAdapter(
      publicHttp,
      mediaHttpClient,
      verifiedTikTokPullOrigins !== undefined
        ? { verifiedPullOrigins: verifiedTikTokPullOrigins }
        : undefined,
    );
    const youtube = makeYouTubeAdapter(mediaHttpClient);
    const threads = makeThreadsAdapter(httpClient);
    // The account's own server answers Bluesky calls, and anyone can run one. Its replies are
    // short JSON, so they never get the media budget. Uploads only get more time.
    const bluesky = makeBlueskyAdapter({
      apiClient: publicHttp.clientWithPolicy({
        maxBytes: BLUESKY_REPLY_MAX_BYTES,
        timeoutMs: 15_000,
      }),
      mediaClient: mediaHttpClient,
      uploadClient: publicHttp.clientWithPolicy({
        maxBytes: BLUESKY_REPLY_MAX_BYTES,
        timeoutMs: 120_000,
      }),
    });

    const get = (platform: SocialPlatform) =>
      Match.value(platform).pipe(
        Match.when("linkedin", () => linkedin),
        Match.when("x", () => x),
        Match.when("instagram", () => instagram),
        Match.when("facebook", () => facebook),
        Match.when("tiktok", () => tiktok),
        Match.when("youtube", () => youtube),
        Match.when("threads", () => threads),
        Match.when("bluesky", () => bluesky),
        Match.exhaustive,
      );

    return {
      all: [linkedin, x, instagram, facebook, tiktok, youtube, threads, bluesky],
      get,
    };
  }),
);

/**
 * Provides Meta Ads, Google Ads v26, TikTok Ads v1.3, and conditional X Ads v12 adapters.
 */
export const AdAdapterRegistryLive: Layer.Layer<AdAdapterRegistry, never, HttpClient.HttpClient> =
  Layer.effect(
    AdAdapterRegistry,
    Effect.gen(function* () {
      const httpClient = yield* HttpClient.HttpClient;
      const maybeConfig = yield* Effect.serviceOption(ServerConfig);
      const developerToken = Option.isSome(maybeConfig)
        ? Option.map(maybeConfig.value.googleAdsDeveloperToken, Redacted.value)
        : Option.none<string>();
      const xAdsEnabled = Option.isSome(maybeConfig) ? maybeConfig.value.xAdsEnabled : false;
      const xAdsConsumerKey = Option.isSome(maybeConfig)
        ? maybeConfig.value.xAdsConsumerKey
        : Option.none<string>();
      const xAdsConsumerSecret = Option.isSome(maybeConfig)
        ? Option.map(maybeConfig.value.xAdsConsumerSecret, Redacted.value)
        : Option.none<string>();

      const meta = makeMetaAdsAdapter(httpClient);
      const google = makeGoogleAdsAdapter(httpClient, {
        ...(Option.isSome(developerToken) ? { developerToken: developerToken.value } : {}),
        requireDeveloperToken: false,
      });
      const tiktok = makeTikTokAdsAdapter(httpClient);
      const x = makeXAdsAdapter(httpClient, {
        ...(Option.isSome(xAdsConsumerKey) ? { consumerKey: xAdsConsumerKey.value } : {}),
        ...(Option.isSome(xAdsConsumerSecret) ? { consumerSecret: xAdsConsumerSecret.value } : {}),
        enabled: xAdsEnabled,
      });

      const get = (network: AdNetwork) =>
        Match.value(network).pipe(
          Match.when("meta", () => meta),
          Match.when("google", () => google),
          Match.when("tiktok", () => tiktok),
          Match.when("x", () => x),
          Match.exhaustive,
        );

      return { get };
    }),
  );

const toExecutionError = (err: AdAdapterError | AdExecutionError): AdExecutionError =>
  new AdExecutionError({
    ...(err.nothingWritten === true ? { nothingWritten: true as const } : {}),
    reason: err.reason,
  });

/**
 * Live domain `AdExecutor` ExternalSystem wired to `MetaAdsAdapter` and `GoogleAdsAdapter`.
 */
export const AdExecutorLive = AdExecutor.toLayer(
  Effect.gen(function* () {
    const registry = yield* AdAdapterRegistry;
    const credentialsStore = yield* AdCredentialStore;
    const store = yield* OperationalStore;
    const config = yield* ServerConfig;

    /** A plan can change between an owner's click and the write, so ask right before writing. */
    const requireAdWritesInPlan = (workspaceId: string) =>
      store.getWorkspaceBilling(workspaceId).pipe(
        Effect.mapError(
          () =>
            new AdExecutionError({
              nothingWritten: true,
              reason: "Could not check the workspace plan. Nothing was sent.",
            }),
        ),
        Effect.flatMap((billing) => {
          const billingEnabled = billing?.billingEnabled ?? config.billingEnabled;
          const tier = billing?.tier ?? (billingEnabled ? "free" : "selfHosted");

          return entitlementsFor(tier, billingEnabled).adsWriteApprovalEnabled
            ? Effect.void
            : Effect.fail(
                new AdExecutionError({
                  nothingWritten: true,
                  reason: "The workspace plan no longer includes ad changes.",
                }),
              );
        }),
      );

    return {
      applyAndVerify: Effect.fn(function* (args) {
        yield* requireAdWritesInPlan(args.workspaceId);
        const credentials = yield* credentialsStore.resolve(args.adAccountId, {
          network: args.network,
          workspaceId: args.workspaceId,
        });
        const adapter = registry.get(args.network);
        const result = yield* adapter.applyAndVerify({
          credentials,
          ...(args.currentDailyBudgetCents !== undefined
            ? { currentDailyBudgetCents: args.currentDailyBudgetCents }
            : {}),
          field: args.field,
          kind: args.kind,
          proposedDailyBudgetCents: args.proposedDailyBudgetCents,
          proposedValue: args.proposedValue,
          targetRef: args.targetRef,
        });

        return args.mayHaveRunBefore === true
          ? {
              ...result,
              previousValueSnapshot: previousValueBeforeAnyRun(args.network, args.kind, result),
            }
          : result;
      }, Effect.mapError(toExecutionError)),
      readCampaignBudget: Effect.fn(function* (args) {
        const credentials = yield* credentialsStore.resolve(args.adAccountId, {
          network: args.network,
          workspaceId: args.workspaceId,
        });

        return yield* registry
          .get(args.network)
          .readCampaignBudget({ credentials, targetRef: args.targetRef });
      }, Effect.mapError(toExecutionError)),
      rollbackChange: Effect.fn(function* (args) {
        yield* requireAdWritesInPlan(args.workspaceId);
        const credentials = yield* credentialsStore.resolve(args.adAccountId, {
          network: args.network,
          workspaceId: args.workspaceId,
        });
        const adapter = registry.get(args.network);
        const result = yield* adapter.rollbackChange({
          credentials,
          field: args.field,
          ...(args.maxDailyBudgetCents !== undefined
            ? { maxDailyBudgetCents: args.maxDailyBudgetCents }
            : {}),
          previousValueSnapshot: args.previousValueSnapshot,
          targetRef: args.targetRef,
        });

        return result;
      }, Effect.mapError(toExecutionError)),
    };
  }),
);

const decodeWebhookSecretBytes = (secret: string): Uint8Array<ArrayBuffer> => {
  const encoder = new TextEncoder();

  if (secret.startsWith("whsec_")) {
    const rawPart = secret.slice("whsec_".length);
    try {
      const binary = globalThis.atob(rawPart);
      const buffer = new ArrayBuffer(binary.length);
      const bytes = new Uint8Array(buffer);

      for (let idx = 0; idx < binary.length; idx += 1) {
        bytes[idx] = binary.codePointAt(idx) ?? 0;
      }

      return bytes;
    } catch {
      // Fall back to UTF-8 bytes if secret suffix is not base64-encoded.
    }
  }

  return encoder.encode(secret);
};

/**
 * Signs a Standard Webhooks payload (`v1,<base64(HMAC-SHA256(secret, "${id}.${timestamp}.${body}"))>`)
 * using Web Crypto (`crypto.subtle`) without Node-only built-ins.
 */
export const signStandardWebhook = (input: {
  readonly body: string;
  readonly eventId: string;
  readonly secret: string;
  readonly timestampSeconds: number;
}): Effect.Effect<string, PublishDispatchFailed> =>
  Effect.tryPromise({
    catch: (err) =>
      new PublishDispatchFailed({ reason: `Webhook HMAC signing failed: ${String(err)}` }),
    try: async () => {
      const encoder = new TextEncoder();
      const key = await globalThis.crypto.subtle.importKey(
        "raw",
        decodeWebhookSecretBytes(input.secret),
        { hash: "SHA-256", name: "HMAC" },
        false,
        ["sign"],
      );
      const signedContent = `${input.eventId}.${String(input.timestampSeconds)}.${input.body}`;
      const digest = await globalThis.crypto.subtle.sign(
        "HMAC",
        key,
        encoder.encode(signedContent),
      );
      const bytes = new Uint8Array(digest);
      let binary = "";
      for (const byte of bytes) {
        binary += String.fromCharCode(byte);
      }

      return `v1,${globalThis.btoa(binary)}`;
    },
  });

export interface WebhookTarget {
  readonly secret: string;
  readonly url: string;
}

const WebhookEnvelopeJson = Schema.fromJsonString(
  Schema.Struct({
    data: Schema.Record(
      Schema.String,
      Schema.Union([Schema.String, Schema.Finite, Schema.Boolean, Schema.Null]),
    ),
    event_id: Schema.String,
    timestamp: Schema.Int,
    type: Schema.String,
  }),
);

/**
 * Delivers a Standard Webhooks JSON event through SSRF-guarded `PublicHttp`.
 */
export const deliverStandardWebhook = (input: {
  readonly eventId: string;
  readonly eventType: string;
  readonly payload: Readonly<Record<string, string | number | boolean | null>>;
  readonly target: WebhookTarget;
}): Effect.Effect<number, PublishDispatchFailed, PublicHttp> =>
  Effect.gen(function* () {
    const publicHttp = yield* PublicHttp;
    const timestampSeconds = Math.floor((yield* Clock.currentTimeMillis) / 1000);
    const body = yield* Schema.encodeEffect(WebhookEnvelopeJson)({
      data: input.payload,
      event_id: input.eventId,
      timestamp: timestampSeconds,
      type: input.eventType,
    }).pipe(Effect.mapError((err) => new PublishDispatchFailed({ reason: String(err) })));
    const signature = yield* signStandardWebhook({
      body,
      eventId: input.eventId,
      secret: input.target.secret,
      timestampSeconds,
    });

    const request = HttpClientRequest.post(input.target.url).pipe(
      HttpClientRequest.setHeader("content-type", "application/json"),
      HttpClientRequest.setHeader("webhook-id", input.eventId),
      HttpClientRequest.setHeader("webhook-timestamp", String(timestampSeconds)),
      HttpClientRequest.setHeader("webhook-signature", signature),
      HttpClientRequest.bodyText(body, "application/json"),
    );

    const response = yield* tracedByHost(request, publicHttp.execute(request)).pipe(
      Effect.mapError((err) => new PublishDispatchFailed({ reason: String(err) })),
    );

    if (response.status < 200 || response.status >= 300) {
      return yield* new PublishDispatchFailed({
        reason: `Webhook endpoint returned HTTP ${String(response.status)}`,
      });
    }

    return response.status;
  });

/**
 * Syncs Day-1 native-post analytics across all workspace connections (`source: "native"`).
 */
export const syncWorkspaceNativeAnalytics = (
  connections: readonly {
    readonly credentials: SocialCredentials;
    readonly platform: SocialPlatform;
  }[],
): Effect.Effect<readonly NativePostMetricRow[], never, SocialAdapterRegistry> =>
  Effect.gen(function* () {
    const registry = yield* SocialAdapterRegistry;
    const batches = yield* Effect.forEach(
      connections,
      (connection) =>
        registry
          .get(connection.platform)
          .fetchNativePosts(connection.credentials, 25)
          .pipe(Effect.orElseSucceed(() => [] as readonly NativePostMetricRow[])),
      { concurrency: 4 },
    );

    return batches.flat();
  });
