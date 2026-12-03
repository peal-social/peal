import * as Domain from "@alchemy.run/domain";
import { Customer } from "../Customer/Customer.aggregate.ts";
import {
  AddWorkspace,
  BilledElsewhere,
  CustomerNotFound,
  CustomerOpened,
  WorkspaceAdded,
  WorkspaceBilled,
} from "./AddWorkspace.command.ts";
import { Workspace } from "./Workspace.aggregate.ts";

/**
 * Bill a workspace to a customer, on both or neither: the workspace, which
 * keeps one customer, and the customer, which counts its workspaces. The
 * workspace that pays opens its own customer.
 */
export class Enrolment extends Domain.Decision(AddWorkspace, {
  reads: { workspace: Workspace, customer: Customer },
  keyOf: (cmd) => ({ workspace: cmd.workspaceId, customer: cmd.customerId }),
  decide: ({ workspace, customer }, cmd) => {
    const billedTo = workspace.state.customerId;
    if (billedTo === cmd.customerId) return [];
    if (billedTo !== null) return BilledElsewhere.make({ customerId: billedTo });
    const opens = cmd.workspaceId === cmd.customerId && !customer.state.opened;
    if (!opens && !customer.state.opened)
      return CustomerNotFound.make({ customerId: cmd.customerId });
    return [
      ...(opens ? [customer.record(CustomerOpened.make())] : []),
      customer.record(WorkspaceAdded.make({ workspaceId: cmd.workspaceId })),
      workspace.record(WorkspaceBilled.make({ customerId: cmd.customerId })),
    ];
  },
  transitions: {
    /** A workspace billed to a customer stays with it. */
    StaysBilled: ({ before, after }) =>
      before.workspace.customerId === null ||
      before.workspace.customerId === after.workspace.customerId,
  },
}) {}
