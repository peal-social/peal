import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { Workspace } from "./Workspace.aggregate.ts";

/** Whose customer a workspace is: the partner's home workspace it was made for, or none. */
export const Customership = Schema.Struct({ partnerId: Schema.NullOr(WorkspaceId) });
export type Customership = typeof Customership.Type;

/**
 * The partner a workspace was made for (`AddCustomer`), as the server's
 * billing reads it to bill a customer's workspace with its partner,
 * whichever counts for it first. Internal: no middleware, so only the
 * in-process InternalApi serves it.
 */
export class CustomerOf extends Domain.View(
  "CustomerOf",
  {
    from: [Workspace],
    key: Workspace,
    state: Customership,
    initial: { partnerId: null },
    evolve: {
      CustomerWorkspaceCreated: (_, e) => ({ partnerId: e.partnerId }),
    },
  },
  { description: "The partner a workspace was made for, or none." },
) {}
