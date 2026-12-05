import * as Schema from "effect/Schema";
import { MediaAssetId } from "peal-domain-shared/MediaAsset.id";
import type { Platform } from "../Platform.ts";
import { PayloadNotSupported } from "./PayloadNotSupported.rejection.ts";

/** Supported direct message attachment categories. */
export const MessageAttachmentType = Schema.Literals(["image", "video", "audio", "file"]);
export type MessageAttachmentType = typeof MessageAttachmentType.Type;

/** Outbound attachment reference: either a Peal media library asset (`mediaId`) or a public HTTPS URL (`attachmentUrl`). */
export const OutgoingAttachment = Schema.Struct({
  type: MessageAttachmentType,
  mediaId: Schema.optionalKey(MediaAssetId),
  attachmentUrl: Schema.optionalKey(Schema.String),
  filename: Schema.optionalKey(Schema.String),
});
export type OutgoingAttachment = typeof OutgoingAttachment.Type;

/** Inbound attachment metadata captured on a received direct message (never emitted in webhooks). */
export const InboundAttachment = Schema.Struct({
  index: Schema.Int,
  type: MessageAttachmentType,
  platformAttachmentId: Schema.NullOr(Schema.String),
  url: Schema.NullOr(Schema.String),
  mimeType: Schema.NullOr(Schema.String),
  filename: Schema.NullOr(Schema.String),
  size: Schema.NullOr(Schema.Int),
});
export type InboundAttachment = typeof InboundAttachment.Type;

/** An interactive button on a direct message or card (URL, postback, or phone on Facebook). */
export const MessageButton = Schema.Union([
  Schema.Struct({
    type: Schema.Literal("url"),
    title: Schema.String,
    url: Schema.String,
  }),
  Schema.Struct({
    type: Schema.Literal("postback"),
    title: Schema.String,
    payload: Schema.String,
  }),
  Schema.Struct({
    type: Schema.Literal("phone"),
    title: Schema.String,
    phoneNumber: Schema.String,
  }),
]);
export type MessageButton = typeof MessageButton.Type;

/** A quick reply suggestion chip shown to the recipient (1–13 on Instagram & Facebook). */
export const QuickReply = Schema.Struct({
  title: Schema.String,
  payload: Schema.String,
  imageUrl: Schema.optionalKey(Schema.String),
});
export type QuickReply = typeof QuickReply.Type;

/** One card in a carousel / generic template (1–10 on Instagram & Facebook). */
export const MessageCard = Schema.Struct({
  title: Schema.String,
  subtitle: Schema.optionalKey(Schema.String),
  imageUrl: Schema.optionalKey(Schema.String),
  defaultActionUrl: Schema.optionalKey(Schema.String),
  buttons: MessageButton.pipe(Schema.Array, Schema.optionalKey),
});
export type MessageCard = typeof MessageCard.Type;

/** One parameter inside a structured message template component. */
export const MessageTemplateParameter = Schema.Struct({
  type: Schema.Literals(["text", "image", "video", "document", "currency", "date_time"]),
  text: Schema.optionalKey(Schema.String),
  url: Schema.optionalKey(Schema.String),
});
export type MessageTemplateParameter = typeof MessageTemplateParameter.Type;

/** One component inside an approved message template (`header`, `body`, or `button`). */
export const MessageTemplateComponent = Schema.Struct({
  type: Schema.Literals(["header", "body", "button"]),
  subType: Schema.optionalKey(Schema.Literals(["quick_reply", "url"])),
  index: Schema.optionalKey(Schema.Int),
  parameters: MessageTemplateParameter.pipe(Schema.Array, Schema.optionalKey),
});
export type MessageTemplateComponent = typeof MessageTemplateComponent.Type;

/** Approved template payload for platforms requiring templates outside customer service windows (WhatsApp). */
export const MessageTemplate = Schema.Struct({
  name: Schema.String,
  language: Schema.String,
  components: MessageTemplateComponent.pipe(Schema.Array, Schema.optionalKey),
});
export type MessageTemplate = typeof MessageTemplate.Type;

