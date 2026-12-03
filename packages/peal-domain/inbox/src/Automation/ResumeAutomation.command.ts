import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { Audited } from "peal-domain-shared/Audit.middleware";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { Session } from "peal-domain-shared/Session.middleware";
import { AutomationId } from "./Automation.id.ts";
import { AutomationNotFound } from "./AutomationNotFound.rejection.ts";
import { AutomationOver } from "./AutomationOver.rejection.ts";

/**
 * A paused automation answers again, the comments written from now on:
 * never those that came while it was paused.
 */
export class AutomationResumed extends Domain.Event("AutomationResumed", {
  answersFrom: Schema.DateTimeUtc,
}) {}

/** Resume a paused automation. One that runs records nothing. */
export class ResumeAutomation extends Domain.Command(
  "ResumeAutomation",
  {
    middleware: [Session, Audited],
    input: { automationId: AutomationId },
    events: [AutomationResumed],
    rejects: [MissingPermission, AutomationNotFound, AutomationOver],
  },
  {
    description:
      "Resumes a paused automation: it answers the comments written from now on. Needs inbox:reply.",
  },
) {}
