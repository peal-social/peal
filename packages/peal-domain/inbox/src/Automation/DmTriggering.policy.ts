import * as Domain from "@alchemy.run/domain";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import { ConversationStore } from "../Conversation/ConversationStore.ts";
import { Gate } from "../Gate.external.ts";
import { MessagesRead } from "../SocialAccount/RecordMessagesRead.command.ts";
import { SocialAccount } from "../SocialAccount/SocialAccount.aggregate.ts";
import { Workspace } from "../Workspace/Workspace.aggregate.ts";
import { AnswerDirectMessage } from "./AnswerDirectMessage.command.ts";
import { AnsweringDm } from "./AnsweringDm.decision.ts";
import { alsoMatchInDmsOf, audienceOf, Automation, matchModeOf } from "./Automation.aggregate.ts";
import { EndAutomation } from "./EndAutomation.command.ts";
import { Ending } from "./Ending.decision.ts";
import { matches } from "./Keywords.ts";
import { Members } from "./Members.ts";

/**
 * Whenever new direct messages arrive on a social account (`MessagesRead`),
 * evaluate active automations with `alsoMatchInDms: true` covering that
 * account and dispatch `AnswerDirectMessage` with a deterministic command id
 * (one answer per incoming DM message, zero PII in commands/events).
 */
export class DmTriggering extends Domain.Policy(
  "DmTriggering",
  { from: SocialAccount, on: [MessagesRead] },
  {
    description:
      "Matches incoming direct messages against active automations with alsoMatchInDms enabled.",
  },
) {}

export const DmTriggeringLive = DmTriggering.toLayer(
  Effect.gen(function* () {
    const accounts = yield* SocialAccount;
    const workspaces = yield* Workspace;
    const automations = yield* Automation;
    const store = yield* ConversationStore;
    const members = yield* Members;
    const gate = yield* Gate;
    const answeringDm = yield* AnsweringDm;
    const ending = yield* Ending;

    return Effect.fn(function* ({ source, event }) {
      if (event.received.length === 0) return;
      const account = yield* accounts.get(source);
      if (account.status !== "followed" || account.workspaceId === null) return;
      const workspaceId = account.workspaceId;
      const workspace = yield* workspaces.get(workspaceId);

      const running = [];
      for (const automationId of workspace.automations) {
        const automation = yield* automations.get(automationId);
        if (automation._tag !== "Live" || automation.paused || !alsoMatchInDmsOf(automation)) {
          continue;
        }
        if (automation.scope._tag !== "Post" && automation.scope.socialAccountId !== source.id) {
          continue;
        }
        if (
          automation.startedBy !== null &&
          !(yield* members.mayReply(workspaceId, automation.startedBy))
        ) {
          yield* ending.send(
            EndAutomation.make({
              automationId,
              workspaceId,
              reason: "starterGone",
            }),
            { commandId: `starter-gone:${automationId}` },
          );
          continue;
        }
        running.push({
          automationId,
          keywords: automation.keywords,
          matchMode: matchModeOf(automation),
          audience: audienceOf(automation),
          answersFrom: automation.answersFrom,
        });
      }
      if (running.length === 0) return;

      for (const conversationId of event.received) {
        const fact = yield* store.facts(conversationId);
        if (Option.isNone(fact) || fact.value.socialAccountId !== source.id) continue;
        const page = yield* store.messages(conversationId, { after: Option.none(), take: 20 });
        const incoming = [...page.entries]
          .filter((message) => !message.fromSocialAccount)
          .sort((a, b) => DateTime.toEpochMillis(a.sentAt) - DateTime.toEpochMillis(b.sentAt));
        if (incoming.length === 0) continue;

        let followerChecked = false;
        let isFollower: boolean | null = null;
        const authorKey = `dm:${conversationId}`;

        for (const msg of incoming) {
          for (const rule of running) {
            if (DateTime.toEpochMillis(msg.sentAt) < DateTime.toEpochMillis(rule.answersFrom)) {
              continue;
            }
            if (!matches(rule.keywords, msg.text, rule.matchMode)) continue;
            if (
              rule.audience === "followers_only" &&
              account.platform === "instagram" &&
              !followerChecked
            ) {
              followerChecked = true;
              const check = yield* gate
                .checkFollowerByConversation({
                  socialAccountId: source.id,
                  conversationId,
                })
                .pipe(Effect.catchDefect(() => Effect.succeed({ _tag: "Unknown" as const })));
              isFollower =
                check._tag === "Following" ? true : check._tag === "NotFollowing" ? false : null;
            }
            yield* answeringDm.send(
              AnswerDirectMessage.make({
                automationId: rule.automationId,
                conversationId,
                platformMessageId: msg.platformMessageId,
                workspaceId,
                socialAccountId: source.id,
                sentAt: msg.sentAt,
                authorKey,
                ...(rule.audience === "followers_only" ? { isFollower } : {}),
              }),
              {
                commandId: `automation-dm:${rule.automationId}:${conversationId}:${msg.platformMessageId}`,
              },
            );
          }
        }
      }
    });
  }),
);
