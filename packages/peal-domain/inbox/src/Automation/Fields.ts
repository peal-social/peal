import * as Schema from "effect/Schema";
import {
  AudienceFilter,
  AutomationSideEffect,
  AutomationTrigger,
  CommentReplyAction,
  DmAction,
  PublicReplyPolicy,
  RepeatPolicy,
} from "./Actions.ts";
import { MatchMode } from "./Keywords.ts";

/** Optional matching, repeat, audience, side-effect, and trigger fields shared by automation schemas. */
export const automationPolicyFields = {
  publicReplyPolicy: Schema.optionalKey(PublicReplyPolicy),
  matchMode: Schema.optionalKey(MatchMode),
  repeatPolicy: Schema.optionalKey(RepeatPolicy),
  audience: Schema.optionalKey(AudienceFilter),
  actions: AutomationSideEffect.pipe(Schema.Array, Schema.optionalKey),
  alsoMatchInDms: Schema.optionalKey(Schema.Boolean),
  triggers: AutomationTrigger.pipe(Schema.Array, Schema.optionalKey),
};

/** Optional DM, comment reply, and policy fields on automation state, listings, events, and updates. */
export const automationActionFields = {
  dm: Schema.NullOr(DmAction).pipe(Schema.optionalKey),
  commentReply: Schema.NullOr(CommentReplyAction).pipe(Schema.optionalKey),
  ...automationPolicyFields,
};
