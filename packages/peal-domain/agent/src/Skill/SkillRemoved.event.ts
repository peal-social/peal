import * as Domain from "@alchemy.run/domain";
import { SkillId } from "./Skill.ts";

/** A skill left a shelf or the catalogue: deleted, or moved to the other. */
export class SkillRemoved extends Domain.Event("SkillRemoved", { skillId: SkillId }) {}
