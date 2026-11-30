import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { UserId } from "peal-domain-shared/User.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { ConversationId } from "./Conversation/Conversation.id.ts";

/**
 * The agent's sessions, one per conversation, keyed by it: a stand-in for
 * the `Agent` process's client of `@alchemy.run/ai`, whose package does not
 * install at Alchemy's commit `449ba5c` yet. Once it does, the policies
 * yield the process (`yield* Agent`) and call `start`, `get(key).send` and
 * the session's removal themselves, and this declaration goes: Alchemy's
 * guidance puts no external system between a model and its own process.
 *
 * - `tell` starts the conversation's session, as its person (`as`, never
 *   shown to the model) if it has not started, then leaves it a message
 *   under `requestId`, so a message told twice is read once. It never waits
 *   for the agent's answer.
 * - `end` deletes the session and its transcript. Ending one gone does
 *   nothing.
 */
export class Sessions extends Domain.ExternalSystem(
  "Sessions",
  {
    tell: {
      args: {
        conversationId: ConversationId,
        as: Schema.Struct({ workspaceId: WorkspaceId, userId: UserId }),
        requestId: Schema.String,
        message: Schema.String,
      },
      success: {},
    },
    end: { args: { conversationId: ConversationId }, success: {} },
  },
  { description: "The agent's session of each conversation: what it is told, and its removal." },
) {}
