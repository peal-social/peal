import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { memberWith } from "peal-domain-shared/Permission";
import { Session } from "peal-domain-shared/Session.middleware";
import { useAssistant } from "../Permissions.ts";
import { Catalogue } from "./Catalogue.aggregate.ts";
import { foldSkills } from "./Shelf.aggregate.ts";
import { SkillList } from "./Skill.ts";

/** The workspace's skills, with their instructions, as every member who may use the agent reads them. */
export class WorkspaceSkills extends Domain.View(
  "WorkspaceSkills",
  {
    from: [Catalogue],
    key: Catalogue,
    middleware: [Session],
    rejects: [MissingPermission],
    state: SkillList,
    initial: { skills: [] },
    evolve: foldSkills,
  },
  { description: "The workspace's skills: each name and its instructions. Needs assistant:use." },
) {}

export const WorkspaceSkillsLive = WorkspaceSkills.toLayer(
  Effect.succeed(
    Effect.fn(function* (request) {
      yield* memberWith(useAssistant, request.key.id);
    }),
  ),
);
