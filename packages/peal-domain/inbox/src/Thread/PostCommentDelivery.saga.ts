import * as Domain from "@alchemy.run/domain";
import type * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { Activity } from "effect/workflow";
import type { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { Allowance } from "../Comment/Allowance.external.ts";
import { claimIdOf, ReplyId } from "../Comment/Reply.id.ts";
import { Outcome } from "../Comment/Reply.ts";
import { Gate } from "../Gate.external.ts";
import { EndPostComment } from "./EndPostComment.command.ts";
import { StartPostComment } from "./StartPostComment.command.ts";
import { postCommentOf, Thread } from "./Thread.aggregate.ts";
import { ThreadId } from "./Thread.id.ts";

const Plan = Schema.Union([
  Schema.TaggedStruct("Pending", { workspaceId: WorkspaceId, writtenAt: Schema.DateTimeUtc }),
  Schema.TaggedStruct("Done", {}),
]);

const Called = Schema.Union([
  Schema.TaggedStruct("Called", { outcome: Outcome }),
  Schema.TaggedStruct("Stopped", {}),
]);
type Called = typeof Called.Type;

/**
 * Sends one top-level comment on a post, once, mirroring `Delivery`:
 * `plan`, `claim`, `call` (attempt committed before calling the platform;
 * retries look up via `findPostComment`, never sending blindly), and `end`.
 */
export class PostCommentDelivery extends Domain.Saga(
  "PostCommentDelivery",
  { key: ReplyId, input: { threadId: ThreadId, replyId: ReplyId } },
  {
    description:
      "Sends one top-level comment on a post, once: a call that may have left is looked up, never sent again.",
  },
) {}

export const PostCommentDeliveryLive = PostCommentDelivery.toLayer(
  Effect.gen(function* () {
    const threads = yield* Thread;
    const gate = yield* Gate;
    const allowance = yield* Allowance;

    return Effect.fn(function* ({ threadId, replyId }) {
      const plan = yield* Activity.make({
        name: "plan",
        success: Plan,
        execute: threads.get(threadId).pipe(
          Effect.map((s) => {
            const comment = postCommentOf(s, replyId);
            return s._tag === "Followed" &&
              comment !== undefined &&
              comment.status._tag === "Pending"
              ? {
                  _tag: "Pending" as const,
                  workspaceId: s.workspaceId,
                  writtenAt: comment.writtenAt,
                }
              : { _tag: "Done" as const };
          }),
        ),
      });
      if (plan._tag === "Done") return;
      const claim = {
        claimId: claimIdOf(replyId),
        workspaceId: plan.workspaceId,
        at: plan.writtenAt,
      };

      const granted = yield* Activity.make({
        name: "claim",
        success: Schema.Boolean,
        execute: allowance.claim(claim).pipe(
          Effect.as(true),
          Effect.catchTag("LimitReached", () => Effect.succeed(false)),
        ),
      });
      if (!granted) {
        yield* Activity.make({
          name: "refused",
          execute: threads.send(
            EndPostComment.make({
              threadId,
              replyId,
              outcome: { _tag: "Failed", reason: "limitReached" },
            }),
          ),
        });
        return;
      }

      const ask = (lookUp: boolean, socialAccountId: SocialAccountId, startedAt: DateTime.Utc) =>
        (lookUp ? gate.findPostComment : gate.commentOnPost)({
          socialAccountId,
          threadId,
          replyId,
          startedAt,
        }).pipe(
          Effect.map((answer): Called => ({ _tag: "Called", outcome: answer })),
          Effect.catchTag("ReplyRefused", (refused) =>
            Effect.succeed<Called>({
              _tag: "Called",
              outcome: { _tag: "Failed", reason: refused.reason },
            }),
          ),
          Effect.catchDefect(() =>
            Effect.succeed<Called>({
              _tag: "Called",
              outcome: { _tag: "Unconfirmed", reason: "adapterFailure" },
            }),
          ),
        );

      const called = yield* Activity.make({
        name: "call",
        success: Called,
        execute: Effect.gen(function* () {
          const s = yield* threads.get(threadId);
          const comment = postCommentOf(s, replyId);
          if (s._tag !== "Followed" || comment === undefined || comment.status._tag !== "Pending") {
            return { _tag: "Stopped" } as Called;
          }
          if (comment.status.attemptedAt !== null)
            return yield* ask(true, s.socialAccountId, comment.status.attemptedAt);
          const { reply: started } = yield* threads.send(
            StartPostComment.make({ threadId, replyId }),
          );

          return started.call._tag === "Send"
            ? yield* ask(false, started.call.socialAccountId, started.call.startedAt)
            : ({ _tag: "Stopped" } as Called);
        }),
      });

      if (called._tag === "Stopped") {
        yield* Activity.make({
          name: "release",
          execute: threads
            .get(threadId)
            .pipe(
              Effect.flatMap((s) =>
                postCommentOf(s, replyId)?.status._tag === "Failed"
                  ? allowance.release(claim)
                  : Effect.void,
              ),
            ),
        });
        return;
      }

      yield* Activity.make({
        name: "end",
        execute: threads.send(EndPostComment.make({ threadId, replyId, outcome: called.outcome })),
      });
    });
  }),
);
