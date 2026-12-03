import * as Domain from "@alchemy.run/domain";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { PartnerNotFound } from "./PartnerNotFound.rejection.ts";

/** The partner owns no workspace of this id. */
export class CustomerNotFound extends Domain.Rejection(
  "CustomerNotFound",
  { workspaceId: WorkspaceId },
  { httpApiStatus: 404, description: "The partner owns no workspace of this id." },
) {}

/** The partner let one of its customers' workspaces go: it is deleted, with everything it holds. */
export class CustomerOffboarded extends Domain.Event("CustomerOffboarded", {
  workspaceId: WorkspaceId,
}) {}

/**
 * Offboard one of a partner's customers: the partner no longer owns the
 * workspace, and `Offboarding` deletes it, through the same erasure as any
 * deleted workspace. The server sends it once a partner key with
 * `workspaces:delete` asked: internal.
 */
export class OffboardCustomer extends Domain.Command(
  "OffboardCustomer",
  {
    input: { partnerId: WorkspaceId, workspaceId: WorkspaceId },
    events: [CustomerOffboarded],
    rejects: [PartnerNotFound, CustomerNotFound],
  },
  {
    description:
      "Lets go of one of the partner's customers' workspaces, which is then deleted with everything it holds.",
  },
) {}
