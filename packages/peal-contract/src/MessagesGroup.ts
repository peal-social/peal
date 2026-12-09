import * as HttpApiEndpoint from "effect/http-api/HttpApiEndpoint";
import * as HttpApiGroup from "effect/http-api/HttpApiGroup";
import * as HttpApiSchema from "effect/http-api/HttpApiSchema";
import * as OpenApi from "effect/http-api/OpenApi";
import * as Schema from "effect/Schema";
import { docsLink, tagLabel } from "./docs-link.ts";
import {
  AttachmentNotFound,
  commandHeaders,
  ConsentNeeded,
  ConversationNotFound,
  IdempotencyKeyReused,
  InvalidCursor,
  MessageNotFound,
  MessagePending,
  MessagesOff,
  MessagesUnavailable,
  NotUnconfirmed,
  PayloadNotSupported,
  ReplyEmpty,
  ReplyTooLong,
  SocialAccountNotFound,
  WindowClosed,
  workspaceErrors,
  workspaceHeaders,
} from "./Errors.ts";
import { nextCursor, pageQuery } from "./Page.ts";
import { InboxPlatformSchema } from "./platform.ts";
import { notResent } from "./Replay.ts";

// The workspace's direct messaging inbox, `/api/v1/inbox`: list conversations,
// read conversation details and messages, send messages with at-most-once
// delivery and Idempotency-Key deduplication, settle unconfirmed sends, mark
// conversations read, and read unread counts.

/** Default page size for conversations and messages lists, paired with `peal-domain-inbox/Page`. */
export const defaultConversationPageSize = 30;
/** Maximum page size for conversations and messages lists, paired with `peal-domain-inbox/Page`. */
export const maxConversationPageSize = 100;
/** Maximum character length of a direct message across platforms, paired with `peal-domain-inbox/Conversation/Message`. */
export const maxMessageLength = 5_000;
/** Interactive payload limits, paired with `peal-domain-inbox/Conversation/RichPayload`. */
export const maxMessageButtons = 3;
export const maxMessageQuickReplies = 13;
export const maxMessageCards = 10;

export const MessageAttachmentTypeSchema = Schema.Literals([
  "image",
  "video",
  "audio",
  "file",
]).annotate({
  identifier: "MessageAttachmentType",
  description: "Attachment media type: `image`, `video`, `audio`, or `file`.",
});

export const MessageAttachmentInputSchema = Schema.Struct({
  type: MessageAttachmentTypeSchema.annotateKey({
    description: "Attachment type (`image`, `video`, `audio`, or `file`).",
  }),
  mediaId: Schema.optionalKey(
    Schema.String.annotate({
      description: "Peal media library asset id (mutually exclusive with `attachmentUrl`).",
    }),
  ),
  attachmentUrl: Schema.optionalKey(
    Schema.String.annotate({
      description: "Public HTTPS URL to send as an attachment (mutually exclusive with `mediaId`).",
    }),
  ),
  filename: Schema.optionalKey(
    Schema.String.annotate({ description: "Optional display filename for file attachments." }),
  ),
}).annotate({
  identifier: "MessageAttachmentInput",
  description:
    "An attachment to send in a direct message, referencing either a Peal `mediaId` or a public HTTPS `attachmentUrl`.",
});

export const MessageAttachmentSummarySchema = Schema.Struct({
  index: Schema.Int.annotate({
    description: "Zero-based attachment index for resolving via `/attachments/{index}`.",
  }),
  type: MessageAttachmentTypeSchema.annotateKey({
    description: "Attachment media type.",
  }),
  mimeType: Schema.NullOr(Schema.String).annotate({
    description: "MIME type reported by the platform, when available.",
  }),
  filename: Schema.NullOr(Schema.String).annotate({
    description: "Original filename reported by the platform, when available.",
  }),
  size: Schema.NullOr(Schema.Int).annotate({
    description: "Size in bytes when reported by the platform.",
  }),
}).annotate({
  identifier: "MessageAttachmentSummary",
  description: "Metadata for an attachment on an inbound or outbound direct message.",
});

export const ResolvedAttachmentSchema = Schema.Struct({
  index: Schema.Int.annotate({ description: "Zero-based attachment index." }),
  type: MessageAttachmentTypeSchema.annotateKey({
    description: "Attachment media type.",
  }),
  url: Schema.NullOr(Schema.String).annotate({
    description:
      "Download URL resolved from the platform or message cache; null if the platform no longer exposes a URL.",
  }),
  mimeType: Schema.NullOr(Schema.String).annotate({
    description: "MIME type reported by the platform, when available.",
  }),
  filename: Schema.NullOr(Schema.String).annotate({
    description: "Original filename reported by the platform, when available.",
  }),
  size: Schema.NullOr(Schema.Int).annotate({
    description: "Size in bytes when reported by the platform.",
  }),
}).annotate({
  identifier: "ResolvedAttachment",
  description: "Resolved download URL and metadata for a direct message attachment.",
});

export const MessageButtonSchema = Schema.Union([
  Schema.Struct({
    type: Schema.Literal("url"),
    title: Schema.String.annotate({ description: "Button label (1 to 20 characters)." }),
    url: Schema.String.annotate({ description: "Public HTTPS destination URL." }),
  }),
  Schema.Struct({
    type: Schema.Literal("postback"),
    title: Schema.String.annotate({ description: "Button label (1 to 20 characters)." }),
    payload: Schema.String.annotate({
      description: "Developer-defined payload sent back when tapped (1 to 1,000 characters).",
    }),
  }),
  Schema.Struct({
    type: Schema.Literal("phone"),
    title: Schema.String.annotate({ description: "Button label (1 to 20 characters)." }),
    phoneNumber: Schema.String.annotate({
      description: "E.164 phone number (Facebook Messenger only).",
    }),
  }),
]).annotate({
  identifier: "MessageButton",
  description: "An interactive button (`url`, `postback`, or `phone` on Facebook Messenger).",
});

