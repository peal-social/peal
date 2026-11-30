import * as Domain from "@alchemy.run/domain";
import { AutomationId } from "./Automation.id.ts";

/** No automation of the caller's workspace has this id. */
export class AutomationNotFound extends Domain.Rejection(
  "AutomationNotFound",
  { automationId: AutomationId },
  { httpApiStatus: 404, description: "No automation of this workspace has this id." },
) {}
