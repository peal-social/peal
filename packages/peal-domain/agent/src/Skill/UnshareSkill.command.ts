import * as Domain from "@alchemy.run/domain";
import { Audited } from "peal-domain-shared/Audit.middleware";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { PersonRequired } from "peal-domain-shared/PersonRequired.rejection";
import { Session } from "peal-domain-shared/Session.middleware";
import { UserId } from "peal-domain-shared/User.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { SkillsReply } from "./CreateSkill.command.ts";
import { SkillId } from "./Skill.ts";
import { SkillAdded } from "./SkillAdded.event.ts";
import { SkillNotFound } from "./SkillNotFound.rejection.ts";
import { SkillRemoved } from "./SkillRemoved.event.ts";

/**
 * Take a workspace skill back as one's own: its author alone, while they
 * manage the workspace's skills.
 */
export class UnshareSkill extends Domain.Command(
  "UnshareSkill",
  {
    middleware: [Session, Audited],
    input: { workspaceId: WorkspaceId, userId: UserId, skillId: SkillId },
    events: [SkillAdded, SkillRemoved],
    rejects: [MissingPermission, PersonRequired, SkillNotFound],
    reply: SkillsReply,
  },
  {
    description:
      "Takes a workspace skill you wrote back as yours alone. Needs assistant:configure, in your own session.",
  },
) {}
