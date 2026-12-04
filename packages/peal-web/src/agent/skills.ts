import type { Skill } from "peal-domain-agent/Skill/Skill";

/** A skill the person may use, and whose it is. */
export interface UsableSkill extends Skill {
  readonly scope: "personal" | "workspace";
}

const byName = (a: Skill, b: Skill) => a.name.localeCompare(b.name);

/** Both lists as one, the person's first, each list by name. */
export const usableSkillsOf = (
  personal: { readonly skills: readonly Skill[] } | null,
  workspace: { readonly skills: readonly Skill[] } | null,
): readonly UsableSkill[] => [
  ...(personal?.skills ?? [])
    .toSorted(byName)
    .map((skill) => ({ ...skill, scope: "personal" as const })),
  ...(workspace?.skills ?? [])
    .toSorted(byName)
    .map((skill) => ({ ...skill, scope: "workspace" as const })),
];
