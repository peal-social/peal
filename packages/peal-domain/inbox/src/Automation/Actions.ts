import * as Schema from "effect/Schema";
import { checkText, privateReplyRefusal } from "../Comment/Comment.aggregate.ts";
import { ReplyEmpty } from "../Comment/ReplyEmpty.rejection.ts";
import type { ReplyTooLong } from "../Comment/ReplyTooLong.rejection.ts";
import {
  likeCommentAllowed,
  moderationAllowed,
  type Platform,
  privateRepliesAllowed,
} from "../Platform.ts";
import { DmNotSupported } from "./DmNotSupported.rejection.ts";
import { DmButton, DmCard, DmQuickReply, DmRichPayload } from "./DmPayload.ts";
import { InvalidAutomationAction } from "./InvalidAutomationAction.rejection.ts";

export { DmButton, DmCard, DmQuickReply, DmRichPayload };

/**
 * When a public comment reply is posted alongside an automated DM:
 * - `after_dm`: post the public reply only after the DM is confirmed sent
 * - `always`: post the public reply immediately (and DM if configured)
 * - `never`: send only the DM, no public comment reply
 */
export const PublicReplyPolicy = Schema.Literals(["after_dm", "always", "never"]);
export type PublicReplyPolicy = typeof PublicReplyPolicy.Type;

/** Who qualifies for this automation: everyone (`all`) or Instagram followers only (`followers_only`). */
export const AudienceFilter = Schema.Literals(["all", "followers_only"]);
export type AudienceFilter = typeof AudienceFilter.Type;

/** Optional side-effect actions executed on the triggering comment when an automation fires. */
export const AutomationSideEffect = Schema.Literals(["like", "hide"]);
export type AutomationSideEffect = typeof AutomationSideEffect.Type;

/**
 * Trigger events that can fire a comment automation:
 * - `comment`: post comments on any automation-enabled platform (default)
 * - `story_reply`: Instagram Story replies (Instagram only; answered via DM)
 * - `story_mention`: Instagram Story mentions (Instagram only; answered via DM)
 * - `live_comment`: Instagram Live video comments (Instagram only)
 */
export const AutomationTrigger = Schema.Literals([
  "comment",
  "story_reply",
  "story_mention",
  "live_comment",
]);
export type AutomationTrigger = typeof AutomationTrigger.Type;

export const defaultTriggers: ReadonlyArray<AutomationTrigger> = ["comment"];

export const instagramOnlyTrigger = (trigger: AutomationTrigger): boolean => trigger !== "comment";

/** The most variations one automation's public comment reply may hold. */
export const maxReplyVariations = 20;

/** The longest cooldown window in hours (365 days). */
export const maxCooldownHours = 24 * 365;

/** Meta Send API limits for rich DM attachments. */
export const maxDmButtons = 3;
export const maxDmQuickReplies = 13;
export const maxDmCards = 10;
export const maxDmButtonTitleLength = 20;
export const maxDmPayloadLength = 1000;
export const maxDmCardTitleLength = 80;
export const maxDmCardSubtitleLength = 80;

/**
 * How often the same commenter may be answered by one automation:
 * - `Once`: at most once per person (default)
 * - `Cooldown`: again after `hours` have passed since the last answer
 * - `Always`: every matching comment (still once per comment and within daily caps)
 */
export const RepeatPolicy = Schema.Union([
  Schema.TaggedStruct("Once", {}),
  Schema.TaggedStruct("Cooldown", {
    hours: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: maxCooldownHours })),
  }),
  Schema.TaggedStruct("Always", {}),
]);
export type RepeatPolicy = typeof RepeatPolicy.Type;

/** Automated direct-message action sent as a Meta private reply or DM response. */
export const DmAction = Schema.Struct({
  message: Schema.String,
  buttons: DmButton.pipe(Schema.Array, Schema.optionalKey),
  quickReplies: DmQuickReply.pipe(Schema.Array, Schema.optionalKey),
  cards: DmCard.pipe(Schema.Array, Schema.optionalKey),
});
export type DmAction = typeof DmAction.Type;

/** Public comment reply action with one or more variations to avoid repetitive spam. */
export const CommentReplyAction = Schema.Struct({
  variations: Schema.Array(Schema.String),
});
export type CommentReplyAction = typeof CommentReplyAction.Type;

/** Extracts the interactive rich payload of a `DmAction`, or `undefined` for plain text DMs. */
export const dmRichPayloadOf = (dm: DmAction): DmRichPayload | undefined => {
  const hasButtons = dm.buttons !== undefined && dm.buttons.length > 0;
  const hasQuickReplies = dm.quickReplies !== undefined && dm.quickReplies.length > 0;
  const hasCards = dm.cards !== undefined && dm.cards.length > 0;
  if (!hasButtons && !hasQuickReplies && !hasCards) return undefined;
  return {
    ...(hasButtons ? { buttons: dm.buttons } : {}),
    ...(hasQuickReplies ? { quickReplies: dm.quickReplies } : {}),
    ...(hasCards ? { cards: dm.cards } : {}),
  };
};

