import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import { memberActing } from "../Acting.ts";
import { replyInInbox } from "../Permissions.ts";
import { automationAllowed } from "../Platform.ts";
import { AutomationAttached } from "../SocialAccount/AutomationAttached.event.ts";
import { SocialAccount } from "../SocialAccount/SocialAccount.aggregate.ts";
import { AutomationListed } from "../Workspace/AutomationListed.event.ts";
import { maxAutomations, Workspace } from "../Workspace/Workspace.aggregate.ts";
import { resolveAndValidateActions } from "./Actions.ts";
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
    const known = socialAccount[0];
    const platform = known?.state.platform ?? null;

    if (platform !== null && !automationAllowed(platform)) {
      return yield* AutomationNotPossible.make({ platform });
    }

    const problem = keywordProblemOf(keywords, {
      allowEmpty: true,
      rawCount: cmd.keywords.length,
    });
    if (problem !== undefined) return yield* InvalidKeywords.make({ problem });

    const validated = resolveAndValidateActions({
      reply: cmd.reply,
      dm: cmd.dm,
      commentReply: cmd.commentReply,
      publicReplyPolicy: cmd.publicReplyPolicy,
      platform,
    });
    if (!validated.ok) return yield* validated.error;

    const actions = validated.value;
    const hasExtendedConfig =
      cmd.dm !== undefined ||
      cmd.commentReply !== undefined ||
      cmd.publicReplyPolicy !== undefined ||
      cmd.matchMode !== undefined ||
      cmd.repeatPolicy !== undefined;

    const started = AutomationStarted.make({
      workspaceId: cmd.workspaceId,
      scope: cmd.scope,
      keywords,
      reply: actions.reply,
      startedBy: actor._tag === "Member" && actor.via?._tag !== "ApiKey" ? actor.userId : null,
      ...(hasExtendedConfig
        ? {
            dm: actions.dm,
            commentReply: actions.commentReply,
            publicReplyPolicy: actions.publicReplyPolicy,
            matchMode: cmd.matchMode ?? "word",
            repeatPolicy: cmd.repeatPolicy ?? { _tag: "Once" as const },
            ...(platform === null ? {} : { platform }),
          }
        : {}),
    });

    if (automation.state._tag !== "Absent") {
      // Sent again with the same settings, it is the same automation: nothing to do.
      const existingDm = automation.state._tag === "Live" ? (automation.state.dm ?? null) : null;
      const existingCommentReply =
        automation.state._tag === "Live"
          ? (automation.state.commentReply ??
            (automation.state.reply !== "" ? { variations: [automation.state.reply] } : null))
          : null;
      const existingPolicy =
        automation.state._tag === "Live"
          ? (automation.state.publicReplyPolicy ??
            (existingDm !== null
              ? existingCommentReply !== null
                ? "after_dm"
                : "never"
              : "always"))
          : null;
      const existingMatchMode =
        automation.state._tag === "Live" ? (automation.state.matchMode ?? "word") : null;
      const existingRepeat =
        automation.state._tag === "Live"
          ? (automation.state.repeatPolicy ?? { _tag: "Once" as const })
          : null;
      const same =
        automation.state._tag === "Live" &&
        automation.state.workspaceId === cmd.workspaceId &&
        automation.state.reply === actions.reply &&
        automation.state.keywords.join("\n") === keywords.join("\n") &&
        JSON.stringify(existingDm) === JSON.stringify(actions.dm) &&
        JSON.stringify(existingCommentReply) === JSON.stringify(actions.commentReply) &&
        existingPolicy === actions.publicReplyPolicy &&
        existingMatchMode === (cmd.matchMode ?? "word") &&
        JSON.stringify(existingRepeat) === JSON.stringify(cmd.repeatPolicy ?? { _tag: "Once" });
      if (same) return [];
      return yield* AutomationExists.make({ automationId: cmd.automationId });
    }

    if (workspace.state.automations.length >= maxAutomations) {
      return yield* TooManyAutomations.make({ maximum: maxAutomations });
    }

    return [
      automation.record(started),
      workspace.record(AutomationListed.make({ automationId: cmd.automationId })),
      ...(known === undefined
        ? []
        : [known.record(AutomationAttached.make({ automationId: cmd.automationId }))]),
    ];
  }),
}) {}
