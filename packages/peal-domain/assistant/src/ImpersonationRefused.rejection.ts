import * as Domain from "@alchemy.run/domain";

/**
 * Staff acting as a member may not do this: configure the workspace's own
 * providers, or spend at them. The workspace's account pays for what its
 * providers make, so only its own members ask them.
 */
export class ImpersonationRefused extends Domain.Rejection(
  "ImpersonationRefused",
  {},
  { httpApiStatus: 403, description: "Staff acting as a member may not configure or spend at the workspace's own providers." },
) {}
