import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import { memberActing } from "../Acting.ts";
import { SocialAccount } from "../SocialAccount/SocialAccount.aggregate.ts";
import { AutomationAttached } from "../SocialAccount/AutomationAttached.event.ts";
import { checkText } from "../Comment/Comment.aggregate.ts";
import { replyInInbox } from "../Permissions.ts";
import { automationAllowed } from "../Platform.ts";
import { AutomationListed } from "../Workspace/AutomationListed.event.ts";
import { maxAutomations, Workspace } from "../Workspace/Workspace.aggregate.ts";
import { Automation } from "./Automation.aggregate.ts";
import { keywordProblemOf, keywordsOf } from "./Keywords.ts";
import {
  AutomationExists,
  AutomationNotPossible,
  AutomationStarted,
  InvalidKeywords,
  StartAutomation,
  TooManyAutomations,
} from "./StartAutomation.command.ts";

/**
 * Start an automation, as one decision across it, its workspace (which
 * counts its automations: at most 100 running or paused) and, for one that
 * answers every post of a social account, that social account (whose departure ends it,
 * and whose platform must let an app answer by itself). Every instance
 * commits, or none: two automations started at once never pass the limit.
 * An automation that covers one post learns its platforms only as it
 * answers, and skips those that forbid it.
 */
export class Starting extends Domain.Decision(StartAutomation, {
  reads: { automation: Automation, workspace: Workspace, socialAccount: SocialAccount },
  keyOf: (cmd) => ({
    automation: cmd.automationId,
    workspace: cmd.workspaceId,
    socialAccount: cmd.scope._tag === "SocialAccount" ? [cmd.scope.socialAccountId] : [],
  }),
  decide: Effect.fn(function* ({ automation, workspace, socialAccount }, cmd) {
    const actor = yield* memberActing(replyInInbox, cmd.workspaceId);
    const keywords = keywordsOf(cmd.keywords);
    const started = new AutomationStarted({
      workspaceId: cmd.workspaceId,
      scope: cmd.scope,
      keywords,
      reply: cmd.reply,
      startedBy: actor._tag === "Member" && actor.via?._tag !== "ApiKey" ? actor.userId : null,
    });
    if (automation.state._tag !== "Absent") {
      // Sent again with the same settings, it is the same automation: nothing to do.
      const same =
        automation.state._tag === "Live" &&
        automation.state.workspaceId === cmd.workspaceId &&
        automation.state.reply === cmd.reply &&
        automation.state.keywords.join("\n") === keywords.join("\n");
      if (same) return [];
      return yield* new AutomationExists({ automationId: cmd.automationId });
    }
    const problem = keywordProblemOf(keywords);
    if (problem !== undefined) return yield* new InvalidKeywords({ problem });
    const refused = checkText(cmd.reply, null);
    if (refused !== undefined) return yield* refused;
    if (workspace.state.automations.length >= maxAutomations) {
      return yield* new TooManyAutomations({ maximum: maxAutomations });
    }
    const known = socialAccount[0];
    if (known !== undefined && known.state.platform !== null && !automationAllowed(known.state.platform)) {
      return yield* new AutomationNotPossible({ platform: known.state.platform });
    }
    return [
      automation.record(started),
      workspace.record(new AutomationListed({ automationId: cmd.automationId })),
      ...(known === undefined ? [] : [known.record(new AutomationAttached({ automationId: cmd.automationId }))]),
    ];
  }),
}) {}
