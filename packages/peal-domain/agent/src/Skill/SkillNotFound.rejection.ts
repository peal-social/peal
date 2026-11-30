import * as Domain from "@alchemy.run/domain";

/**
 * No skill the person may use or change has this id: another person's own,
 * another workspace's or a deleted one all read as none.
 */
export class SkillNotFound extends Domain.Rejection(
  "SkillNotFound",
  {},
  { httpApiStatus: 404, description: "No skill you may use has this id." },
) {}
