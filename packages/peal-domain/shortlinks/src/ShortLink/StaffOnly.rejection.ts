import * as Domain from "@alchemy.run/domain";

/** Only the server's staff may do this. */
export class StaffOnly extends Domain.Rejection(
  "StaffOnly",
  {},
  { httpApiStatus: 403, description: "Only the server's staff may do this." },
) {}
