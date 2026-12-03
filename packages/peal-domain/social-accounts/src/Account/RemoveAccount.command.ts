import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { AccountDisconnected } from "./DisconnectAccount.command.ts";

/**
 * Take an account out of its workspace without a member: a platform asked
 * Peal to delete its user's data (`dataDeletion`), or the workspace is
 * being erased (`workspaceErased`). The server sends it, in process: for a
 * data deletion, once per account its request names, which the `Tokens`
 * store finds by the platform user the grant rests on. Never refused: an
 * account already gone records nothing.
 */
export class RemoveAccount extends Domain.Command(
  "RemoveAccount",
  {
    input: {
      accountId: SocialAccountId,
      cause: Schema.Literals(["dataDeletion", "workspaceErased"]),
    },
    events: [AccountDisconnected],
  },
  {
    description:
      "Disconnects an account without a member, for a platform's data deletion request or a workspace's erasure.",
  },
) {}
