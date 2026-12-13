import { credentials as credentialsOf } from "@distilled.cloud/posthog/Credentials";
import * as Persons from "@distilled.cloud/posthog/persons";
import * as Array from "effect/Array";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as HttpClient from "effect/http/HttpClient";
import * as Layer from "effect/Layer";
import * as Metric from "effect/Metric";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Queue from "effect/Queue";
import * as Ref from "effect/Ref";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import { randomUuid } from "../RandomIds.ts";
import { type CapturedEvent, captureBatch } from "./Capture.ts";
import {
  CurrentCorrelation,
  currentTraceId,
  deterministicEventUuid,
  recordCorrelationStatus,
} from "./Correlation.ts";
import { type ErasureOutcome, ProductAnalytics } from "./ProductAnalytics.ts";
import { ProductAnalyticsErasureFailed } from "./ProductAnalyticsErasureFailed.ts";
import type { ProductAnalyticsSettings } from "./ProductAnalyticsSettings.ts";
import {
  billingAccountSubject,
  GroupIdentifyEvent,
  ProductAnalyticsToken,
  ProductEvent,
  workspaceSubject,
} from "./ProductEvent.ts";

/** Events waiting to be sent at most: past it, an event is dropped. */
export const queueCapacity = 5000;

/** Events in one request at most. */
export const maxBatch = 100;

/** The wait after each request: one request every two seconds at most. */
export const sendPause = Duration.seconds(2);

/** How long a request to PostHog may take. */
export const requestTimeout = Duration.seconds(10);

/** Persons deleted in one request at most, as PostHog takes them. */
export const maxErasureBatch = 1000;

/** Who sends, in `PostHog-Sdk-Info`. */
export const sdkInfo = "peal-server/2.0.0";

/** What became of an event. */
export type EventOutcome =
  | "queued"
  | "skipped"
  | "invalid"
  | "sent"
  | "dropped"
  | "failed"
  | "rejected";

/**
 * Product analytics events, by what became of them: `queued`, `skipped`
 * (about someone nothing is sent of), `invalid` (a property that may not
 * leave), `sent`, `dropped` (the queue was full, or the server stopped),
 * `failed` (the request failed) and `rejected` (PostHog dropped it). The
 * alert on dropped events reads it.
 */
export const productAnalyticsEvents = Metric.counter("peal.product_analytics.events", {
  description: "Product analytics events, by what became of them",
  incremental: true,
});

const count = (outcome: EventOutcome, amount = 1) =>
  amount === 0
    ? Effect.void
    : Metric.update(Metric.withAttributes(productAnalyticsEvents, { outcome }), amount);

const decodeEvent = Schema.decodeUnknownOption(ProductEvent);
const decodeGroupIdentify = Schema.decodeUnknownOption(GroupIdentifyEvent);
const decodeToken = Schema.decodeUnknownOption(ProductAnalyticsToken);

const bareId = (id: string) => id.replace(/^(?:workspace|billing_account):/u, "");

const normalizeIds = (distinctIds: ReadonlyArray<string>): ReadonlyArray<string> =>
  distinctIds.flatMap((id) => {
    const bare = bareId(id);
    return bare === id ? [id] : [id, bare];
  });

const workspaceOfCaptured = (event: CapturedEvent): string | undefined => {
  const groups = event.properties["$groups"];
  if (Predicate.hasProperty(groups, "workspace") && Predicate.isString(groups.workspace)) {
    return groups.workspace;
  }
  const workspaceId = event.properties["workspace_id"];
  if (Predicate.isString(workspaceId)) return workspaceId;
  const groupKey = event.properties["$group_key"];
  return Predicate.isString(groupKey) ? groupKey : undefined;
};

// A request to PostHog is not Peal's to trace: no span of Peal's trace and
// no trace context in its headers.
const untraced = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
  effect.pipe(
    Effect.provideService(HttpClient.TracerPropagationEnabled, false),
    Effect.withTracerEnabled(false),
  );

/**
 * Product analytics to a PostHog project, through `@distilled.cloud/posthog`:
 * events go in batches on capture v1 (`captureBatch`), persons are deleted
 * with `personsBulkDeleteCreate`. `capture` checks and queues (at most
 * `queueCapacity`, then drops); one fiber sends what waits, `maxBatch` at a
 * time, pausing `sendPause` after each request. Deterministic `uuid` values
 * derived from `eventId` ensure retried policies and webhook redeliveries
 * deduplicate at PostHog. When the layer closes, what waits is sent within
 * `shutdownTimeout` and the rest counted dropped.
 */
