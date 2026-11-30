import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { WorkspaceBilled } from "./AddWorkspace.command.ts";

/**
 * A workspace as billing sees it: the customer that pays for it. Keyed by
 * the workspace, so one workspace is billed to one customer: every
 * `AddWorkspace` reads it. Only decisions record on it.
 */
export class Workspace extends Domain.Aggregate(
  "Workspace",
  {
    id: WorkspaceId,
    state: Schema.Struct({ customerId: Schema.NullOr(WorkspaceId) }),
    initial: { customerId: null },
    events: [WorkspaceBilled],
    evolve: {
      WorkspaceBilled: (_, e) => ({ customerId: e.customerId }),
    },
  },
  { description: "A workspace as billing sees it: the customer that pays for it." },
) {}
