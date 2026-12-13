import * as Domain from "@alchemy.run/domain";
import type * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { Activity } from "effect/workflow";
import type { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { Gate } from "../Gate.external.ts";
import { Allowance } from "./Allowance.external.ts";
import { Comment, replyOf } from "./Comment.aggregate.ts";
import { CommentId } from "./Comment.id.ts";
import { EndReply } from "./EndReply.command.ts";
import { claimIdOf, ReplyId } from "./Reply.id.ts";
import { Outcome } from "./Reply.ts";
import { StartReply } from "./StartReply.command.ts";

/** What a run knows of the reply before it spends anything: its workspace and when it was written, or nothing to do. */
const Plan = Schema.Union([
  Schema.TaggedStruct("Pending", { workspaceId: WorkspaceId, writtenAt: Schema.DateTimeUtc }),
  Schema.TaggedStruct("Done", {}),
]);

/** How the call step ended: a call made or looked up, and its outcome; or none to make. */
const Called = Schema.Union([
  Schema.TaggedStruct("Called", { outcome: Outcome }),
  Schema.TaggedStruct("Stopped", {}),
]);
type Called = typeof Called.Type;

/**
 * Sends one reply, once, as the old server's journal did, each step
 * committed on its own:
 *
 * 1. `plan` reads the reply: one no longer pending is left alone.
 * 2. `claim` takes one of the workspace's outbound messages from billing,
 *    under the reply's own claim id (asked again, it counts once). Refused,
 *    the reply fails `limitReached` (`refused`), nothing having been sent.
 * 3. `call` reads the comment again. A reply an earlier run already set out
 *    to send (`attemptedAt`) is looked up (`Gate.findReply`), never sent
 *    again; otherwise `StartReply` records the attempt, committed, and only
 *    then is `Gate.reply` called. A defect of the adapter is an unknown
 *    outcome: the request may have left. A reply no longer pending (handed
 *    over meanwhile) is not sent, and its claim is given back (`release`).
 * 4. `end` records how the call ended (`EndReply`), which a reply that
 *    ended meanwhile ignores.
 *
 * The payload is ids only: the reply's text is read by the gate from
 * `Outgoing`, the comment's from the comments' store.
 */
export class Delivery extends Domain.Saga(
  "Delivery",
  { key: ReplyId, input: { commentId: CommentId, replyId: ReplyId } },
  {
    description:
      "Sends one reply to a comment, once: a call that may have left is looked up, never sent again.",
  },
) {}

export const DeliveryLive = Delivery.toLayer(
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
            const reply = replyOf(s, replyId);
            return s._tag === "Known" && reply !== undefined && reply.status._tag === "Pending"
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
            EndReply.make({
              commentId,
              replyId,
              outcome: { _tag: "Failed", reason: "limitReached" },
            }),
          ),
        });
        return;
      }

      const ask = (lookUp: boolean, socialAccountId: SocialAccountId, startedAt: DateTime.Utc) =>
        (lookUp ? gate.findReply : gate.reply)({
          socialAccountId,
          commentId,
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
          // The adapter broke during the call: the request may have left.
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
          const s = yield* comments.get(commentId);
          const reply = replyOf(s, replyId);
          if (s._tag !== "Known" || reply === undefined || reply.status._tag !== "Pending") {
            return { _tag: "Stopped" } as Called;
          }
          if (reply.status.attemptedAt !== null)
            return yield* ask(true, s.socialAccountId, reply.status.attemptedAt);
          const { reply: started } = yield* comments.send(StartReply.make({ commentId, replyId }));

          return started.call._tag === "Send"
            ? yield* ask(false, started.call.socialAccountId, started.call.startedAt)
            : ({ _tag: "Stopped" } as Called);
        }),
      });

      if (called._tag === "Stopped") {
        // Handed over before its call: never sent, so its message goes back.
        yield* Activity.make({
          name: "release",
          execute: comments
            .get(commentId)
            .pipe(
              Effect.flatMap((s) =>
                replyOf(s, replyId)?.status._tag === "Failed"
                  ? allowance.release(claim)
                  : Effect.void,
              ),
            ),
        });
        return;
      }

      yield* Activity.make({
        name: "end",
        execute: comments.send(EndReply.make({ commentId, replyId, outcome: called.outcome })),
      });
    });
  }),
);
