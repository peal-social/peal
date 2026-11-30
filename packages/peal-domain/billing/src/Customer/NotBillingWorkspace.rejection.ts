import * as Domain from "@alchemy.run/domain";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";

/** The workspace is not the one that pays: only that one sets what its customer spends. */
export class NotBillingWorkspace extends Domain.Rejection(
  "NotBillingWorkspace",
  { customerId: WorkspaceId },
  { httpApiStatus: 409, description: "Only the workspace that pays changes its billing." },
) {}
