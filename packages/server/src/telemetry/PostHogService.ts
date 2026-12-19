import * as PosthogCredentials from "@distilled.cloud/posthog/Credentials";
import { personsBulkDeleteCreate } from "@distilled.cloud/posthog/persons";
import { ErasureDeliveryFailed, ErasureNotifier } from "@peal/domain";
import type { WorkspaceId } from "@peal/shared/Ids";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import type * as Headers from "effect/http/Headers";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Ref from "effect/Ref";
import * as Schema from "effect/Schema";
import { ServerConfig, resolvePostHogApiHost } from "../config/ServerConfig.ts";
import { PublicHttp } from "../outbound/PublicHttp.ts";

/** Canonical 9 Peal V2 server funnel events. */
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
  readonly getCapturedEvents: Effect.Effect<readonly FunnelEventInput[]>;
  readonly getErasures: Effect.Effect<readonly string[]>;
}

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

/**
 * In-memory `PostHogService` capturing funnel events and GDPR person deletions for tests & self-hosting.
 */
export const PostHogServiceMemory: Layer.Layer<PostHogService> = Layer.effect(
  PostHogService,
  Effect.gen(function* () {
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
      capture: (input) => Ref.update(eventsRef, (items) => [...items, input]),
      erasePerson: (distinctId) => erasePersons([distinctId]),
      erasePersons,
      getCapturedEvents: Ref.get(eventsRef),
      getErasures: Ref.get(erasuresRef),
    };
  }),
);

/**
 * Live `PostHogService`:
 * - Sends funnel events to `${posthogHost}/capture/` through SSRF-guarded `PublicHttp`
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
    const MAX_RING_ENTRIES = 200;
    const eventsRef = yield* Ref.make<readonly FunnelEventInput[]>([]);
    const erasuresRef = yield* Ref.make<readonly string[]>([]);
    const captureDisabledWarnedRef = yield* Ref.make(false);
    const isProduction = config.nodeEnv.trim().toLowerCase() === "production";
    const captureUrl = `${config.posthogHost.replace(/\/+$/, "")}/capture/`;
    const posthogCredsLayer =
      Option.isSome(config.posthogApiKey) && Option.isSome(config.posthogProjectId)
        ? PosthogCredentials.credentials({
            apiBaseUrl: resolvePostHogApiHost(config),
            apiKey: config.posthogApiKey.value,
          })
        : null;

    const capture: PostHogServiceShape["capture"] = Effect.fn(function* (input) {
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
      };

      const request = yield* HttpClientRequest.post(captureUrl).pipe(
        HttpClientRequest.bodyJson(payload),
        Effect.option,
      );
      if (Option.isNone(request)) {
        return;
      }

      // Telemetry capture must never fail product mutations.
      yield* publicHttp.execute(request.value).pipe(Effect.ignore);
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
          (err) => new ErasureDeliveryFailed({ reason: `PostHog erasure failed: ${String(err)}` }),
        ),
      );

      yield* Ref.update(erasuresRef, (items) => {
        const merged = [...items, ...distinctIds];
        return merged.length > MAX_RING_ENTRIES ? merged.slice(-MAX_RING_ENTRIES) : merged;
      });

      return true;
    });

    return {
      capture,
      erasePerson: (distinctId) => erasePersons([distinctId]),
      erasePersons,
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
        const erased = yield* posthog.erasePerson(args.erasedBy);

        return { purged: erased };
      }),
    };
  }),
);
