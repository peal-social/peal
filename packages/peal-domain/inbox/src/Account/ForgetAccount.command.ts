import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { ChannelId } from "peal-domain-shared/Channel.id";
import { AutomationId } from "../Automation/Automation.id.ts";
import { Platform } from "../Platform.ts";
import { ThreadId } from "../Thread/Thread.id.ts";

/**
 * The account left its workspace (disconnected, its data deleted at the
 * platform's request, moved to another workspace, or its workspace erased).
 * Lists what it reached, ids only: `Departure` ends each thread and each
 * automation that answers on it, and has the comments' store forget at
 * once what a platform bounds the keeping of.
 */
export class AccountGone extends Domain.Event("AccountGone", {
  platform: Schema.NullOr(Platform),
  threads: Schema.Array(ThreadId),
  automations: Schema.Array(AutomationId),
}) {}

/**
 * Forget an account that left: sent by the server's policy over the
 * accounts model's `AccountDisconnected`, with the command id
 * `gone:<accountId>`. Never refused. An account the inbox never followed is
 * remembered as gone too, so no later thread follows it; one already gone
 * records nothing.
 */
export class ForgetAccount extends Domain.Command(
  "ForgetAccount",
  { input: { accountId: ChannelId }, events: [AccountGone] },
  { description: "Ends what the inbox follows on an account that left its workspace." },
) {}
