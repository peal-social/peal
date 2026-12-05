import * as HttpApiEndpoint from "effect/http-api/HttpApiEndpoint";
import * as HttpApiGroup from "effect/http-api/HttpApiGroup";
import * as OpenApi from "effect/http-api/OpenApi";
import * as Schema from "effect/Schema";
import { AccountPartialFailureSchema } from "./CommentsGroup.ts";
import { docsLink } from "./docs-link.ts";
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
  WindowClosed,
  workspaceErrors,
  workspaceHeaders,
} from "./Errors.ts";
import { nextCursor, pageQuery } from "./Page.ts";
import { PlatformSchema } from "./platform.ts";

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
  /** Peal media library asset id (mutually exclusive with `attachmentUrl`). */
  mediaId: Schema.optionalKey(Schema.String),
  /** Public HTTPS URL to send as an attachment (mutually exclusive with `mediaId`). */
  attachmentUrl: Schema.optionalKey(Schema.String),
  /** Optional display filename for file attachments. */
  filename: Schema.optionalKey(Schema.String),
}).annotate({
  identifier: "MessageAttachmentInput",
  description:
    "An attachment to send in a direct message, referencing either a Peal `mediaId` or a public HTTPS `attachmentUrl`.",
});

export const MessageAttachmentSummarySchema = Schema.Struct({
  /** Zero-based attachment index for resolving via `/attachments/{index}`. */
  index: Schema.Int,
  type: MessageAttachmentTypeSchema.annotateKey({
    description: "Attachment media type.",
  }),
  /** MIME type reported by the platform, when available. */
  mimeType: Schema.NullOr(Schema.String),
  /** Original filename reported by the platform, when available. */
  filename: Schema.NullOr(Schema.String),
  /** Size in bytes when reported by the platform. */
  size: Schema.NullOr(Schema.Int),
}).annotate({
  identifier: "MessageAttachmentSummary",
  description: "Metadata for an attachment on an inbound or outbound direct message.",
});

export const ResolvedAttachmentSchema = Schema.Struct({
  /** Zero-based attachment index. */
  index: Schema.Int,
  type: MessageAttachmentTypeSchema.annotateKey({
    description: "Attachment media type.",
  }),
  /** Download URL resolved from the platform or message cache; null if the platform no longer exposes a URL. */
  url: Schema.NullOr(Schema.String),
  /** MIME type reported by the platform, when available. */
  mimeType: Schema.NullOr(Schema.String),
  /** Original filename reported by the platform, when available. */
  filename: Schema.NullOr(Schema.String),
  /** Size in bytes when reported by the platform. */
  size: Schema.NullOr(Schema.Int),
}).annotate({
  identifier: "ResolvedAttachment",
  description: "Resolved download URL and metadata for a direct message attachment.",
});

export const MessageButtonSchema = Schema.Union([
  Schema.Struct({
    type: Schema.Literal("url"),
    /** Button label (1 to 20 characters). */
    title: Schema.String,
    /** Public HTTPS destination URL. */
    url: Schema.String,
  }),
  Schema.Struct({
    type: Schema.Literal("postback"),
    /** Button label (1 to 20 characters). */
    title: Schema.String,
    /** Developer-defined payload sent back when tapped (1 to 1,000 characters). */
    payload: Schema.String,
  }),
  Schema.Struct({
    type: Schema.Literal("phone"),
    /** Button label (1 to 20 characters). */
    title: Schema.String,
    /** E.164 phone number (Facebook Messenger only). */
    phoneNumber: Schema.String,
  }),
]).annotate({
  identifier: "MessageButton",
  description: "An interactive button (`url`, `postback`, or `phone` on Facebook Messenger).",
});

export const QuickReplySchema = Schema.Struct({
  /** Quick reply chip label (1 to 20 characters). */
  title: Schema.String,
  /** Developer-defined payload returned when tapped (1 to 1,000 characters). */
  payload: Schema.String,
  /** Optional public HTTPS icon URL. */
  imageUrl: Schema.optionalKey(Schema.String),
}).annotate({
  identifier: "QuickReply",
  description:
    "A quick reply suggestion chip shown to the recipient (1–13 on Instagram & Facebook).",
});

