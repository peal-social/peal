import * as Domain from "@alchemy.run/domain";
import { Automation } from "./Automation.aggregate.ts";

/** Removes an automation of an erased workspace: its keywords, its reply and the people it answered. */
export class DropAutomation extends Domain.Rewrite(
  "DropAutomation",
  { of: Automation, delete: true },
  {
    description:
      "Removes an automation: its keywords, its reply and the digests of the people it answered.",
  },
) {}
