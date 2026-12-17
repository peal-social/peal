import * as StripeCredentials from "@distilled.cloud/stripe/Credentials";
import {
  CreatePaymentMethodDetach,
  DeleteSubscription,
  GetCustomerPaymentMethods,
} from "@distilled.cloud/stripe/stripe";
import { ErasureDeliveryFailed, ErasureNotifier } from "@peal/domain";
import { WorkspaceId } from "@peal/shared/Ids";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as HttpClient from "effect/http/HttpClient";
import * as Option from "effect/Option";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import { SqlClient } from "effect/sql/SqlClient";
import { PealBetterAuth } from "../auth/EnterpriseAuth.ts";
import { ServerConfig } from "../config/ServerConfig.ts";
import type { OperationalStoreError } from "../db/OperationalStore.ts";
import { OperationalStore } from "../db/OperationalStore.ts";
import { MediaStorage } from "../media/MediaStorage.ts";
import { PublicHttp } from "../outbound/PublicHttp.ts";
import { invalidatePostgresObjectCacheForWorkspace } from "../runtime/PostgresClusterRuntime.ts";
import { PostHogService } from "../telemetry/PostHogService.ts";

export const ErasureJobPayloadSchema = Schema.fromJsonString(
  Schema.Struct({
    actorUserId: Schema.optional(Schema.String),
    workspaceId: Schema.String,
  }),
);

export interface ErasureRunSummary {
  readonly erasedWorkspaces: number;
  readonly failedErasures: number;
  readonly purgedTablesTotal: number;
}

const cancelWorkspaceStripeBilling = (
  workspaceId: string,
  store: OperationalStore["Service"],
  maybeConfig: Option.Option<ServerConfig["Service"]>,
  maybePublicHttp: Option.Option<PublicHttp["Service"]>,
): Effect.Effect<void> =>
  Effect.gen(function* () {
    if (Option.isNone(maybeConfig) || Option.isNone(maybePublicHttp)) {
      return;
    }

    const config = maybeConfig.value;
    if (Option.isNone(config.stripeApiKey)) {
      return;
    }

    const billing = yield* store
      .getWorkspaceBilling(workspaceId)
      .pipe(Effect.orElseSucceed(() => null));
    if (billing === null) {
      return;
    }

    const creds = StripeCredentials.credentials({
      apiKey: config.stripeApiKey.value,
    });
    const client = maybePublicHttp.value.client;

    const cancelSub =
      billing.stripeSubscriptionId !== null && billing.stripeSubscriptionId.length > 0
        ? DeleteSubscription({
            subscription_exposed_id: billing.stripeSubscriptionId,
          }).pipe(
            Effect.provide(creds),
            Effect.provideService(HttpClient.HttpClient, client),
            Effect.ignore,
          )
        : Effect.void;

    const detachMethods =
      billing.stripeCustomerId !== null && billing.stripeCustomerId.length > 0
        ? GetCustomerPaymentMethods({
            customer: billing.stripeCustomerId,
            limit: 100,
          }).pipe(
            Effect.provide(creds),
            Effect.provideService(HttpClient.HttpClient, client),
            Effect.orElseSucceed(() => ({ data: [] as readonly { readonly id: string }[] })),
            Effect.flatMap((listed) =>
              Effect.forEach(
                listed.data ?? [],
                (pm) =>
                  CreatePaymentMethodDetach({ payment_method: pm.id }).pipe(
                    Effect.provide(creds),
                    Effect.provideService(HttpClient.HttpClient, client),
                    Effect.ignore,
                  ),
                { concurrency: 4, discard: true },
              ),
            ),
          )
        : Effect.void;

    yield* Effect.all([cancelSub, detachMethods], { concurrency: 2, discard: true });
  });

const escapeLikePattern = (value: string): string =>
  value.replaceAll("\\", "\\\\").replaceAll("%", "\\%").replaceAll("_", "\\_");

/**
 * Full GDPR cascade erasure across:
 * 1. All workspace members in PostHog (`personsBulkDeleteCreate` on EU REST host)
 * 2. Active Stripe subscription cancellation + payment method detachment
 * 3. S3/R2 workspace media prefix deletion (`workspaces/${workspaceId}/`)
 * 4. Better Auth workspace SSO providers & OAuth 2.1 clients/tokens
 * 5. `alchemy_domain_objects` workspace event/snapshot rows (when Postgres SqlClient is active)
 * 6. All 17 `OperationalStore` tables (`deleteWorkspaceData`)
 */
export const eraseWorkspaceCascade = (input: {
  readonly actorUserId?: string;
  readonly workspaceId: string;
}): Effect.Effect<
  {
    readonly erasedMembers: number;
    readonly purgedMediaObjects: number;
    readonly purgedTables: number;
  },
  OperationalStoreError,
  OperationalStore | PostHogService
