import type { StripeOpError } from "@distilled.cloud/stripe";
import * as StripeCredentials from "@distilled.cloud/stripe/Credentials";
import {
  CreatePaymentMethodDetach,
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
import type {
  EndedStripeSubscription,
  StripeSettlementUnfinished,
} from "../billing/StripeSettlement.ts";
import {
  cancelStripeSubscriptionNow,
  findStripeSubscriptionToSettle,
  isStripeAlreadyGoneError,
  settleStripeBalance,
} from "../billing/StripeSettlement.ts";
import { ServerConfig } from "../config/ServerConfig.ts";
import type { OperationalStoreError } from "../db/OperationalStore.ts";
import { OperationalStore } from "../db/OperationalStore.ts";
import { DEFAULT_JOB_LEASE_MS, ERASURE_ROUND_DELAY_MS } from "../db/OperationalStoreTypes.ts";
import { PlatformStore } from "../db/PlatformStore.ts";
import { PLATFORM_STORE_TABLE_COUNT } from "../db/PlatformStoreDdl.ts";
import { MediaStorage } from "../media/MediaStorage.ts";
import { PublicHttp } from "../outbound/PublicHttp.ts";
import { invalidatePostgresObjectCacheForWorkspace } from "../runtime/PostgresClusterRuntime.ts";
import { PostHogService } from "../telemetry/PostHogService.ts";
import {
  catchAndWarnWorkerFailure,
  isolateWorkerItemDefect,
  orElseWarnWorkerFailure,
  warnWorkerFailure,
} from "./WorkerMetrics.ts";

const MAX_ERASURE_BACKOFF_MS = 60 * 60 * 1000;

export const ErasureJobPayloadSchema = Schema.fromJsonString(
  Schema.Struct({
    actorUserId: Schema.optional(Schema.String),
    memberUserIds: Schema.optional(Schema.Array(Schema.String)),
    workspaceId: Schema.String,
  }),
);

export const UserCleanupJobPayloadSchema = Schema.fromJsonString(
  Schema.Struct({
    userId: Schema.String,
  }),
);

export interface UserCleanupRunSummary {
  readonly cleanedUsers: number;
  readonly failedCleanups: number;
}

export interface ErasureRunSummary {
  readonly erasedWorkspaces: number;
  readonly failedErasures: number;
  readonly purgedTablesTotal: number;
}

/**
 * Ends the subscription, collects what the workspace still owes, then detaches its cards, in that
 * order. On the last attempt a settlement Stripe keeps failing is given up, so money owed to Peal
 * never outweighs the right to erasure.
 */
const cancelWorkspaceStripeBilling = (
  workspaceId: string,
  isLastAttempt: boolean,
  store: OperationalStore["Service"],
  maybeConfig: Option.Option<ServerConfig["Service"]>,
  maybePublicHttp: Option.Option<PublicHttp["Service"]>,
): Effect.Effect<void, ErasureDeliveryFailed | OperationalStoreError> =>
  Effect.gen(function* () {
    if (Option.isNone(maybeConfig) || Option.isNone(maybePublicHttp)) {
      return;
    }

    const config = maybeConfig.value;
    if (Option.isNone(config.stripeApiKey)) {
      return;
    }

    const billing = yield* store.getWorkspaceBilling(workspaceId);
    if (billing === null) {
      return;
    }

    const creds = StripeCredentials.credentials({
      apiKey: config.stripeApiKey.value,
    });
    const client = maybePublicHttp.value.client;

    const customerId = billing.stripeCustomerId ?? "";
    const giveUpOnLastAttempt = (err: StripeOpError | StripeSettlementUnfinished) =>
      isLastAttempt
        ? warnWorkerFailure({
            entityId: workspaceId,
            errorTag: err._tag,
            message: "Erasing the workspace without its final Stripe settlement",
            operation: "settle_stripe_balance",
            reason: String(err),
            worker: "erasure",
            workspaceId,
          })
        : Effect.fail(
            new ErasureDeliveryFailed({
              reason: `Stripe final settlement failed: ${String(err)}`,
            }),
          );

    // Ending the subscription makes Stripe send a webhook that clears it from the billing row, so a
    // retry finds it through the customer.
    const findSubscription = Effect.gen(function* () {
      if (billing.stripeSubscriptionId !== null && billing.stripeSubscriptionId.length > 0) {
        return billing.stripeSubscriptionId;
      }
      if (customerId.length === 0) {
        return null;
      }

      return yield* findStripeSubscriptionToSettle(customerId).pipe(
        Effect.provide(creds),
        Effect.provideService(HttpClient.HttpClient, client),
        Effect.catch((err) => giveUpOnLastAttempt(err).pipe(Effect.as(null))),
      );
    });

    const endSubscription = (id: string | null) =>
      id !== null
        ? cancelStripeSubscriptionNow(id).pipe(
            Effect.provide(creds),
            Effect.provideService(HttpClient.HttpClient, client),
            Effect.mapError(
              (err) =>
                new ErasureDeliveryFailed({
                  reason: `Stripe subscription cancellation failed for ${id}: ${String(err)}`,
                }),
            ),
          )
        : Effect.succeed(null);

    const settle = (ended: EndedStripeSubscription | null) =>
      customerId.length > 0
        ? settleStripeBalance({
            customerId,
            endedSubscription: ended,
            workspaceId,
          }).pipe(
            Effect.provide(creds),
            Effect.provideService(HttpClient.HttpClient, client),
            Effect.catch(giveUpOnLastAttempt),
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
            Effect.catchIf(isStripeAlreadyGoneError, () =>
              Effect.succeed({ data: [] as readonly { readonly id: string }[] }),
            ),
            Effect.mapError(
              (err) =>
                new ErasureDeliveryFailed({
                  reason: `Stripe payment method listing failed for ${billing.stripeCustomerId}: ${String(err)}`,
                }),
            ),
            Effect.flatMap((listed) =>
              Effect.forEach(
                listed.data ?? [],
                (pm) =>
                  CreatePaymentMethodDetach({ payment_method: pm.id }).pipe(
                    Effect.provide(creds),
                    Effect.provideService(HttpClient.HttpClient, client),
                    Effect.asVoid,
                    Effect.catchIf(isStripeAlreadyGoneError, () => Effect.void),
                    Effect.mapError(
                      (err) =>
                        new ErasureDeliveryFailed({
                          reason: `Stripe payment method detach failed for ${pm.id}: ${String(err)}`,
                        }),
                    ),
                  ),
                { concurrency: 4, discard: true },
              ),
            ),
          )
        : Effect.void;

    const subscriptionId = yield* findSubscription;
    const endedSubscription = yield* endSubscription(subscriptionId);
    yield* settle(endedSubscription);
    yield* detachMethods;
  });

const escapeLikePattern = (value: string): string =>
  value.replaceAll("\\", "\\\\").replaceAll("%", "\\%").replaceAll("_", "\\_");

const collectUnseenIds = (
  items: readonly string[],
  seen: ReadonlySet<string>,
): readonly string[] => {
  const unseen: string[] = [];
  for (const id of items) {
    if (!seen.has(id)) {
      unseen.push(id);
    }
  }

  return unseen;
};

/**
 * Atomically transitions a leased job from `(running, expectedAttempts)` to `completed`
 * and verifies that this worker won the CAS before irreversible workspace deletion or
 * completion accounting.
 */
const claimFencedCompletion = (
  store: OperationalStore["Service"],
  jobId: string,
  expectedAttempts: number,
): Effect.Effect<boolean, OperationalStoreError> =>
  Effect.gen(function* () {
    yield* store.completeJob(jobId, expectedAttempts);
    const current = yield* store.getJob(jobId);

    return (
      current !== null && current.status === "completed" && current.attempts === expectedAttempts
    );
  });

const enqueueContinuationJob = (
  store: OperationalStore["Service"],
  input: {
    readonly actorUserId?: string;
    readonly delayMs: number;
    readonly jobId: string;
    readonly memberUserIds: readonly string[];
    readonly workspaceId: string;
  },
): Effect.Effect<void, OperationalStoreError> =>
  Effect.gen(function* () {
    const nowMs = yield* Clock.currentTimeMillis;
    const payloadJson = yield* Schema.encodeEffect(ErasureJobPayloadSchema)({
      ...(input.actorUserId !== undefined ? { actorUserId: input.actorUserId } : {}),
      memberUserIds: [...input.memberUserIds],
      workspaceId: input.workspaceId,
    }).pipe(
      orElseWarnWorkerFailure({
        entityId: input.jobId,
        fallback: () => "{}",
        message: "Failed to encode erasure continuation job payload",
        operation: "encode_job_payload",
        worker: "erasure",
        workspaceId: input.workspaceId,
      }),
    );
    yield* store.enqueueJob({
      fingerprint: null,
      id: input.jobId,
      kind: "erasure",
      maxAttempts: 5,
      payloadJson,
      runAtMs: nowMs + input.delayMs,
      targetRef: input.workspaceId,
      workspaceId: input.workspaceId,
    });
  });

type CascadeExecutionResult =
  | {
      readonly erasedMembers: number;
      readonly leaseLost: false;
      readonly posthogPurged: boolean;
      readonly purgedMediaObjects: number;
      readonly purgedTables: number;
    }
  | {
      readonly leaseLost: true;
    };

const purgePlatformStoreIfNeeded = (input: {
  readonly actorUserId: string | undefined;
  readonly leaseFence: { readonly expectedAttempts: number; readonly jobId: string } | undefined;
  readonly maybePlatformStore: Option.Option<PlatformStore["Service"]>;
  readonly memberUserIds: ReadonlySet<string>;
  readonly purgedTables: number;
  readonly store: OperationalStore["Service"];
  readonly workspaceId: string;
}): Effect.Effect<number, ErasureDeliveryFailed> =>
  Effect.gen(function* () {
    if (
      input.purgedTables >= 18 + PLATFORM_STORE_TABLE_COUNT ||
      Option.isNone(input.maybePlatformStore)
    ) {
      return input.purgedTables;
    }

    const platformDeleteOutcome = yield* input.maybePlatformStore.value
      .deleteWorkspaceData(input.workspaceId)
      .pipe(
        Effect.mapError(
          (err) =>
            new ErasureDeliveryFailed({
              reason: `PlatformStore workspace erasure failed: ${err.reason}`,
            }),
        ),
        Effect.result,
      );

    if (Result.isFailure(platformDeleteOutcome)) {
      if (input.leaseFence !== undefined) {
        yield* enqueueContinuationJob(input.store, {
          ...(input.actorUserId !== undefined ? { actorUserId: input.actorUserId } : {}),
          delayMs: 60_000,
          jobId: `erase_${input.workspaceId}`,
          memberUserIds: [...input.memberUserIds],
          workspaceId: input.workspaceId,
        }).pipe(
          catchAndWarnWorkerFailure({
            entityId: `erase_${input.workspaceId}`,
            message: "Failed to enqueue platform store erasure retry job",
            operation: "enqueue_erasure_retry",
            worker: "erasure",
            workspaceId: input.workspaceId,
          }),
        );
      }

      return yield* platformDeleteOutcome.failure;
    }

    return input.purgedTables + platformDeleteOutcome.success.purgedTables;
  });

const executeWorkspaceCascade = (input: {
  readonly actorUserId?: string;
  readonly isLastAttempt?: boolean;
  readonly leaseFence?: { readonly expectedAttempts: number; readonly jobId: string };
  readonly memberUserIds?: readonly string[];
  readonly workspaceId: string;
}): Effect.Effect<
  CascadeExecutionResult,
  ErasureDeliveryFailed | OperationalStoreError,
  OperationalStore | PostHogService
> =>
  Effect.gen(function* () {
    const store = yield* OperationalStore;
    const posthog = yield* PostHogService;
    const maybeConfig = yield* Effect.serviceOption(ServerConfig);
    const maybePublicHttp = yield* Effect.serviceOption(PublicHttp);
    const maybeMediaStorage = yield* Effect.serviceOption(MediaStorage);
    const maybeBetterAuth = yield* Effect.serviceOption(PealBetterAuth);
    const maybePlatformStore = yield* Effect.serviceOption(PlatformStore);
    const maybeSql = yield* Effect.serviceOption(SqlClient);

    const deleteMedia = () =>
      Option.isSome(maybeMediaStorage)
        ? maybeMediaStorage.value
            .deleteWorkspaceMedia(
              WorkspaceId.make(input.workspaceId),
              Option.isSome(maybePublicHttp) ? maybePublicHttp.value.client : undefined,
            )
            .pipe(
              Effect.mapError(
                (err) =>
                  new ErasureDeliveryFailed({
                    reason: `S3 media erasure failed: ${err.reason}`,
                  }),
              ),
            )
        : Effect.succeed(0);

    const deleteBetterAuth = () =>
      Option.isSome(maybeBetterAuth)
        ? maybeBetterAuth.value.deleteWorkspaceAuthDataStrict(input.workspaceId).pipe(
            Effect.mapError(
              (err) =>
                new ErasureDeliveryFailed({
                  reason: `Better Auth workspace erasure failed: ${err.reason}`,
                }),
            ),
          )
        : Effect.void;

    // 1. Snapshot all member user IDs and OAuth apps BEFORE deleting operational tables so every
    //    workspace member is erased in PostHog (including across retries).
    const members = yield* store.listWorkspaceMembers(input.workspaceId);
    const initialApps = yield* store.listOAuthApps(input.workspaceId);
    const revokedClientIds = new Set<string>(initialApps.map((app) => app.clientId));
    const memberUserIds = new Set<string>(input.memberUserIds ?? []);
    for (const member of members) {
      memberUserIds.add(member.userId);
    }
    if (input.actorUserId !== undefined && input.actorUserId.length > 0) {
      memberUserIds.add(input.actorUserId);
    }

    // 2-4. Cancel Stripe billing, delete S3/R2 workspace media, and purge Better Auth workspace data concurrently.
    const [, firstPassMedia] = yield* Effect.all(
      [
        cancelWorkspaceStripeBilling(
          input.workspaceId,
          input.isLastAttempt === true,
          store,
          maybeConfig,
          maybePublicHttp,
        ),
        deleteMedia(),
        deleteBetterAuth(),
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
      // Invalidate cached instances BEFORE deleting rows so any in-flight transaction drains or
      // aborts instead of flushing pre-erasure state back to Postgres, then invalidate again
      // AFTER the DELETE to discard anything hydrated concurrently during the delete.
      yield* invalidatePostgresObjectCacheForWorkspace(input.workspaceId);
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
        Effect.mapError(
          (err) =>
            new ErasureDeliveryFailed({
              reason: `Domain object erasure failed for workspace ${input.workspaceId}: ${String(err)}`,
            }),
        ),
      );
    }

    // 6. Bulk-erase every snapshotted workspace member + initiating actor in PostHog.
    let erasedMembers = 0;
    let posthogPurged = yield* posthog.erasePersons([...memberUserIds]);
    if (posthogPurged) {
      erasedMembers += memberUserIds.size;
    }

    // 6b. Catch any members or OAuth apps written by in-flight requests during external I/O
    //     (Steps 2-6) before deleting operational rows.
    const latestMembers = yield* store.listWorkspaceMembers(input.workspaceId);
    const lateMemberIds = collectUnseenIds(
      latestMembers.map((member) => member.userId),
      memberUserIds,
    );
    if (lateMemberIds.length > 0) {
      for (const userId of lateMemberIds) {
        memberUserIds.add(userId);
      }
      const latePurged = yield* posthog.erasePersons(lateMemberIds);
      posthogPurged = posthogPurged && latePurged;
      if (latePurged) {
        erasedMembers += lateMemberIds.length;
      }
    }

    const latestApps = yield* store.listOAuthApps(input.workspaceId);
    const lateClientIds = collectUnseenIds(
      latestApps.map((app) => app.clientId),
      revokedClientIds,
    );
    if (lateClientIds.length > 0) {
      yield* deleteBetterAuth();
      for (const clientId of lateClientIds) {
        revokedClientIds.add(clientId);
      }
    }

    // 7. When running under a leased worker job, arm a durable continuation job BEFORE the
    //    atomic completion CAS so a crash/SIGTERM between `completeJob` and `deleteWorkspaceData`
    //    never strands operational PII behind a permanently `completed` job.
    let armedContinuationJobId: string | null = null;
    if (input.leaseFence !== undefined) {
      const preCheck = yield* store.getJob(input.leaseFence.jobId);
      if (
        preCheck === null ||
        preCheck.status !== "running" ||
        preCheck.attempts !== input.leaseFence.expectedAttempts
      ) {
        return { leaseLost: true };
      }

      const continuationJobId = `${input.leaseFence.jobId}_c${String(input.leaseFence.expectedAttempts)}`;
      yield* enqueueContinuationJob(store, {
        ...(input.actorUserId !== undefined ? { actorUserId: input.actorUserId } : {}),
        delayMs: DEFAULT_JOB_LEASE_MS,
        jobId: continuationJobId,
        memberUserIds: [...memberUserIds],
        workspaceId: input.workspaceId,
      });

      const wonLease = yield* claimFencedCompletion(
        store,
        input.leaseFence.jobId,
        input.leaseFence.expectedAttempts,
      );
      if (!wonLease) {
        yield* store.cancelJob(continuationJobId).pipe(
          catchAndWarnWorkerFailure({
            entityId: continuationJobId,
            message: "Failed to cancel unused erasure continuation job after lease loss",
            operation: "cancel_job",
            worker: "erasure",
            workspaceId: input.workspaceId,
          }),
        );

        return { leaseLost: true };
      }

      // If this worker stalled past DEFAULT_JOB_LEASE_MS after CAS and the continuation job
      // already started running or purged the workspace, defer to the continuation worker.
      const continuationRow = yield* store.getJob(continuationJobId);
      if (continuationRow === null || continuationRow.status !== "pending") {
        return { leaseLost: true };
      }

      armedContinuationJobId = continuationJobId;
    }

    // 8. Delete all operational tables for this workspace once external/domain purges succeed.
    //    On success, `deleteWorkspaceData` removes both the completed job and the armed
    //    continuation job atomically along with all other workspace operational rows.
    const deleteOutcome = yield* store.deleteWorkspaceData(input.workspaceId).pipe(Effect.result);
    if (Result.isFailure(deleteOutcome)) {
      if (armedContinuationJobId !== null) {
        // Shorten the already-armed continuation retry delay to 60s instead of waiting the full lease.
        yield* enqueueContinuationJob(store, {
          ...(input.actorUserId !== undefined ? { actorUserId: input.actorUserId } : {}),
          delayMs: 60_000,
          jobId: armedContinuationJobId,
          memberUserIds: [...memberUserIds],
          workspaceId: input.workspaceId,
        }).pipe(
          catchAndWarnWorkerFailure({
            entityId: armedContinuationJobId,
            message: "Failed to shorten erasure continuation job retry delay",
            operation: "enqueue_erasure_retry",
            worker: "erasure",
            workspaceId: input.workspaceId,
          }),
        );
      }

      return yield* deleteOutcome.failure;
    }

    // 8b. In-memory mode stores `PlatformStore` separately from `OperationalStore` (whereas
    //     `OperationalStorePostgres.deleteWorkspaceData` purges all 18 operational + 9 platform
    //     tables atomically inside one SQL transaction and returns `purgedTables: 27`).
    const purgedTables = yield* purgePlatformStoreIfNeeded({
      actorUserId: input.actorUserId,
      leaseFence: input.leaseFence,
      maybePlatformStore,
      memberUserIds,
      purgedTables: deleteOutcome.success.purgedTables,
      store,
      workspaceId: input.workspaceId,
    });

    // 9. Post-purge external catch-up sweep: delete any S3 media objects or Better Auth SSO
    //    providers written by in-flight requests between Steps 2-4 and `deleteWorkspaceData`.
    const secondPassOutcome = yield* Effect.all([deleteMedia(), deleteBetterAuth()], {
      concurrency: 2,
    }).pipe(Effect.result);
    if (Result.isFailure(secondPassOutcome)) {
      if (input.leaseFence !== undefined) {
        yield* enqueueContinuationJob(store, {
          ...(input.actorUserId !== undefined ? { actorUserId: input.actorUserId } : {}),
          delayMs: 60_000,
          jobId: `erase_${input.workspaceId}`,
          memberUserIds: [...memberUserIds],
          workspaceId: input.workspaceId,
        }).pipe(
          catchAndWarnWorkerFailure({
            entityId: `erase_${input.workspaceId}`,
            message: "Failed to enqueue post-purge erasure catch-up retry job",
            operation: "enqueue_erasure_retry",
            worker: "erasure",
            workspaceId: input.workspaceId,
          }),
        );
      }

      return yield* secondPassOutcome.failure;
    }

    const [secondPassMedia] = secondPassOutcome.success;

    return {
      erasedMembers,
      leaseLost: false,
      posthogPurged,
      purgedMediaObjects: firstPassMedia + secondPassMedia,
      purgedTables,
    };
  });

/**
 * Full GDPR cascade erasure across:
 * 1. Snapshot all workspace member user IDs BEFORE deleting operational rows
 * 2. Active Stripe subscription cancellation, final settlement, then payment method detachment
 * 3. S3/R2 workspace media prefix deletion (`workspaces/${workspaceId}/`)
 * 4. Better Auth workspace SSO providers & OAuth 2.1 clients/tokens
 * 5. `alchemy_domain_objects` workspace event/snapshot rows (when Postgres SqlClient is active)
 * 6. PostHog person bulk deletion for all snapshotted workspace members
 * 7. All 18 `OperationalStore` + 9 `PlatformStore` tables (27 total) + post-purge external catch-up sweep
 *
 * Failures in S3 deletion (including truncated pagination), Better Auth cleanup,
 * `DELETE FROM alchemy_domain_objects`, PostHog erasure, or `OperationalStore`
 * propagate so durable retry jobs trigger instead of silently completing partial erasure.
 */
export const eraseWorkspaceCascade = (input: {
  readonly actorUserId?: string;
  readonly memberUserIds?: readonly string[];
  readonly workspaceId: string;
}): Effect.Effect<
  {
    readonly erasedMembers: number;
    readonly posthogPurged: boolean;
    readonly purgedMediaObjects: number;
    readonly purgedTables: number;
  },
  ErasureDeliveryFailed | OperationalStoreError,
  OperationalStore | PostHogService
> =>
  executeWorkspaceCascade(input).pipe(
    Effect.map((result) =>
      result.leaseLost
        ? { erasedMembers: 0, posthogPurged: false, purgedMediaObjects: 0, purgedTables: 0 }
        : {
            erasedMembers: result.erasedMembers,
            posthogPurged: result.posthogPurged,
            purgedMediaObjects: result.purgedMediaObjects,
            purgedTables: result.purgedTables,
          },
    ),
  );

/**
 * Claims pending `erasure` jobs and runs full GDPR operational cascade erasure.
 */
export const runErasureOnce = (
  limit = 10,
): Effect.Effect<ErasureRunSummary, never, OperationalStore | PostHogService> =>
  Effect.gen(function* () {
    const store = yield* OperationalStore;
    const jobs = yield* store.claimDueJobs("erasure", limit).pipe(
      orElseWarnWorkerFailure({
        fallback: () => [],
        message: "Failed to claim due erasure jobs",
        operation: "claim_due_jobs",
        worker: "erasure",
      }),
    );

    let erasedWorkspaces = 0;
    let failedErasures = 0;
    let purgedTablesTotal = 0;

    yield* Effect.forEach(
      jobs,
      (job) =>
        Effect.gen(function* () {
          const parsed = yield* Schema.decodeEffect(ErasureJobPayloadSchema)(job.payloadJson).pipe(
            orElseWarnWorkerFailure({
              entityId: job.id,
              fallback: () => null,
              message: "Failed to decode erasure job payload",
              operation: "decode_job_payload",
              worker: "erasure",
              workspaceId: job.workspaceId,
            }),
          );

          if (parsed === null) {
            yield* store.failJob(job.id, "Malformed erasure job payload", null, job.attempts).pipe(
              catchAndWarnWorkerFailure({
                entityId: job.id,
                message: "Failed to mark malformed erasure job as failed",
                operation: "fail_job",
                worker: "erasure",
                workspaceId: job.workspaceId,
              }),
            );
            failedErasures += 1;

            return;
          }

          const outcome = yield* executeWorkspaceCascade({
            ...(parsed.actorUserId !== undefined ? { actorUserId: parsed.actorUserId } : {}),
            isLastAttempt: job.attempts >= job.maxAttempts,
            leaseFence: { expectedAttempts: job.attempts, jobId: job.id },
            ...(parsed.memberUserIds !== undefined ? { memberUserIds: parsed.memberUserIds } : {}),
            workspaceId: parsed.workspaceId,
          }).pipe(Effect.result);

          if (Result.isFailure(outcome)) {
            const nowMs = yield* Clock.currentTimeMillis;
            const canRetry = job.attempts < job.maxAttempts;
            const backoffMs = Math.min(
              60_000 * 2 ** Math.max(0, job.attempts - 1),
              MAX_ERASURE_BACKOFF_MS,
            );
            yield* warnWorkerFailure({
              entityId: job.id,
              errorTag: outcome.failure._tag,
              message: "Workspace GDPR erasure attempt failed",
              operation: "erase_workspace",
              reason: outcome.failure.reason,
              worker: "erasure",
              workspaceId: parsed.workspaceId,
            });
            // An erasure request never expires: a job that ran out of attempts starts a new round.
            yield* (
              canRetry
                ? store.failJob(job.id, outcome.failure.reason, nowMs + backoffMs, job.attempts)
                : store.restartJob(
                    job.id,
                    outcome.failure.reason,
                    nowMs + ERASURE_ROUND_DELAY_MS,
                    job.attempts,
                  )
            ).pipe(
              catchAndWarnWorkerFailure({
                entityId: job.id,
                message: "Failed to update failed erasure job state",
                operation: "fail_job",
                worker: "erasure",
                workspaceId: parsed.workspaceId,
              }),
            );
            failedErasures += 1;

            return;
          }

          if (outcome.success.leaseLost) {
            return;
          }

          if (!outcome.success.posthogPurged) {
            yield* warnWorkerFailure({
              entityId: job.id,
              errorTag: "PostHogErasureSkipped",
              message:
                "Workspace local erasure completed, but PostHog person erasure reported purged=false",
              operation: "erase_workspace_posthog",
              reason: "PostHog returned purged=false",
              worker: "erasure",
              workspaceId: parsed.workspaceId,
            });
          }

          erasedWorkspaces += 1;
          purgedTablesTotal += outcome.success.purgedTables;
        }).pipe(
          isolateWorkerItemDefect({
            entityId: job.id,
            fallback: () => undefined,
            message: "Unexpected defect while processing erasure job",
            operation: "process_erasure_job",
            worker: "erasure",
            workspaceId: job.workspaceId,
          }),
        ),
      { concurrency: 4, discard: true },
    );

    return { erasedWorkspaces, failedErasures, purgedTablesTotal };
  });

/**
 * Claims pending `userCleanup` jobs enqueued after account deletion, idempotently purging any
 * remaining operational memberships and API keys and erasing the user's PostHog analytics profile.
 */
export const runUserCleanupOnce = (
  limit = 10,
): Effect.Effect<UserCleanupRunSummary, never, OperationalStore | PostHogService> =>
  Effect.gen(function* () {
    const store = yield* OperationalStore;
    const posthog = yield* PostHogService;
    const jobs = yield* store.claimDueJobs("userCleanup", limit).pipe(
      orElseWarnWorkerFailure({
        fallback: () => [],
        message: "Failed to claim due userCleanup jobs",
        operation: "claim_due_jobs",
        worker: "erasure",
      }),
    );

    let cleanedUsers = 0;
    let failedCleanups = 0;

    yield* Effect.forEach(
      jobs,
      (job) =>
        Effect.gen(function* () {
          const parsed = yield* Schema.decodeEffect(UserCleanupJobPayloadSchema)(
            job.payloadJson,
          ).pipe(
            orElseWarnWorkerFailure({
              entityId: job.id,
              fallback: () => null,
              message: "Failed to decode userCleanup job payload",
              operation: "decode_job_payload",
              worker: "erasure",
              workspaceId: job.workspaceId,
            }),
          );

          if (parsed === null) {
            yield* store
              .failJob(job.id, "Malformed userCleanup job payload", null, job.attempts)
              .pipe(
                catchAndWarnWorkerFailure({
                  entityId: job.id,
                  message: "Failed to mark malformed userCleanup job as failed",
                  operation: "fail_job",
                  worker: "erasure",
                  workspaceId: job.workspaceId,
                }),
              );
            failedCleanups += 1;

            return;
          }

          const outcome = yield* store
            .deleteUserData(parsed.userId)
            .pipe(Effect.andThen(posthog.erasePerson(parsed.userId)), Effect.result);
          if (Result.isFailure(outcome)) {
            const nowMs = yield* Clock.currentTimeMillis;
            const canRetry = job.attempts < job.maxAttempts;
            const backoffMs = Math.min(
              60_000 * 2 ** Math.max(0, job.attempts - 1),
              MAX_ERASURE_BACKOFF_MS,
            );
            yield* warnWorkerFailure({
              entityId: job.id,
              errorTag: outcome.failure._tag,
              message: "User cleanup job attempt failed",
              operation: "delete_user_data",
              reason: outcome.failure.reason,
              worker: "erasure",
              workspaceId: job.workspaceId,
            });
            yield* store
              .failJob(
                job.id,
                outcome.failure.reason,
                canRetry ? nowMs + backoffMs : null,
                job.attempts,
              )
              .pipe(
                catchAndWarnWorkerFailure({
                  entityId: job.id,
                  message: "Failed to update failed userCleanup job state",
                  operation: "fail_job",
                  worker: "erasure",
                  workspaceId: job.workspaceId,
                }),
              );
            failedCleanups += 1;

            return;
          }

          const wonLease = yield* claimFencedCompletion(store, job.id, job.attempts).pipe(
            orElseWarnWorkerFailure({
              entityId: job.id,
              fallback: () => false,
              message: "Failed to complete fenced userCleanup job",
              operation: "complete_job",
              worker: "erasure",
              workspaceId: job.workspaceId,
            }),
          );
          if (!wonLease) {
            return;
          }

          cleanedUsers += 1;
        }).pipe(
          isolateWorkerItemDefect({
            entityId: job.id,
            fallback: () => undefined,
            message: "Unexpected defect while processing userCleanup job",
            operation: "process_user_cleanup_job",
            worker: "user-cleanup",
            workspaceId: job.workspaceId,
          }),
        ),
      { concurrency: 4, discard: true },
    );

    return { cleanedUsers, failedCleanups };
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
    const capturedServices = yield* Effect.context<PostHogService>();

    return {
      purgeWorkspace: Effect.fn(
        function* (args) {
          if (Option.isSome(maybeStore)) {
            const store = maybeStore.value;
            const initialMembers = yield* store.listWorkspaceMembers(args.workspaceId).pipe(
              orElseWarnWorkerFailure({
                fallback: () => [],
                message: "Failed to snapshot workspace members before erasure",
                operation: "list_workspace_members",
                worker: "erasure",
                workspaceId: args.workspaceId,
              }),
            );
            const memberUserIds = Array.from(
              new Set<string>([...initialMembers.map((member) => member.userId), args.erasedBy]),
            );

            const outcome = yield* eraseWorkspaceCascade({
              actorUserId: args.erasedBy,
              memberUserIds,
              workspaceId: args.workspaceId,
            }).pipe(
              Effect.provideService(OperationalStore, store),
              Effect.provideContext(capturedServices),
              Effect.result,
            );

            if (Result.isFailure(outcome)) {
              const nowMs = yield* Clock.currentTimeMillis;
              const payloadJson = yield* Schema.encodeEffect(ErasureJobPayloadSchema)({
                actorUserId: args.erasedBy,
                memberUserIds,
                workspaceId: args.workspaceId,
              }).pipe(
                orElseWarnWorkerFailure({
                  fallback: () => "{}",
                  message: "Failed to encode erasure retry job payload",
                  operation: "encode_job_payload",
                  worker: "erasure",
                  workspaceId: args.workspaceId,
                }),
              );
              yield* store
                .enqueueJob({
                  fingerprint: null,
                  id: `erase_${args.workspaceId}`,
                  kind: "erasure",
                  maxAttempts: 5,
                  payloadJson,
                  runAtMs: nowMs + 15_000,
                  targetRef: args.workspaceId,
                  workspaceId: args.workspaceId,
                })
                .pipe(
                  catchAndWarnWorkerFailure({
                    entityId: `erase_${args.workspaceId}`,
                    message: "Failed to enqueue durable erasure retry job",
                    operation: "enqueue_erasure_retry",
                    worker: "erasure",
                    workspaceId: args.workspaceId,
                  }),
                );

              return yield* outcome.failure;
            }

            return { purged: outcome.success.posthogPurged };
          }

          const erased = yield* posthog.erasePerson(args.erasedBy);

          return { purged: erased };
        },
        Effect.mapError((err) => new ErasureDeliveryFailed({ reason: err.reason })),
      ),
    };
  }),
);
