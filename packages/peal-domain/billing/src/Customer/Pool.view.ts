import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { Customer } from "./Customer.aggregate.ts";

/**
 * The workspaces a customer pays for, whose limits it pools: what another
 * model's port reads to count what the pool holds (its social accounts, its
 * stored bytes) before it asks for room. Internal: no middleware, so only
 * the in-process InternalApi serves it.
 */
export class Pool extends Domain.View(
  "Pool",
  {
    from: [Customer],
    key: Customer,
    state: Schema.Struct({ workspaces: Schema.Array(WorkspaceId) }),
    initial: { workspaces: [] },
    evolve: {
      WorkspaceAdded: (v, e) =>
        v.workspaces.includes(e.workspaceId) ? v : { workspaces: [...v.workspaces, e.workspaceId] },
    },
  },
  { description: "The workspaces a customer pays for, whose limits it pools." },
) {}
