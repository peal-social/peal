import * as Alchemy from "alchemy";

/** What the Workspace stack outputs. */
export interface WorkspaceOutputs {
  readonly primaryEmail: string;
  readonly forwardingStatus: string;
  readonly forwardingEnabled: boolean;
}

/** The one stage the Workspace stack has. */
export const workspaceStage = "peal";

/** The typed handle of the Workspace stack. */
export class WorkspaceStack extends Alchemy.Stack<
  WorkspaceStack,
  WorkspaceOutputs,
  typeof workspaceStage
>()("Workspace") {}
