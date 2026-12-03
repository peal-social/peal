import * as Domain from "@alchemy.run/domain";
import { UrlProblem } from "./Url.ts";

/**
 * The address is not one Peal delivers to: not a URL (`malformed`), not
 * HTTPS on port 443 (`notHttps`), with a user name or a password
 * (`credentials`), or longer than 2,048 characters (`tooLong`).
 */
export class InvalidUrl extends Domain.Rejection(
  "InvalidUrl",
  { problem: UrlProblem },
  {
    httpApiStatus: 422,
    description:
      "The address must be an HTTPS URL on the default port, without credentials, of 2,048 characters at most.",
  },
) {}
