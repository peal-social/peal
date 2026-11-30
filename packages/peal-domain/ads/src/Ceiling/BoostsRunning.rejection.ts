import * as Domain from "@alchemy.run/domain";

/**
 * A boost on the account runs or may run: requested, active, unconfirmed,
 * or (for a disconnection) paused, as a paused campaign can run again. Stop
 * it first.
 */
export class BoostsRunning extends Domain.Rejection(
  "BoostsRunning",
  {},
  { httpApiStatus: 409, description: "A boost on this ad account runs or may run. Stop it first." },
) {}