export interface ResolvedActions {
  readonly dm: DmAction | null;
  readonly commentReply: CommentReplyAction | null;
  readonly publicReplyPolicy: PublicReplyPolicy;
  readonly audience: AudienceFilter;
  readonly actions: ReadonlyArray<AutomationSideEffect>;
  readonly alsoMatchInDms: boolean;
  readonly triggers: ReadonlyArray<AutomationTrigger>;
  /** First public reply variation for legacy readers, or empty string for DM-only rules. */
  readonly reply: string;
}

export type ActionValidationError =
  | ReplyEmpty
  | ReplyTooLong
  | DmNotSupported
  | InvalidAutomationAction;

const isHttpUrl = (value: string): boolean => /^https?:\/\/[^\s]+$/u.test(value);

const validateButtons = (buttons: ReadonlyArray<DmButton>): InvalidAutomationAction | undefined => {
  if (buttons.length > maxDmButtons) {
    return InvalidAutomationAction.make({ problem: "tooManyButtons" });
  }
  for (const button of buttons) {
    const title = button.title.trim();
    if (title.length === 0 || title.length > maxDmButtonTitleLength) {
      return InvalidAutomationAction.make({ problem: "invalidButton" });
    }
    if (button.type === "url") {
      if (!isHttpUrl(button.url)) {
        return InvalidAutomationAction.make({ problem: "invalidButton" });
      }
    } else if (button.payload.trim().length === 0 || button.payload.length > maxDmPayloadLength) {
      return InvalidAutomationAction.make({ problem: "invalidButton" });
    }
  }
  return undefined;
};

const validateRichDm = (dm: DmAction): InvalidAutomationAction | undefined => {
  const buttons = dm.buttons ?? [];
  const quickReplies = dm.quickReplies ?? [];
  const cards = dm.cards ?? [];

  if (buttons.length > 0 && cards.length > 0) {
    return InvalidAutomationAction.make({ problem: "buttonsAndCardsMutuallyExclusive" });
  }

  if (buttons.length > 0) {
    const buttonErr = validateButtons(buttons);
    if (buttonErr !== undefined) return buttonErr;
  }

  if (quickReplies.length > maxDmQuickReplies) {
    return InvalidAutomationAction.make({ problem: "tooManyQuickReplies" });
  }
  for (const qr of quickReplies) {
    const title = qr.title.trim();
    if (
      title.length === 0 ||
      title.length > maxDmButtonTitleLength ||
      qr.payload.trim().length === 0 ||
      qr.payload.length > maxDmPayloadLength
    ) {
      return InvalidAutomationAction.make({ problem: "invalidQuickReply" });
    }
  }

  if (cards.length > maxDmCards) {
    return InvalidAutomationAction.make({ problem: "tooManyCards" });
  }
  for (const card of cards) {
    const title = card.title.trim();
    if (title.length === 0 || title.length > maxDmCardTitleLength) {
      return InvalidAutomationAction.make({ problem: "invalidCard" });
    }
    if (
      card.subtitle !== undefined &&
      card.subtitle !== null &&
      card.subtitle.length > maxDmCardSubtitleLength
    ) {
      return InvalidAutomationAction.make({ problem: "invalidCard" });
    }
    if (card.imageUrl !== undefined && card.imageUrl !== null && !isHttpUrl(card.imageUrl)) {
      return InvalidAutomationAction.make({ problem: "invalidCard" });
    }
    if (card.defaultUrl !== undefined && card.defaultUrl !== null && !isHttpUrl(card.defaultUrl)) {
      return InvalidAutomationAction.make({ problem: "invalidCard" });
    }
    if (card.buttons !== undefined && card.buttons.length > 0) {
      const cardButtonErr = validateButtons(card.buttons);
      if (cardButtonErr !== undefined) return cardButtonErr;
    }
  }

  return undefined;
};

/**
 * Normalizes legacy `reply` and modern `dm` / `commentReply` / `publicReplyPolicy` /
 * `audience` / `actions` / `alsoMatchInDms` fields into one consistent configuration
 * and checks every platform and content rule.
 */
