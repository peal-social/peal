import * as Domain from "@alchemy.run/domain";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import { CommentStore } from "../Comment/CommentStore.ts";
import { ThreadRead } from "../Thread/RecordRead.command.ts";
import { Thread } from "../Thread/Thread.aggregate.ts";
import { Workspace } from "../Workspace/Workspace.aggregate.ts";
import { AnswerComment } from "./AnswerComment.command.ts";
import { Answering } from "./Answering.decision.ts";
import { Automation, matchModeOf } from "./Automation.aggregate.ts";
import { EndAutomation } from "./EndAutomation.command.ts";
import { Ending } from "./Ending.decision.ts";
import { matches } from "./Keywords.ts";
import { MatchIndex, maxMissSnippetLength } from "./MatchIndex.ts";
import { Members } from "./Members.ts";
import { covers } from "./Trigger.ts";

/**
 * Whenever a read brings new comments, hand each that holds a keyword of a
 * running automation of the workspace to it (`AnswerComment`), oldest
 * first. The keywords are matched here, against the text in the comments'
 * store, so no comment's text enters a command; the decision then holds the
 * automation's limits. An automation whose starter may no longer answer
 * comments ends instead (`starterGone`). Comments the social account wrote, and
 * those the platform no longer shows, are never answered. Each command's id
 * names the automation and the comment, so a policy that runs twice
 * answers once.
 */
export class Triggering extends Domain.Policy(
  "Triggering",
  { from: Thread, on: [ThreadRead] },
  { description: "Hands each new comment that holds an automation's keyword to that automation." },
) {}

export const TriggeringLive = Triggering.toLayer(
  Effect.gen(function* () {
    const threads = yield* Thread;
    const workspaces = yield* Workspace;
    const automations = yield* Automation;
    const store = yield* CommentStore;
    const matchIndex = yield* MatchIndex;
    const members = yield* Members;
    const answering = yield* Answering;
    const ending = yield* Ending;

    return Effect.fn(function* ({ source, event, envelope }) {
      if (event.received.length === 0) return;
      const thread = yield* threads.get(source);
      if (thread._tag !== "Followed") return;
      const workspace = yield* workspaces.get(thread.workspaceId);
      const running = [];
      for (const automationId of workspace.automations) {
        const automation = yield* automations.get(automationId);
        if (automation._tag !== "Live" || automation.paused) continue;
        if (!covers(automation.scope, thread.postId, thread.socialAccountId)) continue;
        if (
          automation.startedBy !== null &&
          !(yield* members.mayReply(thread.workspaceId, automation.startedBy))
        ) {
          yield* ending.send(
            EndAutomation.make({
              automationId,
              workspaceId: thread.workspaceId,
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
          answersFrom: automation.answersFrom,
        });
      }
      if (running.length === 0) return;
      const facts = [...(yield* store.facts(event.received))].sort(
        (a, b) => DateTime.toEpochMillis(a.writtenAt) - DateTime.toEpochMillis(b.writtenAt),
      );
      for (const fact of facts) {
        if (fact.fromSocialAccount || !fact.shown || fact.threadId !== source.id) continue;
        for (const { automationId, keywords, matchMode, answersFrom } of running) {
          if (!matches(keywords, fact.text, matchMode)) {
            if (DateTime.toEpochMillis(fact.writtenAt) >= DateTime.toEpochMillis(answersFrom)) {
              yield* matchIndex.recordMiss({
                automationId,
                commentId: fact.commentId,
                textSnippet: fact.text.trim().slice(0, maxMissSnippetLength),
                writtenAt: fact.writtenAt,
                at: envelope.at,
              });
            }
            continue;
          }
          yield* answering.send(
            AnswerComment.make({
              automationId,
              commentId: fact.commentId,
              threadId: source.id,
              workspaceId: thread.workspaceId,
              socialAccountId: thread.socialAccountId,
              postId: thread.postId,
              writtenAt: fact.writtenAt,
              authorKey: fact.authorKey,
            }),
            { commandId: `automation:${automationId}:${fact.commentId}` },
          );
        }
      }
    });
  }),
);
