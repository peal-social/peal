import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import { CurrentActor } from "peal-domain-shared/CurrentActor.context";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { memberWith } from "peal-domain-shared/Permission";
import { Session } from "peal-domain-shared/Session.middleware";
import { deskOf } from "../Desk.id.ts";
import { useAssistant } from "../Permissions.ts";
import { foldSkills, Shelf } from "./Shelf.aggregate.ts";
import { SkillList } from "./Skill.ts";
import { SkillNotFound } from "./SkillNotFound.rejection.ts";

/**
 * A person's own skills in a workspace, with their instructions: theirs
 * alone. Another person's shelf reads as none. The agent's sessions read it
 * too, as the person, when a request fits one of the skills a message
 * listed.
 */
export class PersonalSkills extends Domain.View(
  "PersonalSkills",
  {
    from: [Shelf],
    key: Shelf,
    middleware: [Session],
    rejects: [MissingPermission, SkillNotFound],
    state: SkillList,
    initial: { skills: [] },
    evolve: foldSkills,
  },
  {
    description:
      "Your own skills in the workspace: each name and its instructions. Needs assistant:use.",
  },
) {}

export const PersonalSkillsLive = PersonalSkills.toLayer(
  Effect.succeed(
    Effect.fn(function* (request) {
      const { workspaceId, userId } = deskOf(request.key.id);
      yield* memberWith(useAssistant, workspaceId);
      const actor = yield* CurrentActor;
      if (actor._tag !== "Member" || actor.userId !== userId) return yield* SkillNotFound.make();
    }),
  ),
);
