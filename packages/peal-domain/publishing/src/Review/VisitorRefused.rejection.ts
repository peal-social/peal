import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";

/**
 * A visitor's write that was not taken: too many came from their address
 * or through the link lately (`tooManyRequests`); the captcha's token is
 * missing or wrong (`captchaRequired`, said by the `VisitorCheck`
 * middleware); or the request names another address, or another window,
 * than the server saw it come from and when (`unverified`).
 */
export class VisitorRefused extends Domain.Rejection(
  "VisitorRefused",
  { reason: Schema.Literals(["tooManyRequests", "captchaRequired", "unverified"]) },
  {
    httpApiStatus: 429,
    description:
      "Too many writes came lately from this address or through this link; try again later.",
  },
) {}