export const QuickReplySchema = Schema.Struct({
  title: Schema.String.annotate({ description: "Quick reply chip label (1 to 20 characters)." }),
  payload: Schema.String.annotate({
    description: "Developer-defined payload returned when tapped (1 to 1,000 characters).",
  }),
  imageUrl: Schema.optionalKey(
    Schema.String.annotate({ description: "Optional public HTTPS icon URL." }),
  ),
}).annotate({
  identifier: "QuickReply",
  description:
    "A quick reply suggestion chip shown to the recipient (1–13 on Instagram & Facebook).",
});

export const MessageCardSchema = Schema.Struct({
  title: Schema.String.annotate({ description: "Card title (1 to 80 characters)." }),
  subtitle: Schema.optionalKey(
    Schema.String.annotate({ description: "Optional card subtitle (up to 80 characters)." }),
  ),
  imageUrl: Schema.optionalKey(
    Schema.String.annotate({ description: "Optional public HTTPS header image URL." }),
  ),
  defaultActionUrl: Schema.optionalKey(
    Schema.String.annotate({
      description: "Optional public HTTPS URL opened when the card itself is tapped.",
    }),
  ),
  buttons: MessageButtonSchema.pipe(
    Schema.Array,
    Schema.annotate({ description: "Up to 3 interactive buttons on this card." }),
    Schema.optionalKey,
  ),
}).annotate({
  identifier: "MessageCard",
  description: "A generic template card in a carousel (1–10 cards on Instagram & Facebook).",
});

export const MessageTemplateParameterSchema = Schema.Struct({
  type: Schema.Literals(["text", "image", "video", "document", "currency", "date_time"]).annotate({
    description: "Template parameter type.",
  }),
  text: Schema.optionalKey(
    Schema.String.annotate({ description: "Text value for `text` parameters." }),
  ),
  url: Schema.optionalKey(
    Schema.String.annotate({
      description: "Public HTTPS media URL for `image`, `video`, or `document` header parameters.",
    }),
  ),
}).annotate({
  identifier: "MessageTemplateParameter",
  description: "One parameter substituted into an approved message template component.",
});

export const MessageTemplateComponentSchema = Schema.Struct({
  type: Schema.Literals(["header", "body", "button"]).annotate({
    description: "Template component section: `header`, `body`, or `button`.",
  }),
  subType: Schema.optionalKey(
    Schema.Literals(["quick_reply", "url"]).annotate({
      description: "Button subtype when `type` is `button`.",
    }),
  ),
  index: Schema.optionalKey(
    Schema.Int.annotate({ description: "Zero-based button index when `type` is `button`." }),
  ),
  parameters: MessageTemplateParameterSchema.pipe(
    Schema.Array,
    Schema.annotate({ description: "Parameter values substituted into this component." }),
    Schema.optionalKey,
  ),
}).annotate({
  identifier: "MessageTemplateComponent",
  description: "One component (`header`, `body`, or `button`) of an approved message template.",
});

export const MessageTemplateSchema = Schema.Struct({
  name: Schema.String.annotate({
    description:
      "Approved template name registered with the platform (for example, WhatsApp Business).",
  }),
  language: Schema.String.annotate({
    description: "BCP-47 / platform language code (for example, `en_US`).",
  }),
  components: MessageTemplateComponentSchema.pipe(
    Schema.Array,
    Schema.annotate({ description: "Optional template parameter components." }),
    Schema.optionalKey,
  ),
}).annotate({
  identifier: "MessageTemplate",
  description:
    "An approved message template required outside customer service windows on platforms like WhatsApp Business.",
});

export const ConversationStatusSchema = Schema.Literals(["active", "archived"]).annotate({
  identifier: "ConversationStatus",
  description: "Lifecycle status of a direct conversation: `active` or `archived`.",
});

export const ConversationFolderSchema = Schema.Literals(["inbox", "requests"]).annotate({
  identifier: "ConversationFolder",
  description:
    "`inbox` for accepted conversations, or `requests` for message requests waiting to be accepted.",
});

export const ConversationParticipantSchema = Schema.Struct({
  platformId: Schema.String.annotate({ description: "The participant's platform identifier." }),
  handle: Schema.String.annotate({
    description: "The participant's public handle (may be empty on platforms without handles).",
  }),
  displayName: Schema.NullOr(Schema.String).annotate({
    description: "The participant's display name, when provided by the platform.",
  }),
}).annotate({
  identifier: "ConversationParticipant",
  description: "Public profile details of another participant in a direct conversation.",
});

export const ReplyWindowStateSchema = Schema.Literals(["open", "until", "shut"]).annotate({
  identifier: "ReplyWindowState",
  description:
    "Reply window state for the caller: `open` (no expiry), `until` (open until `closesAt`), or `shut` (cannot send).",
});

export const ReplyWindowSchema = Schema.Struct({
  state: ReplyWindowStateSchema.annotateKey({
    description: "Whether the social account may currently reply in this conversation.",
  }),
  closesAt: Schema.NullOr(Schema.DateTimeUtc).annotate({
    description: "When the current reply window closes; null when `state` is `open` or `shut`.",
  }),
}).annotate({
  identifier: "ReplyWindow",
  description:
    "Platform reply window for this conversation (for example, Meta's 24-hour customer service window).",
});

