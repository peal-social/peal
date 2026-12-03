import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { Platform } from "../Platform.ts";
import { ClaimKey } from "./Claim.id.ts";

/**
 * Peal tracks a connected account: refreshed first at `next`, its first
 * slot. `from` names the social account it came back as, when the same platform
 * social account left the workspace less than a week ago: its metrics and posts
 * become this one's (`Return`).
 */
export class SocialAccountTracked extends Domain.Event("SocialAccountTracked", {
  workspaceId: WorkspaceId,
  platform: Platform,
  claim: ClaimKey,
  next: Schema.DateTimeUtc,
  from: Schema.NullOr(SocialAccountId),
}) {}

/** The platform social account is this social account's in analytics now. */
export class ClaimTaken extends Domain.Event("ClaimTaken", { socialAccountId: SocialAccountId }) {}

/**
 * Track a social account the social accounts model connected. The server sends it on
 * that model's `AccountConnected` for a social account (never a website),
 * with the command id `track:<socialAccountId>`. `SocialAccountTracking` decides it
 * with the claim and the workspace.
 */
export class TrackSocialAccount extends Domain.Command(
  "TrackSocialAccount",
  {
    input: {
      socialAccountId: SocialAccountId,
      workspaceId: WorkspaceId,
      platform: Platform,
      claim: ClaimKey,
    },
    events: [SocialAccountTracked, ClaimTaken],
  },
  { description: "Starts tracking a social account connected to a workspace." },
) {}
