import * as Domain from "@alchemy.run/domain";
import { Workspace } from "./Workspace.aggregate.ts";

/** Removes a deleted workspace: every event, with its name, its members and the addresses invited. */
export class DropWorkspace extends Domain.Rewrite("DropWorkspace", {
  of: Workspace,
  delete: true,
}) {}
