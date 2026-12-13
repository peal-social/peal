import * as Domain from "@alchemy.run/domain";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import { CommentStore } from "../Comment/CommentStore.ts";
import { Gate } from "../Gate.external.ts";
import { ThreadRead } from "../Thread/RecordRead.command.ts";
import { Thread } from "../Thread/Thread.aggregate.ts";
import { Workspace } from "../Workspace/Workspace.aggregate.ts";
import { AnswerComment } from "./AnswerComment.command.ts";
import { Answering } from "./Answering.decision.ts";
import { audienceOf, Automation, matchModeOf, triggersOf } from "./Automation.aggregate.ts";
import { EndAutomation } from "./EndAutomation.command.ts";
import { Ending } from "./Ending.decision.ts";
import { matches } from "./Keywords.ts";
import { MatchIndex, maxMissSnippetLength } from "./MatchIndex.ts";
import { Members } from "./Members.ts";
import { covers, isPerPostScope } from "./Trigger.ts";

/**
 * Whenever a read brings new comments, hand each that holds a keyword of a
 * running automation of the workspace to it (`AnswerComment`), oldest
 * first. The keywords are matched here, against the text in the comments'
 * store, so no comment's text enters a command; the decision then holds the
 * automation's limits.
 *
 * Precedence: if one or more active per-post automations (`Post` or
 * `PlatformPost`) cover the thread, account-wide (`SocialAccount`) rules yield
 * on that post until the per-post rule is paused or ended.
 *
 * When any active rule on Instagram requires `audience: "followers_only"`,
 * the policy checks live follow status through `Gate.checkFollower` (IDs only)
 * once per matching comment and passes the boolean outcome into `AnswerComment`.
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
    const gate = yield* Gate;
    const answering = yield* Answering;
    const ending = yield* Ending;

    return Effect.fn(function* ({ source, event, envelope }) {
      if (event.received.length === 0) return;
      const thread = yield* threads.get(source);
      if (thread._tag !== "Followed") return;
      const triggerKind = thread.isLive === true ? ("live_comment" as const) : ("comment" as const);
      const platformPostId = thread.platformPostId ?? null;
      const workspace = yield* workspaces.get(thread.workspaceId);
      const candidates = [];
      for (const automationId of workspace.automations) {
        const automation = yield* automations.get(automationId);
        if (automation._tag !== "Live" || automation.paused) continue;
        if (!triggersOf(automation).includes(triggerKind)) continue;
        if (triggerKind === "live_comment" && thread.platform !== "instagram") continue;
        if (!covers(automation.scope, thread.postId, thread.socialAccountId, platformPostId)) {
          continue;
        }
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
        candidates.push({
          automationId,
          scope: automation.scope,
          keywords: automation.keywords,
          matchMode: matchModeOf(automation),
          audience: audienceOf(automation),
          answersFrom: automation.answersFrom,
        });
      }
      if (candidates.length === 0) return;

      // Active per-post rules (`Post` / `PlatformPost`) take precedence over account-wide rules.
      const hasPerPost = candidates.some((rule) => isPerPostScope(rule.scope));
      const running = hasPerPost
        ? candidates.filter((rule) => isPerPostScope(rule.scope))
        : candidates;

      const facts = [...(yield* store.facts(event.received))].sort(
        (a, b) => DateTime.toEpochMillis(a.writtenAt) - DateTime.toEpochMillis(b.writtenAt),
      );
      for (const fact of facts) {
        if (fact.fromSocialAccount || !fact.shown || fact.threadId !== source.id) continue;
        let followerChecked = false;
        let isFollower: boolean | null = null;
        for (const { automationId, keywords, matchMode, audience, answersFrom } of running) {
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
          if (
            audience === "followers_only" &&
            thread.platform === "instagram" &&
            !followerChecked
          ) {
            followerChecked = true;
            const check = yield* gate
              .checkFollower({
                socialAccountId: thread.socialAccountId,
                commentId: fact.commentId,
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
          yield* answering.send(
            AnswerComment.make({
              automationId,
              commentId: fact.commentId,
              threadId: source.id,
              workspaceId: thread.workspaceId,
              socialAccountId: thread.socialAccountId,
              postId: thread.postId,
              ...(platformPostId === null ? {} : { platformPostId }),
              writtenAt: fact.writtenAt,
              authorKey: fact.authorKey,
              ...(audience === "followers_only" ? { isFollower } : {}),
              ...(triggerKind === "live_comment" ? { trigger: triggerKind } : {}),
            }),
            { commandId: `automation:${automationId}:${fact.commentId}` },
          );
        }
      }
    });
  }),
);
