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
import type * as SqlError from "effect/sql/SqlError";
import { PealBetterAuth } from "../auth/EnterpriseAuth.ts";
import { closeLatestCheckout } from "../billing/StripeCheckout.ts";
import { undoExtraStripeSubscription } from "../billing/StripeRefund.ts";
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
import { deleteWorkspaceLocalMedia } from "../media/LocalMedia.ts";
import { MediaStorage } from "../media/MediaStorage.ts";
import { PublicHttp } from "../outbound/PublicHttp.ts";
import {
  deleteWorkspaceDomainObjects,
  listLostErasures,
} from "../runtime/DomainObjectOwnership.ts";
import { invalidatePostgresObjectCacheForWorkspace } from "../runtime/PostgresClusterRuntime.ts";
import { PostHogService } from "../telemetry/PostHogService.ts";
import { erasureJobId } from "./JobIds.ts";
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

    // An open Checkout page can still be paid after the workspace is gone, and a payment made just
    // before the deletion may not have reached the billing row yet.
    const closeCheckout = closeLatestCheckout(workspaceId).pipe(
      Effect.flatMap((paid) =>
        paid === null || paid.id === billing.stripeSubscriptionId
          ? Effect.void
          : undoExtraStripeSubscription({
              referenceId: workspaceId,
              subscriptionId: paid.id,
              workspaceId,
            }),
      ),
      Effect.provide(creds),
      Effect.provideService(HttpClient.HttpClient, client),
      Effect.provideService(OperationalStore, store),
      Effect.mapError(
        (err) =>
          new ErasureDeliveryFailed({ reason: `Stripe Checkout closing failed: ${String(err)}` }),
      ),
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

    yield* closeCheckout;
    const subscriptionId = yield* findSubscription;
    const endedSubscription = yield* endSubscription(subscriptionId);
    yield* settle(endedSubscription);
    yield* detachMethods;
  });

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
  workspaceId: string,
  jobId: string,
  expectedAttempts: number,
): Effect.Effect<boolean, OperationalStoreError> =>
  Effect.gen(function* () {
    yield* store.completeJob(workspaceId, jobId, expectedAttempts);
    const current = yield* store.getJob(jobId);

    return (
      current !== null && current.status === "completed" && current.attempts === expectedAttempts
    );
  });

/** Stores the job that finishes an erasure if nothing else does. A running one is left alone. */
const scheduleErasureJob = (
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
    }).pipe(Effect.orDie);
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

/**
 * In-memory mode stores `PlatformStore` separately from `OperationalStore`, whereas
 * `OperationalStorePostgres.deleteWorkspaceData` purges all 18 operational + 9 platform tables
 * atomically inside one SQL transaction and returns `purgedTables: 27`.
 */
const purgePlatformStoreIfNeeded = (
  maybePlatformStore: Option.Option<PlatformStore["Service"]>,
  workspaceId: string,
  purgedTables: number,
): Effect.Effect<number, ErasureDeliveryFailed> =>
  purgedTables >= 18 + PLATFORM_STORE_TABLE_COUNT || Option.isNone(maybePlatformStore)
    ? Effect.succeed(purgedTables)
    : maybePlatformStore.value.deleteWorkspaceData(workspaceId).pipe(
        Effect.mapBoth({
          onFailure: (err) =>
            new ErasureDeliveryFailed({
              reason: `PlatformStore workspace erasure failed: ${err.reason}`,
            }),
          onSuccess: (platform) => purgedTables + platform.purgedTables,
        }),
      );

