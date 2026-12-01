import { describe, expect, it } from "@effect/vitest";
import { Exit } from "effect";
import { maxSkillName } from "peal-domain-agent/Limits";
import { SkillId } from "peal-domain-agent/Skill/Skill";

import {
  draftOf,
  emptySkillDraft,
  isSavable,
  problemsOf,
} from "#agent/skill-draft.ts";
import { skillProblemOf } from "#agent/skill-refusal.ts";
import type { UsableSkill } from "#agent/skills.ts";
import { usableSkillsOf } from "#agent/skills.ts";

const skill: UsableSkill = {
  authorId: null,
  instructions: "Look at next week, then draft for the empty days.",
  name: "Plan next week",
  scope: "personal",
  skillId: SkillId.make("skill-1"),
};

describe(problemsOf, () => {
  it("asks for a name and instructions", () => {
    expect(problemsOf(emptySkillDraft)).toStrictEqual({
      instructions: "empty",
      name: "empty",
    });
    expect(isSavable(emptySkillDraft)).toBeFalsy();
    expect(
      problemsOf({ ...emptySkillDraft, instructions: "  ", name: "  " })
    ).toStrictEqual({ instructions: "empty", name: "empty" });
  });

  it("refuses a name longer than the model takes, once trimmed", () => {
    const name = "a".repeat(maxSkillName);

    expect(
      problemsOf({ ...draftOf(skill), name: ` ${name} ` }).name
    ).toBeNull();
    expect(problemsOf({ ...draftOf(skill), name: `${name}a` }).name).toBe(
      "tooLong"
    );
  });

  it("lets a filled form be saved", () => {
    expect(isSavable(draftOf(skill))).toBeTruthy();
  });
});

const named = (id: string, name: string) => ({
  ...skill,
  name,
  skillId: SkillId.make(id),
});

describe(usableSkillsOf, () => {
  it("lists the person's skills first, then the workspace's, each by name", () => {
    expect(
      usableSkillsOf(
        { skills: [named("b", "Zeta"), named("a", "Alpha")] },
        { skills: [named("c", "Beta")] }
      ).map(({ name, scope }) => [name, scope])
    ).toStrictEqual([
      ["Alpha", "personal"],
      ["Zeta", "personal"],
      ["Beta", "workspace"],
    ]);
    expect(usableSkillsOf(null, null)).toStrictEqual([]);
  });
});

describe(skillProblemOf, () => {
  it("reads the model's refusals by their tag", () => {
    expect(skillProblemOf(Exit.succeed(skill))).toBeNull();
    expect(
      [
        "NameTaken",
        "TooManySkills",
        "SkillNotFound",
        "MissingPermission",
        "PersonRequired",
      ].map((tag) => skillProblemOf(Exit.fail({ _tag: tag })))
    ).toStrictEqual([
      "nameTaken",
      "tooMany",
      "notFound",
      "forbidden",
      "forbidden",
    ]);
  });

  it("reads anything else as unexpected", () => {
    expect(skillProblemOf(Exit.fail({ _tag: "Offline" }))).toBe("unexpected");
    expect(skillProblemOf(Exit.die("boom"))).toBe("unexpected");
  });
});
