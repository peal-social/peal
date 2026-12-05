import * as Domain from "@alchemy.run/domain";
import { AutomationId } from "./Automation.id.ts";

/** No automation of the workspace has this id, or it was deleted. */
export class AutomationNotFound extends Domain.Rejection(
  "AutomationNotFound",
  { automationId: AutomationId },
  {
    httpApiStatus: 404,
    description: "No automation of the workspace has this id.",
  },
) {}
