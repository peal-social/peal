import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { Login, Platform } from "../Platform.ts";
import { ClaimKey } from "./Claim.id.ts";

/**
 * The account is connected: the plan had room for it, and it takes posts,
 * articles, reads and replies from now on. Other models hear it (webhooks,
 * analytics, the inbox, billing's counts). It names no person: `claim`
 * tells the same platform account connected again later.
 */
export class AccountConnected extends Domain.Event("AccountConnected", {
  workspaceId: WorkspaceId,
  platform: Platform,
  login: Schema.NullOr(Login),
  claim: ClaimKey,
}) {}

/**
 * Let a waiting account in, once billing reserved its place. `Admission`
 * sends it. Never refused: an account no longer waiting records nothing.
 */
export class AdmitAccount extends Domain.Command(
  "AdmitAccount",
  {
    input: { accountId: SocialAccountId },
    events: [AccountConnected],
  },
  {
    description:
      "Counts a waiting account as connected once billing reserved its place in the plan.",
  },
) {}
