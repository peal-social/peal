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

    const jobs = yield* store
      .claimDueJobs("liveVerification", limit)
      .pipe(Effect.orElseSucceed(() => []));
    const headers = yield* auth.internalSystemHeaders("live-verification-worker");

    let checked = 0;
    let verifiedPublicCount = 0;
    let restrictedCount = 0;

    for (const job of jobs) {
      const payload = yield* Schema.decodeEffect(LiveVerificationPayloadSchema)(
        job.payloadJson,
      ).pipe(Effect.orElseSucceed(() => null));

      if (
        payload === null ||
        payload.platform === undefined ||
        payload.externalPostId === undefined ||
        payload.socialAccountId === undefined
      ) {
        yield* store.completeJob(job.id).pipe(Effect.ignore);
        continue;
      }

      const stored = yield* vault
        .getSocialCredential(payload.socialAccountId, {
          platform: payload.platform,
          workspaceId: payload.workspaceId,
        })
        .pipe(Effect.orElseSucceed(() => null));

      if (stored === null) {
        yield* store.completeJob(job.id).pipe(Effect.ignore);
        continue;
      }

      const adapter = registry.get(payload.platform);
      const outcome = yield* adapter
        .verifyLive(stored.credentials, payload.externalPostId)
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
          yield* store
            .failJob(job.id, outcome.failure.reason, nowMs + 60_000 * job.attempts)
            .pipe(Effect.ignore);
          continue;
        }

        yield* peal
          .RecordTargetLiveVerification(
            new RecordTargetLiveVerification({
              liveVerification: "unknown",
              postId,
              targetId,
              workspaceId,
            }),
            { headers },
          )
          .pipe(Effect.ignore);
        yield* store.completeJob(job.id).pipe(Effect.ignore);
        continue;
      }

      const isPublic = outcome.success.verified && outcome.success.publiclyVisible;
      const liveVerification = isPublic ? "verifiedPublic" : "restrictedOrPrivate";

      if (isPublic) {
        verifiedPublicCount += 1;
      } else {
        restrictedCount += 1;
      }

      yield* peal
        .RecordTargetLiveVerification(
          new RecordTargetLiveVerification({
            liveVerification,
            postId,
            targetId,
            workspaceId,
          }),
          { headers },
        )
        .pipe(Effect.ignore);

      if (!isPublic) {
        const owners = yield* store
          .listOwnerEmails(payload.workspaceId)
          .pipe(Effect.orElseSucceed(() => [] as readonly string[]));
        const postUrl = `${config.appUrl.replace(/\/+$/u, "")}/${encodeURIComponent(payload.workspaceId)}/publish/${encodeURIComponent(payload.postId)}`;

        for (const to of owners) {
          yield* mailer
            .send({
              email: {
                failureReason:
                  outcome.success.reason ??
                  "Post was accepted by the platform API but is currently private or restricted on the live profile.",
                kind: "postPublishFailed",
                platform: payload.platform,
                postPreview: `Live verification flagged ${payload.externalPostId}`,
                postUrl,
                unconfirmed: true,
                workspaceName: payload.workspaceId,
              },
              idempotencyKey: `live-verify-restricted-${payload.postId}-${payload.targetId}-${to}`,
              to,
            })
            .pipe(Effect.ignore);
        }
      }

      yield* store.completeJob(job.id).pipe(Effect.ignore);
    }

    return { checked, restrictedCount, verifiedPublicCount };
  });
