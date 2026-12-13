import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import { Announcements } from "../Announcements.ts";
import { Conversation } from "./Conversation.aggregate.ts";
import { MessageSent } from "./EndMessage.command.ts";
import { MessageFailed } from "./MessageFailed.event.ts";

/** Whenever a direct message goes out or fails, tell the workspace's endpoints, keyed by the event. */
export class MessageTelling extends Domain.Policy(
  "MessageTelling",
  { from: Conversation, on: [MessageSent, MessageFailed] },
  {
    description:
      "Tells the workspace's endpoints when a direct message is sent or fails to deliver.",
  },
) {}

export const MessageTellingLive = MessageTelling.toLayer(
  Effect.gen(function* () {
    const conversations = yield* Conversation;
    const announcements = yield* Announcements;

    return Effect.fn(function* ({ source, event, envelope }) {
      const conversation = yield* conversations.get(source);
      if (conversation._tag !== "Known") return;
      if (event._tag === "MessageSent") {
        yield* announcements.announce({
          _tag: "MessageSent",
          eventId: `${envelope.stream}:${envelope.seq}`,
          workspaceId: conversation.workspaceId,
          occurredAt: envelope.at,
          socialAccountId: conversation.socialAccountId,
          conversationId: source.id,
          messageId: event.messageId,
        });
        return;
      }
      yield* announcements.announce({
        _tag: "MessageFailed",
        eventId: `${envelope.stream}:${envelope.seq}`,
        workspaceId: conversation.workspaceId,
        occurredAt: envelope.at,
        socialAccountId: conversation.socialAccountId,
        conversationId: source.id,
        messageId: event.messageId,
        reason: event.reason,
      });
    });
  }),
);