export const MessageCardSchema = Schema.Struct({
  /** Card title (1 to 80 characters). */
  title: Schema.String,
  /** Optional card subtitle (up to 80 characters). */
  subtitle: Schema.optionalKey(Schema.String),
  /** Optional public HTTPS header image URL. */
  imageUrl: Schema.optionalKey(Schema.String),
  /** Optional public HTTPS URL opened when the card itself is tapped. */
  defaultActionUrl: Schema.optionalKey(Schema.String),
  /** Up to 3 interactive buttons on this card. */
  buttons: MessageButtonSchema.pipe(Schema.Array, Schema.optionalKey),
}).annotate({
  identifier: "MessageCard",
  description: "A generic template card in a carousel (1–10 cards on Instagram & Facebook).",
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
  /** The participant's platform identifier. */
  platformId: Schema.String,
  /** The participant's public handle (may be empty on platforms without handles). */
  handle: Schema.String,
  /** The participant's display name, when provided by the platform. */
  displayName: Schema.NullOr(Schema.String),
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
  /** When the current reply window closes; null when `state` is `open` or `shut`. */
  closesAt: Schema.NullOr(Schema.DateTimeUtc),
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
  /** URL-safe Peal message identifier (pass as `{messageId}` to `/confirm` when `status` is `unconfirmed`). */
  id: Schema.String,
  /** The text queued by the workspace. */
  text: Schema.String,
  status: OutgoingMessageStatusSchema.annotateKey({
    description: "Current delivery status of this outgoing message.",
  }),
  /** When the message was queued in Peal. */
  writtenAt: Schema.DateTimeUtc,
  /** When the message settled (`sent`, `failed`, or `unconfirmed`); null while pending. */
  settledAt: Schema.NullOr(Schema.DateTimeUtc),
  /** Platform message id once sent; null otherwise. */
  platformMessageId: Schema.NullOr(Schema.String),
  /** Machine-readable failure reason when `status` is `failed`; null otherwise. */
  failureReason: Schema.NullOr(Schema.String),
  /** Machine-readable doubt reason when `status` is `unconfirmed`; null otherwise. */
  unconfirmedReason: Schema.NullOr(Schema.String),
}).annotate({
  identifier: "OutgoingMessage",
  description: "A direct message initiated through Peal and its at-most-once delivery status.",
});

const conversationFields = {
  /** URL-safe conversation identifier for Peal API routes. */
  id: Schema.String,
  /** The conversation's raw identifier on the social platform. */
  platformConversationId: Schema.String,
  /** The connected social account participating in this conversation. */
  socialAccountId: Schema.String,
  platform: PlatformSchema.annotateKey({
    description: "The social platform the conversation lives on.",
  }),
  status: ConversationStatusSchema.annotateKey({
    description: "Whether the conversation is `active` or `archived`.",
  }),
  folder: ConversationFolderSchema.annotateKey({
    description: "Whether the conversation is in `inbox` or `requests`.",
  }),
  /** True when the platform holds this conversation as a message request. */
  request: Schema.Boolean,
  /** The other participants in this conversation (excludes the connected social account). */
  participants: Schema.Array(ConversationParticipantSchema),
  /** When the most recent message in this conversation was sent. */
  lastMessageAt: Schema.DateTimeUtc,
  /** When another participant last sent a message; null if nobody else has written yet. */
  lastFromOthersAt: Schema.NullOr(Schema.DateTimeUtc),
  /** When a workspace member last marked this conversation read in Peal; null if never marked read. */
  readAt: Schema.NullOr(Schema.DateTimeUtc),
  /** True when another participant has written since `readAt` (or `readAt` is null). */
  unread: Schema.Boolean,
  replyWindow: ReplyWindowSchema.annotateKey({
    description: "Current reply window for this conversation and caller.",
  }),
  /** True when the connected account can currently send a message in this conversation. */
  canSend: Schema.Boolean,
};

export const ConversationSchema = Schema.Struct(conversationFields).annotate({
  identifier: "Conversation",
  description: "A direct message conversation on one connected social account.",
});

export const ConversationDetailsSchema = Schema.Struct({
  ...conversationFields,
  /** Outgoing messages initiated through Peal in this conversation and their delivery status. */
  outgoingMessages: Schema.Array(OutgoingMessageSchema),
}).annotate({
  identifier: "ConversationDetails",
  description: "A direct conversation with its reply window and Peal outgoing delivery statuses.",
});

export const ConversationPageSchema = Schema.Struct({
  /** Direct conversations on this page, most recently active first. */
  items: Schema.Array(ConversationSchema),
  nextCursor,
  /** Connected accounts matching the query whose conversations could not be refreshed (for example, reconnect needed or disabled). */
  partialFailures: Schema.Array(AccountPartialFailureSchema),
}).annotate({
  identifier: "ConversationPage",
  description: "One page of direct conversations plus partial-failure metadata.",
});

export const ConversationMessageSchema = Schema.Struct({
  /** The message's identifier on the social platform. */
  platformMessageId: Schema.String,
  /** True when the connected social account sent this message. */
  fromSocialAccount: Schema.Boolean,
  /** The sender's platform identifier; null when unavailable. */
  senderId: Schema.NullOr(Schema.String),
  /** The message text (empty for attachment-only messages). */
  text: Schema.String,
  /** When the message was sent on the platform. */
  sentAt: Schema.DateTimeUtc,
  /** Number of file or media attachments carried by this message. */
  attachmentCount: Schema.Int,
  /** Attachment metadata summaries (resolve download URLs via `/attachments/{index}`). */
  attachments: Schema.Array(MessageAttachmentSummarySchema),
}).annotate({
  identifier: "ConversationMessage",
  description: "A message inside a direct conversation.",
});

