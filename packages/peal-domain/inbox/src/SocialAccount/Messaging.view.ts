import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { Session } from "peal-domain-shared/Session.middleware";
import { UserId } from "peal-domain-shared/User.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { memberActing } from "../Acting.ts";
import { readMessages } from "../Permissions.ts";
import { SocialAccount } from "./SocialAccount.aggregate.ts";
import { SocialAccountNotFound } from "./SocialAccountNotFound.rejection.ts";

export const MessagingState = Schema.Union([
  Schema.TaggedStruct("Off", { workspaceId: Schema.NullOr(WorkspaceId) }),
  Schema.TaggedStruct("On", {
    workspaceId: WorkspaceId,
    turnedOnBy: UserId,
    nextReadAt: Schema.DateTimeUtc,
  }),
]);
export type MessagingState = typeof MessagingState.Type;

/**
 * A social account's messages as its workspace's members see them: off, or on,
 * who turned them on, and when they are read next.
 */
export class Messaging extends Domain.View(
  "Messaging",
  {
    from: [SocialAccount],
    key: SocialAccount,
    middleware: [Session],
    rejects: [MissingPermission, SocialAccountNotFound],
    state: MessagingState,
    initial: { _tag: "Off", workspaceId: null },
    evolve: {
      ThreadAdded: (s, e) =>
        s._tag === "Off" ? { _tag: "Off" as const, workspaceId: e.workspaceId } : s,
      MessagesTurnedOn: (_, e, { at }) => ({
        _tag: "On" as const,
        workspaceId: e.workspaceId,
        turnedOnBy: e.by,
        nextReadAt: at,
      }),
      MessagesTurnedOff: (s) => ({ _tag: "Off" as const, workspaceId: s.workspaceId }),
      SocialAccountGone: () => ({ _tag: "Off" as const, workspaceId: null }),
      MessagesRead: (s, e) => (s._tag === "On" ? { ...s, nextReadAt: e.nextReadAt } : s),
      MessagesReadPutOff: (s, e) => (s._tag === "On" ? { ...s, nextReadAt: e.nextReadAt } : s),
      MessagesNudged: (s, e) => (s._tag === "On" ? { ...s, nextReadAt: e.nextReadAt } : s),
    },
  },
  {
    description:
      "Whether a social account's direct messages are on, who turned them on and when they are read next. Needs messages:read.",
  },
) {}

/** A member of the social account's workspace with messages:read; a social account the inbox never knew reads as not found. */
export const MessagingLive = Messaging.toLayer(
  Effect.succeed(
    Effect.fn(function* (request, state) {
      if (state === null || state.workspaceId === null) {
        yield* memberActing(readMessages);
        return yield* SocialAccountNotFound.make({ socialAccountId: request.key.id });
      }
      yield* memberActing(readMessages, state.workspaceId);
    }),
  ),
);
