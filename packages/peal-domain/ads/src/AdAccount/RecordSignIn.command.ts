import * as Domain from "@alchemy.run/domain";
import { UserId } from "peal-domain-shared/User.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { Network } from "../Network.ts";
import { Operator } from "../Operator.middleware.ts";
import { AdsUnavailable } from "./ConnectAdAccount.command.ts";
import { ConnectionId } from "./Connection.id.ts";

/**
 * A person signed in to the network for the workspace, or signed in again:
 * the connection works, with a token the server's store keeps sealed.
 */
export class SignedIn extends Domain.Event("SignedIn", {
  workspaceId: WorkspaceId,
  network: Network,
  userId: UserId,
}) {}

/**
 * Record a sign-in to an ad network, once the server traded the network's
 * code for a token and sealed it in its store. Only a person with
 * `ads:manage`, in their own session, signs in: the server checks that
 * before the sign-in starts, so this is on the internal Api only. Signing
 * in again renews the same connection.
 */
export class RecordSignIn extends Domain.Command(
  "RecordSignIn",
  {
    middleware: [Operator],
    input: {
      connectionId: ConnectionId,
      workspaceId: WorkspaceId,
      network: Network,
      userId: UserId,
    },
    events: [SignedIn],
    rejects: [AdsUnavailable],
  },
  { description: "Records a person's sign-in to an ad network for a workspace." },
) {}
