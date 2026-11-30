import * as Domain from "@alchemy.run/domain";
import { Agent } from "./Agent.model.ts";

/**
 * What a person reaches in the web app: their conversations and messages,
 * their answers to the changes the agent asks for, and skills. Never the
 * public API, the command line or an MCP tool: the agent is the web app's.
 * `RequestApproval` is not here: only the agent's session sends it,
 * through what its prose mentions.
 */
export class MemberApi extends Domain.Api(
  "agent",
  {
    model: Agent,
    commands: [
      "StartConversation",
      "SendMessage",
      "RenameConversation",
      "StarConversation",
      "DeleteConversation",
      "ApproveChange",
      "RejectChange",
      "CreateSkill",
      "EditSkill",
      "ShareSkill",
      "UnshareSkill",
      "DeleteSkill",
    ],
    views: ["Details", "History", "PersonalSkills", "WorkspaceSkills"],
    streams: [],
    queries: [],
  },
  {
    description:
      "The web app's agent: your conversations and messages, your answers to the changes it asks for, and your skills.",
  },
) {}
