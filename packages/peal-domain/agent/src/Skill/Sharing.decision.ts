import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { deskId } from "../Desk.id.ts";
import { configureAssistant } from "../Permissions.ts";
import { Catalogue } from "./Catalogue.aggregate.ts";
import { readerOf, replyOf } from "./Reader.ts";
import { ShareSkill } from "./ShareSkill.command.ts";
import { Shelf } from "./Shelf.aggregate.ts";
import { find } from "./Skill.ts";
import { SkillAdded } from "./SkillAdded.event.ts";
import { SkillNotFound } from "./SkillNotFound.rejection.ts";
import { SkillRemoved } from "./SkillRemoved.event.ts";

/** Move one of the person's own skills to the workspace's catalogue, at once on both. */
export class Sharing extends Domain.Decision(ShareSkill, {
  reads: { shelf: Shelf, catalogue: Catalogue },
  keyOf: (cmd) => ({ shelf: deskId(cmd.workspaceId, cmd.userId), catalogue: cmd.workspaceId }),
  decide: Effect.fn(function* ({ shelf, catalogue }, cmd) {
    const reader = yield* readerOf(cmd);
    const skill = find(shelf.state, cmd.skillId);
    if (skill === undefined) {
      if (find(catalogue.state, cmd.skillId) !== undefined) return [];
      return yield* SkillNotFound.make();
    }
    if (!reader.configures)
      return yield* MissingPermission.make({ permission: configureAssistant });

    return [
      shelf.record(SkillRemoved.make({ skillId: cmd.skillId })),
      catalogue.record(SkillAdded.make(skill)),
    ];
  }),
  reply: replyOf,
}) {}
