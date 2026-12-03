import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";

/**
 * A link's `returnUrl` is not an address on one of the origins the
 * workspace's partner registered: its page would send whoever finishes it
 * anywhere, or run what the address holds.
 */
export class ReturnUrlRefused extends Domain.Rejection(
  "ReturnUrlRefused",
  { returnUrl: Schema.String },
  {
    httpApiStatus: 400,
    description:
      "The return address is not on one of the origins the workspace's partner registered.",
  },
) {}
