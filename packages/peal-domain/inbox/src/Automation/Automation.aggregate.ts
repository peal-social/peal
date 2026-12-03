import * as Domain from "@alchemy.run/domain";
import type * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { UserId } from "peal-domain-shared/User.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { memberActing } from "../Acting.ts";
import { checkText } from "../Comment/Comment.aggregate.ts";
import { CommentId } from "../Comment/Comment.id.ts";
import { replyInInbox } from "../Permissions.ts";
import { AutomationSkipped, AutomationTriggered } from "./AnswerComment.command.ts";
import { AutomationId } from "./Automation.id.ts";
import { AutomationEnded, EndReason } from "./AutomationEnded.event.ts";
import { AutomationNotFound } from "./AutomationNotFound.rejection.ts";
import { AutomationOver } from "./AutomationOver.rejection.ts";
import { AutomationChanged, ChangeAutomation } from "./ChangeAutomation.command.ts";
import { keywordProblemOf, keywordsOf } from "./Keywords.ts";
import { AutomationPaused, PauseAutomation } from "./PauseAutomation.command.ts";
import { AutomationResumed, ResumeAutomation } from "./ResumeAutomation.command.ts";
import { AutomationStarted, InvalidKeywords } from "./StartAutomation.command.ts";
import { Scope } from "./Trigger.ts";

export const AutomationState = Schema.Union([
  Schema.TaggedStruct("Absent", {}),
  Schema.TaggedStruct("Live", {
    workspaceId: WorkspaceId,
    scope: Scope,
    keywords: Schema.Array(Schema.String),
    reply: Schema.String,
    startedBy: Schema.NullOr(UserId),
    paused: Schema.Boolean,
    /** The comments it answers are those written from then: when it started, or was last resumed. */
    answersFrom: Schema.DateTimeUtc,
    /** The UTC day `repliesToday` counts. */
    day: Schema.NullOr(Schema.String),
    repliesToday: Schema.Int,
    /** The digests of the people it answered: once a person. */
    people: Schema.Array(Schema.String),
    /** The comments it looked at and answered or left: once a comment. */
    comments: Schema.Array(CommentId),
  }),
  Schema.TaggedStruct("Ended", {
    workspaceId: WorkspaceId,
    reason: EndReason,
    endedAt: Schema.DateTimeUtc,
  }),
]);
export type AutomationState = typeof AutomationState.Type;
export type Live = Extract<AutomationState, { readonly _tag: "Live" }>;

/** Replies the automation wrote on `day`. */
export const repliesOn = (s: Live, day: string): number => (s.day === day ? s.repliesToday : 0);

/** How each event changes an automation, shared by the aggregate and its view. */
export const fold = {
  AutomationStarted: (
    _: AutomationState,
    e: AutomationStarted,
    at: DateTime.Utc,
  ): AutomationState => ({
    _tag: "Live",
    workspaceId: e.workspaceId,
    scope: e.scope,
    keywords: e.keywords,
    reply: e.reply,
    startedBy: e.startedBy,
    paused: false,
    answersFrom: at,
    day: null,
    repliesToday: 0,
    people: [],
    comments: [],
  }),
  AutomationChanged: (s: AutomationState, e: AutomationChanged): AutomationState =>
    s._tag === "Live" ? { ...s, keywords: e.keywords, reply: e.reply } : s,
  AutomationPaused: (s: AutomationState): AutomationState =>
    s._tag === "Live" ? { ...s, paused: true } : s,
  AutomationResumed: (s: AutomationState, e: AutomationResumed): AutomationState =>
    s._tag === "Live" ? { ...s, paused: false, answersFrom: e.answersFrom } : s,
  AutomationEnded: (s: AutomationState, e: AutomationEnded, at: DateTime.Utc): AutomationState =>
    s._tag === "Live"
      ? { _tag: "Ended", workspaceId: s.workspaceId, reason: e.reason, endedAt: at }
      : s,
  AutomationTriggered: (s: AutomationState, e: AutomationTriggered): AutomationState =>
    s._tag === "Live"
      ? {
          ...s,
          day: e.day,
          repliesToday: e.repliesToday,
          people: e.authorKey === null ? s.people : [...s.people, e.authorKey],
          comments: [...s.comments, e.commentId],
        }
      : s,
  AutomationSkipped: (s: AutomationState, e: AutomationSkipped): AutomationState =>
    s._tag === "Live" ? { ...s, comments: [...s.comments, e.commentId] } : s,
};

/** The automation of the caller's workspace, still live, when the actor may change it. */
const own = Effect.fn(function* (s: AutomationState, automationId: AutomationId) {
  const actor = yield* memberActing(replyInInbox);
  if (s._tag === "Absent" || actor._tag !== "Member" || actor.workspaceId !== s.workspaceId) {
    return yield* AutomationNotFound.make({ automationId });
  }
  if (s._tag === "Ended") return yield* AutomationOver.make({ reason: s.reason });
  return s;
});

/**
 * A rule that answers comments by itself: its keywords, its reply, where
 * it answers, and what it did today. Started, stopped and ended by
 * decisions with its workspace (`Starting`, `Stopping`, `Ending`), and it
 * answers through `Answering`, with the comment and the social account.
 */
export class Automation extends Domain.Aggregate(
  "Automation",
  {
    id: AutomationId,
    state: AutomationState,
    initial: { _tag: "Absent" },
    events: [AutomationStarted, AutomationEnded, AutomationTriggered, AutomationSkipped],
    commands: [ChangeAutomation, PauseAutomation, ResumeAutomation],
    keyOf: (command) => command.automationId,
    decide: {
      ChangeAutomation: Effect.fn(function* (s, cmd) {
        const live = yield* own(s, cmd.automationId);
        const keywords = cmd.keywords === undefined ? live.keywords : keywordsOf(cmd.keywords);
        const problem = keywordProblemOf(keywords);
        if (problem !== undefined) return yield* InvalidKeywords.make({ problem });
        const reply = cmd.reply ?? live.reply;
        const refused = checkText(reply, null);
        if (refused !== undefined) return yield* refused;
        if (reply === live.reply && keywords.join("\n") === live.keywords.join("\n")) return [];
        return [AutomationChanged.make({ keywords, reply })];
      }),
      PauseAutomation: Effect.fn(function* (s, cmd) {
        const live = yield* own(s, cmd.automationId);
        return live.paused ? [] : [AutomationPaused.make()];
      }),
      ResumeAutomation: Effect.fn(function* (s, cmd, { now }) {
        const live = yield* own(s, cmd.automationId);
        return live.paused ? [AutomationResumed.make({ answersFrom: now })] : [];
      }),
    },
    evolve: {
      AutomationStarted: (s, e, { at }) => fold.AutomationStarted(s, e, at),
      AutomationChanged: (s, e) => fold.AutomationChanged(s, e),
      AutomationPaused: (s) => fold.AutomationPaused(s),
      AutomationResumed: (s, e) => fold.AutomationResumed(s, e),
      AutomationEnded: (s, e, { at }) => fold.AutomationEnded(s, e, at),
      AutomationTriggered: (s, e) => fold.AutomationTriggered(s, e),
      AutomationSkipped: (s, e) => fold.AutomationSkipped(s, e),
    },
  },
  {
    description:
      "A rule that answers comments by itself: its keywords, its reply, where it answers, and today's replies.",
  },
) {}
