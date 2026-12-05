import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { Audited } from "peal-domain-shared/Audit.middleware";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { Session } from "peal-domain-shared/Session.middleware";
import { UserId } from "peal-domain-shared/User.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { ReplyEmpty } from "../Comment/ReplyEmpty.rejection.ts";
import { ReplyTooLong } from "../Comment/ReplyTooLong.rejection.ts";
import { Platform } from "../Platform.ts";
import { AutomationAttached } from "../SocialAccount/AutomationAttached.event.ts";
import { AutomationListed } from "../Workspace/AutomationListed.event.ts";
import {
  AudienceFilter,
  AutomationSideEffect,
  AutomationTrigger,
  CommentReplyAction,
  DmAction,
  PublicReplyPolicy,
  RepeatPolicy,
} from "./Actions.ts";
import { AutomationId } from "./Automation.id.ts";
import { DmNotSupported } from "./DmNotSupported.rejection.ts";
import { InvalidAutomationAction } from "./InvalidAutomationAction.rejection.ts";
import { KeywordProblem, MatchMode } from "./Keywords.ts";
import { Scope } from "./Trigger.ts";

/**
 * An automation started: it answers each comment written from `answersFrom`
 * under a post it covers that matches its keywords (or any comment when
 * `keywords` is empty), by automated DM (Instagram/Facebook), public reply
 * variations, or both according to `publicReplyPolicy`.
 */
export class AutomationStarted extends Domain.Event("AutomationStarted", {
  workspaceId: WorkspaceId,
  scope: Scope,
  keywords: Schema.Array(Schema.String),
  reply: Schema.String,
  startedBy: Schema.NullOr(UserId),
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
}) {}

/** The keywords cannot be kept: none is left once folded, more than ten, or one past 60 characters. */
export class InvalidKeywords extends Domain.Rejection(
  "InvalidKeywords",
  { problem: KeywordProblem },
  { httpApiStatus: 400, description: "Give zero to ten keywords of at most 60 characters each." },
) {}

/** The workspace keeps as many automations, running or paused, as it may. */
export class TooManyAutomations extends Domain.Rejection(
  "TooManyAutomations",
  { maximum: Schema.Int },
  {
    httpApiStatus: 409,
    description: "The workspace has as many automations as it may keep. Stop one first.",
  },
) {}

/** An automation with this id was already started, with other settings. */
export class AutomationExists extends Domain.Rejection(
  "AutomationExists",
  { automationId: AutomationId },
  { httpApiStatus: 409, description: "An automation with this id exists." },
) {}

/**
 * The platform's own rules forbid an app to answer comments by itself
 * there, or the inbox reads no comments on it.
 */
export class AutomationNotPossible extends Domain.Rejection(
  "AutomationNotPossible",
  { platform: Platform },
  {
    httpApiStatus: 409,
    description: "This platform does not let an app answer comments by itself.",
  },
) {}

/**
 * Start an automation that answers comments by itself, as the account:
 * once a comment, respecting its repeat policy, at most 25 answers a UTC day,
 * and 100 a day on one social account for every automation together. Each DM
 * goes through `PrivateDelivery` and each public reply goes through `Delivery`
 * (sent once, one outbound message each).
 */
export class StartAutomation extends Domain.Command(
  "StartAutomation",
  {
    middleware: [Session, Audited],
    input: {
      automationId: AutomationId,
      workspaceId: WorkspaceId,
      scope: Scope,
      keywords: Schema.Array(Schema.String),
      reply: Schema.optionalKey(Schema.String),
      dm: Schema.optionalKey(DmAction),
      commentReply: Schema.optionalKey(CommentReplyAction),
      publicReplyPolicy: Schema.optionalKey(PublicReplyPolicy),
      matchMode: Schema.optionalKey(MatchMode),
      repeatPolicy: Schema.optionalKey(RepeatPolicy),
      audience: Schema.optionalKey(AudienceFilter),
      actions: AutomationSideEffect.pipe(Schema.Array, Schema.optionalKey),
      alsoMatchInDms: Schema.optionalKey(Schema.Boolean),
      triggers: AutomationTrigger.pipe(Schema.Array, Schema.optionalKey),
    },
    events: [AutomationStarted, AutomationListed, AutomationAttached],
    rejects: [
      MissingPermission,
      AutomationExists,
      InvalidKeywords,
      ReplyEmpty,
      ReplyTooLong,
      DmNotSupported,
      InvalidAutomationAction,
      TooManyAutomations,
      AutomationNotPossible,
    ],
  },
  {
    description:
      "Starts an automation: comments written from now on, under one post or every post of one social account, that match its keywords (or all comments when empty), are answered via DM (Instagram/Facebook), public reply variations, or both, once per comment and within daily safety caps. Needs inbox:reply.",
  },
) {}
