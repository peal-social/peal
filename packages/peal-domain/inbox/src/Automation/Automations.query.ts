import * as Domain from "@alchemy.run/domain";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { Session } from "peal-domain-shared/Session.middleware";
import { UserId } from "peal-domain-shared/User.id";
import { memberActing } from "../Acting.ts";
import { readInbox } from "../Permissions.ts";
import { Workspace } from "../Workspace/Workspace.aggregate.ts";
import {
  AudienceFilter,
  AutomationSideEffect,
  AutomationTrigger,
  CommentReplyAction,
  DmAction,
  PublicReplyPolicy,
  RepeatPolicy,
} from "./Actions.ts";
import {
  actionsOf,
  alsoMatchInDmsOf,
  audienceOf,
  Automation,
  commentReplyOf,
  dmOf,
  matchModeOf,
  publicReplyPolicyOf,
  repeatPolicyOf,
  repliesOn,
  triggersOf,
} from "./Automation.aggregate.ts";
import { AutomationId } from "./Automation.id.ts";
import { MatchMode } from "./Keywords.ts";
import { Scope } from "./Trigger.ts";

/** An automation on its workspace's list: where it answers, its keywords and actions, whether it is paused, and today's replies. */
export const AutomationRow = Schema.Struct({
  automationId: AutomationId,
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
  paused: Schema.Boolean,
  /** It answers the comments written from then: when it started, or was last resumed. */
  answersFrom: Schema.DateTimeUtc,
  /** The replies it wrote this UTC day. */
  repliesToday: Schema.Int,
  startedBy: Schema.NullOr(UserId),
});
export type AutomationRow = typeof AutomationRow.Type;

/**
 * The caller's workspace's automations still running or paused, oldest
 * first: at most `maxAutomations`, so one answer holds them all. An
 * automation that ended leaves the list; `Details` still reads it.
 */
export class Automations extends Domain.Query(
  "Automations",
  {
    input: {},
    success: Schema.Array(AutomationRow),
    middleware: [Session],
    rejects: [MissingPermission],
  },
  {
    description:
      "Lists the workspace's automations still running or paused, oldest first: where each answers, its keywords and actions, whether it is paused and today's replies. Needs inbox:read.",
  },
) {}

export const AutomationsLive = Automations.toLayer(
  Effect.gen(function* () {
    const workspaces = yield* Workspace;
    const automations = yield* Automation;

    return Effect.fn(function* () {
      const actor = yield* memberActing(readInbox);
      if (actor._tag !== "Member") return yield* MissingPermission.make({ permission: readInbox });
      const workspace = yield* workspaces.get(actor.workspaceId);
      const now = yield* DateTime.now;
      const day = DateTime.formatIsoDateUtc(now);
      const loaded = yield* Effect.forEach(
        workspace.automations,
        (automationId) =>
          Effect.map(automations.get(automationId), (s): ReadonlyArray<AutomationRow> =>
            s._tag !== "Live" || s.workspaceId !== actor.workspaceId
              ? []
              : [
                  {
                    automationId,
                    scope: s.scope,
                    keywords: s.keywords,
                    reply: s.reply,
                    dm: dmOf(s),
                    commentReply: commentReplyOf(s),
                    publicReplyPolicy: publicReplyPolicyOf(s),
                    matchMode: matchModeOf(s),
                    repeatPolicy: repeatPolicyOf(s),
                    audience: audienceOf(s),
                    actions: actionsOf(s),
                    alsoMatchInDms: alsoMatchInDmsOf(s),
                    triggers: triggersOf(s),
                    paused: s.paused,
                    answersFrom: s.answersFrom,
                    repliesToday: repliesOn(s, day),
                    startedBy: s.startedBy,
                  },
                ],
          ),
        { concurrency: 8 },
      );

      return loaded.flat();
    });
  }),
);
