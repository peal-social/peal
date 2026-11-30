import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { ChannelId } from "peal-domain-shared/Channel.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { Platform } from "../Platform.ts";

/** An account's refresh is due: `AccountRefresh` reads it through its gate. */
export class AccountRefreshDue extends Domain.Event("AccountRefreshDue", {
  workspaceId: WorkspaceId,
  platform: Platform,
  due: Schema.DateTimeUtc,
}) {}

/**
 * The deadline of an account's next refresh, scheduled by
 * `AccountDeadlines` under `refresh:<accountId>`. Records nothing unless
 * the account is still tracked and this is its refresh due now.
 */
export class RefreshAccount extends Domain.Command(
  "RefreshAccount",
  {
    input: { accountId: ChannelId, due: Schema.DateTimeUtc },
    events: [AccountRefreshDue],
  },
  { description: "An account's refresh is due." },
) {}
