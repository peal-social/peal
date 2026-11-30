import * as Domain from "@alchemy.run/domain";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";

/** The customer was opened, by the workspace that pays. */
export class CustomerOpened extends Domain.Event("CustomerOpened", {}) {}

/** The customer now pays for the workspace. */
export class WorkspaceAdded extends Domain.Event("WorkspaceAdded", { workspaceId: WorkspaceId }) {}

/** The workspace is now billed to the customer. */
export class WorkspaceBilled extends Domain.Event("WorkspaceBilled", { customerId: WorkspaceId }) {}

/** Another customer pays for the workspace. */
export class BilledElsewhere extends Domain.Rejection(
  "BilledElsewhere",
  { customerId: WorkspaceId },
  { httpApiStatus: 409, description: "Another customer pays for this workspace." },
) {}

/** No customer is open under this id: a customer opens with the workspace that pays. */
export class CustomerNotFound extends Domain.Rejection(
  "CustomerNotFound",
  { customerId: WorkspaceId },
  { httpApiStatus: 404, description: "No customer is open under this id." },
) {}

/**
 * Bill a workspace to a customer. A customer's id is its paying
 * workspace's: adding a workspace to itself opens the customer, which the
 * workspaces model does when a person creates their first workspace, and
 * that person's later workspaces join it. Sent again, it records nothing.
 */
export class AddWorkspace extends Domain.Command(
  "AddWorkspace",
  {
    input: { workspaceId: WorkspaceId, customerId: WorkspaceId },
    events: [CustomerOpened, WorkspaceAdded, WorkspaceBilled],
    rejects: [BilledElsewhere, CustomerNotFound],
  },
  {
    description:
      "Bills a workspace to a customer; a workspace added to itself opens the customer it pays as. Refused when another customer pays for it.",
  },
) {}
