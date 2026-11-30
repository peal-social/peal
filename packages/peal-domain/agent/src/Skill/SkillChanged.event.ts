import * as Domain from "@alchemy.run/domain";
import { Instructions, SkillId, SkillName } from "./Skill.ts";

/** A skill's name or instructions changed. */
export class SkillChanged extends Domain.Event("SkillChanged", {
  skillId: SkillId,
  name: SkillName,
  instructions: Instructions,
}) {}
