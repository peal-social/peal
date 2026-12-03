import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { CurrentActor } from "peal-domain-shared/CurrentActor.context";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { memberWith } from "peal-domain-shared/Permission";
import { Session } from "peal-domain-shared/Session.middleware";
import { DeskId, deskId, deskOf } from "../Desk.id.ts";
import { useAssistant } from "../Permissions.ts";
import { ConversationId } from "./Conversation.id.ts";
import { ConversationNotFound } from "./ConversationNotFound.rejection.ts";
import { Details, type DetailsState } from "./Details.view.ts";

const Listed = Schema.Struct({
  conversationId: ConversationId,
  title: Schema.NullOr(Schema.String),
  starred: Schema.Boolean,
  lastMessageAt: Schema.DateTimeUtc,
});

const State = Schema.Struct({ listed: Schema.Array(Listed) });

const without = (listed: ReadonlyArray<typeof Listed.Type>, id: string) =>
  listed.filter((one) => one.conversationId !== id);

/**
 * A person's conversations in a workspace, the latest written in first:
 * only those with a message. Keyed by their desk; another person's reads as
 * none. A conversation leaves it when deleted or past its retention. It
 * reads each conversation's `Details`, which say whose it is.
 */
export class History extends Domain.View(
  "History",
  {
    from: [Details],
    key: DeskId,
    middleware: [Session],
    rejects: [MissingPermission, ConversationNotFound],
    keyOf: {
      MessageSent: ({ state }) => deskOfState(state),
      ConversationNamed: ({ state }) => deskOfState(state),
      ConversationStarred: ({ state }) => deskOfState(state),
      ConversationDeleted: ({ state }) => deskOfState(state),
      ConversationExpired: ({ state }) => deskOfState(state),
    },
    state: State,
    initial: { listed: [] },
    evolve: {
      MessageSent: (s, _, { source, at }) => {
        const known = s.listed.find((one) => one.conversationId === source.id);
        const entry = known ?? {
          conversationId: source.id,
          title: null,
          starred: false,
          lastMessageAt: at,
        };
        return { ...s, listed: [{ ...entry, lastMessageAt: at }, ...without(s.listed, source.id)] };
      },
      ConversationNamed: (s, e, { source }) => ({
        ...s,
        listed: s.listed.map((one) =>
          one.conversationId === source.id ? { ...one, title: e.title } : one,
        ),
      }),
      ConversationStarred: (s, e, { source }) => ({
        ...s,
        listed: s.listed.map((one) =>
          one.conversationId === source.id ? { ...one, starred: e.starred } : one,
        ),
      }),
      ConversationDeleted: (s, _, { source }) => ({ ...s, listed: without(s.listed, source.id) }),
      ConversationExpired: (s, _, { source }) => ({ ...s, listed: without(s.listed, source.id) }),
    },
  },
  {
    description:
      "Your conversations with the agent in the workspace, the latest written in first, with each title and star. Needs assistant:use.",
  },
) {}

/** The desk of a conversation, from its details after the event. */
const deskOfState = (state: DetailsState | null): DeskId | undefined =>
  state === null || state.workspaceId === null || state.userId === null
    ? undefined
    : deskId(state.workspaceId, state.userId);

/** Its person alone. */
export const HistoryLive = History.toLayer(
  Effect.succeed(
    Effect.fn(function* (request) {
      const { workspaceId, userId } = deskOf(request.key);
      const actor = yield* CurrentActor;
      if (actor._tag !== "Member" || actor.userId !== userId || actor.workspaceId !== workspaceId) {
        return yield* ConversationNotFound.make();
      }
      yield* memberWith(useAssistant, workspaceId);
    }),
  ),
);
