import * as Domain from "@alchemy.run/domain";
import { Session } from "peal-kernel/Session.middleware";
import { StaffOnly } from "peal-kernel/StaffOnly.rejection";
import { WorkspaceId } from "peal-kernel/Workspace.id";
import * as Schema from "effect/Schema";

/** Staff took the workspace's own limit away: the server's applies again. */
export class RequestLimitCleared extends Domain.Event("RequestLimitCleared", { by: Schema.String }) {}

/** Take a workspace's own request limit away. Staff only. */
export class ClearRequestLimit extends Domain.Command(
  "ClearRequestLimit",
  {
    middleware: [Session],
    input: { workspaceId: WorkspaceId },
    events: [RequestLimitCleared],
    rejects: [StaffOnly],
  },
  {
    description:
      "Takes a workspace's own request limit away, so the server's applies again. Staff only. A workspace without one records nothing.",
  },
) {}
