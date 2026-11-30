import * as Domain from "@alchemy.run/domain";

/**
 * Only the person themself, in their own session, may do this: not an API
 * key, an application, or staff acting as them.
 */
export class PersonRequired extends Domain.Rejection(
  "PersonRequired",
  {},
  {
    httpApiStatus: 403,
    description:
      "Only a person in their own session may do this: not an API key, an application, or staff acting as them.",
  },
) {}
