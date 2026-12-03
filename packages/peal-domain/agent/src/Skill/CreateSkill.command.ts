import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { Audited } from "peal-domain-shared/Audit.middleware";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { PersonRequired } from "peal-domain-shared/PersonRequired.rejection";
import { Session } from "peal-domain-shared/Session.middleware";
import { UserId } from "peal-domain-shared/User.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { NameTaken } from "./NameTaken.rejection.ts";
import { Instructions, Scope, SkillId, SkillName } from "./Skill.ts";
import { SkillAdded } from "./SkillAdded.event.ts";

/** The person sees 100 skills already, theirs and the workspace's. */
export class TooManySkills extends Domain.Rejection(
  "TooManySkills",
  { limit: Schema.Int },
  { httpApiStatus: 409, description: "You see as many skills as you may. Delete one first." },
) {}

/** The skills a person sees after a change: their own and the workspace's, by id and name. */
export const SkillsReply = {
  skills: Schema.Array(Schema.Struct({ skillId: SkillId, name: SkillName, scope: Scope })),
};

/**
 * Save a skill: a name and instructions for a task the person repeats,
 * their own, or the workspace's (which needs assistant:configure). Its name
 * is not another's the person sees, whatever its case; they see at most 100.
 * The same id sent again makes nothing more.
 */
export class CreateSkill extends Domain.Command(
  "CreateSkill",
  {
    middleware: [Session, Audited],
    input: {
      workspaceId: WorkspaceId,
      userId: UserId,
      skillId: SkillId,
      scope: Scope,
      name: SkillName,
      instructions: Instructions,
    },
    events: [SkillAdded],
    rejects: [MissingPermission, PersonRequired, NameTaken, TooManySkills],
    reply: SkillsReply,
  },
  {
    description:
      "Saves a skill: a name and instructions for the agent, for a task you repeat. Yours alone, or the workspace's with assistant:configure. Needs assistant:use, in your own session.",
  },
) {}
