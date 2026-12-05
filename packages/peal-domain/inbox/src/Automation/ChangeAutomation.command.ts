import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { Audited } from "peal-domain-shared/Audit.middleware";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { Session } from "peal-domain-shared/Session.middleware";
import { ReplyEmpty } from "../Comment/ReplyEmpty.rejection.ts";
import { ReplyTooLong } from "../Comment/ReplyTooLong.rejection.ts";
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
import { AutomationNotFound } from "./AutomationNotFound.rejection.ts";
import { AutomationOver } from "./AutomationOver.rejection.ts";
import { DmNotSupported } from "./DmNotSupported.rejection.ts";
import { InvalidAutomationAction } from "./InvalidAutomationAction.rejection.ts";
import { MatchMode } from "./Keywords.ts";
import { InvalidKeywords } from "./StartAutomation.command.ts";

/** An automation's keywords, matching, actions, or repeat settings changed; it answers with them from now on. */
export class AutomationChanged extends Domain.Event("AutomationChanged", {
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
}) {}

/** Change an automation's keywords, matching mode, actions, or repeat policy. Each left out stays as it is. */
export class ChangeAutomation extends Domain.Command(
  "ChangeAutomation",
  {
    middleware: [Session, Audited],
    input: {
      automationId: AutomationId,
      keywords: Schema.String.pipe(Schema.Array, Schema.optionalKey),
      reply: Schema.optionalKey(Schema.String),
      dm: Schema.NullOr(DmAction).pipe(Schema.optionalKey),
      commentReply: Schema.NullOr(CommentReplyAction).pipe(Schema.optionalKey),
      publicReplyPolicy: Schema.optionalKey(PublicReplyPolicy),
      matchMode: Schema.optionalKey(MatchMode),
      repeatPolicy: Schema.optionalKey(RepeatPolicy),
      audience: Schema.optionalKey(AudienceFilter),
      actions: AutomationSideEffect.pipe(Schema.Array, Schema.optionalKey),
      alsoMatchInDms: Schema.optionalKey(Schema.Boolean),
      triggers: AutomationTrigger.pipe(Schema.Array, Schema.optionalKey),
    },
    events: [AutomationChanged],
    rejects: [
      MissingPermission,
      AutomationNotFound,
      AutomationOver,
      InvalidKeywords,
      ReplyEmpty,
      ReplyTooLong,
      DmNotSupported,
      InvalidAutomationAction,
    ],
  },
  {
    description:
      "Changes an automation's keywords, match mode, DM or comment reply actions, publicReplyPolicy, or repeat policy. Needs inbox:reply.",
  },
) {}