> =>
  Effect.gen(function* () {
    const store = yield* OperationalStore;
    const posthog = yield* PostHogService;
    const maybeConfig = yield* Effect.serviceOption(ServerConfig);
    const maybePublicHttp = yield* Effect.serviceOption(PublicHttp);
    const maybeMediaStorage = yield* Effect.serviceOption(MediaStorage);
    const maybeBetterAuth = yield* Effect.serviceOption(PealBetterAuth);
    const maybeSql = yield* Effect.serviceOption(SqlClient);

    // 1. Snapshot all member user IDs BEFORE deleting memberships so every workspace member is erased in PostHog.
    const members = yield* store
      .listWorkspaceMembers(input.workspaceId)
      .pipe(Effect.orElseSucceed(() => []));
    const memberUserIds = new Set<string>(members.map((member) => member.userId));
    if (input.actorUserId !== undefined && input.actorUserId.length > 0) {
      memberUserIds.add(input.actorUserId);
    }

    // 2-4. Cancel Stripe billing, delete S3/R2 workspace media, and purge Better Auth workspace data concurrently.
    const [, purgedMediaObjects] = yield* Effect.all(
      [
        cancelWorkspaceStripeBilling(input.workspaceId, store, maybeConfig, maybePublicHttp),
        Option.isSome(maybeMediaStorage)
          ? maybeMediaStorage.value
              .deleteWorkspaceMedia(
                WorkspaceId.make(input.workspaceId),
                Option.isSome(maybePublicHttp) ? maybePublicHttp.value.client : undefined,
              )
              .pipe(Effect.orElseSucceed(() => 0))
          : Effect.succeed(0),
        Option.isSome(maybeBetterAuth)
          ? maybeBetterAuth.value.deleteWorkspaceAuthData(input.workspaceId).pipe(Effect.ignore)
          : Effect.void,
      ],
      { concurrency: 3 },
    );

    // 5. Delete domain event/state rows for this workspace in Postgres when SqlClient is available.
    if (Option.isSome(maybeSql)) {
      const sql = maybeSql.value;
      const escapedWorkspaceId = escapeLikePattern(input.workspaceId);
      const exactSuffixPattern = `%/${escapedWorkspaceId}`;
      const prefixedChildPattern = `%/${escapedWorkspaceId}:%`;
      const jsonWorkspacePattern = `%"workspaceId":"${escapedWorkspaceId}"%`;
      // Delete every domain event, receipt, alarm, view, and child aggregate belonging to this
      // workspace while preserving ONLY the PII-free `meta` tombstone (`{"_tag":"Erased"}`) on
      // the Workspace aggregate so `ErasedWorkspaceStaysErased` still holds across cold restarts.
      // Escaped LIKE patterns ensure `_` in workspace IDs (e.g. `ws_1`) never match sibling
      // workspaces (`ws_10`, `wsA1`).
      yield* sql`
        DELETE FROM alchemy_domain_objects
        WHERE object IN (
          SELECT DISTINCT object
          FROM alchemy_domain_objects
          WHERE object LIKE ${exactSuffixPattern} ESCAPE '\\'
             OR object LIKE ${prefixedChildPattern} ESCAPE '\\'
             OR value LIKE ${jsonWorkspacePattern} ESCAPE '\\'
        )
        AND NOT (
          key = 'meta'
          AND value LIKE '%"_tag":"Erased"%' ESCAPE '\\'
        )
      `.pipe(
        Effect.andThen(invalidatePostgresObjectCacheForWorkspace(input.workspaceId)),
        Effect.catchCause((cause) =>
          Effect.logWarning(
            `Failed to purge alchemy_domain_objects for workspace ${input.workspaceId}`,
            cause,
          ),
        ),
      );
    }

    // 6. Delete all operational tables for this workspace.
    const result = yield* store.deleteWorkspaceData(input.workspaceId);

    // 7. Bulk-erase every workspace member + initiating actor in PostHog in a single request.
    yield* posthog.erasePersons([...memberUserIds]).pipe(Effect.ignore);

    return {
      erasedMembers: memberUserIds.size,
      purgedMediaObjects,
      purgedTables: result.purgedTables,
    };
  });

/**
 * Claims pending `erasure` jobs and runs full GDPR operational cascade erasure.
 */
