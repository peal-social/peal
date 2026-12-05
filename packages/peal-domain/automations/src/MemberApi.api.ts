import * as Domain from "@alchemy.run/domain";
import { Automations } from "./Automations.model.ts";

/** Member-facing Api for Peal's automations model. */
export class MemberApi extends Domain.Api(
  "automations",
  {
    model: Automations,
    commands: [
      "CreateAutomation",
      "UpdateAutomation",
      "ActivateAutomation",
      "PauseAutomation",
      "DeleteAutomation",
      "CreateSequence",
      "UpdateSequence",
      "ActivateSequence",
      "PauseSequence",
      "DeleteSequence",
      "EnrollContact",
      "UnenrollContact",
      "UpdateControls",
      "UpdateAdAccountControl",
    ],
    views: ["AutomationDetails", "SequenceDetails", "RunDetails", "WorkspaceControls"],
    streams: [],
    queries: [
      "ListAutomations",
      "ListSequences",
      "ListEnrollments",
      "ListRuns",
      "ListChecks",
      "ListActions",
    ],
  },
  {
    description:
      "Create, update, activate, pause, delete, and inspect workspace automations, drip sequences, enrollments, runs, checks, actions, and safety controls.",
  },
) {}
