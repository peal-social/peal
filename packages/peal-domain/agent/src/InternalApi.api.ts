import * as Domain from "@alchemy.run/domain";
import { Agent } from "./Agent.model.ts";

/**
 * What the server itself reaches, in process only: a workspace's erasure
 * and a closing account read the desks of a workspace, then erase each
 * conversation and shelf, the workspace's skills, or a person's name on
 * them. None of it has the Session middleware, so it must never be served
 * over the network.
 */
export class InternalApi extends Domain.Api(
  "agent-internal",
  {
    model: Agent,
    commands: ["EraseConversation", "EraseShelf", "EraseCatalogue", "ForgetAuthor"],
    views: ["Desks"],
    streams: [],
    queries: [],
  },
  { description: "The agent model as the server's erasures reach it, in process." },
) {}
