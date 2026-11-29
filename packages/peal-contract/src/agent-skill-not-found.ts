import { Schema } from "effect";

import { errorEnvelope } from "./error-envelope.ts";

export class AgentSkillNotFound extends Schema.TaggedError<AgentSkillNotFound>()(
  "AgentSkillNotFound",
  {
    ...errorEnvelope,
    skillId: Schema.String.annotateKey({
      description: "The skill id the request named.",
    }),
  },
  {
    description:
      "You have no skill with this id in this workspace: it was deleted, or belongs to someone else.",
    httpApiStatus: 404,
  }
) {}
