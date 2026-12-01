import { Effect, Stream } from "effect";
import { Atom, Reactivity } from "effect/reactivity";
import { DeskId } from "peal-domain-agent/Desk.id";
import { SkillId } from "peal-domain-agent/Skill/Skill";
import type { Skill } from "peal-domain-agent/Skill/Skill";
import { UserId } from "peal-domain-shared/User.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";

import { deskOf } from "#agent/ids.ts";
import type { SkillDraft } from "#agent/skill-draft.ts";
import { liveView, domainRuntime, sendOnce } from "#api/atoms.ts";
import { AgentApi, inWorkspace } from "#api/domain.ts";

// The skills a person may use in a workspace: their own (`PersonalSkills`,
// keyed by their desk) and the workspace's (`WorkspaceSkills`), each read
// live, and the commands that make, change, share and delete one. Every
// change passes `skillsChanged`, which reads both lists again.

/** A skill the person may use, and whose it is. */
export interface UsableSkill extends Skill {
  readonly scope: "personal" | "workspace";
}

/** Refreshes the person's skills once one changed. */
export const skillsChanged = (workspaceId: string): readonly string[] => [
  `agent-skills:${workspaceId}`,
];

/** The key of a person's skills: `<workspaceId> <userId>`. */
export const skillsKey = (workspaceId: string, userId: string): string =>
  `${workspaceId} ${userId}`;

const split = (key: string): readonly [string, string] => {
  const [first = "", second = ""] = key.split(" ");

  return [first, second];
};

/** The person's own skills. */
export const personalSkillsAtom = Atom.family((key: string) => {
  const [workspaceId, userId] = split(key);
  const desk = DeskId.make(deskOf(workspaceId, userId));

  return liveView({
    follow: Stream.unwrap(
      AgentApi.Client.pipe(
        Effect.map((agent) =>
          agent.PersonalSkills.watch(desk, inWorkspace(workspaceId))
        )
      )
    ).pipe(Stream.map(({ state }) => state)),
    keys: skillsChanged(workspaceId),
    read: AgentApi.Client.pipe(
      Effect.flatMap((agent) =>
        agent.PersonalSkills.get(desk, inWorkspace(workspaceId))
      )
    ),
  });
});

/** The workspace's skills. */
export const workspaceSkillsAtom = Atom.family((workspaceId: string) => {
  const key = WorkspaceId.make(workspaceId);

  return liveView({
    follow: Stream.unwrap(
      AgentApi.Client.pipe(
        Effect.map((agent) =>
          agent.WorkspaceSkills.watch(key, inWorkspace(workspaceId))
        )
      )
    ).pipe(Stream.map(({ state }) => state)),
    keys: skillsChanged(workspaceId),
    read: AgentApi.Client.pipe(
      Effect.flatMap((agent) =>
        agent.WorkspaceSkills.get(key, inWorkspace(workspaceId))
      )
    ),
  });
});

const byName = (a: Skill, b: Skill) => a.name.localeCompare(b.name);

/** Both lists as one, the person's first, each list by name. */
export const usableSkillsOf = (
  personal: { readonly skills: readonly Skill[] } | null,
  workspace: { readonly skills: readonly Skill[] } | null
): readonly UsableSkill[] => [
  ...(personal?.skills ?? [])
    .toSorted(byName)
    .map((skill) => ({ ...skill, scope: "personal" as const })),
  ...(workspace?.skills ?? [])
    .toSorted(byName)
    .map((skill) => ({ ...skill, scope: "workspace" as const })),
];

/** Whose a skill command is: the person, in a workspace. */
interface Owner {
  readonly workspaceId: string;
  readonly userId: string;
  readonly commandId?: string;
}

const ownerOf = (owner: Owner) => ({
  options: inWorkspace(owner.workspaceId),
  userId: UserId.make(owner.userId),
  workspaceId: WorkspaceId.make(owner.workspaceId),
});

/** Makes a skill; `skillId` is made once per form, so a retry makes one. */
export const createSkill = domainRuntime.fn(
  (input: Owner & { readonly skillId: string; readonly draft: SkillDraft }) => {
    const { options, userId, workspaceId } = ownerOf(input);

    return AgentApi.Client.pipe(
      Effect.flatMap((agent) =>
        sendOnce(
          (commandId) =>
            agent.CreateSkill(
              {
                instructions: input.draft.instructions,
                name: input.draft.name.trim(),
                scope: input.draft.scope,
                skillId: SkillId.make(input.skillId),
                userId,
                workspaceId,
              },
              { ...options, commandId }
            ),
          input.commandId
        )
      )
    ).pipe(Reactivity.mutation(skillsChanged(input.workspaceId)));
  }
);

/**
 * Saves a skill's form: its name and instructions where they changed,
 * then its scope, shared with the workspace or taken back, where that
 * changed. Nothing is sent for a form that changed nothing.
 */
export const saveSkill = domainRuntime.fn(
  (
    input: Owner & { readonly skill: UsableSkill; readonly draft: SkillDraft }
  ) => {
    const { options, userId, workspaceId } = ownerOf(input);
    const skillId = SkillId.make(input.skill.skillId);
    const name = input.draft.name.trim();
    const nameChanged = name !== input.skill.name;

    const instructionsChanged =
      input.draft.instructions !== input.skill.instructions;

    return AgentApi.Client.pipe(
      Effect.flatMap((agent) => {
        const edit =
          nameChanged || instructionsChanged
            ? sendOnce((commandId) =>
                agent.EditSkill(
                  {
                    instructions: instructionsChanged
                      ? input.draft.instructions
                      : null,
                    name: nameChanged ? name : null,
                    skillId,
                    userId,
                    workspaceId,
                  },
                  { ...options, commandId }
                )
              ).pipe(Effect.asVoid)
            : Effect.void;

        const scope =
          input.draft.scope === input.skill.scope
            ? Effect.void
            : sendOnce((commandId) =>
                input.draft.scope === "workspace"
                  ? agent.ShareSkill(
                      { skillId, userId, workspaceId },
                      { ...options, commandId }
                    )
                  : agent.UnshareSkill(
                      { skillId, userId, workspaceId },
                      { ...options, commandId }
                    )
              ).pipe(Effect.asVoid);

        return edit.pipe(Effect.andThen(scope));
      })
    ).pipe(Reactivity.mutation(skillsChanged(input.workspaceId)));
  }
);

/** Deletes a skill, for everyone who could use it. */
export const deleteSkill = domainRuntime.fn(
  (input: Owner & { readonly skillId: string }) => {
    const { options, userId, workspaceId } = ownerOf(input);

    return AgentApi.Client.pipe(
      Effect.flatMap((agent) =>
        sendOnce(
          (commandId) =>
            agent.DeleteSkill(
              { skillId: SkillId.make(input.skillId), userId, workspaceId },
              { ...options, commandId }
            ),
          input.commandId
        )
      )
    ).pipe(Reactivity.mutation(skillsChanged(input.workspaceId)));
  }
);
