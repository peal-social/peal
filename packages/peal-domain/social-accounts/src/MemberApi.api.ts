import * as Domain from "@alchemy.run/domain";
import { SocialAccounts } from "./SocialAccounts.model.ts";

/**
 * What a workspace's members reach: their accounts, read and changed, the
 * accounts a sign-in of theirs offers, and their connect links. A sign-in's start, its callback
 * and a pick go through the server, which talks to the platform and the
 * Tokens store, so connecting is not here.
 */
export class MemberApi extends Domain.Api(
  "social-accounts",
  {
    model: SocialAccounts,
    commands: [
      "RenameAccount",
      "DisableAccount",
      "EnableAccount",
      "DisconnectAccount",
      "CreateLink",
      "RevokeLink",
    ],
    views: ["Details", "Roster", "Offer", "LinkStatus", "PendingLinks"],
    streams: [],
    queries: [],
  },
  {
    description:
      "The social accounts a workspace connected (on social networks, chats and websites): the list, each one's details, and naming, turning off and on, and disconnecting them; and connect links, which let someone without a Peal account connect theirs.",
  },
) {}