const executeWorkspaceCascade = (input: {
  readonly actorUserId?: string;
  readonly isLastAttempt?: boolean;
  readonly leaseFence?: { readonly expectedAttempts: number; readonly jobId: string };
  readonly memberUserIds?: readonly string[];
  /** The job, stored before this run, that finishes the erasure if this run stops. */
  readonly recordedJobId?: string;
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

    const deleteMedia = Effect.fnUntraced(function* () {
      deleteWorkspaceLocalMedia(input.workspaceId);

      return Option.isSome(maybeMediaStorage)
        ? yield* maybeMediaStorage.value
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
        : 0;
    });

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
      // Delete every domain event, receipt, alarm, view, and child aggregate this workspace owns
      // while preserving ONLY the PII-free `meta` tombstone (`{"_tag":"Erased"}`) on the Workspace
      // aggregate so `ErasedWorkspaceStaysErased` still holds across cold restarts.
      // Invalidate cached instances BEFORE deleting rows so any in-flight transaction drains or
      // aborts instead of flushing pre-erasure state back to Postgres, then invalidate again
      // AFTER the DELETE to discard anything hydrated concurrently during the delete.
      yield* invalidatePostgresObjectCacheForWorkspace(input.workspaceId);
      yield* deleteWorkspaceDomainObjects(sql, input.workspaceId).pipe(
        Effect.flatMap((deleted) =>
          invalidatePostgresObjectCacheForWorkspace(
            input.workspaceId,
            new Set(deleted.map((row) => row.object)),
          ),
        ),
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
    let recordedJobId = input.recordedJobId;
    if (input.leaseFence !== undefined) {
      const preCheck = yield* store.getJob(input.leaseFence.jobId);
      if (
        preCheck === null ||
        preCheck.status !== "running" ||
        preCheck.attempts !== input.leaseFence.expectedAttempts
      ) {
        return { leaseLost: true };
      }

      const continuationJobId = `${input.leaseFence.jobId}:c${String(input.leaseFence.expectedAttempts)}`;
      yield* scheduleErasureJob(store, {
        ...(input.actorUserId !== undefined ? { actorUserId: input.actorUserId } : {}),
        delayMs: DEFAULT_JOB_LEASE_MS,
        jobId: continuationJobId,
        memberUserIds: [...memberUserIds],
        workspaceId: input.workspaceId,
      });

      const wonLease = yield* claimFencedCompletion(
        store,
        input.workspaceId,
        input.leaseFence.jobId,
        input.leaseFence.expectedAttempts,
      );
      if (!wonLease) {
        yield* store.cancelJob(input.workspaceId, continuationJobId).pipe(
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

      recordedJobId = continuationJobId;
    }

    const finish = Effect.gen(function* () {
      // 8. Delete all operational tables for this workspace once external/domain purges succeed.
      //    The recorded job outlives them: after this step nothing else says that step 9 is due.
      const operational = yield* store.deleteWorkspaceData(input.workspaceId, recordedJobId);
      const purgedTables = yield* purgePlatformStoreIfNeeded(
        maybePlatformStore,
        input.workspaceId,
        operational.purgedTables,
      );

      // 9. Post-purge external catch-up sweep: delete any S3 media objects or Better Auth SSO
      //    providers written by in-flight requests between Steps 2-4 and `deleteWorkspaceData`.
      const [secondPassMedia] = yield* Effect.all([deleteMedia(), deleteBetterAuth()], {
        concurrency: 2,
      });

      if (recordedJobId !== undefined) {
        yield* store.cancelJob(input.workspaceId, recordedJobId);
      }

      return {
        erasedMembers,
        leaseLost: false as const,
        posthogPurged,
        purgedMediaObjects: firstPassMedia + secondPassMedia,
        purgedTables,
      };
    });

    // The job this worker claimed is already completed, so bring the continuation forward instead.
    return yield* finish.pipe(
      Effect.tapError(() =>
        input.leaseFence !== undefined && recordedJobId !== undefined
          ? scheduleErasureJob(store, {
              ...(input.actorUserId !== undefined ? { actorUserId: input.actorUserId } : {}),
              delayMs: 60_000,
              jobId: recordedJobId,
              memberUserIds: [...memberUserIds],
              workspaceId: input.workspaceId,
            }).pipe(
              catchAndWarnWorkerFailure({
                entityId: recordedJobId,
                message: "Failed to shorten erasure continuation job retry delay",
                operation: "enqueue_erasure_retry",
                worker: "erasure",
                workspaceId: input.workspaceId,
              }),
            )
          : Effect.void,
      ),
    );
  });

/**
 * Full GDPR cascade erasure across:
 * 1. Snapshot all workspace member user IDs BEFORE deleting operational rows
 * 2. Active Stripe subscription cancellation, final settlement, then payment method detachment
 * 3. S3/R2 workspace media prefix deletion (`workspaces/${workspaceId}/`)
 * 4. Better Auth workspace SSO providers, directory (SCIM) data & OAuth 2.1 clients/tokens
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
  readonly recordedJobId?: string;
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
            yield* store
              .failJob(job.workspaceId, job.id, "Malformed erasure job payload", null, job.attempts)
              .pipe(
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
                ? store.failJob(
                    job.workspaceId,
                    job.id,
                    outcome.failure.reason,
                    nowMs + backoffMs,
                    job.attempts,
                  )
                : store.restartJob(
                    job.workspaceId,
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

/** Gives every erased workspace that still holds data, and that no job would delete, a new job. */
export const resumeLostErasures = (
  sql: SqlClient,
): Effect.Effect<
  number,
  OperationalStoreError | SqlError.SqlError | Schema.SchemaError,
  OperationalStore
> =>
  Effect.gen(function* () {
    const store = yield* OperationalStore;
    const lost = yield* listLostErasures(sql);
    for (const workspaceId of lost) {
      // Not due at once: the workspace may have been erased a moment ago, by a run just starting.
      yield* scheduleErasureJob(store, {
        delayMs: DEFAULT_JOB_LEASE_MS,
        // An id of its own, since a completed job under the usual one can't be scheduled again.
        jobId: `${erasureJobId(workspaceId)}:resumed`,
        memberUserIds: [],
        workspaceId,
      });
    }

    return lost.length;
  });

/**
 * Claims pending `userCleanup` jobs stored by an account deletion, idempotently purging any
 * remaining operational memberships and API keys and erasing the user's PostHog analytics profile.
 */
export const runUserCleanupOnce = (
  limit = 10,
): Effect.Effect<UserCleanupRunSummary, never, OperationalStore | PostHogService> =>
  Effect.gen(function* () {
    const store = yield* OperationalStore;
    const posthog = yield* PostHogService;
    const maybeBetterAuth = yield* Effect.serviceOption(PealBetterAuth);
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
              .failJob(
                job.workspaceId,
                job.id,
                "Malformed userCleanup job payload",
                null,
                job.attempts,
              )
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

          const outcome = yield* Effect.gen(function* () {
            // The job is stored before the account is deleted, and that deletion can fail.
            if (
              Option.isSome(maybeBetterAuth) &&
              (yield* maybeBetterAuth.value.userExists(parsed.userId))
            ) {
              return "accountKept" as const;
            }
            yield* store.deleteUserData(parsed.userId);
            yield* posthog.erasePerson(parsed.userId);

            return "cleaned" as const;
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
              message: "User cleanup job attempt failed",
              operation: "delete_user_data",
              reason: outcome.failure.reason,
              worker: "erasure",
              workspaceId: job.workspaceId,
            });
            yield* store
              .failJob(
                job.workspaceId,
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

          if (outcome.success === "accountKept") {
            // Removed rather than completed, so that a later deletion can store its own.
            yield* store.cancelJob(job.workspaceId, job.id).pipe(
              catchAndWarnWorkerFailure({
                entityId: job.id,
                message: "Failed to remove the userCleanup job of an account that was kept",
                operation: "cancel_job",
                worker: "erasure",
                workspaceId: job.workspaceId,
              }),
            );

            return;
          }

          const wonLease = yield* claimFencedCompletion(
            store,
            job.workspaceId,
            job.id,
            job.attempts,
          ).pipe(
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
 * and PostHog person deletion for all workspace members). A durable job is stored first, so a stop
 * or a failure at any point leaves the erasure to the worker.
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
            const recordedJobId = erasureJobId(args.workspaceId);
            const scheduleJob = (memberUserIds: readonly string[], delayMs: number) =>
              scheduleErasureJob(store, {
                actorUserId: args.erasedBy,
                delayMs,
                jobId: recordedJobId,
                memberUserIds,
                workspaceId: args.workspaceId,
              });

            // The cascade deletes the event that asked for this erasure, so it is recorded first,
            // due once this run must be over. If that fails, dying has the event delivered again.
            const memberUserIds = yield* store.listWorkspaceMembers(args.workspaceId).pipe(
              Effect.map((members) =>
                Array.from(new Set<string>([...members.map((m) => m.userId), args.erasedBy])),
              ),
              Effect.tap((userIds) => scheduleJob(userIds, DEFAULT_JOB_LEASE_MS)),
              Effect.orDie,
            );

            const outcome = yield* eraseWorkspaceCascade({
              actorUserId: args.erasedBy,
              memberUserIds,
              recordedJobId,
              workspaceId: args.workspaceId,
            }).pipe(
              Effect.provideService(OperationalStore, store),
              Effect.provideContext(capturedServices),
              Effect.result,
            );

            if (Result.isFailure(outcome)) {
              yield* scheduleJob(memberUserIds, 15_000).pipe(
                catchAndWarnWorkerFailure({
                  entityId: recordedJobId,
                  message: "Failed to bring the recorded erasure job forward",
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
