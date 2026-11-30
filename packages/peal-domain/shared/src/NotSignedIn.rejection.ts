import * as Domain from "@alchemy.run/domain";

/** Only someone signed in as a person may do this: not staff or the server. */
export class NotSignedIn extends Domain.Rejection(
  "NotSignedIn",
  {},
  { httpApiStatus: 403, description: "Only someone signed in as a person may do this." },
) {}
