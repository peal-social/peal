import * as Domain from "@alchemy.run/domain";
import { AutomationId } from "../Automation/Automation.id.ts";

/** An automation answers every post of the account: the social account's departure ends it. */
export class AutomationAttached extends Domain.Event("AutomationAttached", {
  automationId: AutomationId,
}) {}
