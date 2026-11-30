import * as Domain from "@alchemy.run/domain";
import { Skill } from "./Skill.ts";

/** A skill joined a shelf or the catalogue: made there, or moved there. */
export class SkillAdded extends Domain.Event("SkillAdded", Skill.fields) {}
