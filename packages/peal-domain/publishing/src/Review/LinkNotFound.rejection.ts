import * as Domain from "@alchemy.run/domain";

/** No link has this token: never made, or the token is mistyped. Says nothing of any workspace. */
export class LinkNotFound extends Domain.Rejection(
  "LinkNotFound",
  {},
  { httpApiStatus: 404, description: "No link has this token." },
) {}