export const PostHogProductAnalytics = (
  settings: ProductAnalyticsSettings,
  { shutdownTimeout = Duration.seconds(5) }: { readonly shutdownTimeout?: Duration.Input } = {},
) =>
  Layer.effect(
    ProductAnalytics,
    Effect.gen(function* () {
      const client = yield* HttpClient.HttpClient;
      const ingestion = credentialsOf({ apiKey: settings.key, apiBaseUrl: settings.host });
      const queue = yield* Queue.dropping<CapturedEvent>(queueCapacity);
      const forgotten = yield* Ref.make<ReadonlySet<string>>(new Set());
      // Serializes forgotten-set checks/updates with queue offers and clears (never held across HTTP I/O).
      const stateLock = yield* Semaphore.make(1);
      // Held while a request is in flight, so a purge or shutdown waits for it.
      const posting = yield* Semaphore.make(1);
      // Set once the layer begins shutting down so the sender stops taking new batches.
      const stopping = yield* Ref.make(false);
      // Taken from the queue and not yet finished: flushed or counted dropped on shutdown.
      const inFlight = yield* Ref.make<ReadonlyArray<CapturedEvent>>([]);
      const service = Option.getOrElse(
        decodeToken(settings.service ?? "peal-server"),
        () => "peal-server",
      );

      const isLeftOut = (
        distinctId: string,
        workspaceId: string | undefined,
        gone: ReadonlySet<string>,
      ) => {
        const candidates = [
          distinctId,
          bareId(distinctId),
          workspaceId,
          workspaceId === undefined ? undefined : bareId(workspaceId),
        ];
        return candidates.some(
          (id) => id !== undefined && (settings.excluded.has(id) || gone.has(id)),
        );
      };

      const leftOutEvent = (
        distinctId: string,
        workspaceId: string | undefined,
        gone: ReadonlySet<string>,
      ) => isLeftOut(distinctId, workspaceId, gone);

      const leftOutCaptured = (event: CapturedEvent, gone: ReadonlySet<string>) =>
        isLeftOut(event.distinct_id, workspaceOfCaptured(event), gone);

      const now = DateTime.now.pipe(Effect.map(DateTime.formatIso));

      const warn = (
        message: string,
        annotations: Readonly<Record<string, string | number | boolean>>,
      ) => Effect.logWarning(message).pipe(Effect.annotateLogs(annotations));

      const sendBatch = (batch: ReadonlyArray<CapturedEvent>) =>
        Effect.gen(function* () {
          const sentAt = yield* now;
          const answer = yield* captureBatch({
            requestId: yield* randomUuid,
            sentAt,
            sdkInfo,
            attempt: "1",
            batch,
            created_at: sentAt,
          }).pipe(Effect.timeout(requestTimeout));
          const results = answer.results ?? {};
          const outcomes = batch.map(({ uuid }): EventOutcome => {
            const result = results[uuid]?.result;
            if (result === "drop") return "rejected";
            if (result === "retry") return "failed";
            return "sent";
          });
          for (const outcome of ["sent", "rejected", "failed"] as const) {
            yield* count(outcome, outcomes.filter((each) => each === outcome).length);
          }
          if (outcomes.some((each) => each !== "sent")) {
            yield* warn("PostHog did not keep every product analytics event", {
              "peal.product_analytics.batch": batch.length,
            });
          }
        }).pipe(
          // Never the error's text, which could quote what was sent: its tag alone.
          Effect.catch((error: { readonly _tag: string }) =>
            count("failed", batch.length).pipe(
              Effect.andThen(
                warn("PostHog did not take product analytics events", {
                  "peal.product_analytics.error": error._tag,
                }),
              ),
            ),
          ),
          Effect.provide(Layer.merge(ingestion, Layer.succeed(HttpClient.HttpClient, client))),
          untraced,
        );

      const post = (taken: ReadonlyArray<CapturedEvent>) =>
        posting.withPermits(1)(
          Effect.gen(function* () {
            const gone = yield* Ref.get(forgotten);
            const batch = taken.filter((event) => !leftOutCaptured(event, gone));
            yield* count("dropped", taken.length - batch.length);
            if (batch.length > 0) yield* sendBatch(batch);
            yield* Ref.set(inFlight, []);
          }),
        );

      const sender = Effect.gen(function* () {
        if (yield* Ref.get(stopping)) return yield* Effect.never;
        const taken = yield* Queue.takeBetween(queue, 1, maxBatch);
        yield* Ref.set(inFlight, taken);
        yield* post(taken);
        yield* Effect.sleep(sendPause);
      }).pipe(Effect.forever);
      const running = yield* Effect.forkScoped(sender);

      // At shutdown: let any in-flight batch finish within `shutdownTimeout`
      // before interrupting the sender, then flush remaining queued events.
      yield* Effect.addFinalizer(() =>
        Effect.gen(function* () {
          yield* Ref.set(stopping, true);
          const drained = yield* posting
            .withPermits(1)(Effect.void)
            .pipe(Effect.timeoutOption(shutdownTimeout));
          yield* Fiber.interrupt(running);
          const unfinished = yield* Ref.getAndSet(inFlight, []);
          const waiting = yield* Queue.clear(queue).pipe(
            Effect.orElseSucceed((): CapturedEvent[] => []),
          );
          const pending = Option.isSome(drained) ? [...unfinished, ...waiting] : waiting;
          if (Option.isNone(drained)) {
            yield* count("dropped", unfinished.length);
          }
          const left = yield* Ref.make(pending.length);
          yield* Effect.forEach(
            Array.chunksOf(pending, maxBatch),
            (batch) => post(batch).pipe(Effect.andThen(Ref.update(left, (n) => n - batch.length))),
            { concurrency: 1, discard: true },
          ).pipe(
            Effect.timeoutOption(shutdownTimeout),
            Effect.andThen(Ref.get(left)),
            Effect.flatMap((n) => count("dropped", n)),
          );
        }),
      );

      const capture = (input: ProductEvent) =>
        Effect.gen(function* () {
          const decoded = decodeEvent(input);
          if (Option.isNone(decoded)) {
            // By the event's name alone, when it has one: never a value.
            const name = Predicate.isString(input.name) ? input.name : undefined;
            yield* count("invalid");
            return yield* warn("Left out a product analytics event that may not leave", {
              "peal.product_analytics.event": name !== undefined ? name.slice(0, 64) : "unknown",
            });
          }
          const event = decoded.value;
          const correlation = yield* CurrentCorrelation;
          const spanTraceId = yield* currentTraceId;
          const workspaceGroup =
            event.groups?.workspace ??
            Option.getOrUndefined(
              correlation.workspaceId === undefined
                ? Option.none()
                : decodeToken(correlation.workspaceId),
            );
          const billingAccountGroup =
            event.groups?.billing_account ??
            Option.getOrUndefined(
              correlation.billingAccountId === undefined
                ? Option.none()
                : decodeToken(correlation.billingAccountId),
            );
          const resolvedGroups =
            workspaceGroup === undefined && billingAccountGroup === undefined
              ? undefined
              : {
                  ...(workspaceGroup === undefined ? {} : { workspace: workspaceGroup }),
                  ...(billingAccountGroup === undefined
                    ? {}
                    : { billing_account: billingAccountGroup }),
                };

          const gone = yield* Ref.get(forgotten);
          if (leftOutEvent(event.distinctId, workspaceGroup, gone)) {
            return yield* count("skipped");
          }

          const traceId = event.traceId ?? Option.getOrUndefined(spanTraceId);
          const sessionId = event.sessionId ?? correlation.sessionId;
          const commandId =
            event.commandId ??
            Option.getOrUndefined(
              correlation.commandId === undefined
                ? Option.none()
                : decodeToken(correlation.commandId),
            );
          const surface = event.surface ?? correlation.surface;
          const plan =
            event.properties["plan"] ??
            Option.getOrUndefined(
              correlation.plan === undefined ? Option.none() : decodeToken(correlation.plan),
            );

          if (traceId === undefined) {
            yield* recordCorrelationStatus("missing_trace");
          } else if (event.distinctId.startsWith("workspace:") && workspaceGroup === undefined) {
            yield* recordCorrelationStatus("missing_workspace");
          } else {
            yield* recordCorrelationStatus("complete");
          }

          const timestamp = yield* now;
          const uuid =
            event.eventId === undefined
              ? yield* randomUuid
              : yield* deterministicEventUuid(event.eventId);

          const outcome = yield* stateLock.withPermits(1)(
            Effect.gen(function* () {
              const currentGone = yield* Ref.get(forgotten);
              if (leftOutEvent(event.distinctId, workspaceGroup, currentGone)) {
                return "skipped" as const;
              }
              const queued = yield* Queue.offer(queue, {
                event: event.name,
                distinct_id: event.distinctId,
                properties: {
                  ...event.properties,
                  ...(resolvedGroups === undefined
                    ? {}
                    : {
                        $groups: resolvedGroups,
                        // Beside the groups, for a project without group analytics.
                        ...(resolvedGroups.workspace === undefined
                          ? {}
                          : { workspace_id: resolvedGroups.workspace }),
                        ...(resolvedGroups.billing_account === undefined
                          ? {}
                          : { billing_account_id: resolvedGroups.billing_account }),
                      }),
                  ...(sessionId === undefined ? {} : { $session_id: sessionId }),
                  ...(traceId === undefined ? {} : { trace_id: traceId }),
                  ...(commandId === undefined ? {} : { command_id: commandId }),
                  ...(surface === undefined ? {} : { surface }),
                  ...(plan === undefined ? {} : { plan }),
                  $geoip_disable: true,
                  environment: settings.environment,
                  service,
                },
                timestamp,
                uuid,
              });

              return queued ? ("queued" as const) : ("dropped" as const);
            }),
          );
          yield* count(outcome);
        }).pipe(Effect.catchCause((cause) => Effect.logWarning("Product analytics failed", cause)));

      const identifyGroup = (input: GroupIdentifyEvent) =>
        Effect.gen(function* () {
          const decoded = decodeGroupIdentify(input);
          if (Option.isNone(decoded)) {
            yield* count("invalid");
            return yield* warn("Left out a group identify event that may not leave", {
              "peal.product_analytics.event": "$groupidentify",
            });
          }
          const event = decoded.value;
          const distinctId =
            event.groupType === "workspace"
              ? workspaceSubject(event.groupKey)
              : billingAccountSubject(event.groupKey);
          const gone = yield* Ref.get(forgotten);
          if (leftOutEvent(distinctId, event.groupKey, gone)) {
            return yield* count("skipped");
          }
          const spanTraceId = yield* currentTraceId;
          const traceId = event.traceId ?? Option.getOrUndefined(spanTraceId);
          const timestamp = yield* now;
          const uuid =
            event.eventId === undefined
              ? yield* randomUuid
              : yield* deterministicEventUuid(`group:${event.groupType}:${event.eventId}`);
          const outcome = yield* stateLock.withPermits(1)(
            Effect.gen(function* () {
              const currentGone = yield* Ref.get(forgotten);
              if (leftOutEvent(distinctId, event.groupKey, currentGone)) {
                return "skipped" as const;
              }
              const queued = yield* Queue.offer(queue, {
                event: "$groupidentify",
                distinct_id: distinctId,
                properties: {
                  $group_type: event.groupType,
                  $group_key: event.groupKey,
                  $group_set: event.properties,
                  ...(traceId === undefined ? {} : { trace_id: traceId }),
                  $geoip_disable: true,
                  environment: settings.environment,
                  service,
                },
                timestamp,
                uuid,
              });

              return queued ? ("queued" as const) : ("dropped" as const);
            }),
          );
          yield* count(outcome);
        }).pipe(Effect.catchCause((cause) => Effect.logWarning("Product analytics failed", cause)));

      // Nothing waiting about them goes out, and a request in flight is waited for.
      const purge = (distinctIds: ReadonlyArray<string>) =>
        Effect.gen(function* () {
          const normalized = normalizeIds(distinctIds);
          const dropped = yield* stateLock.withPermits(1)(
            Effect.gen(function* () {
              const gone = yield* Ref.updateAndGet(
                forgotten,
                (current) => new Set([...current, ...normalized]),
              );
              const waiting = yield* Queue.clear(queue).pipe(
                Effect.orElseSucceed((): CapturedEvent[] => []),
              );
              const kept = waiting.filter((event) => !leftOutCaptured(event, gone));
              const refused = yield* Queue.offerAll(queue, kept);

              return waiting.length - kept.length + refused.length;
            }),
          );
          yield* count("dropped", dropped);
          yield* posting.withPermits(1)(Effect.void);
        });

      const forget = (distinctIds: ReadonlyArray<string>) =>
        Effect.gen(function* () {
          const uniqueIds = [...new Set(distinctIds)];
          yield* purge(uniqueIds);
          if (Option.isNone(settings.erasure)) {
            // Ids only, as erasures log them.
            yield* Effect.logWarning(
              "An erasure's persons stay at PostHog without PEAL_POSTHOG_PERSONAL_API_KEY: delete them there by hand",
            ).pipe(
              Effect.annotateLogs({
                distinctIds: uniqueIds.join(","),
                "event.name": "peal.erasure.analytics_manual",
              }),
            );
            return "manual" satisfies ErasureOutcome as ErasureOutcome;
          }
          const { appHost, personalKey, projectId } = settings.erasure.value;
          // Deleting is idempotent at PostHog: a chunk deleted before is deleted again harmlessly.
          yield* Effect.forEach(
            Array.chunksOf(uniqueIds, maxErasureBatch),
            (chunk) =>
              Persons.personsBulkDeleteCreate({
                project_id: projectId,
                distinct_ids: [...chunk],
                delete_events: true,
                delete_recordings: true,
              }).pipe(Effect.timeout(requestTimeout)),
            { concurrency: 1, discard: true },
          ).pipe(
            Effect.mapError((cause) => ProductAnalyticsErasureFailed.make({ cause })),
            Effect.provide(
              Layer.merge(
                credentialsOf({ apiKey: personalKey, apiBaseUrl: appHost }),
                Layer.succeed(HttpClient.HttpClient, client),
              ),
            ),
            untraced,
          );

          return "deleted" satisfies ErasureOutcome as ErasureOutcome;
        });

      return ProductAnalytics.of({ enabled: true, capture, identifyGroup, forget });
    }),
  );
