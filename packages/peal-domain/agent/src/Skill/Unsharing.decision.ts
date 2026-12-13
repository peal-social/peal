import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { deskId } from "../Desk.id.ts";
import { configureAssistant } from "../Permissions.ts";
import { Catalogue } from "./Catalogue.aggregate.ts";
import { readerOf, replyOf } from "./Reader.ts";
import { Shelf } from "./Shelf.aggregate.ts";
import { find } from "./Skill.ts";
import { SkillAdded } from "./SkillAdded.event.ts";
import { SkillNotFound } from "./SkillNotFound.rejection.ts";
import { SkillRemoved } from "./SkillRemoved.event.ts";
import { UnshareSkill } from "./UnshareSkill.command.ts";

/** Move a workspace skill back to its author's shelf: the author alone, while they manage the workspace's skills. */
export class Unsharing extends Domain.Decision(UnshareSkill, {
  reads: { shelf: Shelf, catalogue: Catalogue },
  keyOf: (cmd) => ({ shelf: deskId(cmd.workspaceId, cmd.userId), catalogue: cmd.workspaceId }),
  decide: Effect.fn(function* ({ shelf, catalogue }, cmd) {
    const reader = yield* readerOf(cmd);
    const skill = find(catalogue.state, cmd.skillId);
    if (skill === undefined) {
      if (find(shelf.state, cmd.skillId) !== undefined) return [];
      return yield* SkillNotFound.make();
    }
    if (!reader.configures)
      return yield* MissingPermission.make({ permission: configureAssistant });
    if (skill.authorId !== reader.userId) return yield* SkillNotFound.make();

    return [
      catalogue.record(SkillRemoved.make({ skillId: cmd.skillId })),
      shelf.record(SkillAdded.make(skill)),
    ];
  }),
  reply: replyOf,
}) {}