export const OutgoingMessageStatusSchema = Schema.Literals([
  "pending",
  "sent",
  "failed",
  "unconfirmed",
]).annotate({
  identifier: "OutgoingMessageStatus",
  description:
    "At-most-once delivery state of a message sent through Peal: `pending`, `sent`, `failed`, or `unconfirmed`.",
});

export const OutgoingMessageSchema = Schema.Struct({
  id: Schema.String.annotate({
    description:
      "URL-safe Peal message identifier (pass as `{messageId}` to `/confirm` when `status` is `unconfirmed`).",
  }),
  text: Schema.String.annotate({ description: "The text queued by the workspace." }),
  status: OutgoingMessageStatusSchema.annotateKey({
    description: "Current delivery status of this outgoing message.",
  }),
  writtenAt: Schema.DateTimeUtc.annotate({ description: "When the message was queued in Peal." }),
  settledAt: Schema.NullOr(Schema.DateTimeUtc).annotate({
    description:
      "When the message settled (`sent`, `failed`, or `unconfirmed`); null while pending.",
  }),
  platformMessageId: Schema.NullOr(Schema.String).annotate({
    description: "Platform message id once sent; null otherwise.",
  }),
  failureReason: Schema.NullOr(Schema.String).annotate({
    description: "Machine-readable failure reason when `status` is `failed`; null otherwise.",
  }),
  unconfirmedReason: Schema.NullOr(Schema.String).annotate({
    description: "Machine-readable doubt reason when `status` is `unconfirmed`; null otherwise.",
  }),
}).annotate({
  identifier: "OutgoingMessage",
  description: "A direct message initiated through Peal and its at-most-once delivery status.",
});

const conversationFields = {
  id: Schema.String.annotate({
    description: "URL-safe conversation identifier for Peal API routes.",
  }),
  platformConversationId: Schema.String.annotate({
    description: "The conversation's raw identifier on the social platform.",
  }),
  socialAccountId: Schema.String.annotate({
    description: "The connected social account participating in this conversation.",
  }),
  platform: InboxPlatformSchema.annotateKey({
    description: "The social or messaging platform the conversation lives on.",
  }),
  status: ConversationStatusSchema.annotateKey({
    description: "Whether the conversation is `active` or `archived`.",
  }),
  folder: ConversationFolderSchema.annotateKey({
    description: "Whether the conversation is in `inbox` or `requests`.",
  }),
  request: Schema.Boolean.annotate({
    description: "True when the platform holds this conversation as a message request.",
  }),
  participants: Schema.Array(ConversationParticipantSchema).annotate({
    description:
      "The other participants in this conversation (excludes the connected social account).",
  }),
  lastMessageAt: Schema.DateTimeUtc.annotate({
    description: "When the most recent message in this conversation was sent.",
  }),
  lastFromOthersAt: Schema.NullOr(Schema.DateTimeUtc).annotate({
    description:
      "When another participant last sent a message; null if nobody else has written yet.",
  }),
  readAt: Schema.NullOr(Schema.DateTimeUtc).annotate({
    description:
      "When a workspace member last marked this conversation read in Peal; null if never marked read.",
  }),
  unread: Schema.Boolean.annotate({
    description: "True when another participant has written since `readAt` (or `readAt` is null).",
  }),
  replyWindow: ReplyWindowSchema.annotateKey({
    description: "Current reply window for this conversation and caller.",
  }),
  canSend: Schema.Boolean.annotate({
    description:
      "True when the connected account can currently send a message in this conversation.",
  }),
};

export const ConversationSchema = Schema.Struct(conversationFields).annotate({
  identifier: "Conversation",
  description: "A direct message conversation on one connected social account.",
});

export const ConversationDetailsSchema = Schema.Struct({
  ...conversationFields,
  outgoingMessages: Schema.Array(OutgoingMessageSchema).annotate({
    description:
      "Outgoing messages initiated through Peal in this conversation and their delivery status.",
  }),
}).annotate({
  identifier: "ConversationDetails",
  description: "A direct conversation with its reply window and Peal outgoing delivery statuses.",
});

export const MessageAccountPartialFailureSchema = Schema.Struct({
  socialAccountId: Schema.String,
  platform: InboxPlatformSchema.annotateKey({
    description: "The social or messaging platform of the affected account.",
  }),
  reason: Schema.Literals(["reconnectNeeded", "disabled"]).annotate({
    description: "Why the account could not be refreshed: `reconnectNeeded` or `disabled`.",
  }),
}).annotate({
  identifier: "MessageAccountPartialFailure",
  description: "A connected account whose direct conversations could not be refreshed.",
});

export const ConversationPageSchema = Schema.Struct({
  items: Schema.Array(ConversationSchema).annotate({
    description: "Direct conversations on this page, most recently active first.",
  }),
  nextCursor,
  partialFailures: Schema.Array(MessageAccountPartialFailureSchema).annotate({
    description:
      "Connected accounts matching the query whose conversations could not be refreshed (for example, reconnect needed or disabled).",
  }),
}).annotate({
  identifier: "ConversationPage",
  description: "One page of direct conversations plus partial-failure metadata.",
});

export const ConversationMessageSchema = Schema.Struct({
  platformMessageId: Schema.String.annotate({
    description: "The message's identifier on the social platform.",
  }),
  fromSocialAccount: Schema.Boolean.annotate({
    description: "True when the connected social account sent this message.",
  }),
  senderId: Schema.NullOr(Schema.String).annotate({
    description: "The sender's platform identifier; null when unavailable.",
  }),
  text: Schema.String.annotate({
    description: "The message text (empty for attachment-only messages).",
  }),
  sentAt: Schema.DateTimeUtc.annotate({
    description: "When the message was sent on the platform.",
  }),
  attachmentCount: Schema.Int.annotate({
    description: "Number of file or media attachments carried by this message.",
  }),
  attachments: Schema.Array(MessageAttachmentSummarySchema).annotate({
    description:
      "Attachment metadata summaries (resolve download URLs via `/attachments/{index}`).",
  }),
}).annotate({
  identifier: "ConversationMessage",
  description: "A message inside a direct conversation.",
});

