import * as Domain from "@alchemy.run/domain";
import { ConnectionId } from "./Connection.id.ts";

/** The workspace has no such sign-in to an ad network. */
export class SignInNotFound extends Domain.Rejection(
  "SignInNotFound",
  { connectionId: ConnectionId },
  { httpApiStatus: 404, description: "The workspace has no such sign-in to an ad network." },
) {}
