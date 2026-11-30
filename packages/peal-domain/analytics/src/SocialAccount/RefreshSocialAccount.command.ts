import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { Platform } from "../Platform.ts";

/** A social account's refresh is due: `SocialAccountRefresh` reads it through its gate. */
export class SocialAccountRefreshDue extends Domain.Event("SocialAccountRefreshDue", {
  workspaceId: WorkspaceId,
  platform: Platform,
  due: Schema.DateTimeUtc,
}) {}

/**
 * The deadline of a social account's next refresh, scheduled by
 * `SocialAccountDeadlines` under `refresh:<socialAccountId>`. Records nothing unless
 * the social account is still tracked and this is its refresh due now.
 */
export class RefreshSocialAccount extends Domain.Command(
  "RefreshSocialAccount",
  {
    input: { socialAccountId: SocialAccountId, due: Schema.DateTimeUtc },
    events: [SocialAccountRefreshDue],
  },
  { description: "A social account's refresh is due." },
) {}
