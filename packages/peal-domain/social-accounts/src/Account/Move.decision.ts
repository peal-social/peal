import * as Domain from "@alchemy.run/domain";
import { Account } from "./Account.aggregate.ts";
import { AccountNotFound } from "./AccountNotFound.rejection.ts";
import { AccountConnected } from "./AdmitAccount.command.ts";
import { Claim, holderOf } from "./Claim.aggregate.ts";
import { AccountIdTaken, AlreadyConnected, ClaimTaken } from "./ConnectAccount.command.ts";
import { AccountDisconnected } from "./DisconnectAccount.command.ts";
import { AccountMovedIn, AlreadyThere, MoveAccount } from "./MoveAccount.command.ts";

/**
 * Move an account: it leaves its workspace, a new account with its token
 * set and standing arrives in the other, which claims the platform account
 * there. All three commit, or none: an account the other workspace has is
 * refused with its id. Its old claim, token set and place in the plan
 * follow it (`Departure`).
 */
export class Move extends Domain.Decision(MoveAccount, {
  reads: { from: Account, to: Account, claim: Claim },
  keyOf: (cmd) => ({ from: cmd.accountId, to: cmd.newAccountId, claim: cmd.newClaim }),
  decide: ({ from, to, claim }, cmd) => {
    const account = from.state;
    // Sent again after it committed: the claim there is the new account's.
    if (
      claim.state._tag === "Held" &&
      claim.state.accountId === cmd.newAccountId &&
      to.state._tag === "Connected"
    ) {
      return [];
    }
    if (account._tag !== "Connected") return AccountNotFound.make({ accountId: cmd.accountId });
    if (cmd.newAccountId === cmd.accountId)
      return AccountIdTaken.make({ accountId: cmd.newAccountId });
    if (account.workspaceId === cmd.to) return AlreadyThere.make({ accountId: cmd.accountId });
    if (claim.state._tag === "Held")
      return AlreadyConnected.make({ accountId: claim.state.accountId });
    if (to.state._tag !== "Absent") return AccountIdTaken.make({ accountId: cmd.newAccountId });
    return [
      from.record(
        AccountDisconnected.make({
          workspaceId: account.workspaceId,
          platform: account.platform,
          claim: account.claim,
          cause: "moved",
          movedTo: { accountId: cmd.newAccountId, workspaceId: cmd.to },
        }),
      ),
      to.record(
        AccountMovedIn.make({
          from: from.id,
          workspaceId: cmd.to,
          platform: account.platform,
          login: account.login,
          claim: cmd.newClaim,
          platformAccountId: account.platformAccountId,
          handle: account.handle,
          displayName: account.displayName,
          avatarUrl: account.avatarUrl,
          label: null,
          generation: account.generation,
          lifetime: account.lifetime,
          scopes: account.scopes,
          signedInAt: account.signedInAt,
          disabled: account.disabled,
          reconnectNeeded: account.reconnectNeeded,
        }),
      ),
      to.record(
        AccountConnected.make({
          workspaceId: cmd.to,
          platform: account.platform,
          login: account.login,
          claim: cmd.newClaim,
        }),
      ),
      claim.record(ClaimTaken.make({ accountId: cmd.newAccountId })),
    ];
  },
  reply: ({ claim }) => ({ accountId: holderOf(claim) }),
}) {}
