import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { Session } from "peal-domain-shared/Session.middleware";
import { memberActing } from "../Acting.ts";
import { defaultPageSize, InvalidCursor, maxPageSize, parseCursor } from "../Page.ts";
import { readMessages } from "../Permissions.ts";
import { Workspace } from "../Workspace/Workspace.aggregate.ts";
import { ConsentNeeded } from "./ConsentNeeded.rejection.ts";
import { ConversationId } from "./Conversation.id.ts";
import { ConversationNotFound } from "./ConversationNotFound.rejection.ts";
import { ConversationStore, MessageRow } from "./ConversationStore.ts";
import { messagesActing } from "./Messaging.ts";

/**
 * One conversation's messages, latest first: who sent each (the social account,
 * or one of the others by their id on the platform), its text, when it was
 * sent and how many files it carried. Another workspace's conversation
 * reads as not found.
 */
export class Messages extends Domain.Query(
  "Messages",
  {
    input: { conversationId: ConversationId },
    success: MessageRow,
    paged: true,
    middleware: [Session],
    rejects: [MissingPermission, ConsentNeeded, ConversationNotFound, InvalidCursor],
  },
  {
    description:
      "Lists one conversation's messages, latest first: who sent each, its text, when, and how many files it carried. Needs messages:read.",
  },
) {}

export const MessagesLive = Messages.toLayer(
  Effect.gen(function* () {
    const store = yield* ConversationStore;
    const workspaces = yield* Workspace;

    return Effect.fn(function* (input, page) {
      const member = yield* memberActing(readMessages);
      if (member._tag !== "Member")
        return yield* MissingPermission.make({ permission: readMessages });
      const consents = yield* workspaces.get(member.workspaceId);
      yield* messagesActing(readMessages, member.workspaceId, consents.applications);
      const fact = yield* store.facts(input.conversationId);
      if (Option.isNone(fact) || fact.value.workspaceId !== member.workspaceId) {
        return yield* ConversationNotFound.make({ conversationId: input.conversationId });
      }
      const after = page.after === undefined ? Option.none() : parseCursor(page.after);
      if (page.after !== undefined && Option.isNone(after)) return yield* InvalidCursor.make();
      return yield* store.messages(input.conversationId, { after, take: page.take });
    });
  }),
  { take: { default: defaultPageSize, max: maxPageSize } },
);
