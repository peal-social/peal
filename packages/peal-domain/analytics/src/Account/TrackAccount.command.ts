import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { ChannelId } from "peal-domain-shared/Channel.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { Platform } from "../Platform.ts";
import { ClaimKey } from "./Claim.id.ts";

/**
 * Peal tracks a connected account: refreshed first at `next`, its first
 * slot. `from` names the account it came back as, when the same platform
 * account left the workspace less than a week ago: its metrics and posts
 * become this one's (`Return`).
 */
export class AccountTracked extends Domain.Event("AccountTracked", {
  workspaceId: WorkspaceId,
  platform: Platform,
  claim: ClaimKey,
  next: Schema.DateTimeUtc,
  from: Schema.NullOr(ChannelId),
}) {}

/** The platform account is this account's in analytics now. */
export class ClaimTaken extends Domain.Event("ClaimTaken", { accountId: ChannelId }) {}

/**
 * Track an account the accounts model connected. The server sends it on
 * that model's `AccountConnected` for a social account (never a website),
 * with the command id `track:<accountId>`. `AccountTracking` decides it
 * with the claim and the workspace.
 */
export class TrackAccount extends Domain.Command(
  "TrackAccount",
  {
    input: { accountId: ChannelId, workspaceId: WorkspaceId, platform: Platform, claim: ClaimKey },
    events: [AccountTracked, ClaimTaken],
  },
  { description: "Starts tracking an account connected to a workspace." },
) {}
