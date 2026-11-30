import * as Domain from "@alchemy.run/domain";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { foldSkills } from "./Shelf.aggregate.ts";
import { SkillList } from "./Skill.ts";
import { SkillAdded } from "./SkillAdded.event.ts";
import { SkillChanged } from "./SkillChanged.event.ts";
import { SkillRemoved } from "./SkillRemoved.event.ts";

/**
 * The workspace's skills, which every member who may use the agent uses,
 * and which the agent is offered beside every message: what one manager
 * writes there steers every member's agent. Keyed by the workspace. Only
 * decisions record on it.
 */
export class Catalogue extends Domain.Aggregate("Catalogue", {
  id: WorkspaceId,
  state: SkillList,
  initial: { skills: [] },
  events: [SkillAdded, SkillChanged, SkillRemoved],
  evolve: foldSkills,
}) {}
