import * as Domain from "@alchemy.run/domain";

/** The workspace has no partner account open. */
export class PartnerNotFound extends Domain.Rejection(
  "PartnerNotFound",
  {},
  { httpApiStatus: 404, description: "The workspace has no partner account open." },
) {}
