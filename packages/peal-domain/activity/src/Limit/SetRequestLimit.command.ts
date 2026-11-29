import * as Domain from "@alchemy.run/domain";
import { Session } from "peal-kernel/Session.middleware";
import { StaffOnly } from "peal-kernel/StaffOnly.rejection";
import { WorkspaceId } from "peal-kernel/Workspace.id";
import * as Schema from "effect/Schema";

/** The most requests a minute staff may give one workspace (today's `maxOverridePerMinute`). */
export const maxRequestsPerMinute = 10_000;

/** Requests a minute, 1 to {@link maxRequestsPerMinute}. */
export const RequestsPerMinute = Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: maxRequestsPerMinute }));

/** Staff gave the workspace a request limit of its own. */
export class RequestLimitSet extends Domain.Event("RequestLimitSet", {
  requestsPerMinute: RequestsPerMinute,
  by: Schema.String,
}) {}

/** Give a workspace a request limit of its own, on request. Staff only. */
export class SetRequestLimit extends Domain.Command(
  "SetRequestLimit",
  {
    middleware: [Session],
    input: { workspaceId: WorkspaceId, requestsPerMinute: RequestsPerMinute },
    events: [RequestLimitSet],
    rejects: [StaffOnly],
  },
  {
    description: `Gives a workspace a request limit of its own, 1 to ${maxRequestsPerMinute} a minute, in place of the server's. Staff only. Setting the limit it has already records nothing.`,
  },
) {}
