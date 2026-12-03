import * as Domain from "@alchemy.run/domain";
import { firstSocialAccountRefresh } from "../Schedule.ts";
import { Workspace } from "../Workspace/Workspace.aggregate.ts";
import { Claim, returningFrom } from "./Claim.aggregate.ts";
import { SocialAccount } from "./SocialAccount.aggregate.ts";
import {
  SocialAccountTracked,
  ClaimTaken,
  TrackSocialAccount,
} from "./TrackSocialAccount.command.ts";

/**
 * Track a social account with its claim and its workspace: nothing of an erased
 * workspace is tracked, a social account tracked already records nothing, and
 * one whose platform social account left the workspace less than a week ago
 * comes back as that one (`from`), whose metrics and posts it takes.
 */
export class SocialAccountTracking extends Domain.Decision(TrackSocialAccount, {
  reads: { socialAccount: SocialAccount, claim: Claim, workspace: Workspace },
  keyOf: (cmd) => ({
    socialAccount: cmd.socialAccountId,
    claim: cmd.claim,
    workspace: cmd.workspaceId,
  }),
  decide: ({ socialAccount, claim, workspace }, cmd, { now }) =>
    socialAccount.state._tag !== "Absent" || workspace.state._tag === "Erased"
      ? []
      : [
          socialAccount.record(
            SocialAccountTracked.make({
              workspaceId: cmd.workspaceId,
              platform: cmd.platform,
              claim: cmd.claim,
              next: firstSocialAccountRefresh(now, cmd.socialAccountId),
              from: returningFrom(claim.state, now),
            }),
          ),
          claim.record(ClaimTaken.make({ socialAccountId: socialAccount.id })),
        ],
  transitions: {
    /** Nothing of an erased workspace is tracked. */
    NothingTrackedAfterErasure: ({ before, after }) =>
      before.workspace._tag !== "Erased" || after.socialAccount._tag === before.socialAccount._tag,
  },
}) {}
