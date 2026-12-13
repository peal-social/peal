import * as Domain from "@alchemy.run/domain";
import type * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Equal from "effect/Equal";
import * as Schema from "effect/Schema";
import { UserId } from "peal-domain-shared/User.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { memberActing } from "../Acting.ts";
import { CommentId } from "../Comment/Comment.id.ts";
import { replyInInbox } from "../Permissions.ts";
import { Platform } from "../Platform.ts";
import {
  AudienceFilter,
  AutomationSideEffect,
  AutomationTrigger,
  CommentReplyAction,
  defaultTriggers,
  DmAction,
  PublicReplyPolicy,
  RepeatPolicy,
  resolveAndValidateActions,
} from "./Actions.ts";
import { AutomationSkipped, AutomationTriggered } from "./AnswerComment.command.ts";
import { AutomationDmTriggered } from "./AnswerDirectMessage.command.ts";
import { AutomationId } from "./Automation.id.ts";
import { AutomationEnded, EndReason } from "./AutomationEnded.event.ts";
import { AutomationNotFound } from "./AutomationNotFound.rejection.ts";
import { AutomationOver } from "./AutomationOver.rejection.ts";
import { AutomationChanged, ChangeAutomation } from "./ChangeAutomation.command.ts";
import { keywordProblemOf, keywordsOf, MatchMode } from "./Keywords.ts";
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
    dm: Schema.NullOr(DmAction).pipe(Schema.optionalKey),
    commentReply: Schema.NullOr(CommentReplyAction).pipe(Schema.optionalKey),
    publicReplyPolicy: Schema.optionalKey(PublicReplyPolicy),
    matchMode: Schema.optionalKey(MatchMode),
    repeatPolicy: Schema.optionalKey(RepeatPolicy),
    audience: Schema.optionalKey(AudienceFilter),
    actions: AutomationSideEffect.pipe(Schema.Array, Schema.optionalKey),
    alsoMatchInDms: Schema.optionalKey(Schema.Boolean),
    triggers: AutomationTrigger.pipe(Schema.Array, Schema.optionalKey),
    platform: Schema.NullOr(Platform).pipe(Schema.optionalKey),
    startedBy: Schema.NullOr(UserId),
    paused: Schema.Boolean,
    /** The comments it answers are those written from then: when it started, or was last resumed. */
    answersFrom: Schema.DateTimeUtc,
    /** The UTC day `repliesToday` counts. */
    day: Schema.NullOr(Schema.String),
    repliesToday: Schema.Int,
    /** The digests of the people it answered: once a person. */
    people: Schema.Array(Schema.String),
    /** When each author digest was last answered, for cooldown repeat policies. */
    lastAnsweredAt: Schema.optionalKey(Schema.Record(Schema.String, Schema.DateTimeUtc)),
    /** The comments it looked at and answered or left: once a comment. */
    comments: Schema.Array(CommentId),
    /** Incoming DM message keys (`conversationId/platformMessageId`) already answered. */
    dmMessages: Schema.String.pipe(Schema.Array, Schema.optionalKey),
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

/** Effective DM action of a live automation. */
export const dmOf = (s: Live): DmAction | null => s.dm ?? null;

/** Effective public comment reply variations of a live automation. */
export const commentReplyOf = (s: Live): CommentReplyAction | null => {
  if (s.commentReply !== undefined) return s.commentReply;
  return s.reply !== "" ? { variations: [s.reply] } : null;
};

/** Effective public reply policy of a live automation. */
export const publicReplyPolicyOf = (s: Live): PublicReplyPolicy => {
  if (s.publicReplyPolicy !== undefined) return s.publicReplyPolicy;
  if (dmOf(s) === null) return "always";
  return commentReplyOf(s) !== null ? "after_dm" : "never";
};

/** Effective keyword match mode of a live automation. */
export const matchModeOf = (s: Live): MatchMode => s.matchMode ?? "word";

/** Effective repeat policy of a live automation. */
export const repeatPolicyOf = (s: Live): RepeatPolicy => s.repeatPolicy ?? { _tag: "Once" };

/** Effective audience filter of a live automation. */
export const audienceOf = (s: Live): AudienceFilter => s.audience ?? "all";

/** Effective side-effect actions of a live automation. */
export const actionsOf = (s: Live): ReadonlyArray<AutomationSideEffect> => s.actions ?? [];

/** Whether a live automation also matches incoming direct messages. */
export const alsoMatchInDmsOf = (s: Live): boolean => s.alsoMatchInDms ?? false;

