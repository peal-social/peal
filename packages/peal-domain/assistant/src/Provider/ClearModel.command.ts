import * as Domain from "@alchemy.run/domain";
import { Audited } from "peal-domain-shared/Audit.middleware";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { Session } from "peal-domain-shared/Session.middleware";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { ImpersonationRefused } from "../ImpersonationRefused.rejection.ts";
import { Use } from "./Catalogue.ts";

/** A use has no choice of the workspace's any more: it asks the server's model, where there is one. */
export class ModelCleared extends Domain.Event("ModelCleared", { use: Use }) {}

/** Stop asking the workspace's own provider for a use. Clearing one not chosen does nothing. */
export class ClearModel extends Domain.Command(
  "ClearModel",
  {
    middleware: [Session, Audited],
    input: { workspaceId: WorkspaceId, use: Use },
    events: [ModelCleared],
    rejects: [MissingPermission, ImpersonationRefused],
  },
  {
    description:
      "Stops asking the workspace's own provider for one use. Needs assistant:configure.",
  },
) {}
