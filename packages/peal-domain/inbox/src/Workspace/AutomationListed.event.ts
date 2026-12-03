import * as Domain from "@alchemy.run/domain";
import { AutomationId } from "../Automation/Automation.id.ts";

/** An automation starts in the workspace: it counts toward the workspace's limit until it ends. */
export class AutomationListed extends Domain.Event("AutomationListed", {
  automationId: AutomationId,
}) {}

/** An automation ended: it no longer counts toward the limit. */
export class AutomationUnlisted extends Domain.Event("AutomationUnlisted", {
  automationId: AutomationId,
}) {}
