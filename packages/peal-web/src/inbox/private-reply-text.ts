import { maxMessageLength } from "peal-domain-inbox/Conversation/Message";
import type { Platform } from "peal-domain-inbox/Platform";
import { measureText } from "peal-domain-publishing/Rules/PostText";

import type { ReplyFit } from "./reply-text.ts";

/**
 * What Meta takes in one private reply: Messenger's characters, and
 * Instagram's bytes.
 */
export const privateReplyLimits = {
  facebook: { maximum: 2000, unit: "utf16Units" },
  instagram: { maximum: 1000, unit: "utf8Bytes" },
} as const;

// What the private reply's box tells while a member writes: the text,
// counted as its platform counts a message. The server checks again.

/**
 * How `text` fits a private reply on `platform`: Instagram's bytes or
 * Messenger's characters, and the longest message the API takes,
 * whichever is closer.
 */
export const privateReplyFit = (platform: Platform, text: string): ReplyFit => {
  const written = text.trim();

  const limits = [
    { maximum: maxMessageLength, unit: "utf16Units" as const },
    ...(platform === "facebook" || platform === "instagram"
      ? [privateReplyLimits[platform]]
      : []),
  ];

  const [tightest] = limits
    .map(({ maximum, unit }) => {
      const length = measureText(text, unit);

      return { length, maximum, remaining: maximum - length, unit };
    })
    .toSorted((left, right) => left.remaining - right.remaining);

  return {
    empty: written === "",
    length: tightest?.length ?? 0,
    maximum: tightest?.maximum ?? maxMessageLength,
    mention: null,
    outgoing: written,
    remaining: tightest?.remaining ?? maxMessageLength,
    unit: tightest?.unit ?? "utf16Units",
  };
};
