import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { RequestsPerMinute } from "./SetRequestLimit.command.ts";
import { WorkspaceRequestLimit } from "./WorkspaceRequestLimit.aggregate.ts";

/**
 * A workspace's own request limit, for the rate limiter and the staff
 * console: null when it has none. Internal: no middleware, so only the
 * in-process internal Api serves it.
 */
export class RequestLimit extends Domain.View(
  "RequestLimit",
  {
    from: [WorkspaceRequestLimit],
    key: WorkspaceRequestLimit,
    state: Schema.Struct({ requestsPerMinute: Schema.NullOr(RequestsPerMinute) }),
    initial: { requestsPerMinute: null },
    evolve: {
      RequestLimitSet: (_, e) => ({ requestsPerMinute: e.requestsPerMinute }),
      RequestLimitCleared: () => ({ requestsPerMinute: null }),
    },
  },
  { description: "A workspace's own request limit, in requests a minute; null when the server's applies." },
) {}
