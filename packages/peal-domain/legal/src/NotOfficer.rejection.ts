import * as Domain from "@alchemy.run/domain";

/**
 * Only staff holding the legal role handle an authority's request. Everyone
 * else, other staff included, is answered as if there were nothing there.
 */
export class NotOfficer extends Domain.Rejection(
  "NotOfficer",
  {},
  { httpApiStatus: 404, description: "Not found." },
) {}