export const ConversationMessagesPageSchema = Schema.Struct({
  conversation: ConversationSchema.annotateKey({
    description: "The conversation metadata and current reply window.",
  }),
  /** Messages on this page, newest first. */
  items: Schema.Array(ConversationMessageSchema),
  /** Outgoing messages initiated through Peal and their delivery status. */
  outgoingMessages: Schema.Array(OutgoingMessageSchema),
  nextCursor,
}).annotate({
  identifier: "ConversationMessagesPage",
  description: "One page of messages in a direct conversation.",
});

export const SendMessageRequestSchema = Schema.Struct({
  /** The text of the direct message (optional when sending media `attachments` or `cards`). */
  text: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(maxMessageLength))),
  /** Media attachments (`image`, `video`, `audio`, or `file` via `mediaId` or public `attachmentUrl`). */
  attachments: MessageAttachmentInputSchema.pipe(Schema.Array, Schema.optionalKey),
  /** Interactive buttons (1–3 `url` / `postback` on Instagram & Facebook, plus `phone` on Facebook). Requires `text`. */
  buttons: MessageButtonSchema.pipe(Schema.Array, Schema.optionalKey),
  /** Quick reply suggestion chips (1–13 on Instagram & Facebook). */
  quickReplies: QuickReplySchema.pipe(Schema.Array, Schema.optionalKey),
  /** Generic template carousel cards (1–10 on Instagram & Facebook). */
  cards: MessageCardSchema.pipe(Schema.Array, Schema.optionalKey),
}).annotate({
  identifier: "SendMessageRequest",
  description:
    "Request body for sending a text, media, or interactive direct message in an existing conversation.",
});

export const MessageAcceptedSchema = Schema.Struct({
  /** URL-safe Peal message identifier (use with `/confirm` if delivery becomes `unconfirmed`). */
  messageId: Schema.String,
  /** URL-safe conversation identifier. */
  conversationId: Schema.String,
  status: OutgoingMessageStatusSchema.annotateKey({
    description: "Current delivery status of the queued direct message.",
  }),
  /** Platform message id if already delivered; null while pending. */
  platformMessageId: Schema.NullOr(Schema.String),
}).annotate({
  identifier: "MessageAccepted",
  description: "Receipt for a direct message queued for at-most-once delivery.",
});

export const ConfirmMessageRequestSchema = Schema.Struct({
  /** `true` if the message appeared on the platform; `false` if it never went out. */
  found: Schema.Boolean,
}).annotate({
  identifier: "ConfirmMessageRequest",
  description: "Request body for settling an unconfirmed direct message.",
});

export const ConfirmMessageResultSchema = Schema.Struct({
  /** URL-safe conversation identifier. */
  conversationId: Schema.String,
  /** URL-safe message identifier. */
  messageId: Schema.String,
  /** Final settled status: `sent` when `found: true`, `failed` when `found: false`. */
  status: Schema.Literals(["sent", "failed"]).annotate({
    description: "Final settled delivery status.",
  }),
}).annotate({
  identifier: "ConfirmMessageResult",
  description: "Result of confirming an unconfirmed direct message.",
});

export const MarkConversationReadResultSchema = Schema.Struct({
  /** URL-safe conversation identifier. */
  conversationId: Schema.String,
  /** When the conversation was marked read in Peal. */
  readAt: Schema.DateTimeUtc,
  /** Whether the conversation still has unread messages (false after marking read). */
  unread: Schema.Boolean,
}).annotate({
  identifier: "MarkConversationReadResult",
  description: "Result of marking a direct conversation read in Peal.",
});

export const UnreadCountByAccountSchema = Schema.Struct({
  /** The connected social account id. */
  socialAccountId: Schema.String,
  platform: PlatformSchema.annotateKey({
    description: "The social platform of this account.",
  }),
  /** Number of unread conversations for this social account. */
  count: Schema.Int,
}).annotate({
  identifier: "UnreadCountByAccount",
  description: "Unread conversation count for one connected social account.",
});

export const UnreadCountSchema = Schema.Struct({
  /** Total unread conversations matching the filter. */
  total: Schema.Int,
  /** Breakdown of unread conversations per social account. */
  bySocialAccount: Schema.Array(UnreadCountByAccountSchema),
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
    PlatformSchema.annotateKey({
      description: "Filter conversations to one social platform.",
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
};

const unreadCountQuery = {
  socialAccountId: Schema.optionalKey(
    Schema.String.annotate({
      description: "Filter unread counts to one connected social account.",
    }),
  ),
  platform: Schema.optionalKey(
    PlatformSchema.annotateKey({
      description: "Filter unread counts to one social platform.",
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
  externalDocs: docsLink("/developers", "Direct messaging API"),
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
  .annotateMerge(messagesDocs)
  .prefix("/api/v1/inbox") {}
