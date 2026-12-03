import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { AutomationId } from "../Automation/Automation.id.ts";

/**
 * The workspace is erased: everything the inbox kept of it goes (the
 * `Erasure` saga), and no thread of it is followed again. Lists where to
 * look, ids only.
 */
export class WorkspaceErased extends Domain.Event("WorkspaceErased", {
  socialAccounts: Schema.Array(SocialAccountId),
  automations: Schema.Array(AutomationId),
}) {}

/**
 * Erase what the inbox holds of a workspace. Sent by the server when the
 * access model erases the workspace, with the command id
 * `erase:<workspaceId>`. Never refused; a workspace already erased records
 * nothing.
 */
export class EraseWorkspace extends Domain.Command(
  "EraseWorkspace",
  { input: { workspaceId: WorkspaceId }, events: [WorkspaceErased] },
  {
    description:
      "Erases a workspace's threads, comments, replies and automations, and follows none of it again.",
  },
) {}
