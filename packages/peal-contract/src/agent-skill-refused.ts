import { Schema } from "effect";

import { errorEnvelope } from "./error-envelope.ts";

export const AgentSkillRefusalSchema = Schema.Literals([
  "nameTaken",
  "tooMany",
  "notEditable",
]).annotate({
  description:
    "Why a skill cannot be saved as asked. `nameTaken`: another skill you may use has this name, whatever its case. `tooMany`: you already see as many skills here as a person may (`maxAgentSkills`). `notEditable`: it is a workspace skill you may use but not change, because you may not manage the workspace's skills, or another member made it and you may not take it back to personal.",
  identifier: "AgentSkillRefusal",
});

export type AgentSkillRefusal = typeof AgentSkillRefusalSchema.Type;

export class AgentSkillRefused extends Schema.TaggedError<AgentSkillRefused>()(
  "AgentSkillRefused",
  {
    ...errorEnvelope,
    reason: AgentSkillRefusalSchema.annotateKey({
      description: "Why the skill cannot be saved.",
    }),
  },
  {
    description:
      "The skill cannot be saved as asked: its name is taken, there are too many skills, or you may not change it.",
    httpApiStatus: 409,
  }
) {}
