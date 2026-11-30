import * as Domain from "@alchemy.run/domain";
import { UserId } from "peal-domain-shared/User.id";

/** This person is not a member of the workspace. */
export class MemberNotFound extends Domain.Rejection(
  "MemberNotFound",
  { userId: UserId },
  { httpApiStatus: 404, description: "This person is not a member of the workspace." },
) {}