export const ConversationMessagesPageSchema = Schema.Struct({
  conversation: ConversationSchema.annotateKey({
    description: "The conversation metadata and current reply window.",
  }),
  items: Schema.Array(ConversationMessageSchema).annotate({
    description: "Messages on this page, newest first.",
  }),
  outgoingMessages: Schema.Array(OutgoingMessageSchema).annotate({
    description: "Outgoing messages initiated through Peal and their delivery status.",
  }),
  nextCursor,
}).annotate({
  identifier: "ConversationMessagesPage",
  description: "One page of messages in a direct conversation.",
});

export const SendMessageRequestSchema = Schema.Struct({
  text: Schema.optionalKey(
    Schema.String.check(Schema.isMaxLength(maxMessageLength)).annotate({
      description:
        "The text of the direct message (optional when sending media `attachments`, `cards`, or a `template`).",
    }),
  ),
  attachments: MessageAttachmentInputSchema.pipe(
    Schema.Array,
    Schema.annotate({
      description:
        "Media attachments (`image`, `video`, `audio`, or `file` via `mediaId` or public `attachmentUrl`).",
    }),
    Schema.optionalKey,
  ),
  buttons: MessageButtonSchema.pipe(
    Schema.Array,
    Schema.annotate({
      description:
        "Interactive buttons (1–3 `url` / `postback` on Instagram & Facebook, plus `phone` on Facebook). Requires `text`.",
    }),
    Schema.optionalKey,
  ),
  quickReplies: QuickReplySchema.pipe(
    Schema.Array,
    Schema.annotate({
      description: "Quick reply suggestion chips (1–13 on Instagram & Facebook).",
    }),
    Schema.optionalKey,
  ),
  cards: MessageCardSchema.pipe(
    Schema.Array,
    Schema.annotate({
      description: "Generic template carousel cards (1–10 on Instagram & Facebook).",
    }),
    Schema.optionalKey,
  ),
  /** Approved platform template (WhatsApp Business outside the 24-hour window). */
  template: Schema.optionalKey(MessageTemplateSchema),
}).annotate({
  identifier: "SendMessageRequest",
  description:
    "Request body for sending a text, media, interactive, or template direct message in an existing conversation.",
});

export const CreateConversationRequestSchema = Schema.Struct({
  socialAccountId: Schema.String.annotate({
    description: "The connected social account that will start the conversation.",
  }),
  participantId: Schema.optionalKey(
    Schema.String.annotate({
      description:
        "Recipient's platform identifier (specify `participantId` or `participantUsername`).",
    }),
  ),
  participantUsername: Schema.optionalKey(
    Schema.String.annotate({
      description:
        "Recipient's handle/username (specify `participantId` or `participantUsername`).",
    }),
  ),
  text: Schema.optionalKey(
    Schema.String.check(Schema.isMaxLength(maxMessageLength)).annotate({
      description:
        "Opening message text (optional when sending `attachments`, `cards`, or a `template`).",
    }),
  ),
  attachments: MessageAttachmentInputSchema.pipe(
    Schema.Array,
    Schema.annotate({ description: "Optional media attachments on the opening message." }),
    Schema.optionalKey,
  ),
  buttons: MessageButtonSchema.pipe(
    Schema.Array,
    Schema.annotate({ description: "Optional interactive buttons on the opening message." }),
    Schema.optionalKey,
  ),
  quickReplies: QuickReplySchema.pipe(
    Schema.Array,
    Schema.annotate({ description: "Optional quick reply chips on the opening message." }),
    Schema.optionalKey,
  ),
  cards: MessageCardSchema.pipe(
    Schema.Array,
    Schema.annotate({ description: "Optional generic template cards on the opening message." }),
    Schema.optionalKey,
  ),
  /** Approved message template (required for outbound initiation on WhatsApp Business). */
  template: Schema.optionalKey(MessageTemplateSchema),
}).annotate({
  identifier: "CreateConversationRequest",
  description:
    "Request body for initiating a new outbound direct conversation on platforms that permit cold-start messaging.",
});

export const ConversationCreatedSchema = Schema.Struct({
  conversation: ConversationSchema.annotateKey({
    description: "The newly created or resolved direct conversation.",
  }),
  message: Schema.Struct({
    messageId: Schema.String,
    conversationId: Schema.String,
    status: OutgoingMessageStatusSchema.annotateKey({
      description: "Current delivery status of the opening message.",
    }),
    platformMessageId: Schema.NullOr(Schema.String),
  }).annotate({
    description: "Delivery receipt for the opening message.",
  }),
}).annotate({
  identifier: "ConversationCreated",
  description:
    "Result of starting a new outbound direct conversation and queueing its opening message.",
});

export const UpdateConversationRequestSchema = Schema.Struct({
  status: ConversationStatusSchema.annotateKey({
    description: "Target lifecycle status: `active` or `archived`.",
  }),
}).annotate({
  identifier: "UpdateConversationRequest",
  description: "Request body for archiving or reopening a direct conversation.",
});

export const TypingIndicatorRequestSchema = Schema.Struct({
  active: Schema.optionalKey(
    Schema.Boolean.annotate({
      description:
        "`true` to show typing indicator (`TYPING_ON`), `false` to clear it (`TYPING_OFF`). Defaults to `true`.",
    }),
  ),
}).annotate({
  identifier: "TypingIndicatorRequest",
  description: "Request body for sending a live typing indicator in a direct conversation.",
});

