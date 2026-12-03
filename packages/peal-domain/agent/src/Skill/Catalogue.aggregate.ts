import * as Domain from "@alchemy.run/domain";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { CatalogueErased, EraseCatalogue } from "./EraseCatalogue.command.ts";
import { AuthorForgotten, ForgetAuthor } from "./ForgetAuthor.command.ts";
import { foldSkills } from "./Shelf.aggregate.ts";
import { SkillList } from "./Skill.ts";
import { SkillAdded } from "./SkillAdded.event.ts";
import { SkillChanged } from "./SkillChanged.event.ts";
import { SkillRemoved } from "./SkillRemoved.event.ts";

/**
 * The workspace's skills, which every member who may use the agent uses,
 * and which the agent is offered beside every message: what one manager
 * writes there steers every member's agent. Keyed by the workspace.
 * Decisions record its skills; the server's erasures remove it
 * (`EraseCatalogue`) or a closing author's name on it (`ForgetAuthor`).
 */
export class Catalogue extends Domain.Aggregate("Catalogue", {
  id: WorkspaceId,
  state: SkillList,
  initial: { skills: [] },
  events: [SkillAdded, SkillChanged, SkillRemoved],
  commands: [EraseCatalogue, ForgetAuthor],
  keyOf: (command) => command.workspaceId,
  decide: {
    EraseCatalogue: () => [CatalogueErased.make()],
    ForgetAuthor: (s, cmd) =>
      s.skills.some((skill) => skill.authorId === cmd.userId)
        ? [AuthorForgotten.make({ userId: cmd.userId })]
        : [],
  },
  evolve: {
    ...foldSkills,
    CatalogueErased: (s: SkillList) => s,
    AuthorForgotten: (s: SkillList) => s,
  },
}) {}
