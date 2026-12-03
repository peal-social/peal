import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";

/**
 * Peal does not read this address: not an HTTPS address on the default
 * port (`notHttps`), one with a user name or a password (`credentials`),
 * too long or not an address at all (`malformed`), or one whose host is
 * of the server's own network (`notPublic`).
 */
export class FeedAddressRefused extends Domain.Rejection(
  "FeedAddressRefused",
  { reason: Schema.Literals(["credentials", "malformed", "notHttps", "notPublic"]) },
  {
    httpApiStatus: 422,
    description:
      "Peal does not read this address: give an HTTPS address of a public host, without credentials.",
  },
) {}
