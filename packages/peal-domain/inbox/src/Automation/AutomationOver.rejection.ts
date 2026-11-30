import * as Domain from "@alchemy.run/domain";
import { EndReason } from "./AutomationEnded.event.ts";

/** The automation ended, and why: it can no longer change. Start a new one. */
export class AutomationOver extends Domain.Rejection(
  "AutomationOver",
  { reason: EndReason },
  { httpApiStatus: 409, description: "The automation ended. Start a new one." },
) {}
