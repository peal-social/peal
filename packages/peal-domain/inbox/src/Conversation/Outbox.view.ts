import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { Session } from "peal-domain-shared/Session.middleware";
import { memberActing } from "../Acting.ts";
import { readMessages } from "../Permissions.ts";
import { ConsentNeeded } from "./ConsentNeeded.rejection.ts";
import { Conversation, ConversationState, fold } from "./Conversation.aggregate.ts";
import { ConversationNotFound } from "./ConversationNotFound.rejection.ts";

/**
 * The messages the workspace sent in a conversation, each with where it
 * stands (pending, sent, failed and why, or in doubt), and when a member
 * last read it. What the others wrote is read from the conversation's
 * messages, not here.
 */
export class Outbox extends Domain.View(
  "Outbox",
  {
    from: [Conversation],
    key: Conversation,
    middleware: [Session],
    rejects: [MissingPermission, ConsentNeeded, ConversationNotFound],
    state: ConversationState,
    initial: { _tag: "Absent" },
    evolve: {
      MessageWritten: (s, e, { at }) => fold.MessageWritten(s, e, at),
      MessageAttempted: (s, e, { at }) => fold.MessageAttempted(s, e, at),
      MessageSent: (s, e, { at }) => fold.MessageSent(s, e, at),
      MessageFailed: (s, e, { at }) => fold.MessageFailed(s, e, at),
      MessageUnconfirmed: (s, e, { at }) => fold.MessageUnconfirmed(s, e, at),
      MessageConfirmed: (s, e, { at }) => fold.MessageConfirmed(s, e, at),
      ConversationMarkedRead: (s, e, { at }) => fold.ConversationMarkedRead(s, e, at),
      ConversationStatusChanged: (s, e, { at }) => fold.ConversationStatusChanged(s, e, at),
      ConversationAccepted: (s, e, { at }) => fold.ConversationAccepted(s, e, at),
      ConversationDeleted: () => ({ _tag: "Absent" as const }),
      ConversationRemoved: () => ({ _tag: "Absent" as const }),
    },
  },
  {
    description:
      "The messages the workspace sent in a conversation, each pending, sent, failed or in doubt, and when it was last read. Needs messages:read.",
  },
) {}

/**
 * A member of the conversation's workspace with messages:read. A view
 * cannot read the workspace's consents, so an application is refused here
 * whatever they say (`ConsentNeeded`); it reads the conversations' lists,
 * whose handlers check them.
 */
export const OutboxLive = Outbox.toLayer(
  Effect.succeed(
    Effect.fn(function* (request, state) {
      if (state === null || state._tag !== "Known") {
        yield* memberActing(readMessages);
        return yield* ConversationNotFound.make({ conversationId: request.key.id });
      }
      const actor = yield* memberActing(readMessages, state.workspaceId);
      if (actor._tag === "Member" && actor.via?._tag === "OAuth")
        return yield* ConsentNeeded.make({ clientId: actor.via.clientId });
    }),
  ),
);
