import * as Domain from "@alchemy.run/domain";
import { DeskId } from "../Desk.id.ts";
import { EraseShelf, ShelfErased } from "./EraseShelf.command.ts";
import { SkillList } from "./Skill.ts";
import { SkillAdded } from "./SkillAdded.event.ts";
import { SkillChanged } from "./SkillChanged.event.ts";
import { SkillRemoved } from "./SkillRemoved.event.ts";

/** How a list of skills follows its events: kept for the shelf and the catalogue alike. */
export const foldSkills = {
  SkillAdded: (s: SkillList, { _tag, ...skill }: SkillAdded): SkillList => ({
    skills: [...s.skills.filter((one) => one.skillId !== skill.skillId), skill],
  }),
  SkillChanged: (s: SkillList, e: SkillChanged): SkillList => ({
    skills: s.skills.map((one) =>
      one.skillId === e.skillId ? { ...one, name: e.name, instructions: e.instructions } : one,
    ),
  }),
  SkillRemoved: (s: SkillList, e: SkillRemoved): SkillList => ({
    skills: s.skills.filter((one) => one.skillId !== e.skillId),
  }),
};

/**
 * A person's own skills in one workspace: theirs alone, gone with them.
 * Keyed by their desk. With the workspace's catalogue, what they see is
 * at most 100 skills, so it stays small. Decisions record its skills; an
 * erasure (`EraseShelf`, the server's) removes it.
 */
export class Shelf extends Domain.Aggregate("Shelf", {
  id: DeskId,
  state: SkillList,
  initial: { skills: [] },
  events: [SkillAdded, SkillChanged, SkillRemoved],
  commands: [EraseShelf],
  keyOf: (command) => command.deskId,
  decide: {
    EraseShelf: () => [ShelfErased.make()],
  },
  evolve: { ...foldSkills, ShelfErased: (s: SkillList) => s },
}) {}
