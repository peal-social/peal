import * as Effect from "effect/Effect";
import { memberInPerson } from "peal-domain-shared/Permission";
import { PersonRequired } from "peal-domain-shared/PersonRequired.rejection";
import type { UserId } from "peal-domain-shared/User.id";
import type { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { maxSkills } from "../Limits.ts";
import { configureAssistant, useAssistant } from "../Permissions.ts";
import { sameName, type SkillId, type SkillList } from "./Skill.ts";

/**
 * The person a skill command is for, in their own session, and whether
 * they manage the workspace's skills. Every skill command names its
 * person's desk, and only that person may send it: an API key, an
 * application or staff acting as them get `PersonRequired`.
 */
export const readerOf = Effect.fn(function* (cmd: {
  readonly workspaceId: WorkspaceId;
  readonly userId: UserId;
}) {
  const actor = yield* memberInPerson(useAssistant, cmd.workspaceId);
  if (actor.userId !== cmd.userId) return yield* PersonRequired.make();

  return { userId: actor.userId, configures: actor.permissions.includes(configureAssistant) };
});

/** Every skill the person sees: their own, then the workspace's. */
export const visible = (shelf: SkillList, catalogue: SkillList) => [
  ...shelf.skills,
  ...catalogue.skills,
];

/** Whether another skill the person sees than `skillId` has the name. */
export const nameTaken = (
  shelf: SkillList,
  catalogue: SkillList,
  name: string,
  skillId: SkillId,
): boolean =>
  visible(shelf, catalogue).some(
    (skill) => skill.skillId !== skillId && sameName(skill.name, name),
  );

/** Whether the person sees as many skills as they may. */
export const full = (shelf: SkillList, catalogue: SkillList): boolean =>
  visible(shelf, catalogue).length >= maxSkills;

/**
 * One instance's state from what a decision's `reply` is given, typed for one
 * instance or several: these decisions read one shelf and one catalogue.
 */
export const one = (state: SkillList | ReadonlyArray<SkillList>): SkillList =>
  isList(state) ? (state[0] ?? { skills: [] }) : state;

const isList = (state: SkillList | ReadonlyArray<SkillList>): state is ReadonlyArray<SkillList> =>
  Array.isArray(state);

/** What a skill command replies: every skill the person sees after it, by id, name and scope. */
export const replyOf = (states: {
  readonly shelf: SkillList | ReadonlyArray<SkillList>;
  readonly catalogue: SkillList | ReadonlyArray<SkillList>;
}) => {
  const shelf = one(states.shelf);
  const catalogue = one(states.catalogue);
  return {
    skills: [
      ...shelf.skills.map(({ skillId, name }) => ({ skillId, name, scope: "personal" as const })),
      ...catalogue.skills.map(({ skillId, name }) => ({
        skillId,
        name,
        scope: "workspace" as const,
      })),
    ],
  };
};
