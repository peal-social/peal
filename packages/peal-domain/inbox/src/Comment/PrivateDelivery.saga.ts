import * as Domain from "@alchemy.run/domain";
import type * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { Activity, DurableClock } from "effect/workflow";
import type { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { Gate } from "../Gate.external.ts";
import { Allowance } from "./Allowance.external.ts";
import { Comment, privateReplyOf } from "./Comment.aggregate.ts";
import { CommentId } from "./Comment.id.ts";
import { EndPrivateReply } from "./EndPrivateReply.command.ts";
import { claimIdOf, ReplyId } from "./Reply.id.ts";
import { Outcome } from "./Reply.ts";
import { StartPrivateReply } from "./StartPrivateReply.command.ts";

/**
 * Exponential backoff delays before retrying a private reply after Meta
 * returns a confirmed rate-limit refusal (nothing was sent).
 */
export const privateReplyRateLimitBackoffs = [
  Duration.seconds(15),
  Duration.seconds(60),
  Duration.seconds(240),
] as const;

const Plan = Schema.Union([
  Schema.TaggedStruct("Pending", { workspaceId: WorkspaceId, writtenAt: Schema.DateTimeUtc }),
  Schema.TaggedStruct("Done", {}),
]);

const Called = Schema.Union([
  Schema.TaggedStruct("Called", { outcome: Outcome }),
  Schema.TaggedStruct("RateLimited", {}),
  Schema.TaggedStruct("Stopped", {}),
]);
type Called = typeof Called.Type;

/**
 * Sends one private reply, once, step by step as `Delivery` sends a public
 * one: `plan`, `claim` (one outbound message, under `reply:<replyId>`),
 * `call` (the attempt recorded before the call; a run that finds it looks
 * the reply up with `findPrivateReply`, never sends again; a confirmed
 * `rateLimited` refusal retries with durable exponential backoff), and `end`.
 * One handed over before its call gives its claim back. Ids only.
 */
export class PrivateDelivery extends Domain.Saga(
  "PrivateDelivery",
  { key: ReplyId, input: { commentId: CommentId, replyId: ReplyId } },
  {
    description:
      "Sends one private reply to a comment's author, once: a call that may have left is looked up, never sent again; rate limits back off and retry.",
  },
) {}

export const PrivateDeliveryLive = PrivateDelivery.toLayer(
  Effect.gen(function* () {
    const comments = yield* Comment;
    const gate = yield* Gate;
    const allowance = yield* Allowance;

    return Effect.fn(function* ({ commentId, replyId }) {
      const plan = yield* Activity.make({
        name: "plan",
        success: Plan,
        execute: comments.get(commentId).pipe(
          Effect.map((s) => {
            const reply = privateReplyOf(s, replyId);
            return s._tag === "Known" && reply?.status._tag === "Pending"
              ? { _tag: "Pending" as const, workspaceId: s.workspaceId, writtenAt: reply.writtenAt }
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
          execute: comments.send(
            EndPrivateReply.make({
              commentId,
              replyId,
              outcome: { _tag: "Failed", reason: "limitReached" },
            }),
          ),
        });
        return;
      }

      const ask = (
        lookUp: boolean,
        socialAccountId: SocialAccountId,
        startedAt: DateTime.Utc,
        mayRetryRateLimit: boolean,
      ) =>
        (lookUp ? gate.findPrivateReply : gate.replyPrivately)({
          socialAccountId,
          commentId,
          replyId,
          startedAt,
        }).pipe(
          Effect.map((answer): Called => ({ _tag: "Called", outcome: answer })),
          Effect.catchTag("ReplyRefused", (refused) =>
            mayRetryRateLimit && refused.reason === "rateLimited"
              ? Effect.succeed<Called>({ _tag: "RateLimited" })
              : Effect.succeed<Called>({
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

      let called: Called = yield* Activity.make({
        name: "call",
        success: Called,
        execute: Effect.gen(function* () {
          const s = yield* comments.get(commentId);
          const reply = privateReplyOf(s, replyId);
          if (s._tag !== "Known" || reply?.status._tag !== "Pending")
            return { _tag: "Stopped" } as Called;
          if (reply.status.attemptedAt !== null)
            return yield* ask(true, s.socialAccountId, reply.status.attemptedAt, false);
          const { reply: started } = yield* comments.send(
            StartPrivateReply.make({ commentId, replyId }),
          );

          return started.call._tag === "Send"
            ? yield* ask(false, started.call.socialAccountId, started.call.startedAt, true)
            : ({ _tag: "Stopped" } as Called);
        }),
      });

      for (
        let retry = 0;
        retry < privateReplyRateLimitBackoffs.length && called._tag === "RateLimited";
        retry += 1
      ) {
        const delay = privateReplyRateLimitBackoffs[retry]!;
        yield* DurableClock.sleep({
          name: `rate-limit-retry/${retry + 1}`,
          duration: delay,
          inMemoryThreshold: Duration.zero,
        });
        const hasMoreRetries = retry < privateReplyRateLimitBackoffs.length - 1;
        called = yield* Activity.make({
          name: `retry/${retry + 1}`,
          success: Called,
          execute: Effect.gen(function* () {
            const s = yield* comments.get(commentId);
            const reply = privateReplyOf(s, replyId);
            if (s._tag !== "Known" || reply?.status._tag !== "Pending")
              return { _tag: "Stopped" } as Called;
            const startedAt = reply.status.attemptedAt ?? plan.writtenAt;
            return yield* ask(false, s.socialAccountId, startedAt, hasMoreRetries);
          }),
        });
      }

      if (called._tag === "Stopped") {
        yield* Activity.make({
          name: "release",
          execute: comments
            .get(commentId)
            .pipe(
              Effect.flatMap((s) =>
                privateReplyOf(s, replyId)?.status._tag === "Failed"
                  ? allowance.release(claim)
                  : Effect.void,
              ),
            ),
        });
        return;
      }

      const outcome: Outcome =
        called._tag === "Called" ? called.outcome : { _tag: "Failed", reason: "rateLimited" };

      yield* Activity.make({
        name: "end",
        execute: comments.send(EndPrivateReply.make({ commentId, replyId, outcome })),
      });
    });
  }),
);
