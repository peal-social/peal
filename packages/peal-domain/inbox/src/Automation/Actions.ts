import * as Schema from "effect/Schema";
import { checkText, privateReplyRefusal } from "../Comment/Comment.aggregate.ts";
import { ReplyEmpty } from "../Comment/ReplyEmpty.rejection.ts";
import type { ReplyTooLong } from "../Comment/ReplyTooLong.rejection.ts";
import { type Platform, privateRepliesAllowed } from "../Platform.ts";
import { DmNotSupported } from "./DmNotSupported.rejection.ts";
import { InvalidAutomationAction } from "./InvalidAutomationAction.rejection.ts";

/**
 * When a public comment reply is posted alongside an automated DM:
 * - `after_dm`: post the public reply only after the DM is confirmed sent
 * - `always`: post the public reply immediately (and DM if configured)
 * - `never`: send only the DM, no public comment reply
 */
export const PublicReplyPolicy = Schema.Literals(["after_dm", "always", "never"]);
export type PublicReplyPolicy = typeof PublicReplyPolicy.Type;

/** The most variations one automation's public comment reply may hold. */
export const maxReplyVariations = 20;

/** The longest cooldown window in hours (365 days). */
export const maxCooldownHours = 24 * 365;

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

/** Automated direct-message action sent as a Meta private reply. */
export const DmAction = Schema.Struct({
  message: Schema.String,
});
export type DmAction = typeof DmAction.Type;

/** Public comment reply action with one or more variations to avoid repetitive spam. */
export const CommentReplyAction = Schema.Struct({
  variations: Schema.Array(Schema.String),
});
export type CommentReplyAction = typeof CommentReplyAction.Type;

export interface ResolvedActions {
  readonly dm: DmAction | null;
  readonly commentReply: CommentReplyAction | null;
  readonly publicReplyPolicy: PublicReplyPolicy;
  /** First public reply variation for legacy readers, or empty string for DM-only rules. */
  readonly reply: string;
}

export type ActionValidationError =
  | ReplyEmpty
  | ReplyTooLong
  | DmNotSupported
  | InvalidAutomationAction;

/**
 * Normalizes legacy `reply` and modern `dm` / `commentReply` / `publicReplyPolicy`
 * fields into one consistent action configuration and checks every platform and
 * content rule.
 */
export const resolveAndValidateActions = (input: {
  readonly reply?: string | undefined;
  readonly dm?: DmAction | null | undefined;
  readonly commentReply?: CommentReplyAction | null | undefined;
  readonly publicReplyPolicy?: PublicReplyPolicy | undefined;
  readonly platform: Platform | null;
}):
  | { readonly ok: true; readonly value: ResolvedActions }
  | { readonly ok: false; readonly error: ActionValidationError } => {
  const dm = input.dm ?? null;
  const commentReply =
    input.commentReply !== undefined
      ? input.commentReply
      : input.reply !== undefined
        ? { variations: [input.reply] }
        : null;

  if (dm === null && commentReply === null) {
    return { ok: false, error: ReplyEmpty.make() };
  }

  const publicReplyPolicy: PublicReplyPolicy =
    input.publicReplyPolicy ??
    (dm !== null ? (commentReply !== null ? "after_dm" : "never") : "always");

  if (dm !== null && input.platform !== null && !privateRepliesAllowed(input.platform)) {
    return { ok: false, error: DmNotSupported.make({ platform: input.platform }) };
  }

  if (dm !== null) {
    const dmRefused = privateReplyRefusal(dm.message, input.platform ?? "facebook");
    if (dmRefused !== undefined) return { ok: false, error: dmRefused };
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
      reply: commentReply?.variations[0] ?? "",
    },
  };
};