/** Effective trigger types of a live automation (defaults to `["comment"]`). */
export const triggersOf = (s: Live): ReadonlyArray<AutomationTrigger> =>
  s.triggers ?? defaultTriggers;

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
    ...(e.dm === undefined ? {} : { dm: e.dm }),
    ...(e.commentReply === undefined ? {} : { commentReply: e.commentReply }),
    ...(e.publicReplyPolicy === undefined ? {} : { publicReplyPolicy: e.publicReplyPolicy }),
    ...(e.matchMode === undefined ? {} : { matchMode: e.matchMode }),
    ...(e.repeatPolicy === undefined ? {} : { repeatPolicy: e.repeatPolicy }),
    ...(e.audience === undefined ? {} : { audience: e.audience }),
    ...(e.actions === undefined ? {} : { actions: e.actions }),
    ...(e.alsoMatchInDms === undefined ? {} : { alsoMatchInDms: e.alsoMatchInDms }),
    ...(e.triggers === undefined ? {} : { triggers: e.triggers }),
    ...(e.platform === undefined ? {} : { platform: e.platform }),
    startedBy: e.startedBy,
    paused: false,
    answersFrom: at,
    day: null,
    repliesToday: 0,
    people: [],
    comments: [],
  }),
  AutomationChanged: (s: AutomationState, e: AutomationChanged): AutomationState =>
    s._tag === "Live"
      ? {
          ...s,
          keywords: e.keywords,
          reply: e.reply,
          ...(e.dm === undefined ? {} : { dm: e.dm }),
          ...(e.commentReply === undefined ? {} : { commentReply: e.commentReply }),
          ...(e.publicReplyPolicy === undefined ? {} : { publicReplyPolicy: e.publicReplyPolicy }),
          ...(e.matchMode === undefined ? {} : { matchMode: e.matchMode }),
          ...(e.repeatPolicy === undefined ? {} : { repeatPolicy: e.repeatPolicy }),
          ...(e.audience === undefined ? {} : { audience: e.audience }),
          ...(e.actions === undefined ? {} : { actions: e.actions }),
          ...(e.alsoMatchInDms === undefined ? {} : { alsoMatchInDms: e.alsoMatchInDms }),
          ...(e.triggers === undefined ? {} : { triggers: e.triggers }),
        }
      : s,
  AutomationPaused: (s: AutomationState): AutomationState =>
    s._tag === "Live" ? { ...s, paused: true } : s,
  AutomationResumed: (s: AutomationState, e: AutomationResumed): AutomationState =>
    s._tag === "Live" ? { ...s, paused: false, answersFrom: e.answersFrom } : s,
  AutomationEnded: (s: AutomationState, e: AutomationEnded, at: DateTime.Utc): AutomationState =>
    s._tag === "Live"
      ? { _tag: "Ended", workspaceId: s.workspaceId, reason: e.reason, endedAt: at }
      : s,
  AutomationTriggered: (
    s: AutomationState,
    e: AutomationTriggered,
    at?: DateTime.Utc,
  ): AutomationState =>
    s._tag === "Live"
      ? {
          ...s,
          day: e.day,
          repliesToday: e.repliesToday,
          people:
            e.authorKey === null || s.people.includes(e.authorKey)
              ? s.people
              : [...s.people, e.authorKey],
          ...(e.authorKey !== null && at !== undefined
            ? { lastAnsweredAt: { ...s.lastAnsweredAt, [e.authorKey]: at } }
            : {}),
          comments: [...s.comments, e.commentId],
        }
      : s,
  AutomationSkipped: (s: AutomationState, e: AutomationSkipped): AutomationState =>
    s._tag === "Live" ? { ...s, comments: [...s.comments, e.commentId] } : s,
  AutomationDmTriggered: (
    s: AutomationState,
    e: AutomationDmTriggered,
    at?: DateTime.Utc,
  ): AutomationState =>
    s._tag === "Live"
      ? {
          ...s,
          day: e.day,
          repliesToday: e.repliesToday,
          people:
            e.authorKey === null || s.people.includes(e.authorKey)
              ? s.people
              : [...s.people, e.authorKey],
          ...(e.authorKey !== null && at !== undefined
            ? { lastAnsweredAt: { ...s.lastAnsweredAt, [e.authorKey]: at } }
            : {}),
          dmMessages: [...(s.dmMessages ?? []), e.dmKey],
        }
      : s,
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
 * A rule that answers comments by itself: its keywords, its actions (DM and/or
 * public reply variations), where it answers, and what it did today. Started,
 * stopped and ended by decisions with its workspace (`Starting`, `Stopping`,
 * `Ending`), and it answers through `Answering`, with the comment and the
 * social account.
 */
