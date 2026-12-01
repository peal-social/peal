import { maxInstructions, maxSkillName } from "peal-domain-agent/Limits";
import type { Scope } from "peal-domain-agent/Skill/Skill";

import type { UsableSkill } from "#agent/skills.ts";

// A skill's form as the person fills it in: what keeps it from being
// saved, by the agent model's own limits. Saving sends the name trimmed,
// and only what changed on an existing skill (`saveSkill`).

export interface SkillDraft {
  readonly instructions: string;
  readonly name: string;
  readonly scope: Scope;
}

/** A new skill's form: personal until the person shares it. */
export const emptySkillDraft: SkillDraft = {
  instructions: "",
  name: "",
  scope: "personal",
};

/** An existing skill's form, as the server holds it. */
export const draftOf = (skill: UsableSkill): SkillDraft => ({
  instructions: skill.instructions,
  name: skill.name,
  scope: skill.scope,
});

/** What keeps a form from being saved, field by field. */
export interface SkillDraftProblems {
  readonly instructions: "empty" | "tooLong" | null;
  readonly name: "empty" | "tooLong" | null;
}

const lengthProblem = (
  text: string,
  max: number
): "empty" | "tooLong" | null => {
  if (text.trim() === "") {
    return "empty";
  }

  return text.length > max ? "tooLong" : null;
};

/** What is wrong with the form, as the model would refuse it. */
export const problemsOf = (draft: SkillDraft): SkillDraftProblems => {
  const name = draft.name.trim();

  return {
    instructions: lengthProblem(draft.instructions, maxInstructions),
    name: lengthProblem(name, maxSkillName),
  };
};

/** Whether the form can be saved: nothing in it the model refuses. */
export const isSavable = (draft: SkillDraft): boolean => {
  const problems = problemsOf(draft);

  return problems.name === null && problems.instructions === null;
};