export const TypingIndicatorResultSchema = Schema.Struct({
  conversationId: Schema.String,
  active: Schema.Boolean,
}).annotate({
  identifier: "TypingIndicatorResult",
  description: "Result of sending a typing indicator.",
});

export const MessageReactionRequestSchema = Schema.Struct({
  emoji: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(32)).annotate({
    description: "Emoji or platform reaction identifier (1 to 32 characters).",
  }),
}).annotate({
  identifier: "MessageReactionRequest",
  description: "Request body for reacting to a direct message.",
});

export const MessageReactionResultSchema = Schema.Struct({
  conversationId: Schema.String,
  messageId: Schema.String,
  emoji: Schema.String,
}).annotate({
  identifier: "MessageReactionResult",
  description: "Result of adding a reaction to a direct message.",
});

export const EditMessageRequestSchema = Schema.Struct({
  text: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(maxMessageLength)).annotate({
    description: "Updated message text (1 to 5,000 characters).",
  }),
}).annotate({
  identifier: "EditMessageRequest",
  description: "Request body for editing a sent direct message in place.",
});

export const EditMessageResultSchema = Schema.Struct({
  conversationId: Schema.String,
  messageId: Schema.String,
  text: Schema.String,
  editedAt: Schema.DateTimeUtc,
}).annotate({
  identifier: "EditMessageResult",
  description: "Result of editing a direct message in place.",
});

export const ThreadControlRequestSchema = Schema.Struct({
  action: Schema.Literals(["pass", "take"]).annotate({
    description:
      "`pass` hands thread control to `targetAppId`; `take` reclaims control back to Peal's app.",
  }),
  targetAppId: Schema.optionalKey(
    Schema.String.annotate({
      description:
        "Target Meta app ID receiving thread control (required when `action` is `pass`).",
    }),
  ),
  metadata: Schema.optionalKey(
    Schema.String.check(Schema.isMaxLength(1_000)).annotate({
      description: "Optional metadata string passed along with the handover event.",
    }),
  ),
}).annotate({
  identifier: "ThreadControlRequest",
  description: "Meta Handover Protocol request to pass or take control of a conversation thread.",
});

export const ThreadControlResultSchema = Schema.Struct({
  conversationId: Schema.String,
  action: Schema.Literals(["pass", "take"]),
  targetAppId: Schema.NullOr(Schema.String),
}).annotate({
  identifier: "ThreadControlResult",
  description: "Result of a Meta Handover Protocol pass/take thread control action.",
});

export const MessageAcceptedSchema = Schema.Struct({
  messageId: Schema.String.annotate({
    description:
      "URL-safe Peal message identifier (use with `/confirm` if delivery becomes `unconfirmed`).",
  }),
  conversationId: Schema.String.annotate({ description: "URL-safe conversation identifier." }),
  status: OutgoingMessageStatusSchema.annotateKey({
    description: "Current delivery status of the queued direct message.",
  }),
  platformMessageId: Schema.NullOr(Schema.String).annotate({
    description: "Platform message id if already delivered; null while pending.",
  }),
}).annotate({
  identifier: "MessageAccepted",
  description: "Receipt for a direct message queued for at-most-once delivery.",
});

export const ConfirmMessageRequestSchema = Schema.Struct({
  found: Schema.Boolean.annotate({
    description: "`true` if the message appeared on the platform; `false` if it never went out.",
  }),
}).annotate({
  identifier: "ConfirmMessageRequest",
  description: "Request body for settling an unconfirmed direct message.",
});

export const ConfirmMessageResultSchema = Schema.Struct({
  conversationId: Schema.String.annotate({ description: "URL-safe conversation identifier." }),
  messageId: Schema.String.annotate({ description: "URL-safe message identifier." }),
  /** Final settled status: `sent` when `found: true`, `failed` when `found: false`. */
  status: Schema.Literals(["sent", "failed"]).annotate({
    description: "Final settled delivery status.",
  }),
}).annotate({
  identifier: "ConfirmMessageResult",
  description: "Result of confirming an unconfirmed direct message.",
});

export const MarkConversationReadResultSchema = Schema.Struct({
  conversationId: Schema.String.annotate({ description: "URL-safe conversation identifier." }),
  readAt: Schema.DateTimeUtc.annotate({
    description: "When the conversation was marked read in Peal.",
  }),
  unread: Schema.Boolean.annotate({
    description: "Whether the conversation still has unread messages (false after marking read).",
  }),
}).annotate({
  identifier: "MarkConversationReadResult",
  description: "Result of marking a direct conversation read in Peal.",
});

export const UnreadCountByAccountSchema = Schema.Struct({
  socialAccountId: Schema.String.annotate({ description: "The connected social account id." }),
  platform: InboxPlatformSchema.annotateKey({
    description: "The social or messaging platform of this account.",
  }),
  count: Schema.Int.annotate({
    description: "Number of unread conversations for this social account.",
  }),
}).annotate({
  identifier: "UnreadCountByAccount",
  description: "Unread conversation count for one connected social account.",
});

export const UnreadCountSchema = Schema.Struct({
  total: Schema.Int.annotate({ description: "Total unread conversations matching the filter." }),
  bySocialAccount: Schema.Array(UnreadCountByAccountSchema).annotate({
    description: "Breakdown of unread conversations per social account.",
  }),
}).annotate({
  identifier: "UnreadCount",
  description: "Unread direct conversation counts for the workspace.",
});

