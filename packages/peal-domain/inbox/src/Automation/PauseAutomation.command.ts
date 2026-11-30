import * as Domain from "@alchemy.run/domain";
import { Audited } from "peal-domain-shared/Audit.middleware";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { Session } from "peal-domain-shared/Session.middleware";
import { AutomationId } from "./Automation.id.ts";
import { AutomationNotFound } from "./AutomationNotFound.rejection.ts";
import { AutomationOver } from "./AutomationOver.rejection.ts";

/** An automation is paused: it answers nothing until it is resumed. */
export class AutomationPaused extends Domain.Event("AutomationPaused", {}) {}

/** Pause an automation. One already paused records nothing. */
export class PauseAutomation extends Domain.Command(
  "PauseAutomation",
  {
    middleware: [Session, Audited],
    input: { automationId: AutomationId },
    events: [AutomationPaused],
    rejects: [MissingPermission, AutomationNotFound, AutomationOver],
  },
  { description: "Pauses an automation until it is resumed. Needs inbox:reply." },
) {}
