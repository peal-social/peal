import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { Session } from "peal-domain-shared/Session.middleware";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { memberActing } from "../Acting.ts";
import { readMessages } from "../Permissions.ts";
import { Platform } from "../Platform.ts";
import { Workspace } from "../Workspace/Workspace.aggregate.ts";
import { ConsentNeeded } from "./ConsentNeeded.rejection.ts";
import { ConversationStore, UnreadCountResult } from "./ConversationStore.ts";
import { messagesActing } from "./Messaging.ts";
import { Reading } from "./Reading.projection.ts";

/**
 * The workspace's unread direct conversation count, overall and broken down by
 * social account. An application reads it only with the workspace's consent.
 */
export class UnreadCount extends Domain.Query(
  "UnreadCount",
  {
    input: {
      socialAccountId: Schema.optionalKey(SocialAccountId),
      platform: Schema.optionalKey(Platform),
    },
    success: UnreadCountResult,
    waitsFor: [Reading],
    middleware: [Session],
    rejects: [MissingPermission, ConsentNeeded],
  },
  {
    description:
      "Counts unread direct conversations across the workspace, optionally filtered by social account or platform. Needs messages:read.",
  },
) {}

export const UnreadCountLive = UnreadCount.toLayer(
  Effect.gen(function* () {
    const store = yield* ConversationStore;
    const workspaces = yield* Workspace;

    return Effect.fn(function* (input) {
      const member = yield* memberActing(readMessages);
      if (member._tag !== "Member")
        return yield* MissingPermission.make({ permission: readMessages });
      const consents = yield* workspaces.get(member.workspaceId);
      const actor = yield* messagesActing(readMessages, member.workspaceId, consents.applications);
      if (actor._tag !== "Member")
        return yield* MissingPermission.make({ permission: readMessages });
      return yield* store.unreadCount(actor.workspaceId, input);
    });
  }),
);
