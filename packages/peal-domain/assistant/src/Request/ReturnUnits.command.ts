import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { CalendarDay } from "peal-domain-shared/CalendarDay";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { PoolId } from "./Day.id.ts";
import { RequestId } from "./Request.id.ts";

/** Units a request counted on the day were given back: the provider never ran it. */
export class UnitsReturned extends Domain.Event("UnitsReturned", {
  workspaceId: WorkspaceId,
  requestId: RequestId,
  units: Schema.Int,
}) {}

/**
 * Give a request's units back to its day. Sent by the `Settling` policy with
 * an id derived from the request, so a redelivery gives back once. Never
 * refused, and never below nothing.
 */
export class ReturnUnits extends Domain.Command(
  "ReturnUnits",
  {
    input: {
      poolId: PoolId,
      day: CalendarDay,
      workspaceId: WorkspaceId,
      requestId: RequestId,
      units: Schema.Int,
    },
    events: [UnitsReturned],
  },
  { description: "Gives a request's units back to the day that counted them." },
) {}