const listConversationsQuery = {
  ...pageQuery(maxConversationPageSize),
  socialAccountId: Schema.optionalKey(
    Schema.String.annotate({
      description: "Filter conversations to one connected social account.",
    }),
  ),
  platform: Schema.optionalKey(
    InboxPlatformSchema.annotateKey({
      description: "Filter conversations to one social or messaging platform.",
    }),
  ),
  status: Schema.optionalKey(
    ConversationStatusSchema.annotateKey({
      description: "Filter by conversation status: `active` or `archived`.",
    }),
  ),
  unread: Schema.optionalKey(
    Schema.Literals(["true", "false"]).annotate({
      description: "Filter to unread (`true`) or read (`false`) conversations.",
    }),
  ),
  updatedSince: Schema.optionalKey(
    Schema.DateTimeUtc.annotate({
      description:
        "Only return conversations whose latest message is at or after this ISO-8601 UTC instant.",
    }),
  ),
  folder: Schema.optionalKey(
    ConversationFolderSchema.annotateKey({
      description: "Filter by folder: `inbox` (accepted) or `requests` (message requests).",
    }),
  ),
  tags: Schema.optionalKey(
    Schema.String.check(Schema.isMaxLength(2048)).annotate({
      description:
        "Comma-separated contact tags to filter conversations by (matches conversations whose linked contacts carry at least one listed tag).",
    }),
  ),
};

const searchConversationsQuery = {
  ...listConversationsQuery,
  q: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(200)).annotate({
    description:
      "Case-insensitive search query matched against participant handles, display names, and message text.",
  }),
};

const removeReactionQuery = {
  emoji: Schema.optionalKey(
    Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(32)).annotate({
      description:
        "Optional emoji to remove on platforms supporting multiple reactions per message.",
    }),
  ),
};

const unreadCountQuery = {
  socialAccountId: Schema.optionalKey(
    Schema.String.annotate({
      description: "Filter unread counts to one connected social account.",
    }),
  ),
  platform: Schema.optionalKey(
    InboxPlatformSchema.annotateKey({
      description: "Filter unread counts to one social or messaging platform.",
    }),
  ),
};

const conversationParams = {
  conversationId: Schema.String.annotate({
    description: "The URL-safe conversation identifier (`id` from list conversations).",
  }),
};

const messageParams = {
  ...conversationParams,
  messageId: Schema.String.annotate({
    description: "The URL-safe outgoing message identifier (`id` or `messageId`).",
  }),
};

const platformMessageParams = {
  ...conversationParams,
  messageId: Schema.String.annotate({
    description: "The platform message id (`platformMessageId` from list messages).",
  }),
};

const attachmentParams = {
  ...conversationParams,
  messageId: Schema.String.annotate({
    description: "The platform message id (`platformMessageId` from list messages).",
  }),
  index: Schema.FiniteFromString.check(Schema.isInt(), Schema.isGreaterThanOrEqualTo(0)).annotate({
    description: "Zero-based attachment index (`index` from the message's `attachments` list).",
  }),
};

const messagesDocs = OpenApi.annotations({
  description:
    "Direct message conversations across connected messaging networks: read threads, send replies, react, and manage assignments.",
  externalDocs: docsLink("/peal-api/inbox#conversations", "Direct messaging API"),
  override: tagLabel("Messages"),
});

