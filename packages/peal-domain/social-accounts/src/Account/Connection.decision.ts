import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import { memberWith } from "peal-domain-shared/Permission";
import { connectSocialAccounts } from "../Permissions.ts";
import { TokenIssued } from "../Token/TokenIssued.event.ts";
import { Account } from "./Account.aggregate.ts";
import { Claim, holderOf } from "./Claim.aggregate.ts";
import {
  AccountIdTaken,
  AccountRequested,
  AlreadyConnected,
  ClaimTaken,
  ConnectAccount,
} from "./ConnectAccount.command.ts";
import { ProfileReceived } from "./ProfileReceived.event.ts";

/**
 * Add an account and claim its platform account in the workspace together:
 * both are recorded, or neither. A platform account the workspace holds
 * under another id is refused with that id, so two tabs that sign in to
 * one account at once make one account. The same command again (its claim
 * held by its own account) records nothing.
 */
export class Connection extends Domain.Decision(ConnectAccount, {
  reads: { account: Account, claim: Claim },
  keyOf: (cmd) => ({ account: cmd.accountId, claim: cmd.claim }),
  decide: Effect.fn(function* ({ account, claim }, cmd) {
    yield* memberWith(connectSocialAccounts, cmd.workspaceId);
    if (claim.state._tag === "Held") {
      return claim.state.accountId === cmd.accountId
        ? []
        : yield* AlreadyConnected.make({ accountId: claim.state.accountId });
    }
    if (account.state._tag !== "Absent")
      return yield* AccountIdTaken.make({ accountId: cmd.accountId });

    return [
      account.record(
        AccountRequested.make({
          workspaceId: cmd.workspaceId,
          platform: cmd.platform,
          login: cmd.login,
          claim: cmd.claim,
          platformAccountId: cmd.platformAccountId,
        }),
      ),
      account.record(
        ProfileReceived.make({
          handle: cmd.handle,
          displayName: cmd.displayName,
          avatarUrl: cmd.avatarUrl,
        }),
      ),
      account.record(
        TokenIssued.make({
          generation: cmd.generation,
          lifetime: cmd.lifetime,
          scopes: cmd.scopes,
        }),
      ),
      claim.record(ClaimTaken.make({ accountId: account.id })),
    ];
  }),
  // A connection that commits leaves the claim held; free is never answered.
  reply: ({ claim }) => ({ accountId: holderOf(claim) }),
  transitions: {
    /** A claim held by one account is never handed to another by a connection. */
    AClaimStaysWithItsAccount: ({ before, after }) =>
      before.claim._tag !== "Held" ||
      (after.claim._tag === "Held" && after.claim.accountId === before.claim.accountId),
  },
}) {}
