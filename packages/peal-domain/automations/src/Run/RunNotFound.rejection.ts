import * as Domain from "@alchemy.run/domain";
import { RunId } from "./Run.id.ts";

/** No run of the workspace/automation has this id. */
export class RunNotFound extends Domain.Rejection(
  "RunNotFound",
  { runId: RunId },
  {
    httpApiStatus: 404,
    description: "No automation run of the workspace has this id.",
  },
) {}
