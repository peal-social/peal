import * as Domain from "@alchemy.run/domain";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";

/** The workspace's skills are erased with it: the catalogue is removed next. */
export class CatalogueErased extends Domain.Event("CatalogueErased", {}) {}

/** Erase the workspace's skills, for its erasure. Internal: the server sends it, named after the workspace. Never refused. */
export class EraseCatalogue extends Domain.Command(
  "EraseCatalogue",
  {
    input: { workspaceId: WorkspaceId },
    events: [CatalogueErased],
  },
  { description: "Erases the workspace's skills, for the workspace's erasure." },
) {}
