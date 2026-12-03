import * as Domain from "@alchemy.run/domain";
import { Assistant } from "./Assistant.model.ts";

/**
 * What a workspace's members reach: its own providers and the model of
 * each use, and its videos and slideshows. A suggestion is no command: the
 * server's route opens a request, asks the writing process, and closes it.
 */
export class MemberApi extends Domain.Api(
  "assistant",
  {
    model: Assistant,
    commands: [
      "ConnectProvider",
      "DisconnectProvider",
      "ChooseModel",
      "ClearModel",
      "RequestGeneration",
    ],
    views: ["Providers", "Progress"],
    streams: [],
    queries: [],
  },
  {
    description:
      "The writing assistant: the workspace's own AI providers and the model of each use, and videos and slideshows made with them.",
  },
) {}
