import * as Domain from "@alchemy.run/domain";
import { staffOnly } from "peal-kernel/Permission";
import { WorkspaceId } from "peal-kernel/Workspace.id";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { ClearRequestLimit, RequestLimitCleared } from "./ClearRequestLimit.command.ts";
import { RequestLimitSet, RequestsPerMinute, SetRequestLimit } from "./SetRequestLimit.command.ts";

/**
 * A workspace's own request limit, which staff set on request; none means
 * the server's applies. It names nobody: who set it is the event's `by`.
 */
export class WorkspaceRequestLimit extends Domain.Aggregate(
  "WorkspaceRequestLimit",
  {
    id: WorkspaceId,
    state: Schema.Struct({ requestsPerMinute: Schema.NullOr(RequestsPerMinute) }),
    initial: { requestsPerMinute: null },
    commands: [SetRequestLimit, ClearRequestLimit],
    keyOf: (command) => command.workspaceId,
    decide: {
      SetRequestLimit: Effect.fn(function* (s, cmd) {
        const actor = yield* staffOnly();
        return s.requestsPerMinute === cmd.requestsPerMinute
          ? []
          : [new RequestLimitSet({ requestsPerMinute: cmd.requestsPerMinute, by: actor.staffId })];
      }),
      ClearRequestLimit: Effect.fn(function* (s) {
        const actor = yield* staffOnly();
        return s.requestsPerMinute === null ? [] : [new RequestLimitCleared({ by: actor.staffId })];
      }),
    },
    evolve: {
      RequestLimitSet: (_, e) => ({ requestsPerMinute: e.requestsPerMinute }),
      RequestLimitCleared: () => ({ requestsPerMinute: null }),
    },
  },
  { description: "A workspace's own request limit, set by staff." },
) {}
