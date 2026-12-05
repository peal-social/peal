import * as Schema from "effect/Schema";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { Network, NetworkAccountId } from "../Network.ts";

/**
 * An ad account connected to one workspace: `<network account>@<workspace>`
 * (`meta:1234567890@ws-1`). The id is made of what it is, so a workspace
 * connects a network's account once, and connecting it again after a
 * disconnection continues the same history.
 */
export const AdAccountId = Schema.String.check(
  Schema.isPattern(new RegExp(`^(${Network.literals.join("|")}):[A-Za-z0-9_-]+@.+$`, "u")),
).pipe(Schema.brand("AdAccountId"));
export type AdAccountId = typeof AdAccountId.Type;

/** The id of a network's account as one workspace connects it. */
export const adAccountIdOf = (workspaceId: WorkspaceId, account: NetworkAccountId): AdAccountId =>
  AdAccountId.make(`${account}@${workspaceId}`);

/** The network's account an ad account is. */
export const networkAccountOf = (adAccountId: AdAccountId): NetworkAccountId =>
  NetworkAccountId.make(adAccountId.slice(0, adAccountId.indexOf("@")));

/** The workspace that connected an ad account. */
export const workspaceOf = (adAccountId: AdAccountId): WorkspaceId =>
  WorkspaceId.make(adAccountId.slice(adAccountId.indexOf("@") + 1));
