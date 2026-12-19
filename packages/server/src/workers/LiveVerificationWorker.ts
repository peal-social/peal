import { PealApi, RecordTargetLiveVerification } from "@peal/domain";
import { PostId, PostTargetId, WorkspaceId } from "@peal/shared/Ids";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import { SocialAdapterRegistry } from "../adapters/social/SocialAdapter.ts";
import { AuthService } from "../auth/AuthService.ts";
import { TokenVault } from "../auth/TokenVault.ts";
import { ServerConfig } from "../config/ServerConfig.ts";
import { OperationalStore } from "../db/OperationalStore.ts";
import { Mailer } from "../mail/Mailer.ts";
import { LiveVerificationPayloadSchema } from "./PostDispatchWorker.ts";

export interface LiveVerificationRunSummary {
  readonly checked: number;
  readonly restrictedCount: number;
  readonly verifiedPublicCount: number;
}

const MAX_LIVE_VERIFICATION_BACKOFF_MS = 30 * 60 * 1000;

const isPermanentVaultCredentialError = (reason: string): boolean =>
  reason.startsWith("No encrypted social credentials found") ||
  reason.includes("does not belong to workspace") ||
  reason.includes(", expected ");

/**
 * 5-minute post-publish live visibility verification worker.
 * Catches TikTok Direct Post silent "Self Only" / private downgrades and YouTube privacy blocks,
 * updating the `Post` aggregate and alerting workspace owners immediately.
 */
export const runLiveVerificationOnce = (
  limit = 20,
): Effect.Effect<
  LiveVerificationRunSummary,
  never,
  | OperationalStore
  | TokenVault
  | SocialAdapterRegistry
  | AuthService
  | typeof PealApi.Client.Identifier
  | Mailer
  | ServerConfig
> =>
  Effect.gen(function* () {
    const store = yield* OperationalStore;
    const vault = yield* TokenVault;
    const registry = yield* SocialAdapterRegistry;
    const auth = yield* AuthService;
    const peal = yield* PealApi.Client;
    const mailer = yield* Mailer;
    const config = yield* ServerConfig;

    const [jobs, headers] = yield* Effect.all(
      [
        store.claimDueJobs("liveVerification", limit).pipe(Effect.orElseSucceed(() => [])),
        auth.internalSystemHeaders("live-verification-worker"),
      ],
      { concurrency: 2 },
    );
    const appBase = config.appUrl.replace(/\/+$/u, "");

    let checked = 0;
    let verifiedPublicCount = 0;
    let restrictedCount = 0;

    yield* Effect.forEach(
      jobs,
      (job) =>
        Effect.gen(function* () {
          const payload = yield* Schema.decodeEffect(LiveVerificationPayloadSchema)(
            job.payloadJson,
          ).pipe(Effect.orElseSucceed(() => null));

          if (
            payload === null ||
            payload.platform === undefined ||
            payload.externalPostId === undefined ||
            payload.socialAccountId === undefined
          ) {
            yield* store.completeJob(job.id, job.attempts).pipe(Effect.ignore);
            return;
          }

          const platform = payload.platform;
          const externalPostId = payload.externalPostId;
          const storedResult = yield* vault
            .getSocialCredential(payload.socialAccountId, {
              platform,
              workspaceId: payload.workspaceId,
            })
            .pipe(Effect.result);

          if (Result.isFailure(storedResult)) {
            const reason = storedResult.failure.reason;
            if (!isPermanentVaultCredentialError(reason) && job.attempts < job.maxAttempts) {
              const nowMs = yield* Clock.currentTimeMillis;
              const backoffMs = Math.min(
                60_000 * 2 ** Math.max(0, job.attempts - 1),
                MAX_LIVE_VERIFICATION_BACKOFF_MS,
              );
              yield* store
                .failJob(job.id, reason, nowMs + backoffMs, job.attempts)
                .pipe(Effect.ignore);
              return;
            }

            yield* store.completeJob(job.id, job.attempts).pipe(Effect.ignore);
            return;
          }

          const stored = storedResult.success;

          const adapter = registry.get(platform);
          const outcome = yield* adapter
            .verifyLive(stored.credentials, externalPostId)
            .pipe(Effect.result);

          checked += 1;

          const workspaceId = WorkspaceId.make(payload.workspaceId);
          const postId = PostId.make(payload.postId);
          const targetId = PostTargetId.make(payload.targetId);

          if (Result.isFailure(outcome)) {
            const isTransient =
              outcome.failure.kind === "rate_limited" || outcome.failure.kind === "network_error";
            if (isTransient && job.attempts < job.maxAttempts) {
              const nowMs = yield* Clock.currentTimeMillis;
              const backoffMs = Math.min(60_000 * job.attempts, MAX_LIVE_VERIFICATION_BACKOFF_MS);
              yield* store
                .failJob(job.id, outcome.failure.reason, nowMs + backoffMs, job.attempts)
                .pipe(Effect.ignore);
              return;
            }

            yield* Effect.all(
              [
                peal
                  .RecordTargetLiveVerification(
                    new RecordTargetLiveVerification({
                      liveVerification: "unknown",
                      postId,
                      targetId,
                      workspaceId,
                    }),
                    { headers },
                  )
                  .pipe(Effect.ignore),
                store.completeJob(job.id, job.attempts).pipe(Effect.ignore),
              ],
              { concurrency: 2, discard: true },
            );
            return;
          }

          const isPublic = outcome.success.verified && outcome.success.publiclyVisible;
          const liveVerification = isPublic ? "verifiedPublic" : "restrictedOrPrivate";

          if (isPublic) {
            verifiedPublicCount += 1;
          } else {
            restrictedCount += 1;
          }

          if (isPublic) {
            yield* Effect.all(
              [
                peal
                  .RecordTargetLiveVerification(
                    new RecordTargetLiveVerification({
                      liveVerification,
                      postId,
                      targetId,
                      workspaceId,
                    }),
                    { headers },
                  )
                  .pipe(Effect.ignore),
                store.completeJob(job.id, job.attempts).pipe(Effect.ignore),
              ],
              { concurrency: 2, discard: true },
            );
            return;
          }

          const postUrl = `${appBase}/${encodeURIComponent(payload.workspaceId)}/publish/${encodeURIComponent(payload.postId)}`;
          const [owners] = yield* Effect.all(
            [
              store
                .listOwnerEmails(payload.workspaceId)
                .pipe(Effect.orElseSucceed(() => [] as readonly string[])),
              peal
                .RecordTargetLiveVerification(
                  new RecordTargetLiveVerification({
                    liveVerification,
                    postId,
                    targetId,
                    workspaceId,
                  }),
                  { headers },
                )
                .pipe(Effect.ignore),
            ],
            { concurrency: 2 },
          );

          yield* Effect.forEach(
            owners,
            (to) =>
              mailer
                .send({
                  email: {
                    failureReason:
                      outcome.success.reason ??
                      "Post was accepted by the platform API but is currently private or restricted on the live profile.",
                    kind: "postPublishFailed",
                    platform,
                    postPreview: `Live verification flagged ${externalPostId}`,
                    postUrl,
                    unconfirmed: true,
                    workspaceName: payload.workspaceId,
                  },
                  idempotencyKey: `live-verify-restricted-${payload.postId}-${payload.targetId}-${to}`,
                  to,
                })
                .pipe(Effect.ignore),
            { concurrency: 4, discard: true },
          );

          yield* store.completeJob(job.id, job.attempts).pipe(Effect.ignore);
        }),
      { concurrency: 6, discard: true },
    );

    return { checked, restrictedCount, verifiedPublicCount };
  });
