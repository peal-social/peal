import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { UserId } from "peal-domain-shared/User.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { Conversation } from "./Conversation/Conversation.aggregate.ts";
import { deskOf } from "./Desk.id.ts";
import { Shelf } from "./Skill/Shelf.aggregate.ts";

/**
 * What the agent keeps of each person in one workspace, ids only: each
 * conversation with its person, and each person who kept skills of their
 * own. An erasure reads it to reach them; a conversation or a shelf
 * removed leaves it as its history goes. Served by the internal Api only.
 */
export class Desks extends Domain.View(
  "Desks",
  {
    from: [Conversation, Shelf],
    key: WorkspaceId,
    keyOf: {
      ConversationStarted: ({ event }) => event.workspaceId,
      SkillAdded: ({ source }) => deskOf(source.id).workspaceId,
    },
    state: Schema.Struct({
      conversations: Schema.Record(Schema.String, UserId),
      shelves: Schema.Record(Schema.String, Schema.Boolean),
    }),
    initial: { conversations: {}, shelves: {} },
    evolve: {
      ConversationStarted: (v, e, { source }) => ({
        ...v,
        conversations: { ...v.conversations, [source.id]: e.userId },
      }),
      SkillAdded: (v, _, { source }) => ({
        ...v,
        shelves: { ...v.shelves, [deskOf(source.id).userId]: true },
      }),
    },
  },
  {
    description:
      "Each conversation and each person's own skills the agent keeps in a workspace, ids only.",
  },
) {}
