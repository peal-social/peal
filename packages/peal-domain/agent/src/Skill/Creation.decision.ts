import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { deskId } from "../Desk.id.ts";
import { maxSkills } from "../Limits.ts";
import { configureAssistant } from "../Permissions.ts";
import { Catalogue } from "./Catalogue.aggregate.ts";
import { CreateSkill, TooManySkills } from "./CreateSkill.command.ts";
import { NameTaken } from "./NameTaken.rejection.ts";
import { full, nameTaken, readerOf, replyOf, visible } from "./Reader.ts";
import { Shelf } from "./Shelf.aggregate.ts";
import { SkillAdded } from "./SkillAdded.event.ts";

/** Save a skill on the person's shelf or the workspace's catalogue, reading both: names and the cap are per person. */
export class Creation extends Domain.Decision(CreateSkill, {
  reads: { shelf: Shelf, catalogue: Catalogue },
  keyOf: (cmd) => ({ shelf: deskId(cmd.workspaceId, cmd.userId), catalogue: cmd.workspaceId }),
  decide: Effect.fn(function* ({ shelf, catalogue }, cmd) {
    const reader = yield* readerOf(cmd);
    if (cmd.scope === "workspace" && !reader.configures) {
      return yield* MissingPermission.make({ permission: configureAssistant });
    }
    if (visible(shelf.state, catalogue.state).some((skill) => skill.skillId === cmd.skillId))
      return [];
    if (nameTaken(shelf.state, catalogue.state, cmd.name, cmd.skillId))
      return yield* NameTaken.make();
    if (full(shelf.state, catalogue.state)) return yield* TooManySkills.make({ limit: maxSkills });

    const added = SkillAdded.make({
      skillId: cmd.skillId,
      name: cmd.name,
      instructions: cmd.instructions,
      authorId: reader.userId,
    });
    return [cmd.scope === "personal" ? shelf.record(added) : catalogue.record(added)];
  }),
  reply: replyOf,
}) {}
