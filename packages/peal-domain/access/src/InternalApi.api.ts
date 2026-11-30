import * as Domain from "@alchemy.run/domain";
import { Access } from "./Access.model.ts";

/**
 * What the server itself reaches, in process only: the session reads a
 * workspace's standing and a presented key on every request, and the
 * server adds a member once an invitation is accepted. None of it has
 * middleware, so it must never be served over the network.
 */
export class InternalApi extends Domain.Api(
  "access-internal",
  {
    model: Access,
    commands: ["AddMember"],
    views: ["Standing", "Bearer"],
    streams: [],
    queries: [],
  },
  { description: "Access as the server's session and its invitation route reach it, in process." },
) {}
