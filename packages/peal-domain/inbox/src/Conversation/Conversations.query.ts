import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { Session } from "peal-domain-shared/Session.middleware";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { memberActing } from "../Acting.ts";
import { defaultPageSize, InvalidCursor, maxPageSize, parseCursor } from "../Page.ts";
import { readMessages } from "../Permissions.ts";
import { Platform } from "../Platform.ts";
import { Workspace } from "../Workspace/Workspace.aggregate.ts";
import { ConsentNeeded } from "./ConsentNeeded.rejection.ts";
import { ConversationId } from "./Conversation.id.ts";
import { ConversationRow, ConversationStore } from "./ConversationStore.ts";
import { messagesActing } from "./Messaging.ts";
import { Reading } from "./Reading.projection.ts";

/**
 * The caller's workspace's conversations, latest message first, each with
 * who is in it and whether it waits to be read. An application reads them
 * only with the workspace's consent.
 */
export class Conversations extends Domain.Query(
  "Conversations",
  {
    input: {
      socialAccountId: Schema.optionalKey(SocialAccountId),
      conversationId: Schema.optionalKey(ConversationId),
      platform: Schema.optionalKey(Platform),
      status: Schema.optionalKey(Schema.Literals(["active", "archived"])),
      unread: Schema.optionalKey(Schema.Boolean),
      updatedSince: Schema.optionalKey(Schema.DateTimeUtc),
      folder: Schema.optionalKey(Schema.Literals(["inbox", "requests"])),
      q: Schema.optionalKey(Schema.String),
    },
    success: ConversationRow,
    paged: true,
    waitsFor: [Reading],
    middleware: [Session],
    rejects: [MissingPermission, ConsentNeeded, InvalidCursor],
  },
  {
    description:
      "Lists the workspace's direct conversations, latest message first: who is in each, whether it is a request, and whether it waits to be read. Filters by social account, or reads the one a conversation's id names. Needs messages:read.",
  },
) {}

export const ConversationsLive = Conversations.toLayer(
  Effect.gen(function* () {
    const store = yield* ConversationStore;
    const workspaces = yield* Workspace;
    return Effect.fn(function* (input, page) {
      const member = yield* memberActing(readMessages);
      if (member._tag !== "Member")
        return yield* MissingPermission.make({ permission: readMessages });
      const consents = yield* workspaces.get(member.workspaceId);
      const actor = yield* messagesActing(readMessages, member.workspaceId, consents.applications);
      if (actor._tag !== "Member")
        return yield* MissingPermission.make({ permission: readMessages });
      const after = page.after === undefined ? Option.none() : parseCursor(page.after);
      if (page.after !== undefined && Option.isNone(after)) return yield* InvalidCursor.make();
      return yield* store.page(actor.workspaceId, input, { after, take: page.take });
    });
  }),
  { take: { default: defaultPageSize, max: maxPageSize } },
);
