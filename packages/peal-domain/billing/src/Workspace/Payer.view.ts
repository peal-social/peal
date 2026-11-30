import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { Workspace } from "./Workspace.aggregate.ts";

/**
 * Which customer pays for a workspace: what another model's port reads
 * before it claims usage for the workspace. Internal: no middleware, so
 * only the in-process InternalApi serves it.
 */
export class Payer extends Domain.View(
  "Payer",
  {
    from: [Workspace],
    key: Workspace,
    state: Schema.Struct({ customerId: Schema.NullOr(WorkspaceId) }),
    initial: { customerId: null },
    evolve: {
      WorkspaceBilled: (_, e) => ({ customerId: e.customerId }),
    },
  },
  { description: "The customer that pays for a workspace; null for one billed to none yet." },
) {}
