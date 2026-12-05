import * as Domain from "@alchemy.run/domain";
import { Automations } from "./Automations.model.ts";

/** Internal server-only Api for automation execution, sequence stepping, metering pause, and workspace erasure. */
export class InternalApi extends Domain.Api(
  "automations-internal",
  {
    model: Automations,
    commands: [
      "StartRun",
      "FinishRun",
      "EnrollContactInternal",
      "AdvanceEnrollment",
      "StopEnrollment",
      "RequestApproval",
      "ExpireApproval",
      "SetAllowancePause",
      "EraseWorkspace",
    ],
    views: ["InternalControls"],
    streams: [],
    queries: [],
  },
  {
    description:
      "Internal automations commands and views used by Peal's event dispatcher, scheduler, sequence runner, and workspace erasure.",
  },
) {}
