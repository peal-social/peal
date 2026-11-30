import * as Domain from "@alchemy.run/domain";
import { firstAccountRefresh } from "../Schedule.ts";
import { Workspace } from "../Workspace/Workspace.aggregate.ts";
import { Account } from "./Account.aggregate.ts";
import { Claim, returningFrom } from "./Claim.aggregate.ts";
import { AccountTracked, ClaimTaken, TrackAccount } from "./TrackAccount.command.ts";

/**
 * Track an account with its claim and its workspace: nothing of an erased
 * workspace is tracked, an account tracked already records nothing, and
 * one whose platform account left the workspace less than a week ago
 * comes back as that one (`from`), whose metrics and posts it takes.
 */
export class AccountTracking extends Domain.Decision(TrackAccount, {
  reads: { account: Account, claim: Claim, workspace: Workspace },
  keyOf: (cmd) => ({ account: cmd.accountId, claim: cmd.claim, workspace: cmd.workspaceId }),
  decide: ({ account, claim, workspace }, cmd, { now }) =>
    account.state._tag !== "Absent" || workspace.state._tag === "Erased"
      ? []
      : [
          account.record(
            new AccountTracked({
              workspaceId: cmd.workspaceId,
              platform: cmd.platform,
              claim: cmd.claim,
              next: firstAccountRefresh(now, cmd.accountId),
              from: returningFrom(claim.state, now),
            }),
          ),
          claim.record(new ClaimTaken({ accountId: account.id })),
        ],
  transitions: {
    /** Nothing of an erased workspace is tracked. */
    NothingTrackedAfterErasure: ({ before, after }) =>
      before.workspace._tag !== "Erased" || after.account._tag === before.account._tag,
  },
}) {}
