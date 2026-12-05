import * as HttpApiEndpoint from "effect/http-api/HttpApiEndpoint";
import * as HttpApiGroup from "effect/http-api/HttpApiGroup";
import * as OpenApi from "effect/http-api/OpenApi";
import * as Schema from "effect/Schema";
import { AccountPartialFailureSchema } from "./CommentsGroup.ts";
import { docsLink } from "./docs-link.ts";
import {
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
  /** The text of the direct message. */
  text: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(maxMessageLength)),
}).annotate({
  identifier: "SendMessageRequest",
  description: "Request body for sending a direct message in an existing conversation.",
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
        MessagePending,
        IdempotencyKeyReused,
      ],
    }).annotateMerge(
      OpenApi.annotations({
        summary: "Send a direct message",
        description:
          "Sends a direct message in an existing conversation with at-most-once delivery, `Idempotency-Key` deduplication, and strict platform reply window enforcement (Meta's 24-hour window; 7-day `HUMAN_AGENT` applies to human sessions only). Meters one `outboundMessages` unit when sent. Needs `messages:send`.",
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
