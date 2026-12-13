import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { deskId } from "../Desk.id.ts";
import { configureAssistant } from "../Permissions.ts";
import { Catalogue } from "./Catalogue.aggregate.ts";
import { EditSkill } from "./EditSkill.command.ts";
import { NameTaken } from "./NameTaken.rejection.ts";
import { nameTaken, readerOf, replyOf } from "./Reader.ts";
import { Shelf } from "./Shelf.aggregate.ts";
import { find } from "./Skill.ts";
import { SkillChanged } from "./SkillChanged.event.ts";
import { SkillNotFound } from "./SkillNotFound.rejection.ts";

/** Change a skill where it is: the person's own on their shelf, a workspace one in the catalogue for its managers. */
export class Editing extends Domain.Decision(EditSkill, {
  reads: { shelf: Shelf, catalogue: Catalogue },
  keyOf: (cmd) => ({ shelf: deskId(cmd.workspaceId, cmd.userId), catalogue: cmd.workspaceId }),
  decide: Effect.fn(function* ({ shelf, catalogue }, cmd) {
    const reader = yield* readerOf(cmd);
    const own = find(shelf.state, cmd.skillId);
    const shared = find(catalogue.state, cmd.skillId);
    const skill = own ?? shared;
    if (skill === undefined) return yield* SkillNotFound.make();
    if (own === undefined && !reader.configures)
      return yield* MissingPermission.make({ permission: configureAssistant });
    const name = cmd.name ?? skill.name;
    const instructions = cmd.instructions ?? skill.instructions;
    if (nameTaken(shelf.state, catalogue.state, name, cmd.skillId)) return yield* NameTaken.make();

    if (name === skill.name && instructions === skill.instructions) return [];
    const changed = SkillChanged.make({ skillId: cmd.skillId, name, instructions });
    return [own !== undefined ? shelf.record(changed) : catalogue.record(changed)];
  }),
  reply: replyOf,
}) {}