export class MessagesGroup extends HttpApiGroup.make("messages")
  .add(
    HttpApiEndpoint.get("list", "/conversations", {
      headers: workspaceHeaders,
      query: listConversationsQuery,
      success: ConversationPageSchema,
      error: [...workspaceErrors, ConsentNeeded, InvalidCursor],
    }).annotateMerge(
      OpenApi.annotations({
        summary: "List direct conversations",
        description: `Lists the workspace's direct message conversations, most recently active first, ${defaultConversationPageSize} a page unless \`limit\` says otherwise. Filter by \`socialAccountId\`, \`platform\`, \`status\`, \`unread\`, \`updatedSince\`, or \`folder\` (\`inbox\`/\`requests\`). Includes \`partialFailures\` for accounts needing reconnect. Needs \`messages:read\`.`,
      }),
    ),
  )
  .add(
    HttpApiEndpoint.post("create", "/conversations", {
      headers: commandHeaders,
      payload: CreateConversationRequestSchema,
      success: ConversationCreatedSchema,
      error: [
        ...workspaceErrors,
        ConsentNeeded,
        SocialAccountNotFound,
        MessagesOff,
        MessagesUnavailable,
        WindowClosed,
        ReplyEmpty,
        ReplyTooLong,
        PayloadNotSupported,
        MessagePending,
        IdempotencyKeyReused,
      ],
    }).annotateMerge(
      OpenApi.annotations({
        summary: "Start an outbound conversation",
        description:
          "Starts a new direct conversation with a recipient (`participantId` or `participantUsername`) and sends the opening message on platforms that allow initiating conversations (or via an approved template on WhatsApp Business). Strictly refuses cold starts on Meta (Instagram/Facebook) with `WindowClosed`. Meters `outboundMessages` and supports `Idempotency-Key`. Needs `messages:send`.",
      }),
    ),
  )
  .add(
    HttpApiEndpoint.get("search", "/conversations/search", {
      headers: workspaceHeaders,
      query: searchConversationsQuery,
      success: ConversationPageSchema,
      error: [...workspaceErrors, ConsentNeeded, InvalidCursor],
    }).annotateMerge(
      OpenApi.annotations({
        summary: "Search direct conversations",
        description:
          "Searches the workspace's direct conversations by participant handle, display name, or stored message text, with all list filters and cursor pagination. Needs `messages:read`.",
      }),
    ),
  )
  .add(
    HttpApiEndpoint.get("unreadCount", "/unread-count", {
      headers: workspaceHeaders,
      query: unreadCountQuery,
      success: UnreadCountSchema,
      error: [...workspaceErrors, ConsentNeeded],
    }).annotateMerge(
      OpenApi.annotations({
        summary: "Get unread conversation count",
        description:
          "Returns the total number of unread direct conversations in the workspace and a breakdown per social account, optionally filtered by `socialAccountId` or `platform`. Needs `messages:read`.",
      }),
    ),
  )
  .add(
    HttpApiEndpoint.get("get", "/conversations/:conversationId", {
      headers: workspaceHeaders,
      params: conversationParams,
      success: ConversationDetailsSchema,
      error: [...workspaceErrors, ConsentNeeded, ConversationNotFound],
    }).annotateMerge(
      OpenApi.annotations({
        summary: "Get a direct conversation",
        description:
          "Returns one direct conversation's participants, unread state, reply window, capabilities, and Peal outgoing message statuses. Needs `messages:read`.",
      }),
    ),
  )
  .add(
    HttpApiEndpoint.put("update", "/conversations/:conversationId", {
      headers: commandHeaders,
      params: conversationParams,
      payload: UpdateConversationRequestSchema,
      success: ConversationSchema,
      error: [...workspaceErrors, ConsentNeeded, ConversationNotFound, IdempotencyKeyReused],
    }).annotateMerge(
      OpenApi.annotations({
        summary: "Update a conversation's status",
        description:
          "Archives (`archived`) or reopens (`active`) a direct conversation in Peal's inbox. Needs `messages:send`.",
      }),
    ),
  )
  .add(
    HttpApiEndpoint.delete("delete", "/conversations/:conversationId", {
      headers: commandHeaders,
      params: conversationParams,
      success: HttpApiSchema.NoContent,
      error: [...workspaceErrors, ConsentNeeded, ConversationNotFound, IdempotencyKeyReused],
    }).annotateMerge(
      OpenApi.annotations({
        summary: "Delete a direct conversation",
        description:
          "Deletes a direct conversation and its stored messages from Peal's inbox. Needs `messages:send`.",
      }),
    ),
  )
  .add(
    HttpApiEndpoint.post("accept", "/conversations/:conversationId/accept", {
      headers: commandHeaders,
      params: conversationParams,
      success: ConversationSchema,
      error: [
        ...workspaceErrors,
        ConsentNeeded,
        ConversationNotFound,
        MessagesUnavailable,
        IdempotencyKeyReused,
      ],
    })
      .annotateMerge(
        OpenApi.annotations({
          summary: "Accept a message request",
          description:
            "Accepts a direct message request conversation, moving it from `requests` to `inbox` (and notifying the platform where supported). Needs `messages:send`.",
        }),
      )
      .annotateMerge(
        notResent(
          "where the platform takes part, it may have accepted the request before the failure, and sending it again asks it a second time.",
        ),
      ),
  )
  .add(
    HttpApiEndpoint.post("typing", "/conversations/:conversationId/typing", {
      headers: commandHeaders,
      params: conversationParams,
      payload: TypingIndicatorRequestSchema,
      success: TypingIndicatorResultSchema,
      error: [
        ...workspaceErrors,
        ConsentNeeded,
        ConversationNotFound,
        MessagesUnavailable,
        PayloadNotSupported,
      ],
    }).annotateMerge(
      OpenApi.annotations({
        summary: "Send a typing indicator",
        description:
          "Sends a live typing indicator (`active: true` or `false`) in a direct conversation where the platform supports it (for example, Instagram and Facebook Send API). Needs `messages:send`.",
      }),
    ),
  )
  .add(
    HttpApiEndpoint.post("threadControl", "/conversations/:conversationId/thread-control", {
      headers: commandHeaders,
      params: conversationParams,
      payload: ThreadControlRequestSchema,
      success: ThreadControlResultSchema,
      error: [
        ...workspaceErrors,
        ConsentNeeded,
        ConversationNotFound,
        MessagesUnavailable,
        PayloadNotSupported,
      ],
    })
      .annotateMerge(
        OpenApi.annotations({
          summary: "Pass or take Meta thread control",
          description:
            "Invokes Meta's Handover Protocol (`pass` or `take` thread control) for an Instagram or Facebook Messenger conversation. Needs `messages:send`.",
        }),
      )
      .annotateMerge(
        notResent(
          "Meta may have passed or taken the thread before the failure, and sending it again asks it a second time.",
        ),
      ),
  )
  .add(
    HttpApiEndpoint.get("listMessages", "/conversations/:conversationId/messages", {
      headers: workspaceHeaders,
      params: conversationParams,
      query: pageQuery(maxConversationPageSize),
      success: ConversationMessagesPageSchema,
      error: [...workspaceErrors, ConsentNeeded, ConversationNotFound, InvalidCursor],
    }).annotateMerge(
      OpenApi.annotations({
        summary: "List messages in a conversation",
        description: `Lists messages in one direct conversation, newest first, ${defaultConversationPageSize} a page unless \`limit\` says otherwise, along with conversation metadata and Peal outgoing delivery statuses. Needs \`messages:read\`.`,
      }),
    ),
  )
  .add(
    HttpApiEndpoint.post("send", "/conversations/:conversationId/messages", {
      headers: commandHeaders,
      params: conversationParams,
      payload: SendMessageRequestSchema,
      success: MessageAcceptedSchema,
      error: [
        ...workspaceErrors,
        ConsentNeeded,
        ConversationNotFound,
        MessagesOff,
        MessagesUnavailable,
        WindowClosed,
        ReplyEmpty,
        ReplyTooLong,
        PayloadNotSupported,
        MessagePending,
        IdempotencyKeyReused,
      ],
    }).annotateMerge(
      OpenApi.annotations({
        summary: "Send a direct message",
        description:
          "Sends a text, media attachment, or interactive direct message (buttons, quick replies, or generic template cards on Instagram and Facebook) in an existing conversation with at-most-once delivery, `Idempotency-Key` deduplication, strict per-platform payload validation, and reply window enforcement. Meters one `outboundMessages` unit when sent. Needs `messages:send`.",
      }),
    ),
  )
  .add(
    HttpApiEndpoint.get(
      "getAttachment",
      "/conversations/:conversationId/messages/:messageId/attachments/:index",
      {
        headers: workspaceHeaders,
        params: attachmentParams,
        success: ResolvedAttachmentSchema,
        error: [...workspaceErrors, ConsentNeeded, ConversationNotFound, AttachmentNotFound],
      },
    ).annotateMerge(
      OpenApi.annotations({
        summary: "Resolve a message attachment",
        description:
          "Resolves metadata and a download URL for an inbound or outbound message attachment at `{index}`. Never exposes attachments in webhooks; requires authenticated `messages:read` access.",
      }),
    ),
  )
  .add(
    HttpApiEndpoint.post("confirm", "/conversations/:conversationId/messages/:messageId/confirm", {
      headers: commandHeaders,
      params: messageParams,
      payload: ConfirmMessageRequestSchema,
      success: ConfirmMessageResultSchema,
      error: [
        ...workspaceErrors,
        ConsentNeeded,
        ConversationNotFound,
        MessageNotFound,
        NotUnconfirmed,
        IdempotencyKeyReused,
      ],
    }).annotateMerge(
      OpenApi.annotations({
        summary: "Confirm an unconfirmed direct message",
        description:
          "Settles a direct message whose network delivery outcome was `unconfirmed`. Pass `found: true` if the message appeared on the platform, or `found: false` if it never went out (returning its `outboundMessages` unit). Needs `messages:send`.",
      }),
    ),
  )
  .add(
    HttpApiEndpoint.post("markRead", "/conversations/:conversationId/read", {
      headers: commandHeaders,
      params: conversationParams,
      success: MarkConversationReadResultSchema,
      error: [...workspaceErrors, ConsentNeeded, ConversationNotFound, IdempotencyKeyReused],
    }).annotateMerge(
      OpenApi.annotations({
        summary: "Mark a conversation read",
        description:
          "Marks a direct conversation read in Peal until another participant sends a new message. Idempotent when already read. Needs `messages:read`.",
      }),
    ),
  )
  .add(
    HttpApiEndpoint.post(
      "addReaction",
      "/conversations/:conversationId/messages/:messageId/reactions",
      {
        headers: commandHeaders,
        params: platformMessageParams,
        payload: MessageReactionRequestSchema,
        success: MessageReactionResultSchema,
        error: [
          ...workspaceErrors,
          ConsentNeeded,
          ConversationNotFound,
          MessagesUnavailable,
          PayloadNotSupported,
        ],
      },
    )
      .annotateMerge(
        OpenApi.annotations({
          summary: "Add a reaction to a message",
          description:
            "Adds an emoji reaction to a direct message where the platform supports live reactions (Instagram, Facebook, Telegram, Slack). Needs `messages:send`.",
        }),
      )
      .annotateMerge(
        notResent(
          "the platform may have added the reaction before the failure, and sending it again asks it a second time.",
        ),
      ),
  )
  .add(
    HttpApiEndpoint.delete(
      "removeReaction",
      "/conversations/:conversationId/messages/:messageId/reactions",
      {
        headers: commandHeaders,
        params: platformMessageParams,
        query: removeReactionQuery,
        success: HttpApiSchema.NoContent,
        error: [
          ...workspaceErrors,
          ConsentNeeded,
          ConversationNotFound,
          MessagesUnavailable,
          PayloadNotSupported,
        ],
      },
    ).annotateMerge(
      OpenApi.annotations({
        summary: "Remove a reaction from a message",
        description:
          "Removes a previously added emoji reaction from a direct message where supported. Needs `messages:send`.",
      }),
    ),
  )
  .add(
    HttpApiEndpoint.patch("editMessage", "/conversations/:conversationId/messages/:messageId", {
      headers: commandHeaders,
      params: platformMessageParams,
      payload: EditMessageRequestSchema,
      success: EditMessageResultSchema,
      error: [
        ...workspaceErrors,
        ConsentNeeded,
        ConversationNotFound,
        MessagesUnavailable,
        PayloadNotSupported,
      ],
    })
      .annotateMerge(
        OpenApi.annotations({
          summary: "Edit a direct message",
          description:
            "Edits a sent direct message's text in place where the platform supports message editing (for example, Mastodon, Telegram, Slack). Needs `messages:send`.",
        }),
      )
      .annotateMerge(
        notResent(
          "the platform may have edited the message before the failure, and sending it again asks it to edit it a second time.",
        ),
      ),
  )
  .add(
    HttpApiEndpoint.delete("deleteMessage", "/conversations/:conversationId/messages/:messageId", {
      headers: commandHeaders,
      params: platformMessageParams,
      success: HttpApiSchema.NoContent,
      error: [
        ...workspaceErrors,
        ConsentNeeded,
        ConversationNotFound,
        MessagesUnavailable,
        PayloadNotSupported,
      ],
    }).annotateMerge(
      OpenApi.annotations({
        summary: "Delete a direct message",
        description:
          "Deletes or unsends a direct message on the platform where supported and removes it from Peal's store. Needs `messages:send`.",
      }),
    ),
  )
  .annotateMerge(messagesDocs)
  .prefix("/api/v1/inbox") {}
