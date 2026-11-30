import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { AutomationId } from "../Automation/Automation.id.ts";
import { Platform } from "../Platform.ts";
import { ThreadId } from "../Thread/Thread.id.ts";

/**
 * The social account left its workspace (disconnected, its data deleted at the
 * platform's request, moved to another workspace, or its workspace erased).
 * Lists what it reached, ids only: `Departure` ends each thread and each
 * automation that answers on it, and has the comments' store forget at
 * once what a platform bounds the keeping of.
 */
export class SocialAccountGone extends Domain.Event("SocialAccountGone", {
  platform: Schema.NullOr(Platform),
  threads: Schema.Array(ThreadId),
  automations: Schema.Array(AutomationId),
}) {}

/**
 * Forget a social account that left: sent by the server's policy over the
 * social accounts model's `AccountDisconnected`, with the command id
 * `gone:<socialAccountId>`. Never refused. A social account the inbox never followed is
 * remembered as gone too, so no later thread follows it; one already gone
 * records nothing.
 */
export class ForgetSocialAccount extends Domain.Command(
  "ForgetSocialAccount",
  { input: { socialAccountId: SocialAccountId }, events: [SocialAccountGone] },
  { description: "Ends what the inbox follows on a social account that left its workspace." },
) {}
