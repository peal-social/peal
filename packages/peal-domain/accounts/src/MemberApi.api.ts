import * as Domain from "@alchemy.run/domain";
import { Accounts } from "./Accounts.model.ts";

/**
 * What a workspace's members reach: their accounts, read and changed, the
 * accounts a sign-in of theirs offers, and their connect links. A sign-in's start, its callback
 * and a pick go through the server, which talks to the platform and the
 * Tokens store, so connecting is not here.
 */
export class MemberApi extends Domain.Api(
  "accounts",
  {
    model: Accounts,
    commands: ["RenameAccount", "DisableAccount", "EnableAccount", "DisconnectAccount", "CreateLink", "RevokeLink"],
    views: ["Details", "Roster", "Offer", "LinkStatus"],
    streams: [],
    queries: [],
  },
  {
    description:
      "The social accounts, chats and websites a workspace connected: the list, each account's details, and naming, turning off and on, and disconnecting them; and connect links, which let someone without a Peal account connect theirs.",
  },
) {}
