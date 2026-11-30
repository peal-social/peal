import * as Domain from "@alchemy.run/domain";
import { BoostId } from "./Boost.id.ts";

/** No such boost in the workspace. */
export class BoostNotFound extends Domain.Rejection(
  "BoostNotFound",
  { boostId: BoostId },
  { httpApiStatus: 404, description: "No such boost in this workspace." },
) {}
