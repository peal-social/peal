import { describe, expect, it } from "@effect/vitest";
import { SkillId } from "peal-domain-agent/Skill/Skill";

import {
  matchingSkills,
  offeredSkills,
  pickSkill,
  sentTextOf,
  slashSkillsOf,
  writtenTextOf,
} from "#agent/skill-picker.ts";
import type { UsableSkill } from "#agent/skills.ts";

const skill = (id: string, name: string): UsableSkill => ({
  authorId: null,
  instructions: "Synthetic instructions.",
  name,
  scope: "personal",
  skillId: SkillId.make(id),
});

const plan = skill("s1", "Plan next week");
const review = skill("s2", "Answer a review");
const report = skill("s3", "Monthly report");
const skills = [plan, review, report];

describe(matchingSkills, () => {
  it("keeps the skills whose name holds the query, whatever its case", () => {
    expect(matchingSkills(skills, "RE")).toStrictEqual([review, report]);
    expect(matchingSkills(skills, "")).toStrictEqual(skills);
    expect(matchingSkills(skills, "xyz")).toStrictEqual([]);
  });
});

describe(offeredSkills, () => {
  it("leaves out the skills already picked", () => {
    expect(
      offeredSkills(skills, [{ name: "Plan", skillId: "s1" }])
    ).toStrictEqual([review, report]);
  });

  it("offers none once three are picked", () => {
    expect(
      offeredSkills(
        [...skills, skill("s4", "Fourth")],
        [
          { name: "a", skillId: "s1" },
          { name: "b", skillId: "s2" },
          { name: "c", skillId: "s3" },
        ]
      )
    ).toStrictEqual([]);
  });
});

describe(slashSkillsOf, () => {
  it("lists the skills that match what follows the slash", () => {
    expect(slashSkillsOf("rev", skills)).toStrictEqual([review]);
    expect(slashSkillsOf("", skills)).toStrictEqual(skills);
  });

  it("stays open with no match while the query is one word, for Create skill", () => {
    expect(slashSkillsOf("xyz", skills)).toStrictEqual([]);
  });

  it("follows a name with spaces, and closes on a sentence no name holds", () => {
    expect(slashSkillsOf("plan next", skills)).toStrictEqual([plan]);
    expect(slashSkillsOf("etc and more", skills)).toBeNull();
  });
});

describe(pickSkill, () => {
  it("adds a skill once, three at most", () => {
    const one = pickSkill([], plan);

    expect(one).toStrictEqual([{ name: "Plan next week", skillId: "s1" }]);
    expect(pickSkill(one, plan)).toBe(one);

    const three = pickSkill(pickSkill(one, review), report);

    expect(three).toHaveLength(3);
    expect(pickSkill(three, skill("s4", "Fourth"))).toBe(three);
  });
});

describe(sentTextOf, () => {
  it("sends the text written, trimmed", () => {
    expect(sentTextOf("  Plan it ", [{ name: "Plan", skillId: "s1" }])).toBe(
      "Plan it"
    );
  });

  it("sends the skills' names when nothing is written", () => {
    expect(
      sentTextOf(" ", [
        { name: "Plan next week", skillId: "s1" },
        { name: "Monthly report", skillId: "s3" },
      ])
    ).toBe("Plan next week, Monthly report");
  });
});

describe(writtenTextOf, () => {
  const sentWith = [
    { name: "Plan next week", skillId: "s1" },
    { name: "Monthly report", skillId: "s3" },
  ];

  it("shows no text when the message is only its skills' names", () => {
    expect(
      writtenTextOf({
        skills: sentWith,
        text: "Plan next week, Monthly report",
      })
    ).toBeNull();
  });

  it("shows what the person wrote, even when it is a skill's name", () => {
    expect(writtenTextOf({ skills: sentWith, text: "Plan next week" })).toBe(
      "Plan next week"
    );
    expect(writtenTextOf({ skills: [], text: "" })).toBe("");
  });
});