export class Automation extends Domain.Aggregate(
  "Automation",
  {
    id: AutomationId,
    state: AutomationState,
    initial: { _tag: "Absent" },
    events: [
      AutomationStarted,
      AutomationEnded,
      AutomationTriggered,
      AutomationSkipped,
      AutomationDmTriggered,
    ],
    commands: [ChangeAutomation, PauseAutomation, ResumeAutomation],
    keyOf: (command) => command.automationId,
    decide: {
      ChangeAutomation: Effect.fn(function* (s, cmd) {
        const live = yield* own(s, cmd.automationId);
        const keywords = cmd.keywords === undefined ? live.keywords : keywordsOf(cmd.keywords);
        const problem = keywordProblemOf(keywords, {
          allowEmpty: true,
          rawCount: cmd.keywords?.length ?? keywords.length,
        });
        if (problem !== undefined) return yield* InvalidKeywords.make({ problem });

        const currentDm = dmOf(live);
        const currentCommentReply = commentReplyOf(live);
        const currentPolicy = publicReplyPolicyOf(live);
        const currentMatchMode = matchModeOf(live);
        const currentRepeat = repeatPolicyOf(live);
        const currentAudience = audienceOf(live);
        const currentActions = actionsOf(live);
        const currentAlsoMatchInDms = alsoMatchInDmsOf(live);
        const currentTriggers = triggersOf(live);

        const nextDm = cmd.dm === undefined ? currentDm : cmd.dm;
        let nextCommentReply: CommentReplyAction | null;
        if (cmd.commentReply !== undefined) {
          nextCommentReply = cmd.commentReply;
        } else if (cmd.reply !== undefined) {
          nextCommentReply = { variations: [cmd.reply] };
        } else {
          nextCommentReply = currentCommentReply;
        }
        let nextPolicy: PublicReplyPolicy;
        if (cmd.publicReplyPolicy !== undefined) {
          nextPolicy = cmd.publicReplyPolicy;
        } else if (
          cmd.dm !== undefined ||
          cmd.commentReply !== undefined ||
          cmd.reply !== undefined
        ) {
          if (nextDm === null) {
            nextPolicy = "always";
          } else if (nextCommentReply === null) {
            nextPolicy = "never";
          } else {
            nextPolicy = currentPolicy === "always" ? "always" : "after_dm";
          }
        } else {
          nextPolicy = currentPolicy;
        }
        const nextMatchMode = cmd.matchMode ?? currentMatchMode;
        const nextRepeat = cmd.repeatPolicy ?? currentRepeat;
        const nextAudience = cmd.audience ?? currentAudience;
        const nextActions = cmd.actions ?? currentActions;
        const nextAlsoMatchInDms = cmd.alsoMatchInDms ?? currentAlsoMatchInDms;
        const nextTriggers = cmd.triggers ?? currentTriggers;

        const validated = resolveAndValidateActions({
          dm: nextDm,
          commentReply: nextCommentReply,
          publicReplyPolicy: nextPolicy,
          audience: nextAudience,
          actions: nextActions,
          alsoMatchInDms: nextAlsoMatchInDms,
          triggers: nextTriggers,
          platform: live.platform ?? null,
        });
        if (!validated.ok) return yield* validated.error;
        const actions = validated.value;

        const unchanged =
          actions.reply === live.reply &&
          keywords.join("\n") === live.keywords.join("\n") &&
          Equal.equals(actions.dm, currentDm) &&
          Equal.equals(actions.commentReply, currentCommentReply) &&
          actions.publicReplyPolicy === currentPolicy &&
          nextMatchMode === currentMatchMode &&
          Equal.equals(nextRepeat, currentRepeat) &&
          actions.audience === currentAudience &&
          Equal.equals(actions.actions, currentActions) &&
          actions.alsoMatchInDms === currentAlsoMatchInDms &&
          Equal.equals(actions.triggers, currentTriggers);
        if (unchanged) return [];

        const hasExtended =
          cmd.dm !== undefined ||
          cmd.commentReply !== undefined ||
          cmd.publicReplyPolicy !== undefined ||
          cmd.matchMode !== undefined ||
          cmd.repeatPolicy !== undefined ||
          cmd.audience !== undefined ||
          cmd.actions !== undefined ||
          cmd.alsoMatchInDms !== undefined ||
          cmd.triggers !== undefined ||
          live.dm !== undefined ||
          live.commentReply !== undefined ||
          live.publicReplyPolicy !== undefined ||
          live.matchMode !== undefined ||
          live.repeatPolicy !== undefined ||
          live.audience !== undefined ||
          live.actions !== undefined ||
          live.alsoMatchInDms !== undefined ||
          live.triggers !== undefined;

        return [
          AutomationChanged.make({
            keywords,
            reply: actions.reply,
            ...(hasExtended
              ? {
                  dm: actions.dm,
                  commentReply: actions.commentReply,
                  publicReplyPolicy: actions.publicReplyPolicy,
                  matchMode: nextMatchMode,
                  repeatPolicy: nextRepeat,
                  ...(cmd.audience !== undefined || live.audience !== undefined
                    ? { audience: actions.audience }
                    : {}),
                  ...(cmd.actions !== undefined || live.actions !== undefined
                    ? { actions: actions.actions }
                    : {}),
                  ...(cmd.alsoMatchInDms !== undefined || live.alsoMatchInDms !== undefined
                    ? { alsoMatchInDms: actions.alsoMatchInDms }
                    : {}),
                  ...(cmd.triggers !== undefined || live.triggers !== undefined
                    ? { triggers: actions.triggers }
                    : {}),
                }
              : {}),
          }),
        ];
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
      AutomationTriggered: (s, e, { at }) => fold.AutomationTriggered(s, e, at),
      AutomationSkipped: (s, e) => fold.AutomationSkipped(s, e),
      AutomationDmTriggered: (s, e, { at }) => fold.AutomationDmTriggered(s, e, at),
    },
  },
  {
    description:
      "A rule that answers comments by itself: its keywords, its DM and reply actions, where it answers, and today's replies.",
  },
) {}
