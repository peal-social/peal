import type { PealApi, TargetOutcomeStatus } from "@peal/domain";
import { CreatePost, RecordTargetOutcome, SchedulePost, StartPostPublishing } from "@peal/domain";
import { PostId, PostTargetId, SocialAccountId, WorkspaceId } from "@peal/shared/Ids";
import { TimeZone } from "@peal/shared/TimeZone";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import type * as Headers from "effect/http/Headers";

/** One target for each outcome: `tgt_0`, `tgt_1`... `null` leaves a target waiting for its own. */
type Outcomes = ReadonlyArray<TargetOutcomeStatus | null>;

/** Drives posts of a workspace through the commands the server's own workers send. */
export const postsOf = (
  peal: typeof PealApi.Client.Service,
  headers: Headers.Input,
  workspace: string,
) => {
  const workspaceId = WorkspaceId.make(workspace);
  const options = { headers };

  const create = (id: string, targets = 1) =>
    peal.CreatePost(
      new CreatePost({
        idempotencyKey: `idem_${id}`,
        parts: [{ mediaIds: [], text: `Synthetic copy of ${id}` }],
        postId: PostId.make(id),
        targets: Array.from({ length: targets }, (_, index) => ({
          platform: "linkedin",
          socialAccountId: SocialAccountId.make(`sa_${String(index)}`),
          targetId: PostTargetId.make(`tgt_${String(index)}`),
        })),
        workspaceId,
      }),
      options,
    );
  const schedule = (id: string, scheduledAt: string) =>
    peal.SchedulePost(
      new SchedulePost({
        postId: PostId.make(id),
        scheduledAt: DateTime.makeUnsafe(scheduledAt),
        timeZone: TimeZone.make("UTC"),
        workspaceId,
      }),
      options,
    );
  const publish = (id: string, outcomes: Outcomes) =>
    Effect.gen(function* () {
      yield* peal.StartPostPublishing(
        new StartPostPublishing({ postId: PostId.make(id), workspaceId }),
        options,
      );
      for (const [index, status] of outcomes.entries()) {
        if (status !== null) {
          yield* peal.RecordTargetOutcome(
            new RecordTargetOutcome({
              failureReason: status === "failed" ? "Synthetic failure" : null,
              liveVerification: "verifiedPublic",
              permalink: null,
              platformPostId: null,
              postId: PostId.make(id),
              status,
              targetId: PostTargetId.make(`tgt_${String(index)}`),
              workspaceId,
            }),
            options,
          );
        }
      }
    });

  return { create, publish, schedule };
};