export const runErasureOnce = (
  limit = 10,
): Effect.Effect<ErasureRunSummary, never, OperationalStore | PostHogService> =>
  Effect.gen(function* () {
    const store = yield* OperationalStore;
    const jobs = yield* store.claimDueJobs("erasure", limit).pipe(Effect.orElseSucceed(() => []));

    let erasedWorkspaces = 0;
    let failedErasures = 0;
    let purgedTablesTotal = 0;

    yield* Effect.forEach(
      jobs,
      (job) =>
        Effect.gen(function* () {
          const parsed = yield* Schema.decodeEffect(ErasureJobPayloadSchema)(job.payloadJson).pipe(
            Effect.orElseSucceed(() => null),
          );

          if (parsed === null) {
            yield* store.failJob(job.id, "Malformed erasure job payload", null).pipe(Effect.ignore);
            failedErasures += 1;
            return;
          }

          const outcome = yield* eraseWorkspaceCascade({
            ...(parsed.actorUserId !== undefined ? { actorUserId: parsed.actorUserId } : {}),
            workspaceId: parsed.workspaceId,
          }).pipe(Effect.result);

          if (Result.isFailure(outcome)) {
            const nowMs = yield* Clock.currentTimeMillis;
            const canRetry = job.attempts < job.maxAttempts;
            const backoffMs = 60_000 * 2 ** Math.max(0, job.attempts - 1);
            yield* store
              .failJob(job.id, outcome.failure.reason, canRetry ? nowMs + backoffMs : null)
              .pipe(Effect.ignore);
            failedErasures += 1;
            return;
          }

          erasedWorkspaces += 1;
          purgedTablesTotal += outcome.success.purgedTables;
          yield* store.completeJob(job.id).pipe(Effect.ignore);
        }),
      { concurrency: 4, discard: true },
    );

    return { erasedWorkspaces, failedErasures, purgedTablesTotal };
  });

/**
 * Production `ErasureNotifier` ExternalSystem executing full GDPR cascade erasure
 * (Stripe cancel/detach, S3/R2 purge, Better Auth SSO/OAuth purge, Postgres operational & domain purge,
 * and PostHog person deletion for all workspace members) and queueing a durable retry job on failure.
 */
export const ErasureCascadeLive = ErasureNotifier.toLayer(
  Effect.gen(function* () {
    const posthog = yield* PostHogService;
    const maybeStore = yield* Effect.serviceOption(OperationalStore);
    const maybeConfig = yield* Effect.serviceOption(ServerConfig);
    const maybePublicHttp = yield* Effect.serviceOption(PublicHttp);
    const maybeMediaStorage = yield* Effect.serviceOption(MediaStorage);
    const maybeBetterAuth = yield* Effect.serviceOption(PealBetterAuth);
    const maybeSql = yield* Effect.serviceOption(SqlClient);

    return {
      purgeWorkspace: Effect.fn(
        function* (args) {
          if (Option.isSome(maybeStore)) {
            const store = maybeStore.value;
            let cascadeEffect: Effect.Effect<
              {
                readonly erasedMembers: number;
                readonly purgedMediaObjects: number;
                readonly purgedTables: number;
              },
              OperationalStoreError
            > = eraseWorkspaceCascade({
              actorUserId: args.erasedBy,
              workspaceId: args.workspaceId,
            }).pipe(
              Effect.provideService(OperationalStore, store),
              Effect.provideService(PostHogService, posthog),
            );

            if (Option.isSome(maybeConfig)) {
              cascadeEffect = cascadeEffect.pipe(
                Effect.provideService(ServerConfig, maybeConfig.value),
              );
            }
            if (Option.isSome(maybePublicHttp)) {
              cascadeEffect = cascadeEffect.pipe(
                Effect.provideService(PublicHttp, maybePublicHttp.value),
              );
            }
            if (Option.isSome(maybeMediaStorage)) {
              cascadeEffect = cascadeEffect.pipe(
                Effect.provideService(MediaStorage, maybeMediaStorage.value),
              );
            }
            if (Option.isSome(maybeBetterAuth)) {
              cascadeEffect = cascadeEffect.pipe(
                Effect.provideService(PealBetterAuth, maybeBetterAuth.value),
              );
            }
            if (Option.isSome(maybeSql)) {
              cascadeEffect = cascadeEffect.pipe(Effect.provideService(SqlClient, maybeSql.value));
            }

            const outcome = yield* cascadeEffect.pipe(Effect.result);

            if (Result.isFailure(outcome)) {
              const nowMs = yield* Clock.currentTimeMillis;
              const payloadJson = yield* Schema.encodeEffect(ErasureJobPayloadSchema)({
                actorUserId: args.erasedBy,
                workspaceId: args.workspaceId,
              }).pipe(Effect.orElseSucceed(() => "{}"));
              yield* store
                .enqueueJob({
                  fingerprint: null,
                  id: `erase_${args.workspaceId}_${String(nowMs)}`,
                  kind: "erasure",
                  maxAttempts: 5,
                  payloadJson,
                  runAtMs: nowMs + 15_000,
                  targetRef: args.workspaceId,
                  workspaceId: args.workspaceId,
                })
                .pipe(Effect.ignore);

              return yield* outcome.failure;
            }

            return { purged: true };
          }

          const erased = yield* posthog.erasePerson(args.erasedBy);

          return { purged: erased };
        },
        Effect.mapError((err) => new ErasureDeliveryFailed({ reason: err.reason })),
      ),
    };
  }),
);