export const resolveAndValidateActions = (input: {
  readonly reply?: string | undefined;
  readonly dm?: DmAction | null | undefined;
  readonly commentReply?: CommentReplyAction | null | undefined;
  readonly publicReplyPolicy?: PublicReplyPolicy | undefined;
  readonly audience?: AudienceFilter | undefined;
  readonly actions?: ReadonlyArray<AutomationSideEffect> | undefined;
  readonly alsoMatchInDms?: boolean | undefined;
  readonly triggers?: ReadonlyArray<AutomationTrigger> | undefined;
  readonly platform: Platform | null;
}):
  | { readonly ok: true; readonly value: ResolvedActions }
  | { readonly ok: false; readonly error: ActionValidationError } => {
  const dm = input.dm ?? null;
  let commentReply: CommentReplyAction | null = null;
  if (input.commentReply !== undefined) {
    commentReply = input.commentReply;
  } else if (input.reply !== undefined) {
    commentReply = { variations: [input.reply] };
  }
  const audience: AudienceFilter = input.audience ?? "all";
  const actions: ReadonlyArray<AutomationSideEffect> =
    input.actions === undefined ? [] : [...new Set(input.actions)];
  const alsoMatchInDms = input.alsoMatchInDms ?? false;
  const triggers: ReadonlyArray<AutomationTrigger> =
    input.triggers === undefined ? defaultTriggers : [...new Set(input.triggers)];

  if (triggers.length === 0) {
    return { ok: false, error: InvalidAutomationAction.make({ problem: "emptyTriggers" }) };
  }
  if (
    input.platform !== null &&
    input.platform !== "instagram" &&
    triggers.some(instagramOnlyTrigger)
  ) {
    return {
      ok: false,
      error: InvalidAutomationAction.make({ problem: "triggerInstagramOnly" }),
    };
  }
  const hasCommentTrigger = triggers.includes("comment") || triggers.includes("live_comment");
  const hasStoryTrigger = triggers.includes("story_reply") || triggers.includes("story_mention");
  if (hasStoryTrigger && dm === null) {
    if (input.platform !== null && !privateRepliesAllowed(input.platform)) {
      return { ok: false, error: DmNotSupported.make({ platform: input.platform }) };
    }
    if (!hasCommentTrigger) {
      return {
        ok: false,
        error: InvalidAutomationAction.make({ problem: "storyTriggerRequiresDm" }),
      };
    }
  }

  if (dm === null && commentReply === null) {
    return { ok: false, error: ReplyEmpty.make() };
  }

  let publicReplyPolicy: PublicReplyPolicy;
  if (input.publicReplyPolicy !== undefined) {
    publicReplyPolicy = input.publicReplyPolicy;
  } else if (dm === null) {
    publicReplyPolicy = "always";
  } else {
    publicReplyPolicy = commentReply !== null ? "after_dm" : "never";
  }

  if (
    (dm !== null || alsoMatchInDms) &&
    input.platform !== null &&
    !privateRepliesAllowed(input.platform)
  ) {
    return { ok: false, error: DmNotSupported.make({ platform: input.platform }) };
  }

  if (alsoMatchInDms && dm === null) {
    return {
      ok: false,
      error: InvalidAutomationAction.make({ problem: "alsoMatchInDmsRequiresDm" }),
    };
  }

  if (audience === "followers_only" && input.platform !== null && input.platform !== "instagram") {
    return {
      ok: false,
      error: InvalidAutomationAction.make({ problem: "followerGateInstagramOnly" }),
    };
  }

  if (input.platform !== null) {
    for (const sideEffect of actions) {
      if (sideEffect === "like" && !likeCommentAllowed(input.platform)) {
        return {
          ok: false,
          error: InvalidAutomationAction.make({ problem: "sideEffectNotSupported" }),
        };
      }
      if (sideEffect === "hide" && !moderationAllowed(input.platform, "hide")) {
        return {
          ok: false,
          error: InvalidAutomationAction.make({ problem: "sideEffectNotSupported" }),
        };
      }
    }
  }

  if (dm !== null) {
    const dmRefused = privateReplyRefusal(dm.message, input.platform ?? "facebook");
    if (dmRefused !== undefined) return { ok: false, error: dmRefused };
    const richErr = validateRichDm(dm);
    if (richErr !== undefined) return { ok: false, error: richErr };
  }

  if (commentReply !== null) {
    if (commentReply.variations.length === 0) {
      return { ok: false, error: ReplyEmpty.make() };
    }
    if (commentReply.variations.length > maxReplyVariations) {
      return {
        ok: false,
        error: InvalidAutomationAction.make({ problem: "tooManyVariations" }),
      };
    }
    for (const variation of commentReply.variations) {
      const refused = checkText(variation, null);
      if (refused !== undefined) return { ok: false, error: refused };
    }
  }

  if (publicReplyPolicy === "after_dm" && (dm === null || commentReply === null)) {
    return {
      ok: false,
      error: InvalidAutomationAction.make({ problem: "afterDmRequiresDmAndReply" }),
    };
  }
  if (publicReplyPolicy === "always" && commentReply === null) {
    return {
      ok: false,
      error: InvalidAutomationAction.make({ problem: "replyPolicyRequiresCommentReply" }),
    };
  }
  if (publicReplyPolicy === "never" && dm === null) {
    return {
      ok: false,
      error: InvalidAutomationAction.make({ problem: "neverPolicyRequiresDm" }),
    };
  }

  return {
    ok: true,
    value: {
      dm,
      commentReply,
      publicReplyPolicy,
      audience,
      actions,
      alsoMatchInDms,
      triggers,
      reply: commentReply?.variations[0] ?? "",
    },
  };
};
