import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";

/**
 * An application (a command line, an MCP client) reads or sends a
 * workspace's messages only once one of its owners or admins allowed it,
 * in person.
 */
export class ConsentNeeded extends Domain.Rejection(
  "ConsentNeeded",
  { clientId: Schema.String },
  {
    httpApiStatus: 403,
    description:
      "This application may not read or send the workspace's messages. An owner or an admin allows it from Peal, in person.",
  },
) {}
