import * as Domain from "@alchemy.run/domain";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { ConnectionId } from "./Connection.id.ts";

/**
 * The network refused the connection's token, or the server's keyring no
 * longer opens it: its accounts are not read, and their boosts not placed,
 * until the person signs in again. Recorded once, so the person is told
 * once. It names the connection's workspace, so the workspace's list of
 * sign-ins (`SignIns`) follows it.
 */
export class ReconnectNeeded extends Domain.Event("ReconnectNeeded", {
  workspaceId: WorkspaceId,
}) {}

/**
 * The connection's token was refused, from a read, a placement or a
 * network's deauthorization. It reports a fact, so it never rejects, and
 * records nothing for a connection already waiting for its person.
 */
export class RejectToken extends Domain.Command(
  "RejectToken",
  { input: { connectionId: ConnectionId }, events: [ReconnectNeeded] },
  { description: "Records that an ad network refused a connection's token." },
) {}
