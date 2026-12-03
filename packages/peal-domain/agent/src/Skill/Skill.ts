import * as Schema from "effect/Schema";
import { UserId } from "peal-domain-shared/User.id";
import { maxInstructions, maxSkillName } from "../Limits.ts";

/** A skill, made by its author: the id is theirs to choose once, so a skill sent twice is made once. */
export const SkillId = Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(200)).pipe(
  Schema.brand("SkillId"),
);
export type SkillId = typeof SkillId.Type;

/** A skill's name: one line, 1 to 60 characters. */
export const SkillName = Schema.String.check(
  Schema.isPattern(/^[^\s][^\n\r]*$/),
  Schema.isMaxLength(maxSkillName),
);

/** A skill's instructions: 1 to 8,000 characters. */
export const Instructions = Schema.String.check(
  Schema.isMinLength(1),
  Schema.isMaxLength(maxInstructions),
);

/** Whose a skill is: its author's alone, or every member's who may use the agent. */
export const Scope = Schema.Literals(["personal", "workspace"]);
export type Scope = typeof Scope.Type;

/**
 * A name and instructions a person saves for a task they repeat. A
 * workspace skill keeps living when its author leaves (`authorId` null).
 */
export const Skill = Schema.Struct({
  skillId: SkillId,
  name: SkillName,
  instructions: Instructions,
  authorId: Schema.NullOr(UserId),
});
export type Skill = typeof Skill.Type;

/** A list of skills, as a person's shelf or the workspace's catalogue keeps it. */
export const SkillList = Schema.Struct({ skills: Schema.Array(Skill) });
export type SkillList = typeof SkillList.Type;

/** Whether two names read as one, whatever their case. */
export const sameName = (one: string, other: string): boolean =>
  one.localeCompare(other, "en", { sensitivity: "accent" }) === 0;

export const find = (list: SkillList, skillId: SkillId): Skill | undefined =>
  list.skills.find((skill) => skill.skillId === skillId);
