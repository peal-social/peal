import * as Domain from "@alchemy.run/domain";
import { Audited } from "peal-domain-shared/Audit.middleware";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { PersonRequired } from "peal-domain-shared/PersonRequired.rejection";
import { Session } from "peal-domain-shared/Session.middleware";
import { UserId } from "peal-domain-shared/User.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { SkillsReply } from "./CreateSkill.command.ts";
import { SkillId } from "./Skill.ts";
import { SkillNotFound } from "./SkillNotFound.rejection.ts";
import { SkillRemoved } from "./SkillRemoved.event.ts";

/** Delete one's own skill, or a workspace skill with assistant:configure. */
export class DeleteSkill extends Domain.Command(
  "DeleteSkill",
  {
    middleware: [Session, Audited],
    input: { workspaceId: WorkspaceId, userId: UserId, skillId: SkillId },
    events: [SkillRemoved],
    rejects: [MissingPermission, PersonRequired, SkillNotFound],
    reply: SkillsReply,
  },
  {
    description:
      "Deletes one of your skills, or one of the workspace's with assistant:configure. Needs assistant:use, in your own session.",
  },
) {}
