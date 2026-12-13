import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { deskId } from "../Desk.id.ts";
import { configureAssistant } from "../Permissions.ts";
import { Catalogue } from "./Catalogue.aggregate.ts";
import { DeleteSkill } from "./DeleteSkill.command.ts";
import { readerOf, replyOf } from "./Reader.ts";
import { Shelf } from "./Shelf.aggregate.ts";
import { find } from "./Skill.ts";
import { SkillNotFound } from "./SkillNotFound.rejection.ts";
import { SkillRemoved } from "./SkillRemoved.event.ts";

/** Delete a skill where it is: the person's own, or a workspace one for its managers. */
export class Deletion extends Domain.Decision(DeleteSkill, {
  reads: { shelf: Shelf, catalogue: Catalogue },
  keyOf: (cmd) => ({ shelf: deskId(cmd.workspaceId, cmd.userId), catalogue: cmd.workspaceId }),
  decide: Effect.fn(function* ({ shelf, catalogue }, cmd) {
    const reader = yield* readerOf(cmd);
    const removed = SkillRemoved.make({ skillId: cmd.skillId });
    if (find(shelf.state, cmd.skillId) !== undefined) return [shelf.record(removed)];
    if (find(catalogue.state, cmd.skillId) === undefined) return yield* SkillNotFound.make();
    if (!reader.configures)
      return yield* MissingPermission.make({ permission: configureAssistant });

    return [catalogue.record(removed)];
  }),
  reply: replyOf,
}) {}
