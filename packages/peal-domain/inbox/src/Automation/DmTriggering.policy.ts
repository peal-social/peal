import * as Domain from "@alchemy.run/domain";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import { ConversationStore } from "../Conversation/ConversationStore.ts";
import { Gate } from "../Gate.external.ts";
import { MessagesRead } from "../SocialAccount/RecordMessagesRead.command.ts";
import { SocialAccount } from "../SocialAccount/SocialAccount.aggregate.ts";
import { Workspace } from "../Workspace/Workspace.aggregate.ts";
import { AnswerDirectMessage, type DmTriggerKind } from "./AnswerDirectMessage.command.ts";
import { AnsweringDm } from "./AnsweringDm.decision.ts";
import {
  alsoMatchInDmsOf,
  audienceOf,
  Automation,
  matchModeOf,
  triggersOf,
} from "./Automation.aggregate.ts";
import { EndAutomation } from "./EndAutomation.command.ts";
import { Ending } from "./Ending.decision.ts";
import { matches } from "./Keywords.ts";
import { MatchIndex } from "./MatchIndex.ts";
import { Members } from "./Members.ts";

/**
 * Whenever new direct messages arrive on a social account (`MessagesRead`),
 * evaluate active automations that listen on DM-delivered triggers:
 * - plain DMs when `alsoMatchInDms: true`
 * - Instagram `story_reply` and `story_mention` triggers when included in `triggers`
 *
 * Dispatches `AnswerDirectMessage` with a deterministic command id so redelivered
 * webhooks or overlapping sweeps never answer the same message twice.
 */
export class DmTriggering extends Domain.Policy(
  "DmTriggering",
  { from: SocialAccount, on: [MessagesRead] },
  {
    description:
      "Matches incoming direct messages, story replies, and story mentions against active automations.",
  },
) {}

export const DmTriggeringLive = DmTriggering.toLayer(
  Effect.gen(function* () {
    const accounts = yield* SocialAccount;
    const workspaces = yield* Workspace;
    const automations = yield* Automation;
    const store = yield* ConversationStore;
    const matchIndex = yield* MatchIndex;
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
        if (automation._tag !== "Live" || automation.paused) continue;
        const dmEnabled = alsoMatchInDmsOf(automation);
        const triggers = triggersOf(automation);
        const listensStoryReply =
          account.platform === "instagram" && triggers.includes("story_reply");
        const listensStoryMention =
          account.platform === "instagram" && triggers.includes("story_mention");
        if (!dmEnabled && !listensStoryReply && !listensStoryMention) continue;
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
          dmEnabled,
          listensStoryReply,
          listensStoryMention,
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
          const hint = yield* matchIndex.messageTrigger(source.id, msg.platformMessageId);
          const trigger: DmTriggerKind = hint ?? "dm";

          for (const rule of running) {
            if (DateTime.toEpochMillis(msg.sentAt) < DateTime.toEpochMillis(rule.answersFrom)) {
              continue;
            }
            let wantsTrigger: boolean;
            if (trigger === "dm") {
              wantsTrigger = rule.dmEnabled;
            } else if (trigger === "story_reply") {
              wantsTrigger = rule.listensStoryReply;
            } else {
              wantsTrigger = rule.listensStoryMention;
            }
            if (!wantsTrigger) continue;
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
              if (check._tag === "Following") {
                isFollower = true;
              } else if (check._tag === "NotFollowing") {
                isFollower = false;
              } else {
                isFollower = null;
              }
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
                ...(trigger === "dm" ? {} : { trigger }),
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
