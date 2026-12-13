import * as Domain from "@alchemy.run/domain";
import type * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { Activity } from "effect/workflow";
import type { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { Allowance } from "../Comment/Allowance.external.ts";
import { Outcome } from "../Comment/Reply.ts";
import { Gate } from "../Gate.external.ts";
import { Conversation, messageOf } from "./Conversation.aggregate.ts";
import { ConversationId } from "./Conversation.id.ts";
import { EndMessage } from "./EndMessage.command.ts";
import { MessageId, messageClaimIdOf } from "./Message.id.ts";
import { StartMessage } from "./StartMessage.command.ts";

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
 * Sends one direct message, once, step by step as `Delivery` sends a reply:
 * read the message (`plan`), claim one outbound message under the
 * message's own claim id (`claim`; refused, it fails `limitReached`), then
 * record the attempt before the call and call (`call`: a message an
 * earlier run set out to send is looked up with `findMessage`, never sent
 * again; an adapter's defect is a doubt), and record how it ended (`end`).
 * A message handed over before its call gives its claim back (`release`).
 * The payload is ids only.
 */
export class MessageDelivery extends Domain.Saga(
  "MessageDelivery",
  { key: MessageId, input: { conversationId: ConversationId, messageId: MessageId } },
  {
    description:
      "Sends one direct message, once: a call that may have left is looked up, never sent again.",
  },
) {}

export const MessageDeliveryLive = MessageDelivery.toLayer(
  Effect.gen(function* () {
    const conversations = yield* Conversation;
    const gate = yield* Gate;
    const allowance = yield* Allowance;

    return Effect.fn(function* ({ conversationId, messageId }) {
      const plan = yield* Activity.make({
        name: "plan",
        success: Plan,
        execute: conversations.get(conversationId).pipe(
          Effect.map((s) => {
            const message = messageOf(s, messageId);
            return s._tag === "Known" && message?.status._tag === "Pending"
              ? {
                  _tag: "Pending" as const,
                  workspaceId: s.workspaceId,
                  writtenAt: message.writtenAt,
                }
              : { _tag: "Done" as const };
          }),
        ),
      });
      if (plan._tag === "Done") return;
      const claim = {
        claimId: messageClaimIdOf(messageId),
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
          execute: conversations.send(
            EndMessage.make({
              conversationId,
              messageId,
              outcome: { _tag: "Failed", reason: "limitReached" },
            }),
          ),
        });
        return;
      }

      const ask = (lookUp: boolean, socialAccountId: SocialAccountId, startedAt: DateTime.Utc) =>
        (lookUp ? gate.findMessage : gate.sendMessage)({
          socialAccountId,
          conversationId,
          messageId,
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
          const s = yield* conversations.get(conversationId);
          const message = messageOf(s, messageId);
          if (s._tag !== "Known" || message?.status._tag !== "Pending")
            return { _tag: "Stopped" } as Called;
          if (message.status.attemptedAt !== null)
            return yield* ask(true, s.socialAccountId, message.status.attemptedAt);
          const { reply: started } = yield* conversations.send(
            StartMessage.make({ conversationId, messageId }),
          );

          return started.call._tag === "Send"
            ? yield* ask(false, started.call.socialAccountId, started.call.startedAt)
            : ({ _tag: "Stopped" } as Called);
        }),
      });

      if (called._tag === "Stopped") {
        yield* Activity.make({
          name: "release",
          execute: conversations
            .get(conversationId)
            .pipe(
              Effect.flatMap((s) =>
                messageOf(s, messageId)?.status._tag === "Failed"
                  ? allowance.release(claim)
                  : Effect.void,
              ),
            ),
        });
        return;
      }

      yield* Activity.make({
        name: "end",
        execute: conversations.send(
          EndMessage.make({ conversationId, messageId, outcome: called.outcome }),
        ),
      });
    });
  }),
);
