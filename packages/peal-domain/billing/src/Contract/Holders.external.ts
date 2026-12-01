import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { RequestEmail } from "./Sender.ts";

/**
 * Who holds a contract, as sign-in and the workspaces know it: the
 * workspaces whose billing the account an address signs in to manages
 * (its role there holds billing:manage). None for an address no account
 * signs in to. Billing then reads which of them pay for a subscription.
 */
export class Holders extends Domain.ExternalSystem(
  "Holders",
  {
    managedBy: {
      args: { email: RequestEmail },
      success: Schema.Struct({ workspaceIds: Schema.Array(WorkspaceId) }),
    },
  },
  { description: "The workspaces whose billing the account an email address signs in to manages." },
) {}