/** Rich direct message payload fields shared by commands, views, and adapters. */
export interface RichMessagePayload {
  readonly attachments?: ReadonlyArray<OutgoingAttachment> | undefined;
  readonly buttons?: ReadonlyArray<MessageButton> | undefined;
  readonly quickReplies?: ReadonlyArray<QuickReply> | undefined;
  readonly cards?: ReadonlyArray<MessageCard> | undefined;
  readonly template?: MessageTemplate | undefined;
}

export const maxButtons = 3;
export const maxQuickReplies = 13;
export const maxCards = 10;
export const maxButtonTitleLength = 20;
export const maxQuickReplyTitleLength = 20;
export const maxCardTitleLength = 80;
export const maxCardSubtitleLength = 80;
export const maxPayloadLength = 1_000;

const isHttpsUrl = (raw: string): boolean => {
  try {
    const parsed = new URL(raw);
    return parsed.protocol === "https:" && parsed.username === "" && parsed.password === "";
  } catch {
    return false;
  }
};

const attachmentKindsByPlatform: Partial<Record<Platform, ReadonlyArray<MessageAttachmentType>>> = {
  facebook: ["image", "video", "audio", "file"],
  instagram: ["image", "video", "audio"],
  whatsapp: ["image", "video", "audio", "file"],
  mastodon: ["image", "video", "audio"],
  bluesky: ["image"],
  telegram: ["image", "video", "audio", "file"],
  x: ["image", "video"],
  tiktok: ["image"],
  slack: ["image", "video", "audio", "file"],
};

const supportsInteractive = (platform: Platform): boolean =>
  platform === "facebook" || platform === "instagram" || platform === "whatsapp";

const validateButtons = (
  platform: Platform,
  buttons: ReadonlyArray<MessageButton>,
  context: "buttons" | "card",
): PayloadNotSupported | undefined => {
  if (buttons.length === 0 || buttons.length > maxButtons) {
    return PayloadNotSupported.make({
      platform,
      reason: `${context === "card" ? "Each card" : "buttons"} must include between 1 and ${maxButtons} buttons.`,
    });
  }
  for (const button of buttons) {
    const title = button.title.trim();
    if (title.length === 0 || title.length > maxButtonTitleLength) {
      return PayloadNotSupported.make({
        platform,
        reason: `Button titles must be 1 to ${maxButtonTitleLength} characters.`,
      });
    }
    if (button.type === "phone") {
      if (platform !== "facebook") {
        return PayloadNotSupported.make({
          platform,
          reason: `Phone buttons are only supported on Facebook Messenger, not ${platform}.`,
        });
      }
      if (!/^\+[1-9]\d{6,14}$/u.test(button.phoneNumber.trim())) {
        return PayloadNotSupported.make({
          platform,
          reason: "Phone button numbers must be in E.164 format (e.g. +14155550100).",
        });
      }
    } else if (button.type === "url") {
      if (platform === "whatsapp") {
        return PayloadNotSupported.make({
          platform,
          reason:
            "WhatsApp interactive buttons only support `postback` reply buttons; use a template for URL buttons.",
        });
      }
      if (!isHttpsUrl(button.url)) {
        return PayloadNotSupported.make({
          platform,
          reason: "Button URLs must be valid public HTTPS URLs.",
        });
      }
    } else {
      const payload = button.payload.trim();
      if (payload.length === 0 || payload.length > maxPayloadLength) {
        return PayloadNotSupported.make({
          platform,
          reason: `Postback button payloads must be 1 to ${maxPayloadLength} characters.`,
        });
      }
    }
  }
  return undefined;
};

/** Whether the payload carries non-text content (media attachments, template cards, or an approved template). */
export const hasRichContent = (payload: RichMessagePayload | undefined): boolean =>
  (payload?.attachments !== undefined && payload.attachments.length > 0) ||
  (payload?.cards !== undefined && payload.cards.length > 0) ||
  payload?.template !== undefined;

