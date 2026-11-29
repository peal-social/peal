import { Schema } from "effect";

import { errorEnvelope } from "./error-envelope.ts";

export class AgentChatNotFound extends Schema.TaggedError<AgentChatNotFound>()(
  "AgentChatNotFound",
  { ...errorEnvelope },
  {
    description:
      "You have no chat with this id in this workspace: it was deleted, expired, or belongs to someone else.",
    httpApiStatus: 404,
  }
) {}
