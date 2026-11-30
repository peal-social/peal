import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { Audited } from "peal-domain-shared/Audit.middleware";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { PersonRequired } from "peal-domain-shared/PersonRequired.rejection";
import { Session } from "peal-domain-shared/Session.middleware";
import { UserId } from "peal-domain-shared/User.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { SkillsReply } from "./CreateSkill.command.ts";
import { NameTaken } from "./NameTaken.rejection.ts";
import { Instructions, SkillId, SkillName } from "./Skill.ts";
import { SkillChanged } from "./SkillChanged.event.ts";
import { SkillNotFound } from "./SkillNotFound.rejection.ts";

/**
 * Change a skill's name or instructions: one's own personal skill, or a
 * workspace skill with assistant:configure, its author's included.
 */
export class EditSkill extends Domain.Command(
  "EditSkill",
  {
    middleware: [Session, Audited],
    input: {
      workspaceId: WorkspaceId,
      userId: UserId,
      skillId: SkillId,
      name: Schema.NullOr(SkillName),
      instructions: Schema.NullOr(Instructions),
    },
    events: [SkillChanged],
    rejects: [MissingPermission, PersonRequired, SkillNotFound, NameTaken],
    reply: SkillsReply,
  },
  {
    description:
      "Changes a skill's name or instructions: your own, or the workspace's with assistant:configure. Needs assistant:use, in your own session.",
  },
) {}
