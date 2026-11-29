import { Schema } from "effect";

import { errorEnvelope } from "./error-envelope.ts";

export class AgentBusy extends Schema.TaggedError<AgentBusy>()(
  "AgentBusy",
  { ...errorEnvelope },
  {
    description:
      "The agent is still answering in this chat: wait for it to finish, or stop it, before sending another message. Nothing was sent.",
    httpApiStatus: 409,
  }
) {}
