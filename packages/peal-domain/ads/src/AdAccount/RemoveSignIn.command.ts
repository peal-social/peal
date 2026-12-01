import * as Domain from "@alchemy.run/domain";
import { Audited } from "peal-domain-shared/Audit.middleware";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { Session } from "peal-domain-shared/Session.middleware";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { ConnectionId } from "./Connection.id.ts";
import { SignInNotFound } from "./SignInNotFound.rejection.ts";

/**
 * The workspace no longer has the sign-in: the server discards its token,
 * once each ad account it connected was disconnected. It names the
 * workspace, so the workspace's list of sign-ins (`SignIns`) drops it.
 */
export class SignInRemoved extends Domain.Event("SignInRemoved", { workspaceId: WorkspaceId }) {}

/**
 * Remove a sign-in to an ad network from its workspace, working or waiting
 * for its person. The server disconnects each ad account it connected
 * first (`DisconnectAdAccount`, refused while a boost runs or may run),
 * then sends this, then discards the token.
 */
export class RemoveSignIn extends Domain.Command(
  "RemoveSignIn",
  {
    middleware: [Session, Audited],
    input: { connectionId: ConnectionId },
    events: [SignInRemoved],
    rejects: [MissingPermission, SignInNotFound],
  },
  {
    description:
      "Removes a sign-in to an ad network from the workspace, after each ad account it connected was disconnected; its token is discarded. Needs ads:manage.",
  },
) {}