/**
 * Strictly validates attachments, buttons, quick replies, and cards against the
 * target platform's Messaging API rules. Returns `PayloadNotSupported` (HTTP 400)
 * on any violation, or `undefined` when valid.
 */
export const validateRichPayload = (
  platform: Platform,
  text: string,
  payload: RichMessagePayload | undefined,
): PayloadNotSupported | undefined => {
  if (payload === undefined) return undefined;
  const attachments = payload.attachments ?? [];
  const buttons = payload.buttons ?? [];
  const quickReplies = payload.quickReplies ?? [];
  const cards = payload.cards ?? [];
  const template = payload.template;

  const hasAttachments = attachments.length > 0;
  const hasButtons = buttons.length > 0;
  const hasQuickReplies = quickReplies.length > 0;
  const hasCards = cards.length > 0;
  const hasTemplate = template !== undefined;

  if (!hasAttachments && !hasButtons && !hasQuickReplies && !hasCards && !hasTemplate) {
    return undefined;
  }

  if (hasTemplate) {
    if (platform !== "whatsapp") {
      return PayloadNotSupported.make({
        platform,
        reason: `Approved message templates are not supported on ${platform}.`,
      });
    }
    if (template.name.trim().length === 0 || template.language.trim().length === 0) {
      return PayloadNotSupported.make({
        platform,
        reason: "Message `template` requires non-empty `name` and `language`.",
      });
    }
    if (hasAttachments || hasButtons || hasQuickReplies || hasCards || text.trim().length > 0) {
      return PayloadNotSupported.make({
        platform,
        reason:
          "WhatsApp template messages cannot be combined with free-form `text`, `attachments`, `buttons`, `quickReplies`, or `cards`.",
      });
    }
    return undefined;
  }

  if (hasAttachments) {
    const allowedKinds = attachmentKindsByPlatform[platform] ?? [];
    if (allowedKinds.length === 0) {
      return PayloadNotSupported.make({
        platform,
        reason: `Attachments are not supported on ${platform}.`,
      });
    }
    if (
      (platform === "facebook" || platform === "instagram" || platform === "whatsapp") &&
      attachments.length > 1
    ) {
      return PayloadNotSupported.make({
        platform,
        reason: `${platform} accepts at most 1 media attachment per direct message.`,
      });
    }
    if ((platform === "facebook" || platform === "instagram") && text.trim().length > 0) {
      return PayloadNotSupported.make({
        platform,
        reason: `${platform} Send API cannot combine text and media attachments in one message; send them separately or use cards.`,
      });
    }
    if (hasButtons || hasCards) {
      return PayloadNotSupported.make({
        platform,
        reason:
          "Cannot combine media attachments with interactive buttons or cards in one message.",
      });
    }
    for (const attachment of attachments) {
      if (!allowedKinds.includes(attachment.type)) {
        return PayloadNotSupported.make({
          platform,
          reason: `Attachment type "${attachment.type}" is not supported on ${platform}. Allowed: ${allowedKinds.join(", ")}.`,
        });
      }
      const hasMediaId = attachment.mediaId !== undefined;
      const hasUrl = attachment.attachmentUrl !== undefined;
      if (hasMediaId === hasUrl) {
        return PayloadNotSupported.make({
          platform,
          reason: "Each attachment must specify exactly one of `mediaId` or `attachmentUrl`.",
        });
      }
      if (attachment.attachmentUrl !== undefined && !isHttpsUrl(attachment.attachmentUrl)) {
        return PayloadNotSupported.make({
          platform,
          reason:
            "Attachment `attachmentUrl` must be a valid public HTTPS URL without credentials.",
        });
      }
    }
  }

  if (hasButtons && hasCards) {
    return PayloadNotSupported.make({
      platform,
      reason: "Cannot combine top-level `buttons` and `cards` in the same message.",
    });
  }

  if (hasButtons) {
    if (!supportsInteractive(platform)) {
      return PayloadNotSupported.make({
        platform,
        reason: `Interactive buttons are only supported on Instagram and Facebook, not ${platform}.`,
      });
    }
    if (text.trim().length === 0) {
      return PayloadNotSupported.make({
        platform,
        reason: "Messages with `buttons` require non-empty `text`.",
      });
    }
    const err = validateButtons(platform, buttons, "buttons");
    if (err !== undefined) return err;
  }

  if (hasCards) {
    if (platform !== "facebook" && platform !== "instagram") {
      return PayloadNotSupported.make({
        platform,
        reason: `Interactive cards are only supported on Instagram and Facebook, not ${platform}.`,
      });
    }
    if (text.trim().length > 0) {
      return PayloadNotSupported.make({
        platform,
        reason:
          "Generic template `cards` cannot be combined with top-level `text`; put copy in each card's `title` and `subtitle`.",
      });
    }
    if (cards.length > maxCards) {
      return PayloadNotSupported.make({
        platform,
        reason: `A message may include at most ${maxCards} cards.`,
      });
    }
    for (const card of cards) {
      const title = card.title.trim();
      if (title.length === 0 || title.length > maxCardTitleLength) {
        return PayloadNotSupported.make({
          platform,
          reason: `Card titles must be 1 to ${maxCardTitleLength} characters.`,
        });
      }
      if (card.subtitle !== undefined && card.subtitle.length > maxCardSubtitleLength) {
        return PayloadNotSupported.make({
          platform,
          reason: `Card subtitles must be at most ${maxCardSubtitleLength} characters.`,
        });
      }
      if (card.imageUrl !== undefined && !isHttpsUrl(card.imageUrl)) {
        return PayloadNotSupported.make({
          platform,
          reason: "Card `imageUrl` must be a valid public HTTPS URL.",
        });
      }
      if (card.defaultActionUrl !== undefined && !isHttpsUrl(card.defaultActionUrl)) {
        return PayloadNotSupported.make({
          platform,
          reason: "Card `defaultActionUrl` must be a valid public HTTPS URL.",
        });
      }
      if (card.buttons !== undefined && card.buttons.length > 0) {
        const err = validateButtons(platform, card.buttons, "card");
        if (err !== undefined) return err;
      }
    }
  }

  if (hasQuickReplies) {
    if (!supportsInteractive(platform)) {
      return PayloadNotSupported.make({
        platform,
        reason: `Quick replies are only supported on Instagram, Facebook, and WhatsApp, not ${platform}.`,
      });
    }
    const maxQr = platform === "whatsapp" ? 10 : maxQuickReplies;
    if (quickReplies.length > maxQr) {
      return PayloadNotSupported.make({
        platform,
        reason: `A message on ${platform} may include at most ${maxQr} quick replies.`,
      });
    }
    if (!hasAttachments && !hasButtons && !hasCards && text.trim().length === 0) {
      return PayloadNotSupported.make({
        platform,
        reason: "Quick replies must accompany non-empty `text`, an attachment, buttons, or cards.",
      });
    }
    for (const reply of quickReplies) {
      const title = reply.title.trim();
      if (title.length === 0 || title.length > maxQuickReplyTitleLength) {
        return PayloadNotSupported.make({
          platform,
          reason: `Quick reply titles must be 1 to ${maxQuickReplyTitleLength} characters.`,
        });
      }
      const qrPayload = reply.payload.trim();
      if (qrPayload.length === 0 || qrPayload.length > maxPayloadLength) {
        return PayloadNotSupported.make({
          platform,
          reason: `Quick reply payloads must be 1 to ${maxPayloadLength} characters.`,
        });
      }
      if (reply.imageUrl !== undefined && !isHttpsUrl(reply.imageUrl)) {
        return PayloadNotSupported.make({
          platform,
          reason: "Quick reply `imageUrl` must be a valid public HTTPS URL.",
        });
      }
    }
  }

  return undefined;
};
