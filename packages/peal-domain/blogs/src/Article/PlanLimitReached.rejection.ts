import * as Domain from "@alchemy.run/domain";

/** The workspace holds more social accounts or members than its plan allows: nothing goes out until it makes room. */
export class PlanLimitReached extends Domain.Rejection(
  "PlanLimitReached",
  {},
  {
    httpApiStatus: 402,
    description: "The workspace holds more social accounts or members than its plan allows.",
  },
) {}
