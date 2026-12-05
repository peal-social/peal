export type ClientOptions = {
    baseUrl: 'https://app.peal.social' | (string & {});
};
export type RateLimitedEncoded = {
    _tag: 'RateLimited';
    code?: string;
    message?: string;
    requestId?: string;
    limit?: number;
    retryAfterSeconds?: number;
};
export type InvalidRequestEncoded = {
    _tag: 'InvalidRequest';
    code?: string;
    message?: string;
    requestId?: string;
    field?: string;
    issues: Array<RequestIssue>;
};
export type RequestIssue = {
    message: string;
    path: Array<string | number | 'Infinity' | '-Infinity' | 'NaN'>;
};
export type WebhookNotFoundEncoded = {
    _tag: 'WebhookNotFound';
    code?: string;
    message?: string;
    requestId?: string;
    webhookId?: string;
};
export type WorkspaceNotFoundEncoded = {
    _tag: 'WorkspaceNotFound';
    code?: string;
    message?: string;
    requestId?: string;
};
export type ForbiddenEncoded = {
    _tag: 'Forbidden';
    code?: string;
    message?: string;
    requestId?: string;
    permission?: string;
    reason?: 'missingPermission' | 'secondStepRequired' | 'personRequired';
};
export type UnauthenticatedEncoded = {
    _tag: 'Unauthenticated';
    code?: string;
    message?: string;
    requestId?: string;
};
export type WebhookWithSecret = {
    webhook: Webhook;
    /**
     * The signing secret, `whsec_` and the base64 of 32 random bytes. Shown in this answer only: keep it with your other secrets. Deliveries are signed with it as the Standard Webhooks specification says.
     */
    secret: string;
};
export type Webhook = {
    id: string;
    url: string;
    description: string;
    eventTypes: Array<string>;
    socialAccountIds: Array<string>;
    headerNames: Array<string>;
    status: WebhookStatus;
    disabledReason: WebhookDisabledReason | null;
    disabledAt: string | null;
    createdAt: string;
    updatedAt: string;
};
/**
 * Why the endpoint is disabled: a member turned it off (`manual`), every attempt failed for five days (`failing`), or the receiver answered 410 Gone (`gone`).
 */
export type WebhookDisabledReason = 'manual' | 'failing' | 'gone';
/**
 * `enabled` while Peal sends it events, `disabled` while it sends it nothing (`disabledReason` says why).
 */
export type WebhookStatus = 'enabled' | 'disabled';
export type TooManyWebhookTestsEncoded = {
    _tag: 'TooManyWebhookTests';
    code?: string;
    message?: string;
    requestId?: string;
    retryAfterSeconds?: number;
};
export type IdempotencyKeyReusedEncoded = {
    _tag: 'IdempotencyKeyReused';
    code?: string;
    message?: string;
    requestId?: string;
};
export type WebhookNotEnabledEncoded = {
    _tag: 'WebhookNotEnabled';
    code?: string;
    message?: string;
    requestId?: string;
    webhookId?: string;
};
export type SentWebhookTest = {
    eventId: string;
};
export type WebhookHeaderValuesRequiredEncoded = {
    _tag: 'WebhookHeaderValuesRequired';
    code?: string;
    message?: string;
    requestId?: string;
};
export type WebhookHeadersRefusedEncoded = {
    _tag: 'WebhookHeadersRefused';
    code?: string;
    message?: string;
    requestId?: string;
};
export type WebhookUrlNotDeliverableEncoded = {
    _tag: 'WebhookUrlNotDeliverable';
    code?: string;
    message?: string;
    requestId?: string;
    reason?: 'notPublic' | 'unknownHost' | 'ownServer';
};
export type InvalidWebhookUrlEncoded = {
    _tag: 'InvalidWebhookUrl';
    code?: string;
    message?: string;
    requestId?: string;
    problem?: 'malformed' | 'notHttps' | 'credentials' | 'tooLong';
};
export type WebhookChange = {
    url?: string;
    /**
     * The event types the endpoint is sent, one at least: `GET /api/v1/webhooks/event-types` lists them.
     */
    eventTypes?: [
        string,
        string
    ];
    /**
     * Only events about these social accounts, 50 at most; empty or left out for every one. Events about no social account (files, boosts) are sent whatever it lists.
     */
    socialAccountIds?: Array<string>;
    /**
     * What the endpoint is for, 200 characters at most.
     */
    description?: string;
    /**
     * true turns the endpoint back on, and forgets the failures that turned it off.
     */
    enabled?: boolean;
    /**
     * The whole list that replaces the endpoint's headers; `[]` removes them all. A header given with `value: null` keeps the value it has under that name, on the same origin only. Each value is 1 to 4096 characters of visible ASCII, spaces and tabs, with no space or tab at either end (an HTTP field value, RFC 9110).
     */
    headers?: Array<{
        name: string;
        value: string | null;
    }>;
};
export type WebhookAlreadyCreatedEncoded = {
    _tag: 'WebhookAlreadyCreated';
    code?: string;
    message?: string;
    requestId?: string;
    webhookId?: string;
};
export type LimitReachedEncoded = {
    _tag: 'LimitReached';
    code?: string;
    message?: string;
    requestId?: string;
    kind?: string;
    maximum?: number;
};
export type NewWebhook = {
    /**
     * Where Peal sends deliveries: an HTTPS URL on the default port (443), on a public host, without a user name or a password, 2,048 characters at most. A `#fragment` is dropped.
     */
    url: string;
    /**
     * The event types the endpoint is sent, one at least: `GET /api/v1/webhooks/event-types` lists them.
     */
    eventTypes: [
        string,
        string
    ];
    /**
     * Only events about these social accounts, 50 at most; empty or left out for every one. Events about no social account (files, boosts) are sent whatever it lists.
     */
    socialAccountIds?: Array<string>;
    /**
     * What the endpoint is for, 200 characters at most.
     */
    description?: string;
    /**
     * Whether it starts enabled; true by default.
     */
    enabled?: boolean;
    /**
     * Up to 5 headers of your own sent with every delivery, such as a gateway's token. Each value is 1 to 4096 characters of visible ASCII, spaces and tabs, with no space or tab at either end (an HTTP field value, RFC 9110). Their values are kept encrypted and never shown again.
     */
    headers?: Array<{
        name: string;
        value: string;
    }>;
};
export type InvalidCursorEncoded = {
    _tag: 'InvalidCursor';
    code?: string;
    message?: string;
    requestId?: string;
};
export type WebhookPage = {
    items: Array<Webhook>;
    nextCursor: string | null;
};
export type WebhookEventTypeList = {
    items: Array<WebhookEventType>;
};
export type WebhookEventType = {
    type: string;
    description: string;
};
export type AuditLogPage = {
    items: Array<AuditLog>;
    nextCursor: string | null;
};
export type AuditLog = {
    id: string;
    occurredAt: string;
    action: string;
    actor: AuditLogActor;
    targets: Array<AuditLogTarget>;
    result: AuditLogResult;
    reason: string | null;
    surface: AuditLogSurface;
    requestId: string | null;
};
export type AuditLogSurface = 'api' | 'rpc' | 'mcp' | 'internal';
export type AuditLogResult = 'success' | 'failure';
export type AuditLogTarget = {
    type: string;
    id: string;
};
export type AuditLogActor = {
    type: 'user' | 'apiKey';
    id: string;
};
export type PayloadNotSupportedEncoded = {
    _tag: 'PayloadNotSupported';
    code?: string;
    message?: string;
    requestId?: string;
    platform?: string;
    reason?: string;
};
export type MessagesUnavailableEncoded = {
    _tag: 'MessagesUnavailable';
    code?: string;
    message?: string;
    requestId?: string;
    standing?: 'available' | 'reconnect' | 'unsupported';
};
export type ConversationNotFoundEncoded = {
    _tag: 'ConversationNotFound';
    code?: string;
    message?: string;
    requestId?: string;
    conversationId?: string;
};
export type ConsentNeededEncoded = {
    _tag: 'ConsentNeeded';
    code?: string;
    message?: string;
    requestId?: string;
    clientId?: string;
};
/**
 * Result of editing a direct message in place.
 */
export type EditMessageResult = {
    conversationId: string;
    messageId: string;
    text: string;
    editedAt: string;
};
/**
 * Request body for editing a sent direct message in place.
 */
export type EditMessageRequest = {
    text: string;
};
/**
 * Result of adding a reaction to a direct message.
 */
export type MessageReactionResult = {
    conversationId: string;
    messageId: string;
    emoji: string;
};
/**
 * Request body for reacting to a direct message.
 */
export type MessageReactionRequest = {
    emoji: string;
};
/**
 * Result of marking a direct conversation read in Peal.
 */
export type MarkConversationReadResult = {
    conversationId: string;
    readAt: string;
    unread: boolean;
};
export type NotUnconfirmedEncoded = {
    _tag: 'NotUnconfirmed';
    code?: string;
    message?: string;
    requestId?: string;
    status?: string;
};
export type MessageNotFoundEncoded = {
    _tag: 'MessageNotFound';
    code?: string;
    message?: string;
    requestId?: string;
    messageId?: string;
};
/**
 * Result of confirming an unconfirmed direct message.
 */
export type ConfirmMessageResult = {
    conversationId: string;
    messageId: string;
    /**
     * Final settled delivery status.
     */
    status: 'sent' | 'failed';
};
/**
 * Request body for settling an unconfirmed direct message.
 */
export type ConfirmMessageRequest = {
    found: boolean;
};
export type AttachmentNotFoundEncoded = {
    _tag: 'AttachmentNotFound';
    code?: string;
    message?: string;
    requestId?: string;
    messageId?: string;
    index?: number;
};
/**
 * Resolved download URL and metadata for a direct message attachment.
 */
export type ResolvedAttachment = {
    index: number;
    type: MessageAttachmentType & unknown;
    url: string | null;
    mimeType: string | null;
    filename: string | null;
    size: number | null;
};
/**
 * Attachment media type: `image`, `video`, `audio`, or `file`.
 */
export type MessageAttachmentType = 'image' | 'video' | 'audio' | 'file';
export type ReplyTooLongEncoded = {
    _tag: 'ReplyTooLong';
    code?: string;
    message?: string;
    requestId?: string;
    length?: number;
    maximum?: number;
};
export type ReplyEmptyEncoded = {
    _tag: 'ReplyEmpty';
    code?: string;
    message?: string;
    requestId?: string;
};
export type MessagePendingEncoded = {
    _tag: 'MessagePending';
    code?: string;
    message?: string;
    requestId?: string;
    messageId?: string;
};
export type WindowClosedEncoded = {
    _tag: 'WindowClosed';
    code?: string;
    message?: string;
    requestId?: string;
    closedAt?: string | null;
};
export type MessagesOffEncoded = {
    _tag: 'MessagesOff';
    code?: string;
    message?: string;
    requestId?: string;
};
/**
 * Receipt for a direct message queued for at-most-once delivery.
 */
export type MessageAccepted = {
    messageId: string;
    conversationId: string;
    status: OutgoingMessageStatus & unknown;
    platformMessageId: string | null;
};
/**
 * At-most-once delivery state of a message sent through Peal: `pending`, `sent`, `failed`, or `unconfirmed`.
 */
export type OutgoingMessageStatus = 'pending' | 'sent' | 'failed' | 'unconfirmed';
/**
 * Request body for sending a text, media, interactive, or template direct message in an existing conversation.
 */
export type SendMessageRequest = {
    text?: string;
    attachments?: Array<MessageAttachmentInput>;
    buttons?: Array<MessageButton>;
    quickReplies?: Array<QuickReply>;
    cards?: Array<MessageCard>;
    template?: MessageTemplate;
};
/**
 * An approved message template required outside customer service windows on platforms like WhatsApp Business.
 */
export type MessageTemplate = {
    name: string;
    language: string;
    components?: Array<MessageTemplateComponent>;
};
/**
 * One component (`header`, `body`, or `button`) of an approved message template.
 */
export type MessageTemplateComponent = {
    /**
     * Template component section: `header`, `body`, or `button`.
     */
    type: 'header' | 'body' | 'button';
    /**
     * Button subtype when `type` is `button`.
     */
    subType?: 'quick_reply' | 'url';
    index?: number;
    parameters?: Array<MessageTemplateParameter>;
};
/**
 * One parameter substituted into an approved message template component.
 */
export type MessageTemplateParameter = {
    /**
     * Template parameter type.
     */
    type: 'text' | 'image' | 'video' | 'document' | 'currency' | 'date_time';
    text?: string;
    url?: string;
};
/**
 * A generic template card in a carousel (1–10 cards on Instagram & Facebook).
 */
export type MessageCard = {
    title: string;
    subtitle?: string;
    imageUrl?: string;
    defaultActionUrl?: string;
    buttons?: Array<MessageButton>;
};
/**
 * An interactive button (`url`, `postback`, or `phone` on Facebook Messenger).
 */
export type MessageButton = {
    type: 'url';
    title: string;
    url: string;
} | {
    type: 'postback';
    title: string;
    payload: string;
} | {
    type: 'phone';
    title: string;
    phoneNumber: string;
};
/**
 * A quick reply suggestion chip shown to the recipient (1–13 on Instagram & Facebook).
 */
export type QuickReply = {
    title: string;
    payload: string;
    imageUrl?: string;
};
/**
 * An attachment to send in a direct message, referencing either a Peal `mediaId` or a public HTTPS `attachmentUrl`.
 */
export type MessageAttachmentInput = {
    type: MessageAttachmentType & unknown;
    mediaId?: string;
    attachmentUrl?: string;
    filename?: string;
};
/**
 * One page of messages in a direct conversation.
 */
export type ConversationMessagesPage = {
    conversation: Conversation & unknown;
    items: Array<ConversationMessage>;
    outgoingMessages: Array<OutgoingMessage>;
    nextCursor: string | null;
};
/**
 * A direct message initiated through Peal and its at-most-once delivery status.
 */
export type OutgoingMessage = {
    id: string;
    text: string;
    status: OutgoingMessageStatus & unknown;
    writtenAt: string;
    settledAt: string | null;
    platformMessageId: string | null;
    failureReason: string | null;
    unconfirmedReason: string | null;
};
/**
 * A message inside a direct conversation.
 */
export type ConversationMessage = {
    platformMessageId: string;
    fromSocialAccount: boolean;
    senderId: string | null;
    text: string;
    sentAt: string;
    attachmentCount: number;
    attachments: Array<MessageAttachmentSummary>;
};
/**
 * Metadata for an attachment on an inbound or outbound direct message.
 */
export type MessageAttachmentSummary = {
    index: number;
    type: MessageAttachmentType & unknown;
    mimeType: string | null;
    filename: string | null;
    size: number | null;
};
/**
 * A direct message conversation on one connected social account.
 */
export type Conversation = {
    id: string;
    platformConversationId: string;
    socialAccountId: string;
    platform: InboxPlatform & unknown;
    status: ConversationStatus & unknown;
    folder: ConversationFolder & unknown;
    request: boolean;
    participants: Array<ConversationParticipant>;
    lastMessageAt: string;
    lastFromOthersAt: string | null;
    readAt: string | null;
    unread: boolean;
    replyWindow: ReplyWindow & unknown;
    canSend: boolean;
};
/**
 * Platform reply window for this conversation (for example, Meta's 24-hour customer service window).
 */
export type ReplyWindow = {
    state: ReplyWindowState & unknown;
    closesAt: string | null;
};
/**
 * Reply window state for the caller: `open` (no expiry), `until` (open until `closesAt`), or `shut` (cannot send).
 */
export type ReplyWindowState = 'open' | 'until' | 'shut';
/**
 * Public profile details of another participant in a direct conversation.
 */
export type ConversationParticipant = {
    platformId: string;
    handle: string;
    displayName: string | null;
};
/**
 * `inbox` for accepted conversations, or `requests` for message requests waiting to be accepted.
 */
export type ConversationFolder = 'inbox' | 'requests';
/**
 * Lifecycle status of a direct conversation: `active` or `archived`.
 */
export type ConversationStatus = 'active' | 'archived';
/**
 * A social or business messaging platform supported by the inbox API.
 */
export type InboxPlatform = 'x' | 'linkedin' | 'bluesky' | 'mastodon' | 'threads' | 'instagram' | 'facebook' | 'tiktok' | 'youtube' | 'pinterest' | 'googleBusiness' | 'discord' | 'telegram' | 'slack' | 'snapchat' | 'whatsapp';
/**
 * Result of a Meta Handover Protocol pass/take thread control action.
 */
export type ThreadControlResult = {
    conversationId: string;
    action: 'pass' | 'take';
    targetAppId: string | null;
};
/**
 * Meta Handover Protocol request to pass or take control of a conversation thread.
 */
export type ThreadControlRequest = {
    /**
     * `pass` hands thread control to `targetAppId`; `take` reclaims control back to Peal's app.
     */
    action: 'pass' | 'take';
    targetAppId?: string;
    metadata?: string;
};
/**
 * Result of sending a typing indicator.
 */
export type TypingIndicatorResult = {
    conversationId: string;
    active: boolean;
};
/**
 * Request body for sending a live typing indicator in a direct conversation.
 */
export type TypingIndicatorRequest = {
    active?: boolean;
};
/**
 * Request body for archiving or reopening a direct conversation.
 */
export type UpdateConversationRequest = {
    status: ConversationStatus & unknown;
};
/**
 * A direct conversation with its reply window and Peal outgoing delivery statuses.
 */
export type ConversationDetails = {
    id: string;
    platformConversationId: string;
    socialAccountId: string;
    platform: InboxPlatform & unknown;
    status: ConversationStatus & unknown;
    folder: ConversationFolder & unknown;
    request: boolean;
    participants: Array<ConversationParticipant>;
    lastMessageAt: string;
    lastFromOthersAt: string | null;
    readAt: string | null;
    unread: boolean;
    replyWindow: ReplyWindow & unknown;
    canSend: boolean;
    outgoingMessages: Array<OutgoingMessage>;
};
/**
 * Unread direct conversation counts for the workspace.
 */
export type UnreadCount = {
    total: number;
    bySocialAccount: Array<UnreadCountByAccount>;
};
/**
 * Unread conversation count for one connected social account.
 */
export type UnreadCountByAccount = {
    socialAccountId: string;
    platform: InboxPlatform & unknown;
    count: number;
};
/**
 * One page of direct conversations plus partial-failure metadata.
 */
export type ConversationPage = {
    items: Array<Conversation>;
    nextCursor: string | null;
    partialFailures: Array<MessageAccountPartialFailure>;
};
/**
 * A connected account whose direct conversations could not be refreshed.
 */
export type MessageAccountPartialFailure = {
    socialAccountId: string;
    platform: InboxPlatform & unknown;
    /**
     * Why the account could not be refreshed: `reconnectNeeded` or `disabled`.
     */
    reason: 'reconnectNeeded' | 'disabled';
};
export type SocialAccountNotFoundEncoded = {
    _tag: 'SocialAccountNotFound';
    code?: string;
    message?: string;
    requestId?: string;
    socialAccountId?: string;
};
/**
 * Result of starting a new outbound direct conversation and queueing its opening message.
 */
export type ConversationCreated = {
    conversation: Conversation & unknown;
    /**
     * Delivery receipt for the opening message.
     */
    message: {
        messageId: string;
        conversationId: string;
        status: OutgoingMessageStatus & unknown;
        platformMessageId: string | null;
    };
};
/**
 * Request body for initiating a new outbound direct conversation on platforms that permit cold-start messaging.
 */
export type CreateConversationRequest = {
    socialAccountId: string;
    participantId?: string;
    participantUsername?: string;
    text?: string;
    attachments?: Array<MessageAttachmentInput>;
    buttons?: Array<MessageButton>;
    quickReplies?: Array<QuickReply>;
    cards?: Array<MessageCard>;
    template?: MessageTemplate;
};
export type ModerationUnavailableEncoded = {
    _tag: 'ModerationUnavailable';
    code?: string;
    message?: string;
    requestId?: string;
    standing?: 'available' | 'reconnect' | 'unsupported';
};
export type ModerationPendingEncoded = {
    _tag: 'ModerationPending';
    code?: string;
    message?: string;
    requestId?: string;
    action?: string;
};
export type CommentGoneEncoded = {
    _tag: 'CommentGone';
    code?: string;
    message?: string;
    requestId?: string;
    commentId?: string;
};
export type CommentNotFoundEncoded = {
    _tag: 'CommentNotFound';
    code?: string;
    message?: string;
    requestId?: string;
    commentId?: string;
};
export type ThreadNotFoundEncoded = {
    _tag: 'ThreadNotFound';
    code?: string;
    message?: string;
    requestId?: string;
    postId?: string;
    threadId?: string;
};
/**
 * Result of hiding, unhiding, or deleting a comment.
 */
export type CommentModerationResult = {
    commentId: string;
    threadId: string;
    action: CommentModerationAction & unknown;
    status: CommentModerationStatus & unknown;
};
/**
 * Status of the moderation request on the platform.
 */
export type CommentModerationStatus = 'pending' | 'done' | 'failed';
/**
 * Moderation action requested on a comment: `hide`, `unhide`, or `delete`.
 */
export type CommentModerationAction = 'hide' | 'unhide' | 'delete';
export type AttachmentNotSupportedEncoded = {
    _tag: 'AttachmentNotSupported';
    code?: string;
    message?: string;
    requestId?: string;
    platform?: string;
};
export type ReplyUnavailableEncoded = {
    _tag: 'ReplyUnavailable';
    code?: string;
    message?: string;
    requestId?: string;
    standing?: 'available' | 'reconnect' | 'unsupported';
};
export type ReplyPendingEncoded = {
    _tag: 'ReplyPending';
    code?: string;
    message?: string;
    requestId?: string;
    replyId?: string;
};
/**
 * Receipt for a public comment reply or top-level comment queued for at-most-once delivery.
 */
export type CommentReplyAccepted = {
    replyId: string;
    commentId: string | null;
    threadId: string;
    status: OutgoingReplyStatus & unknown;
    platformReplyId: string | null;
    permalink: string | null;
};
/**
 * Delivery state of a reply sent through Peal: `pending`, `sent`, `failed`, or `unconfirmed` (network outcome unknown; confirm via `/confirm`).
 */
export type OutgoingReplyStatus = 'pending' | 'sent' | 'failed' | 'unconfirmed';
/**
 * Request body for replying to a comment or posting a top-level comment on a post.
 */
export type CreateCommentReply = {
    text: string;
    commentId?: string;
    socialAccountId?: string;
    platformPostId?: string;
    attachmentUrl?: string;
};
/**
 * One page of comments and nested replies for a post.
 */
export type PostCommentsPage = {
    thread: CommentThread & unknown;
    items: Array<Comment>;
    postComments: Array<OutgoingReply>;
    nextCursor: string | null;
};
/**
 * A public reply initiated through Peal and its at-most-once delivery status.
 */
export type OutgoingReply = {
    id: string;
    text: string;
    status: OutgoingReplyStatus & unknown;
    writtenAt: string;
    settledAt: string | null;
    platformReplyId: string | null;
    permalink: string | null;
    failureReason: string | null;
    unconfirmedReason: string | null;
};
/**
 * A comment on a post, with nested replies, capabilities, and moderation state.
 */
export type Comment = {
    id: string;
    platformCommentId: string;
    parentId: string | null;
    author: CommentAuthor | null;
    fromSocialAccount: boolean;
    text: string;
    permalink: string | null;
    writtenAt: string;
    shown: boolean;
    expired: boolean;
    answered: boolean;
    archived: boolean;
    isHidden: boolean;
    isLiked: boolean;
    isPinned: boolean;
    /**
     * Explicit YouTube moderation status when set (`published`, `heldForReview`, or `rejected`); null otherwise.
     */
    moderationStatus: unknown;
    canReply: boolean;
    canHide: boolean;
    canDelete: boolean;
    canLike: boolean;
    canPin: boolean;
    canPrivateReply: boolean;
    outgoingReplies: Array<OutgoingReply>;
    replies: Array<CommentReply>;
};
/**
 * A nested reply under a top-level comment.
 */
export type CommentReply = {
    id: string;
    platformCommentId: string;
    parentId: string | null;
    author: CommentAuthor | null;
    fromSocialAccount: boolean;
    text: string;
    permalink: string | null;
    writtenAt: string;
    shown: boolean;
    expired: boolean;
    answered: boolean;
    archived: boolean;
    isHidden: boolean;
    isLiked: boolean;
    isPinned: boolean;
    /**
     * Explicit YouTube moderation status when set (`published`, `heldForReview`, or `rejected`); null otherwise.
     */
    moderationStatus: unknown;
    canReply: boolean;
    canHide: boolean;
    canDelete: boolean;
    canLike: boolean;
    canPin: boolean;
    canPrivateReply: boolean;
    outgoingReplies: Array<OutgoingReply>;
};
/**
 * Explicit YouTube comment moderation status: `published`, `heldForReview`, or `rejected`.
 */
export type YouTubeModerationStatus = 'published' | 'heldForReview' | 'rejected';
/**
 * Public author information as reported by the social platform.
 */
export type CommentAuthor = {
    platformId: string;
    handle: string;
    displayName: string | null;
};
/**
 * One commented post on one social account, with its comment counts and status.
 */
export type CommentThread = {
    id: string;
    postId: string | null;
    platformPostId: string;
    socialAccountId: string;
    platform: Platform & unknown;
    publishedAt: string;
    status: InboxThreadStatus & unknown;
    tracking: ThreadTrackingStatus & unknown;
    commentCount: number;
    unansweredCount: number;
    lastCommentAt: string | null;
    isAd: boolean;
    adId: string | null;
};
/**
 * `reading` while Peal polls this post for new comments; `ended` once polling stopped.
 */
export type ThreadTrackingStatus = 'reading' | 'ended';
/**
 * `open` while the thread has unarchived comments (or is still reading with none yet); `archived` once every comment is archived or reading ended with none.
 */
export type InboxThreadStatus = 'open' | 'archived';
/**
 * A social network a channel connects to.
 */
export type Platform = 'x' | 'linkedin' | 'bluesky' | 'mastodon' | 'threads' | 'instagram' | 'facebook' | 'tiktok' | 'youtube' | 'pinterest' | 'googleBusiness' | 'discord' | 'telegram' | 'slack' | 'snapchat';
export type ReactionPendingEncoded = {
    _tag: 'ReactionPending';
    code?: string;
    message?: string;
    requestId?: string;
    action?: string;
};
export type ReactionUnavailableEncoded = {
    _tag: 'ReactionUnavailable';
    code?: string;
    message?: string;
    requestId?: string;
    standing?: 'available' | 'reconnect' | 'unsupported';
};
/**
 * Result of liking or unliking a post.
 */
export type PostReactionResult = {
    threadId: string;
    action: ReactionAction & unknown;
    status: CommentModerationStatus & unknown;
};
/**
 * Reaction action requested: `like` or `unlike`.
 */
export type ReactionAction = 'like' | 'unlike';
export type AutomationNotFoundEncoded = {
    _tag: 'AutomationNotFound';
    code?: string;
    message?: string;
    requestId?: string;
    automationId?: string;
};
/**
 * Execution logs, non-matching keyword debug samples, and short-link click totals for a comment automation.
 */
export type CommentAutomationLogs = {
    items: Array<CommentAutomationLogEntry>;
    misses: Array<CommentAutomationMiss>;
    linkClicks: Array<AutomationLinkClicks>;
};
/**
 * Click-tracking summary for a Peal short link referenced by a comment automation.
 */
export type AutomationLinkClicks = {
    code: string;
    shortUrl: string | null;
    clicks: number;
};
/**
 * Recent non-matching comment sample kept for keyword debugging without author PII.
 */
export type CommentAutomationMiss = {
    commentId: string;
    textSnippet: string;
    writtenAt: string;
    at: string;
};
/**
 * Execution log entry for one comment that matched a comment automation.
 */
export type CommentAutomationLogEntry = {
    commentId: string;
    status: CommentAutomationExecutionStatus1 & unknown;
    dmStatus: CommentAutomationDeliveryStatus | null;
    publicReplyStatus: CommentAutomationDeliveryStatus | null;
    dmReplyId: string | null;
    publicReplyId: string | null;
    failureCode: string | null;
    at: string;
    updatedAt: string;
};
/**
 * Delivery state of an individual DM or public reply attempt.
 */
export type CommentAutomationDeliveryStatus = 'pending' | 'sent' | 'failed' | 'unconfirmed';
/**
 * Execution outcome of a matched comment: `pending`, `sent`, `failed`, `skipped`, or `gated`.
 */
export type CommentAutomationExecutionStatus1 = 'pending' | 'sent' | 'failed' | 'skipped' | 'gated';
/**
 * Filter execution entries by status (`pending`, `sent`, `failed`, `skipped`, or `gated`).
 */
export type CommentAutomationExecutionStatus = 'pending' | 'sent' | 'failed' | 'skipped' | 'gated';
export type AutomationOverEncoded = {
    _tag: 'AutomationOver';
    code?: string;
    message?: string;
    requestId?: string;
    reason?: string;
};
/**
 * A keyword-driven comment automation rule and its current runtime state.
 */
export type CommentAutomation = {
    id: string;
    status: CommentAutomationStatus & unknown;
    scope: CommentAutomationScope & unknown;
    keywords: Array<string>;
    matchMode: CommentAutomationMatchMode & unknown;
    dm: CommentAutomationDmAction | null;
    commentReply: CommentAutomationReplyAction | null;
    publicReplyPolicy: CommentAutomationPublicReplyPolicy & unknown;
    repeatPolicy: CommentAutomationRepeatPolicy & unknown;
    audience: CommentAutomationAudience & unknown;
    actions: Array<CommentAutomationSideEffect>;
    alsoMatchInDms: boolean;
    triggers: Array<CommentAutomationTrigger>;
    answersFrom: string | null;
    repliesToday: number;
    endedReason: string | null;
    endedAt: string | null;
    linkClicks: Array<AutomationLinkClicks>;
};
/**
 * Trigger event that fires the automation: `comment` (default, all supported platforms), `story_reply` (Instagram only), `story_mention` (Instagram only), or `live_comment` (Instagram only).
 */
export type CommentAutomationTrigger = 'comment' | 'story_reply' | 'story_mention' | 'live_comment';
/**
 * Optional side-effect action performed on the triggering comment (`like` or `hide`).
 */
export type CommentAutomationSideEffect = 'like' | 'hide';
/**
 * Audience filter: `all` (everyone, default) or `followers_only` (Instagram live follower gate).
 */
export type CommentAutomationAudience = 'all' | 'followers_only';
/**
 * How often one commenter may trigger this rule: `once` (default), `cooldown` (with `hours`), or `always`.
 */
export type CommentAutomationRepeatPolicy = {
    type: 'once';
} | {
    type: 'cooldown';
    hours: number;
} | {
    type: 'always';
};
/**
 * When to post a public comment reply alongside an automated DM: `after_dm` (only after the DM succeeds), `always` (immediately), or `never` (DM only).
 */
export type CommentAutomationPublicReplyPolicy = 'after_dm' | 'always' | 'never';
/**
 * Public comment reply variations to post under matching comments.
 */
export type CommentAutomationReplyAction = {
    variations: Array<string>;
};
/**
 * Automated DM payload with optional rich buttons, quick replies, or cards (Instagram and Facebook only).
 */
export type CommentAutomationDmAction = {
    message: string;
    buttons?: Array<CommentAutomationDmButton>;
    quickReplies?: Array<CommentAutomationDmQuickReply>;
    cards?: Array<CommentAutomationDmCard>;
};
/**
 * Generic template card element attached to an automated DM (up to 10).
 */
export type CommentAutomationDmCard = {
    title: string;
    subtitle?: string | null;
    imageUrl?: string | null;
    defaultUrl?: string | null;
    buttons?: Array<CommentAutomationDmButton>;
};
/**
 * Interactive URL or postback button attached to an automated DM (up to 3).
 */
export type CommentAutomationDmButton = {
    type: 'url';
    title: string;
    url: string;
} | {
    type: 'postback';
    title: string;
    payload: string;
};
/**
 * Quick-reply chip attached to an automated DM (up to 13).
 */
export type CommentAutomationDmQuickReply = {
    title: string;
    payload: string;
};
/**
 * How keywords match comment text: `word` (whole word/phrase boundaries, default), `contains` (substring), or `exact` (entire trimmed comment).
 */
export type CommentAutomationMatchMode = 'contains' | 'word' | 'exact';
/**
 * Where this automation listens for comments: one Peal post, one external platform post (takes precedence over account-wide rules), or every post on a social account.
 */
export type CommentAutomationScope = {
    type: 'post';
    postId: string;
} | {
    type: 'platform_post';
    socialAccountId: string;
    platformPostId: string;
} | {
    type: 'social_account';
    socialAccountId: string;
};
/**
 * Lifecycle status of a comment automation: `active`, `paused`, or `ended`.
 */
export type CommentAutomationStatus = 'active' | 'paused' | 'ended';
export type InvalidAutomationActionEncoded = {
    _tag: 'InvalidAutomationAction';
    code?: string;
    message?: string;
    requestId?: string;
    problem?: string;
};
export type DmNotSupportedEncoded = {
    _tag: 'DmNotSupported';
    code?: string;
    message?: string;
    requestId?: string;
    platform?: string;
};
export type InvalidKeywordsEncoded = {
    _tag: 'InvalidKeywords';
    code?: string;
    message?: string;
    requestId?: string;
    problem?: 'none' | 'tooMany' | 'tooLong';
};
/**
 * Partial update for a live or paused comment automation. Omitted fields stay unchanged.
 */
export type UpdateCommentAutomation = {
    keywords?: Array<string>;
    matchMode?: CommentAutomationMatchMode;
    dm?: CommentAutomationDmAction | null;
    commentReply?: CommentAutomationReplyAction | null;
    publicReplyPolicy?: CommentAutomationPublicReplyPolicy;
    repeatPolicy?: CommentAutomationRepeatPolicy;
    audience?: CommentAutomationAudience;
    actions?: Array<CommentAutomationSideEffect>;
    alsoMatchInDms?: boolean;
    triggers?: Array<CommentAutomationTrigger>;
};
export type AutomationNotPossibleEncoded = {
    _tag: 'AutomationNotPossible';
    code?: string;
    message?: string;
    requestId?: string;
    platform?: string;
};
export type TooManyAutomationsEncoded = {
    _tag: 'TooManyAutomations';
    code?: string;
    message?: string;
    requestId?: string;
    maximum?: number;
};
export type AutomationExistsEncoded = {
    _tag: 'AutomationExists';
    code?: string;
    message?: string;
    requestId?: string;
    automationId?: string;
};
/**
 * Configuration for a new comment automation. Provide one scope (`socialAccountId`, `{ socialAccountId, platformPostId }`, or `postId`) and at least one action (`dm` and/or `commentReply`).
 */
export type CreateCommentAutomation = {
    socialAccountId?: string;
    platformPostId?: string;
    postId?: string;
    keywords: Array<string>;
    matchMode?: CommentAutomationMatchMode;
    dm?: CommentAutomationDmAction;
    commentReply?: CommentAutomationReplyAction;
    publicReplyPolicy?: CommentAutomationPublicReplyPolicy;
    repeatPolicy?: CommentAutomationRepeatPolicy;
    audience?: CommentAutomationAudience;
    actions?: Array<CommentAutomationSideEffect>;
    alsoMatchInDms?: boolean;
    triggers?: Array<CommentAutomationTrigger>;
};
/**
 * The workspace's active and paused comment automations.
 */
export type CommentAutomationList = {
    items: Array<CommentAutomation>;
};
export type ReplyNotFoundEncoded = {
    _tag: 'ReplyNotFound';
    code?: string;
    message?: string;
    requestId?: string;
    replyId?: string;
};
/**
 * Result of confirming an unconfirmed reply.
 */
export type ConfirmReplyResult = {
    commentId: string | null;
    threadId: string;
    replyId: string;
    /**
     * Final settled status of the reply.
     */
    status: 'sent' | 'failed';
};
/**
 * Request body for settling an unconfirmed public or private reply.
 */
export type ConfirmCommentReply = {
    replyId: string;
    found: boolean;
    private?: boolean;
    socialAccountId?: string;
};
/**
 * Result of archiving or reopening a comment.
 */
export type CommentArchiveResult = {
    commentId: string;
    threadId: string;
    archived: boolean;
};
export type PrivateReplyExistsEncoded = {
    _tag: 'PrivateReplyExists';
    code?: string;
    message?: string;
    requestId?: string;
    replyId?: string;
};
export type PrivateReplyUnavailableEncoded = {
    _tag: 'PrivateReplyUnavailable';
    code?: string;
    message?: string;
    requestId?: string;
    standing?: 'available' | 'reconnect' | 'unsupported';
};
export type PrivateReplyNotPossibleEncoded = {
    _tag: 'PrivateReplyNotPossible';
    code?: string;
    message?: string;
    requestId?: string;
    reason?: 'ownComment' | 'gone' | 'tooOld';
};
/**
 * Receipt for a one-time private reply queued for at-most-once delivery.
 */
export type PrivateReplyAccepted = {
    replyId: string;
    commentId: string;
    threadId: string;
    status: OutgoingReplyStatus & unknown;
};
/**
 * Request body for sending a one-time private reply to a comment's author.
 */
export type CreatePrivateReply = {
    text: string;
    socialAccountId?: string;
};
/**
 * Result of setting a YouTube comment's explicit moderation status.
 */
export type CommentModerationStatusResult = {
    commentId: string;
    threadId: string;
    moderationStatus: YouTubeModerationStatus & unknown;
    status: CommentModerationStatus & unknown;
};
/**
 * Request body for setting a YouTube comment's explicit moderation status.
 */
export type SetCommentModerationStatus = {
    status: YouTubeModerationStatus & unknown;
    socialAccountId?: string;
    platformPostId?: string;
};
export type PinPendingEncoded = {
    _tag: 'PinPending';
    code?: string;
    message?: string;
    requestId?: string;
    action?: string;
};
export type PinUnavailableEncoded = {
    _tag: 'PinUnavailable';
    code?: string;
    message?: string;
    requestId?: string;
    standing?: 'available' | 'reconnect' | 'unsupported';
};
/**
 * Result of pinning or unpinning a comment.
 */
export type CommentPinResult = {
    commentId: string;
    threadId: string;
    action: PinAction & unknown;
    status: CommentModerationStatus & unknown;
};
/**
 * Pin action requested on a comment: `pin` or `unpin`.
 */
export type PinAction = 'pin' | 'unpin';
/**
 * Result of liking or unliking a comment.
 */
export type CommentReactionResult = {
    commentId: string;
    threadId: string;
    action: ReactionAction & unknown;
    status: CommentModerationStatus & unknown;
};
/**
 * One page of commented posts, plus partial-failure metadata for accounts needing reconnect.
 */
export type CommentThreadPage = {
    items: Array<CommentThread>;
    nextCursor: string | null;
    partialFailures: Array<AccountPartialFailure>;
};
/**
 * Metadata for a connected social account that needs attention while listing comments.
 */
export type AccountPartialFailure = {
    socialAccountId: string;
    platform: Platform & unknown;
    reason: AccountPartialFailureReason & unknown;
};
/**
 * Why comments for a social account could not be refreshed: `reconnectNeeded` (expired or revoked token) or `disabled` (account turned off).
 */
export type AccountPartialFailureReason = 'reconnectNeeded' | 'disabled';
export type AdReconnectNeededEncoded = {
    _tag: 'AdReconnectNeeded';
    code?: string;
    message?: string;
    requestId?: string;
    adAccountId?: string;
};
export type AdNetworkUnavailableEncoded = {
    _tag: 'AdNetworkUnavailable';
    code?: string;
    message?: string;
    requestId?: string;
    networkCode?: string;
    retryAfterSeconds?: number;
};
export type AdOperationUnsupportedEncoded = {
    _tag: 'AdOperationUnsupported';
    code?: string;
    message?: string;
    requestId?: string;
    network?: string;
    operation?: string;
};
export type AdNetworkRefusedEncoded = {
    _tag: 'AdNetworkRefused';
    code?: string;
    message?: string;
    requestId?: string;
    kind?: string;
    networkCode?: string;
};
export type AdObjectNotFoundEncoded = {
    _tag: 'AdObjectNotFound';
    code?: string;
    message?: string;
    requestId?: string;
    objectKind?: string;
    objectId?: string;
};
export type AdAccountNotFoundEncoded = {
    _tag: 'AdAccountNotFound';
    code?: string;
    message?: string;
    requestId?: string;
    adAccountId?: string;
};
export type AdSavedAudiencePage = {
    items: Array<AdSavedAudience>;
    nextCursor: string | null;
};
/**
 * A reusable saved targeting audience on a connected ad account.
 */
export type AdSavedAudience = {
    id: string;
    adAccountId: string;
    name: string;
    description: string | null;
    approximateCountLowerBound: number | null;
    approximateCountUpperBound: number | null;
    targeting: AdTargetingSpec | null;
    createdAt: string | null;
    updatedAt: string | null;
};
/**
 * Cross-network audience targeting: countries, age bounds, genders, interests, custom audiences, placements, keywords, communities, and B2B firmographics.
 */
export type AdTargetingSpec = {
    countries: Array<string>;
    ageMin?: number;
    ageMax?: number;
    genders?: Array<'all' | 'male' | 'female'>;
    locales?: Array<string>;
    interestIds?: Array<string>;
    behaviorIds?: Array<string>;
    customAudienceIds?: Array<string>;
    excludedCustomAudienceIds?: Array<string>;
    publisherPlatforms?: Array<'facebook' | 'instagram' | 'audience_network' | 'messenger' | 'search' | 'display' | 'youtube' | 'linkedin' | 'tiktok' | 'pinterest' | 'x' | 'reddit' | 'snapchat' | 'microsoft'>;
    devicePlatforms?: Array<'mobile' | 'desktop'>;
    keywords?: Array<string>;
    negativeKeywords?: Array<string>;
    communities?: Array<string>;
    jobTitles?: Array<string>;
    industries?: Array<string>;
    companySizes?: Array<string>;
    seniorities?: Array<string>;
};
/**
 * Summary of a company audience upload.
 */
export type AdAudienceCompaniesResult = {
    audienceId: string;
    adAccountId: string;
    receivedCount: number;
};
/**
 * Upload companies into a B2B matched company audience (LinkedIn).
 */
export type UploadAdAudienceCompanies = {
    adAccountId: string;
    consentConfirmed: true;
    companies: Array<AdAudienceCompanyInput>;
};
/**
 * One company entry for B2B matched company audiences (e.g. LinkedIn).
 */
export type AdAudienceCompanyInput = {
    companyName?: string;
    companyDomain?: string;
    linkedinOrgUrn?: string;
    stockSymbol?: string;
    country?: string;
};
/**
 * Summary of a SHA-256 hashed custom audience user upload or removal (contains no PII).
 */
export type AdAudienceUsersResult = {
    audienceId: string;
    adAccountId: string;
    receivedCount: number;
    invalidCount: number;
    hashedServerSide: true;
    sessionId: string | null;
};
/**
 * Add or remove users in a custom audience. All PII is normalized and SHA-256 hashed server-side before leaving Peal.
 */
export type ModifyAdAudienceUsers = {
    adAccountId: string;
    customerFileSource: AdCustomerFileSource;
    /**
     * Must be `true`, confirming lawful collection and consent for custom audience matching.
     */
    consentConfirmed: true;
    users: Array<AdAudienceUserInput>;
};
/**
 * One user record for custom audience matching. Normalized and SHA-256 hashed server-side before leaving Peal; never stored or logged in plaintext.
 */
export type AdAudienceUserInput = {
    email?: string;
    phone?: string;
    firstName?: string;
    lastName?: string;
    city?: string;
    state?: string;
    country?: string;
    postalCode?: string;
    externalId?: string;
};
/**
 * Explicit declaration of how customer-list records were sourced (`USER_PROVIDED_ONLY`, `PARTNER_PROVIDED_ONLY`, or `BOTH_USER_AND_PARTNER_PROVIDED`).
 */
export type AdCustomerFileSource = 'USER_PROVIDED_ONLY' | 'PARTNER_PROVIDED_ONLY' | 'BOTH_USER_AND_PARTNER_PROVIDED';
/**
 * A custom audience on a connected ad account.
 */
export type AdAudience = {
    id: string;
    adAccountId: string;
    name: string;
    description: string | null;
    subtype: AdAudienceSubtype;
    approximateCountLowerBound: number | null;
    approximateCountUpperBound: number | null;
    customerFileSource: string | null;
    status: string | null;
    createdAt: string | null;
    updatedAt: string | null;
};
/**
 * Type of custom audience.
 */
export type AdAudienceSubtype = 'custom' | 'website' | 'app' | 'engagement' | 'lookalike' | 'companyList' | 'other';
/**
 * Update a custom audience's name or description.
 */
export type UpdateAdAudience = {
    adAccountId: string;
    name?: string;
    description?: string;
};
/**
 * Create a custom or lookalike audience. Customer-list audiences (`subtype: 'custom'`) require `customerFileSource` and `consentConfirmed: true`.
 */
export type CreateAdAudience = {
    adAccountId: string;
    name: string;
    description?: string;
    subtype: AdAudienceSubtype;
    customerFileSource?: AdCustomerFileSource;
    consentConfirmed?: boolean;
    retentionDays?: number;
    pixelId?: string;
    lookalikeOriginAudienceId?: string;
    lookalikeCountry?: string;
    lookalikeRatio?: number | 'Infinity' | '-Infinity' | 'NaN';
};
export type AdAudiencePage = {
    items: Array<AdAudience>;
    nextCursor: string | null;
};
/**
 * Suggested bid guidance in integer minor units and estimated reach bounds.
 */
export type AdBidPricing = {
    adAccountId: string;
    currency: string;
    estimateReady: boolean;
    suggestedBidMin: number | null;
    suggestedBidMedian: number | null;
    suggestedBidMax: number | null;
    estimatedDailyReachLowerBound: number | null;
    estimatedDailyReachUpperBound: number | null;
};
/**
 * Request suggested bid pricing and estimated monthly active reach for targeting.
 */
export type EstimateAdBidPricing = {
    adAccountId: string;
    targeting: AdTargetingSpec;
    optimizationGoal: AdOptimizationGoal;
    currency?: string;
};
/**
 * What delivery optimizes for on an ad set.
 */
export type AdOptimizationGoal = 'impressions' | 'reach' | 'linkClicks' | 'landingPageViews' | 'postEngagement' | 'leadGeneration' | 'conversions' | 'videoViews' | 'conversations' | 'qualityCall' | 'appInstalls';
/**
 * Estimated reachable users for a targeting specification.
 */
export type AdReachEstimate = {
    adAccountId: string;
    estimateReady: boolean;
    usersLowerBound: number | null;
    usersUpperBound: number | null;
};
/**
 * Request an estimated audience size for a targeting specification.
 */
export type EstimateAdReach = {
    adAccountId: string;
    targeting: AdTargetingSpec;
    optimizationGoal?: AdOptimizationGoal;
};
/**
 * Matching targeting options from an ad network.
 */
export type AdTargetingSearchResult = {
    adAccountId: string;
    items: Array<AdTargetingOption>;
};
/**
 * A targeting option returned by interest search, targeting search, or browse.
 */
export type AdTargetingOption = {
    id: string;
    name: string;
    type: AdTargetingOptionType;
    path: Array<string>;
    description: string | null;
    audienceSizeLowerBound: number | null;
    audienceSizeUpperBound: number | null;
};
/**
 * Category of a discoverable targeting option.
 */
export type AdTargetingOptionType = 'interest' | 'behavior' | 'demographic' | 'employer' | 'jobTitle' | 'industry' | 'location' | 'locale' | 'keyword' | 'community' | 'other';
export type InvalidDateRangeEncoded = {
    _tag: 'InvalidDateRange';
    code?: string;
    message?: string;
    requestId?: string;
};
/**
 * Granular analytics with optional demographic or placement breakdowns.
 */
export type AdAnalytics = {
    adAccountId: string;
    objectKind: 'account' | 'campaign' | 'adSet' | 'ad';
    objectId: string;
    currency: string;
    since: string;
    until: string;
    breakdowns: Array<AdBreakdownDimension>;
    totals: AdTreeMetrics;
    rows: Array<AdInsightRow>;
};
/**
 * One row of granular ad insights, optionally segmented by breakdowns and date.
 */
export type AdInsightRow = {
    objectId: string | null;
    objectName: string | null;
    day: string | null;
    spend: number;
    impressions: number;
    reach: number | null;
    clicks: number;
    results: number | null;
    ctr: number | 'Infinity' | '-Infinity' | 'NaN' | null;
    cpc: number | null;
    cpm: number | null;
    breakdowns: {
        [key: string]: string;
    };
};
/**
 * Metrics snapshot for one node in the campaign -> ad set -> ad tree.
 */
export type AdTreeMetrics = {
    spend: number;
    impressions: number;
    clicks: number;
    results: number | null;
    ctr: number | 'Infinity' | '-Infinity' | 'NaN' | null;
    cpc: number | null;
    cpm: number | null;
};
/**
 * Demographic or placement breakdown dimension (`age`, `gender`, `country`, `publisher_platform`, `device_platform`, or `region`).
 */
export type AdBreakdownDimension = 'age' | 'gender' | 'country' | 'publisher_platform' | 'device_platform' | 'region';
/**
 * Rendered ad preview markup or shareable URL for the requested format.
 */
export type AdPreview = {
    format: string;
    iframeHtml: string | null;
    previewUrl: string | null;
};
/**
 * Ad placement format for rendering a preview.
 */
export type AdPreviewFormat = 'DESKTOP_FEED_STANDARD' | 'MOBILE_FEED_STANDARD' | 'INSTAGRAM_STANDARD' | 'INSTAGRAM_STORY' | 'INSTAGRAM_REELS' | 'FACEBOOK_STORY_MOBILE' | 'RIGHT_COLUMN_STANDARD';
/**
 * A proposed ad mutation staged for human-in-the-loop review before committing spend or touching the ad network.
 */
export type StagedChange = {
    id: string;
    adAccountId: string;
    kind: StagedChangeKind;
    targetId: string | null;
    summary: string;
    payload: {
        [key: string]: unknown;
    };
    estimatedSpend: number | null;
    currency: string | null;
    status: StagedChangeStatus;
    resultObjectId: string | null;
    failureCode: string | null;
    createdBy: string;
    createdAt: string;
    updatedAt: string;
    confirmedAt: string | null;
};
/**
 * Lifecycle status of a staged change.
 */
export type StagedChangeStatus = 'pending' | 'confirmed' | 'unconfirmed' | 'failed' | 'discarded';
/**
 * Kind of ad mutation held in a staged change awaiting human confirmation.
 */
export type StagedChangeKind = 'createStandaloneAd' | 'createCampaign' | 'updateCampaign' | 'setCampaignStatus' | 'createAdSet' | 'updateAdSet' | 'setAdSetStatus' | 'updateAd' | 'setAdStatus';
export type ManagedAdsLimitReachedEncoded = {
    _tag: 'ManagedAdsLimitReached';
    code?: string;
    message?: string;
    requestId?: string;
    reason?: string;
    resetsAt?: string;
};
export type BoostExistsEncoded = {
    _tag: 'BoostExists';
    code?: string;
    message?: string;
    requestId?: string;
    boostId?: string;
};
export type CeilingExceededEncoded = {
    _tag: 'CeilingExceeded';
    code?: string;
    message?: string;
    requestId?: string;
    ceiling?: {
        amount: number;
        currency: string;
    };
    month?: string;
    committed?: number;
    requested?: number;
};
export type HeldElsewhereEncoded = {
    _tag: 'HeldElsewhere';
    code?: string;
    message?: string;
    requestId?: string;
};
export type SpendingOffEncoded = {
    _tag: 'SpendingOff';
    code?: string;
    message?: string;
    requestId?: string;
};
export type AccountUnusableEncoded = {
    _tag: 'AccountUnusable';
    code?: string;
    message?: string;
    requestId?: string;
    status?: string;
};
export type SpendingUnavailableEncoded = {
    _tag: 'SpendingUnavailable';
    code?: string;
    message?: string;
    requestId?: string;
    network?: string;
};
export type InvalidBoostEncoded = {
    _tag: 'InvalidBoost';
    code?: string;
    message?: string;
    requestId?: string;
    violations?: Array<string>;
};
export type CurrencyMismatchEncoded = {
    _tag: 'CurrencyMismatch';
    code?: string;
    message?: string;
    requestId?: string;
    expected?: string;
    given?: string;
};
/**
 * Edit a pending staged change's summary, payload, or spend estimate before confirmation.
 */
export type UpdateStagedChange = {
    summary?: string;
    payload?: {
        [key: string]: unknown;
    };
    estimatedSpend?: number | null;
};
/**
 * Stage a proposed ad change for human review without committing spend or calling the ad network.
 */
export type CreateStagedChange = {
    adAccountId: string;
    kind: StagedChangeKind;
    targetId?: string | null;
    summary: string;
    payload: {
        [key: string]: unknown;
    };
    estimatedSpend?: number | null;
    currency?: string | null;
};
/**
 * Staged ad changes in the workspace.
 */
export type StagedChangeList = {
    items: Array<StagedChange>;
};
/**
 * Status and (when completed) rows of an asynchronous ad insights report.
 */
export type AdsReport = {
    reportId: string;
    adAccountId: string;
    status: 'pending' | 'running' | 'completed' | 'failed';
    percentComplete: number;
    rows: Array<AdInsightRow>;
};
/**
 * Start an asynchronous ad insights report job at the ad network.
 */
export type CreateAdsReport = {
    adAccountId: string;
    level: 'account' | 'campaign' | 'adSet' | 'ad';
    since: string;
    until: string;
    breakdowns?: Array<AdBreakdownDimension>;
    timeIncrement?: '1' | 'all_days' | 'monthly';
};
/**
 * Live insights query answer from the ad network.
 */
export type AdsInsightsQueryResult = {
    adAccountId: string;
    level: 'account' | 'campaign' | 'adSet' | 'ad';
    currency: string;
    since: string;
    until: string;
    breakdowns: Array<AdBreakdownDimension>;
    rows: Array<AdInsightRow>;
};
/**
 * Chronological ad spend and performance time series.
 */
export type AdsTimeline = {
    adAccountId: string;
    currency: string;
    since: string;
    until: string;
    granularity: 'day' | 'week' | 'month';
    points: Array<AdsTimelinePoint>;
    totals: AdTreeMetrics;
};
/**
 * One time-series bucket (day, week, or month) of ad performance.
 */
export type AdsTimelinePoint = {
    period: string;
    metrics: AdTreeMetrics;
};
/**
 * Account-wide KPI performance summary with top campaigns and optional comparison.
 */
export type AdsPerformance = {
    adAccountId: string;
    currency: string;
    since: string;
    until: string;
    compareSince: string | null;
    compareUntil: string | null;
    totals: AdTreeMetrics;
    comparison: AdTreeMetrics | null;
    activeCampaigns: number;
    topCampaigns: Array<{
        campaignId: string;
        name: string;
        status: string;
        metrics: AdTreeMetrics;
    }>;
};
/**
 * Render a placement preview for a creative specification.
 */
export type GenerateAdPreview = {
    adAccountId: string;
    format: AdPreviewFormat;
    creative: AdCreativeSpec;
};
/**
 * Reference an existing `creativeId` or supply inline copy, media, CTA, and destination.
 */
export type AdCreativeSpec = {
    creativeId?: string;
    name?: string;
    headline?: string;
    primaryText?: string;
    description?: string;
    callToAction?: string;
    destinationUrl?: string;
    imageHash?: string;
    imageUrl?: string;
    videoId?: string;
    pageId?: string;
    instagramAccountId?: string;
    postId?: string;
    leadFormId?: string;
    phoneNumber?: string;
    messagingChannel?: 'whatsapp' | 'messenger' | 'instagram_direct';
};
/**
 * An uploaded video asset in the ad account's media library.
 */
export type AdVideo = {
    id: string;
    adAccountId: string;
    title: string | null;
    description: string | null;
    lengthSeconds: number | 'Infinity' | '-Infinity' | 'NaN' | null;
    thumbnailUrl: string | null;
    status: string | null;
    createdAt: string | null;
};
/**
 * Upload a video to the ad account's library from a media URL.
 */
export type UploadAdVideo = {
    adAccountId: string;
    fileUrl: string;
    title?: string;
    description?: string;
};
export type AdVideoPage = {
    items: Array<AdVideo>;
    nextCursor: string | null;
};
/**
 * An uploaded image asset in the ad account's media library.
 */
export type AdImage = {
    hash: string;
    adAccountId: string;
    name: string | null;
    url: string | null;
    width: number | null;
    height: number | null;
    createdAt: string | null;
};
/**
 * Upload an image to the ad account's library from base64 bytes or a source URL.
 */
export type UploadAdImage = {
    adAccountId: string;
    name?: string;
    bytesBase64?: string;
    sourceUrl?: string;
};
export type AdImagePage = {
    items: Array<AdImage>;
    nextCursor: string | null;
};
/**
 * An ad creative on a connected ad account.
 */
export type AdCreative = {
    id: string;
    adAccountId: string;
    name: string;
    title: string | null;
    body: string | null;
    callToAction: string | null;
    destinationUrl: string | null;
    imageHash: string | null;
    imageUrl: string | null;
    videoId: string | null;
    thumbnailUrl: string | null;
    status: string | null;
};
/**
 * Update mutable fields of an existing ad creative.
 */
export type UpdateAdCreative = {
    adAccountId: string;
    name?: string;
    status?: 'active' | 'deleted';
};
/**
 * Create a reusable ad creative on a connected ad account.
 */
export type CreateAdCreative = {
    adAccountId: string;
    name: string;
    creative: AdCreativeSpec;
};
export type AdCreativePage = {
    items: Array<AdCreative>;
    nextCursor: string | null;
};
/**
 * Platform review verdict and coded issues for one ad.
 */
export type AdReview = {
    adId: string;
    adAccountId: string;
    reviewStatus: 'approved' | 'inReview' | 'rejected' | 'withIssues' | 'paused' | 'unknown';
    effectiveStatus: string | null;
    issues: Array<AdReviewIssue>;
};
/**
 * A coded platform review or delivery issue (never raw message strings).
 */
export type AdReviewIssue = {
    code: string;
    level: 'error' | 'warning' | 'info';
    field: string | null;
};
/**
 * The original and duplicated object ids and resulting status.
 */
export type DuplicateAdObjectResult = {
    sourceId: string;
    copiedId: string;
    status: AdEntityStatus;
};
/**
 * Normalized lifecycle status for a campaign, ad set, or ad (`unconfirmed` when an activation's answer was lost and a human must verify).
 */
export type AdEntityStatus = 'active' | 'paused' | 'inReview' | 'rejected' | 'completed' | 'archived' | 'deleted' | 'unconfirmed' | 'other';
/**
 * Duplicate a campaign, ad set, or ad (defaults to `paused`).
 */
export type DuplicateAdObject = {
    adAccountId: string;
    name?: string;
    parentId?: string;
    deepCopy?: boolean;
    status?: 'paused' | 'active';
};
/**
 * An ad on a connected ad account.
 */
export type Ad = {
    id: string;
    adAccountId: string;
    campaignId: string | null;
    adSetId: string;
    creativeId: string | null;
    name: string;
    status: AdEntityStatus;
    effectiveStatus: string | null;
    createdAt: string | null;
};
/**
 * Transition a campaign, ad set, or ad to `active`, `paused`, or `archived`.
 */
export type SetAdStatus = {
    adAccountId: string;
    status: AdWritableStatus;
};
/**
 * Desired status for a campaign, ad set, or ad (`active`, `paused`, or `archived`).
 */
export type AdWritableStatus = 'active' | 'paused' | 'archived';
/**
 * Update mutable fields (name or creative) of an existing ad.
 */
export type UpdateAd = {
    adAccountId: string;
    name?: string;
    creative?: AdCreativeSpec;
};
export type AdPage = {
    items: Array<Ad>;
    nextCursor: string | null;
};
/**
 * Active (and optionally dismissed) ads alerts for the workspace.
 */
export type AdAlertList = {
    items: Array<AdAlert>;
};
/**
 * An actionable ads alert with coded details and dismissal state.
 */
export type AdAlert = {
    id: string;
    adAccountId: string;
    kind: 'adRejected' | 'accountUnusable' | 'reconnectNeeded' | 'unconfirmedBoost' | 'spendCapNearing' | 'ceilingNearing';
    severity: 'critical' | 'warning' | 'info';
    objectKind: 'account' | 'boost' | 'campaign' | 'adSet' | 'ad';
    objectId: string;
    code: string | null;
    dismissed: boolean;
    detectedAt: string;
};
/**
 * An ad set / ad group on a connected ad account.
 */
export type AdSet = {
    id: string;
    adAccountId: string;
    campaignId: string;
    name: string;
    status: AdEntityStatus;
    optimizationGoal: string | null;
    billingEvent: string | null;
    bidStrategy: string | null;
    bidAmount: number | null;
    dailyBudget: number | null;
    lifetimeBudget: number | null;
    currency: string;
    startsAt: string | null;
    endsAt: string | null;
    targeting: AdTargetingSpec | null;
};
/**
 * Update mutable fields of an existing ad set.
 */
export type UpdateAdSet = {
    adAccountId: string;
    name?: string;
    budget?: AdBudgetInput;
    currency?: string;
    bidAmount?: number;
    endsAt?: string;
    targeting?: AdTargetingSpec;
    beneficiary?: string | null;
    payer?: string | null;
};
/**
 * Daily or lifetime budget in integer minor units of the account's currency.
 */
export type AdBudgetInput = {
    type: 'daily';
    amount: number;
} | {
    type: 'lifetime';
    amount: number;
};
/**
 * Create an ad set under an existing campaign (defaults to `paused`; reserves spend against Ceiling).
 */
export type CreateAdSet = {
    adAccountId: string;
    campaignId: string;
    name: string;
    status?: 'paused' | 'active';
    optimizationGoal?: AdOptimizationGoal;
    bidStrategy?: AdBidStrategy;
    bidAmount?: number;
    budget: AdBudgetInput;
    currency: string;
    startsAt?: string | null;
    endsAt: string;
    targeting: AdTargetingSpec;
    specialAdCategory?: 'none' | 'housing' | 'employment' | 'financialProductsServices' | 'issuesElectionsPolitics';
    beneficiary?: string | null;
    payer?: string | null;
};
/**
 * Bidding strategy for an ad set or campaign.
 */
export type AdBidStrategy = 'lowestCost' | 'costCap' | 'bidCap' | 'targetRoas' | 'manualCpc';
export type AdSetPage = {
    items: Array<AdSet>;
    nextCursor: string | null;
};
/**
 * Unified campaign -> ad set -> ad tree with aggregated metrics and optional period-over-period comparison.
 */
export type AdTree = {
    adAccountId: string;
    currency: string;
    since: string | null;
    until: string | null;
    compareSince: string | null;
    compareUntil: string | null;
    totals: AdTreeMetrics;
    comparisonTotals: AdTreeMetrics | null;
    campaigns: Array<AdTreeCampaignNode>;
};
/**
 * Campaign node with its nested ad sets and ads.
 */
export type AdTreeCampaignNode = {
    id: string;
    name: string;
    status: AdEntityStatus;
    objective: string | null;
    dailyBudget: number | null;
    lifetimeBudget: number | null;
    metrics: AdTreeMetrics;
    comparison: AdTreeMetrics | null;
    adSets: Array<AdTreeAdSetNode>;
};
/**
 * Ad set node with its child ads in the unified ads tree.
 */
export type AdTreeAdSetNode = {
    id: string;
    name: string;
    status: AdEntityStatus;
    dailyBudget: number | null;
    lifetimeBudget: number | null;
    metrics: AdTreeMetrics;
    comparison: AdTreeMetrics | null;
    ads: Array<AdTreeAdNode>;
};
/**
 * Leaf ad node in the unified ads tree.
 */
export type AdTreeAdNode = {
    id: string;
    name: string;
    status: AdEntityStatus;
    creativeId: string | null;
    metrics: AdTreeMetrics;
    comparison: AdTreeMetrics | null;
};
/**
 * Full details of one campaign on a connected ad account.
 */
export type AdCampaignDetails = {
    id: string;
    adAccountId: string;
    name: string;
    status: AdEntityStatus;
    objective: string | null;
    buyingType: string | null;
    dailyBudget: number | null;
    lifetimeBudget: number | null;
    spendCap: number | null;
    currency: string;
    createdAt: string | null;
    updatedAt: string | null;
};
/**
 * Update mutable fields of an existing campaign.
 */
export type UpdateCampaign = {
    adAccountId: string;
    name?: string;
    budget?: AdBudgetInput;
    currency?: string;
    spendCap?: number | null;
    endsAt?: string;
    targeting?: AdTargetingSpec;
    beneficiary?: string | null;
    payer?: string | null;
};
/**
 * Ordered per-campaign outcomes of a bulk status update.
 */
export type BulkCampaignStatusResult = {
    results: Array<BulkCampaignStatusItem>;
};
/**
 * Per-campaign result of a bulk status update (coded error only on failure).
 */
export type BulkCampaignStatusItem = {
    campaignId: string;
    status: AdEntityStatus;
    ok: boolean;
    errorCode: string | null;
};
/**
 * Transition up to 50 campaigns on one ad account in sequence through its gate.
 */
export type BulkCampaignStatus = {
    adAccountId: string;
    campaignIds: Array<string>;
    status: AdWritableStatus;
};
/**
 * Create a campaign on a connected ad account (defaults to `paused`).
 */
export type CreateCampaign = {
    adAccountId: string;
    name: string;
    objective: AdObjective;
    status?: 'paused' | 'active';
    budget?: AdBudgetInput;
    currency?: string;
    startsAt?: string | null;
    endsAt?: string;
    targeting?: AdTargetingSpec;
    spendCap?: number;
    specialAdCategory?: 'none' | 'housing' | 'employment' | 'financialProductsServices' | 'issuesElectionsPolitics';
    beneficiary?: string | null;
    payer?: string | null;
};
/**
 * Campaign objective (`awareness`, `traffic`, `engagement`, `leads`, `appPromotion`, `sales`, `videoViews`, `messages`, or `calls`).
 */
export type AdObjective = 'awareness' | 'traffic' | 'engagement' | 'leads' | 'appPromotion' | 'sales' | 'videoViews' | 'messages' | 'calls';
/**
 * Created hierarchy ids, ceiling commitment, and status (or dry-run validation).
 */
export type StandaloneAdResult = {
    dryRun: boolean;
    status: 'paused' | 'active' | 'unconfirmed' | 'failed';
    commitmentId: string;
    adAccountId: string;
    campaignId: string | null;
    adSetId: string | null;
    adId: string | null;
    creativeId: string | null;
    committed: number;
    currency: string;
    months: Array<string>;
    startsAt: string;
    endsAt: string;
};
/**
 * Atomically creates a standalone campaign, ad set, and ad under the ad account's monthly spending ceiling.
 */
export type CreateStandaloneAd = {
    /**
     * Connected ad account id (`<network>:<id>@<workspaceId>`).
     */
    adAccountId: string;
    /**
     * Optional caller-chosen commitment id. Derived from `Idempotency-Key` or generated fresh when omitted.
     */
    commitmentId?: string;
    /**
     * Name applied to the created campaign, ad set, and ad.
     */
    name: string;
    objective: AdObjective;
    optimizationGoal?: AdOptimizationGoal;
    bidStrategy?: AdBidStrategy;
    bidAmount?: number;
    budget: AdBudgetInput;
    currency: string;
    startsAt?: string | null;
    endsAt: string;
    targeting: AdTargetingSpec;
    creative: AdCreativeSpec;
    specialAdCategory?: 'none' | 'housing' | 'employment' | 'financialProductsServices' | 'issuesElectionsPolitics';
    beneficiary?: string | null;
    payer?: string | null;
    /**
     * Defaults to `false` (created `PAUSED`). When `true`, enables innermost-out (ad -> ad set -> campaign) after ceiling admission.
     */
    activate?: boolean;
    /**
     * When `true`, validates permissions, ceiling, currency, `managedAds` allowance, and rules without writing to the network or committing spend.
     */
    validateOnly?: boolean;
};
/**
 * Paid numbers across every boost of one post in the workspace.
 */
export type PostInsights = {
    /**
     * The workspace's post id.
     */
    postId: string;
    /**
     * Boosts of this post in the workspace, newest first (at most 100).
     */
    boosts: Array<PostInsightBoost>;
};
/**
 * One boost of a post with its lifetime campaign spend, impressions, clicks and results.
 */
export type PostInsightBoost = {
    /**
     * The boost id.
     */
    boostId: string;
    /**
     * The ad account that ran this boost.
     */
    adAccountId: string;
    status: BoostStatus;
    /**
     * An ISO 4217 currency code in capitals (`EUR`, `USD`).
     */
    currency: string;
    /**
     * The ad network campaign id; null until created (with zeroed totals).
     */
    campaignId: string | null;
    /**
     * An integer amount in the currency's minor units (cents for EUR and USD, yen for JPY). Never a fractional value.
     */
    spend: number;
    /**
     * Total ad impressions.
     */
    impressions: number;
    /**
     * Total ad clicks.
     */
    clicks: number;
    /**
     * Total objective results reported by the ad network; null when none were reported.
     */
    results: number | null;
};
/**
 * `requested`: counted against the ceiling while objects are created paused; `active`: live and spending; `paused`: held at the network and still counted; `unconfirmed`: activation answer was lost and a person must settle it; `completed`: end date passed; `stopped`: stopped for good; `failed`: could not be placed and nothing ran.
 */
export type BoostStatus = 'requested' | 'active' | 'paused' | 'unconfirmed' | 'completed' | 'stopped' | 'failed';
/**
 * Per-campaign spend, impressions, clicks and results over a date range.
 */
export type CampaignInsights = {
    /**
     * The connected ad account id.
     */
    adAccountId: string;
    /**
     * An ISO 4217 currency code in capitals (`EUR`, `USD`).
     */
    currency: string;
    /**
     * A calendar day (`YYYY-MM-DD`) in the ad account's own time zone.
     */
    since: string;
    /**
     * A calendar day (`YYYY-MM-DD`) in the ad account's own time zone.
     */
    until: string;
    /**
     * Campaigns with data in the range, highest spend first (at most 500).
     */
    campaigns: Array<CampaignInsight>;
};
/**
 * One campaign's totals over the requested date range.
 */
export type CampaignInsight = {
    /**
     * The campaign id at the ad network.
     */
    campaignId: string;
    /**
     * The campaign name as last read.
     */
    name: string;
    status: AdCampaignStatus;
    /**
     * An integer amount in the currency's minor units (cents for EUR and USD, yen for JPY). Never a fractional value.
     */
    spend: number;
    /**
     * Total ad impressions.
     */
    impressions: number;
    /**
     * Total ad clicks.
     */
    clicks: number;
    /**
     * Total objective results reported by the ad network; null when none were reported.
     */
    results: number | null;
};
/**
 * A campaign's standing as last read from its ad network (`archived` when a complete sync no longer lists it).
 */
export type AdCampaignStatus = 'active' | 'paused' | 'inReview' | 'rejected' | 'completed' | 'archived' | 'other';
/**
 * Daily campaign spend, impressions, clicks and results for one connected ad account, with range totals.
 */
export type AccountInsights = {
    /**
     * The connected ad account id.
     */
    adAccountId: string;
    /**
     * An ISO 4217 currency code in capitals (`EUR`, `USD`).
     */
    currency: string;
    /**
     * A calendar day (`YYYY-MM-DD`) in the ad account's own time zone.
     */
    since: string;
    /**
     * A calendar day (`YYYY-MM-DD`) in the ad account's own time zone.
     */
    until: string;
    /**
     * Daily totals in chronological order. Days with no read data are omitted.
     */
    days: Array<AdInsightDay>;
    totals: AdInsightTotals;
};
/**
 * Aggregated spend (in minor units of the account's currency), impressions, clicks and results. Reach is omitted because unique people do not add across days or ads.
 */
export type AdInsightTotals = {
    /**
     * An integer amount in the currency's minor units (cents for EUR and USD, yen for JPY). Never a fractional value.
     */
    spend: number;
    /**
     * Total ad impressions.
     */
    impressions: number;
    /**
     * Total ad clicks.
     */
    clicks: number;
    /**
     * Total objective results reported by the ad network; null when none were reported.
     */
    results: number | null;
};
/**
 * One day's aggregated campaign numbers in the ad account's calendar.
 */
export type AdInsightDay = {
    /**
     * A calendar day (`YYYY-MM-DD`) in the ad account's own time zone.
     */
    day: string;
    /**
     * An integer amount in the currency's minor units (cents for EUR and USD, yen for JPY). Never a fractional value.
     */
    spend: number;
    /**
     * Total ad impressions.
     */
    impressions: number;
    /**
     * Total ad clicks.
     */
    clicks: number;
    /**
     * Total objective results reported by the ad network; null when none were reported.
     */
    results: number | null;
};
export type AdCampaignPage = {
    items: Array<AdCampaign>;
    nextCursor: string | null;
};
/**
 * A campaign on a connected ad account, as last read from its ad network.
 */
export type AdCampaign = {
    /**
     * The campaign id at the ad network.
     */
    id: string;
    /**
     * The campaign name as the ad network gave it.
     */
    name: string;
    status: AdCampaignStatus;
};
export type CallInFlightEncoded = {
    _tag: 'CallInFlight';
    code?: string;
    message?: string;
    requestId?: string;
};
export type BoostNotFoundEncoded = {
    _tag: 'BoostNotFound';
    code?: string;
    message?: string;
    requestId?: string;
    boostId?: string;
};
/**
 * Full state of a post boost, including its ceiling commitment and network objects.
 */
export type Boost = {
    /**
     * The boost id.
     */
    id: string;
    /**
     * The ad account running this boost.
     */
    adAccountId: string;
    /**
     * The promoted post id.
     */
    postId: string;
    /**
     * The promoted post target id.
     */
    targetId: string;
    status: BoostStatus;
    budget: BoostBudget;
    /**
     * An ISO 4217 currency code in capitals (`EUR`, `USD`).
     */
    currency: string;
    /**
     * An integer amount in the currency's minor units (cents for EUR and USD, yen for JPY). Never a fractional value.
     */
    committed: number;
    startsAt: string;
    endsAt: string;
    /**
     * Calendar months in the account's time zone the run touches.
     */
    months: Array<string>;
    /**
     * The ad account's IANA time zone used to compute days and months.
     */
    timeZone: string;
    targeting: BoostTargeting;
    /**
     * DSA beneficiary declared for this boost; null if none.
     */
    beneficiary: string | null;
    /**
     * DSA payer declared for this boost; null if none.
     */
    payer: string | null;
    objects: BoostObjects;
    failureReason: BoostFailureReason | null;
    /**
     * The ad network's coded refusal when failed; null otherwise (never raw error text).
     */
    failureCode: string | null;
    /**
     * True while a pause request is waiting for confirmation from the ad network.
     */
    pausing: boolean;
    /**
     * True while a resume request is waiting for ceiling check or network confirmation.
     */
    resuming: boolean;
    /**
     * True while a stop request is waiting for confirmation from the ad network.
     */
    stopping: boolean;
    /**
     * When the boost was first activated on the ad network; null if never activated.
     */
    activatedAt: string | null;
};
/**
 * The coded reason a boost failed before spending.
 */
export type BoostFailureReason = 'accountUnusable' | 'accountSpendCap' | 'ceilingExceeded' | 'spendingOff' | 'currencyMismatch' | 'budgetTooLow' | 'postNotPromotable' | 'permissionMissing' | 'reconnectNeeded' | 'networkUnavailable' | 'refused' | 'spendingUnavailable' | 'runOver';
/**
 * The network object ids created for this boost.
 */
export type BoostObjects = {
    /**
     * The campaign id at the ad network; null until created.
     */
    campaignId: string | null;
    /**
     * The ad set id at the ad network; null until created.
     */
    adSetId: string | null;
    /**
     * The ad id at the ad network; null until created.
     */
    adId: string | null;
};
/**
 * Countries and age bounds the boosted post is shown to.
 */
export type BoostTargeting = {
    /**
     * Between 1 and 25 ISO country codes.
     */
    countries: Array<string>;
    /**
     * Minimum audience age (18 to 65).
     */
    ageMin: number;
    /**
     * Maximum audience age (18 to 65).
     */
    ageMax: number;
};
/**
 * A boost's budget in integer minor units of the account's currency: either `daily` or `lifetime`.
 */
export type BoostBudget = {
    /**
     * Daily budget: commits 175% per calendar day (capped at 7 days per Sunday–Saturday week) in every calendar month the run touches.
     */
    type: 'daily';
    /**
     * An integer amount in the currency's minor units (cents for EUR and USD, yen for JPY). Never a fractional value.
     */
    amount: number;
} | {
    /**
     * Lifetime budget: commits its full amount in every calendar month the run touches.
     */
    type: 'lifetime';
    /**
     * An integer amount in the currency's minor units (cents for EUR and USD, yen for JPY). Never a fractional value.
     */
    amount: number;
};
export type BoostPage = {
    items: Array<BoostItem>;
    nextCursor: string | null;
};
/**
 * Summary of a boost on the workspace list.
 */
export type BoostItem = {
    /**
     * The boost id.
     */
    id: string;
    /**
     * The ad account running this boost.
     */
    adAccountId: string;
    /**
     * The promoted post id.
     */
    postId: string;
    status: BoostStatus;
    /**
     * An integer amount in the currency's minor units (cents for EUR and USD, yen for JPY). Never a fractional value.
     */
    committed: number;
    /**
     * An ISO 4217 currency code in capitals (`EUR`, `USD`).
     */
    currency: string;
    startsAt: string;
    endsAt: string;
    requestedAt: string;
};
export type PostNotPromotableEncoded = {
    _tag: 'PostNotPromotable';
    code?: string;
    message?: string;
    requestId?: string;
    reason?: 'notFound' | 'notPublished' | 'platform' | 'notFeedPost';
};
/**
 * The created boost and its ceiling commitment, or the dry-run validation result.
 */
export type BoostResult = {
    /**
     * True when `validateOnly: true` was sent: no boost was created and no spend was committed.
     */
    dryRun: boolean;
    /**
     * The created boost; null when `dryRun` is true.
     */
    boost: Boost | null;
    /**
     * An integer amount in the currency's minor units (cents for EUR and USD, yen for JPY). Never a fractional value.
     */
    committed: number;
    /**
     * An ISO 4217 currency code in capitals (`EUR`, `USD`).
     */
    currency: string;
    /**
     * Every calendar month of the account's time zone the run touches.
     */
    months: Array<string>;
    startsAt: string;
    endsAt: string;
};
/**
 * Parameters to boost one published target of a post on a connected ad account.
 */
export type NewBoost = {
    /**
     * Optional caller-chosen boost id (1–64 letters, digits, `_` or `-`). When omitted, derived from `Idempotency-Key` or generated fresh.
     */
    boostId?: string;
    /**
     * The connected ad account id (`<network>:<id>@<workspaceId>`).
     */
    adAccountId: string;
    /**
     * The workspace's published post id.
     */
    postId: string;
    /**
     * The published target id on the post to promote (Facebook or Instagram feed post).
     */
    targetId: string;
    budget: BoostBudget;
    /**
     * An ISO 4217 currency code in capitals (`EUR`, `USD`).
     */
    currency: string;
    /**
     * When the boost starts (UTC ISO-8601). Null, omitted, or a time in the past starts immediately.
     */
    startsAt?: string | null;
    endsAt: string;
    targeting: BoostTargeting;
    specialAdCategory?: SpecialAdCategory;
    beneficiary?: string | null;
    payer?: string | null;
    /**
     * When true, validates plan rules, billing allowance, account/network standing, monthly ceiling, and post eligibility without creating a boost or committing spend.
     */
    validateOnly?: boolean;
};
/**
 * The legal ad category declaration. Peal only boosts `none` and refuses regulated categories.
 */
export type SpecialAdCategory = 'none' | 'housing' | 'employment' | 'financialProductsServices' | 'issuesElectionsPolitics';
export type BoostsRunningEncoded = {
    _tag: 'BoostsRunning';
    code?: string;
    message?: string;
    requestId?: string;
};
export type CeilingEmptyEncoded = {
    _tag: 'CeilingEmpty';
    code?: string;
    message?: string;
    requestId?: string;
};
/**
 * An ad account's monthly spending ceiling and its boost commitments, when this workspace holds its spending.
 */
export type AdAccountSpending = {
    /**
     * Whether an owner of this workspace has allowed the account to spend through Peal.
     */
    enabled: boolean;
    /**
     * The monthly spending ceiling in minor units of the account's currency; null while spending is off or held by another workspace.
     */
    ceiling: AdMoney | null;
    /**
     * The user id of the owner who last set the ceiling; null while spending is off or held by another workspace.
     */
    authorizedBy: string | null;
    /**
     * Boost commitments counted against the monthly ceiling; empty while spending is off or held by another workspace.
     */
    commitments: Array<AdCommitment>;
};
/**
 * What one boost commits against an ad account's monthly spending ceiling.
 */
export type AdCommitment = {
    /**
     * The boost holding this commitment.
     */
    boostId: string;
    /**
     * Every calendar month of the account's time zone the run touches.
     */
    months: Array<string>;
    /**
     * An integer amount in the currency's minor units (cents for EUR and USD, yen for JPY). Never a fractional value.
     */
    committed: number;
    standing: AdCommitmentStanding;
};
/**
 * `open` while the boost is requested, active or unconfirmed; `paused` while paused; `closed` once completed, stopped or failed.
 */
export type AdCommitmentStanding = 'open' | 'paused' | 'closed';
/**
 * An integer amount in the minor units of its ISO 4217 currency. Amounts of different currencies are never added, compared or converted.
 */
export type AdMoney = {
    /**
     * An integer amount in the currency's minor units (cents for EUR and USD, yen for JPY). Never a fractional value.
     */
    amount: number;
    /**
     * An ISO 4217 currency code in capitals (`EUR`, `USD`).
     */
    currency: string;
};
/**
 * The monthly spending ceiling to authorize on the ad account, in integer minor units of the account's own currency. Must be greater than zero.
 */
export type AllowSpending = {
    ceiling: AdMoney;
};
/**
 * A connected ad account with its Peal spending authorization and commitments.
 */
export type AdAccountDetails = {
    /**
     * The workspace's ad account id (`<network>:<networkAccountId>@<workspaceId>`).
     */
    id: string;
    network: AdNetwork;
    /**
     * The account's id at its ad network (`<network>:<id>`).
     */
    networkAccountId: string;
    /**
     * The account's name as its ad network gave it.
     */
    name: string;
    /**
     * An ISO 4217 currency code in capitals (`EUR`, `USD`).
     */
    currency: string;
    /**
     * The account's IANA time zone, used for monthly ceilings and daily insights.
     */
    timeZone: string;
    status: AdAccountStatus;
    spending: AdAccountSpending;
};
/**
 * The account's standing at its ad network: only an `active` account can run new boosts.
 */
export type AdAccountStatus = 'active' | 'inGracePeriod' | 'unsettled' | 'pendingReview' | 'disabled' | 'closed' | 'unknown';
/**
 * An ad network: `meta` is Meta's, for ads on Facebook and Instagram; `google` is Google Ads, read only (campaigns and their daily numbers, no ads, no boosts). Others may join them.
 */
export type AdNetwork = 'meta' | 'google';
export type AdAccountPage = {
    items: Array<AdAccount>;
    nextCursor: string | null;
};
/**
 * A connected ad account with the network's last reported spend cap and read time.
 */
export type AdAccount = {
    /**
     * The workspace's ad account id (`<network>:<networkAccountId>@<workspaceId>`).
     */
    id: string;
    network: AdNetwork;
    /**
     * The account's id at its ad network (`<network>:<id>`).
     */
    networkAccountId: string;
    /**
     * The account's name as its ad network gave it.
     */
    name: string;
    /**
     * An ISO 4217 currency code in capitals (`EUR`, `USD`).
     */
    currency: string;
    /**
     * The account's IANA time zone, used for monthly ceilings and daily insights.
     */
    timeZone: string;
    status: AdAccountStatus;
    /**
     * The account-level spend cap set at the network, in minor units; null when none or not read yet.
     */
    spendCap: number | null;
    /**
     * What the account spent against its network spend cap on the last read, in minor units; null when not reported or not read yet.
     */
    amountSpent: number | null;
    /**
     * When Peal last read the account from its network; null until the first read.
     */
    readAt: string | null;
};
/**
 * Every ad network Peal supports and its mode on this server.
 */
export type AdNetworkList = {
    items: Array<AdNetworkOffer>;
};
/**
 * One ad network and what this server offers of it.
 */
export type AdNetworkOffer = {
    network: AdNetwork;
    mode: AdNetworkMode;
    spends: boolean;
};
/**
 * `off`: disabled on this server; `read`: accounts connect and campaigns and insights are read without spending; `spend`: boosting is enabled on accounts whose owner allowed spending.
 */
export type AdNetworkMode = 'off' | 'read' | 'spend';
export type PlatformUnreachableEncoded = {
    _tag: 'PlatformUnreachable';
    code?: string;
    message?: string;
    requestId?: string;
};
export type SocialAccountCannotPostEncoded = {
    _tag: 'SocialAccountCannotPost';
    code?: string;
    message?: string;
    requestId?: string;
};
export type PostNotFoundEncoded = {
    _tag: 'PostNotFound';
    code?: string;
    message?: string;
    requestId?: string;
    postId?: string;
};
/**
 * Live LinkedIn Organization post reactions breakdown.
 */
export type LinkedInPostReactions = {
    /**
     * Connected LinkedIn Organization Page account id.
     */
    socialAccountId: string;
    /**
     * Native LinkedIn post URN (`urn:li:share:...` or `urn:li:ugcPost:...`).
     */
    platformPostId: string;
    /**
     * Sum of all reactions on this post, or null when unavailable.
     */
    total: number | null;
    /**
     * Total comments reported by social metadata, or null when omitted.
     */
    commentsCount: number | null;
    reactions: LinkedInReactionsBreakdown;
};
/**
 * LinkedIn post reaction counts broken down by reaction type.
 */
export type LinkedInReactionsBreakdown = {
    /**
     * Count of Like (`LIKE`) reactions, or null when unavailable.
     */
    like: number | null;
    /**
     * Count of Celebrate (`PRAISE`) reactions, or null when unavailable.
     */
    celebrate: number | null;
    /**
     * Count of Love (`EMPATHY`) reactions, or null when unavailable.
     */
    love: number | null;
    /**
     * Count of Insightful (`INTEREST`) reactions, or null when unavailable.
     */
    insightful: number | null;
    /**
     * Count of Support (`APPRECIATION`) reactions, or null when unavailable.
     */
    support: number | null;
    /**
     * Count of Funny (`ENTERTAINMENT`) reactions, or null when unavailable.
     */
    funny: number | null;
};
/**
 * Live LinkedIn Organization Page lifetime follower demographics across seniority, industry, job function, country, and company size.
 */
export type LinkedInFollowerDemographics = {
    /**
     * Connected LinkedIn Organization Page account id.
     */
    socialAccountId: string;
    /**
     * Followers by seniority URN, highest total first.
     */
    seniority: Array<LinkedInDemographicSegment>;
    /**
     * Followers by industry URN, highest total first.
     */
    industry: Array<LinkedInDemographicSegment>;
    /**
     * Followers by job function URN, highest total first.
     */
    function: Array<LinkedInDemographicSegment>;
    /**
     * Followers by country geo URN, highest total first.
     */
    country: Array<LinkedInDemographicSegment>;
    /**
     * Followers by employer size range, highest total first.
     */
    staffCountRange: Array<LinkedInDemographicSegment>;
};
/**
 * Organic, paid, and total LinkedIn follower counts for one demographic segment.
 */
export type LinkedInDemographicSegment = {
    /**
     * LinkedIn taxonomy URN or enum value identifying this segment.
     */
    urn: string;
    /**
     * Organic follower count in this segment.
     */
    organic: number;
    /**
     * Paid follower count in this segment.
     */
    paid: number;
    /**
     * Combined organic + paid follower count.
     */
    total: number;
};
/**
 * Live LinkedIn Organization Page aggregate share and page-view analytics.
 */
export type LinkedInOrganizationInsights = {
    /**
     * Connected LinkedIn Organization Page account id.
     */
    socialAccountId: string;
    period: AnalyticsPeriod;
    /**
     * Total share impressions over the range, or null when unavailable.
     */
    impressions: number | null;
    /**
     * Sum of daily unique share impressions over the range, or null when unavailable.
     */
    uniqueImpressions: number | null;
    /**
     * Total clicks over the range, or null when unavailable.
     */
    clicks: number | null;
    /**
     * Total likes/reactions over the range, or null when unavailable.
     */
    likes: number | null;
    /**
     * Total comments over the range, or null when unavailable.
     */
    comments: number | null;
    /**
     * Total reposts/shares over the range, or null when unavailable.
     */
    shares: number | null;
    /**
     * Average LinkedIn share engagement rate (percentage, 0–100) across days in range, or null when unavailable.
     */
    engagementRate: number | 'Infinity' | '-Infinity' | 'NaN' | null;
    /**
     * Total Organization Page views over the range, or null when unavailable.
     */
    pageViews: number | null;
    /**
     * Total unique Organization Page views over the range, or null when unavailable.
     */
    uniquePageViews: number | null;
};
/**
 * UTC calendar day range, both `from` and `to` included.
 */
export type AnalyticsPeriod = {
    from: string;
    to: string;
};
/**
 * Live TikTok Business Account follower demographics (gender, country, age).
 */
export type TikTokDemographics = {
    /**
     * Connected TikTok account id.
     */
    socialAccountId: string;
    /**
     * Audience gender distribution, highest share first.
     */
    genders: Array<TikTokGenderShare>;
    /**
     * Top audience countries, highest share first.
     */
    countries: Array<TikTokCountryShare>;
    /**
     * Audience age-range distribution, highest share first.
     */
    ages: Array<TikTokAgeShare>;
};
/**
 * TikTok follower percentage for one age range.
 */
export type TikTokAgeShare = {
    /**
     * Age bucket reported by TikTok (for example `25-34`).
     */
    age: string;
    percentage: number | 'Infinity' | '-Infinity' | 'NaN';
};
/**
 * TikTok follower percentage for one country.
 */
export type TikTokCountryShare = {
    /**
     * ISO 3166-1 alpha-2 country code.
     */
    code: string;
    percentage: number | 'Infinity' | '-Infinity' | 'NaN';
};
/**
 * TikTok follower percentage for one gender segment.
 */
export type TikTokGenderShare = {
    /**
     * Gender label reported by TikTok.
     */
    gender: string;
    percentage: number | 'Infinity' | '-Infinity' | 'NaN';
};
/**
 * Live TikTok account insights and recent in-range video totals.
 */
export type TikTokAccountInsights = {
    /**
     * Connected TikTok account id.
     */
    socialAccountId: string;
    period: AnalyticsPeriod;
    /**
     * Current follower count, or null when omitted.
     */
    followers: number | null;
    /**
     * Current following count, or null when omitted.
     */
    following: number | null;
    /**
     * Lifetime likes across the account, or null when omitted.
     */
    totalLikes: number | null;
    /**
     * Total published video count, or null when omitted.
     */
    videoCount: number | null;
    rangeSummary: TikTokAccountRangeSummary;
};
/**
 * Rollup of recent TikTok videos published inside the requested date range.
 */
export type TikTokAccountRangeSummary = {
    /**
     * Number of recent videos published inside the requested date range, or null when unavailable.
     */
    videosInRange: number | null;
    /**
     * Sum of views across videos published in the range, or null when unavailable.
     */
    views: number | null;
    /**
     * Sum of likes across videos published in the range, or null when unavailable.
     */
    likes: number | null;
    /**
     * Sum of comments across videos published in the range, or null when unavailable.
     */
    comments: number | null;
    /**
     * Sum of shares across videos published in the range, or null when unavailable.
     */
    shares: number | null;
};
/**
 * Live Google Business Profile monthly search keywords report.
 */
export type GoogleBusinessSearchKeywords = {
    /**
     * Connected Google Business Profile account id.
     */
    socialAccountId: string;
    period: AnalyticsPeriod;
    /**
     * Top search keywords that surfaced the location in the requested month range.
     */
    keywords: Array<GoogleBusinessSearchKeyword>;
};
/**
 * Monthly search keyword impression count (or privacy threshold) for a Google Business Profile location.
 */
export type GoogleBusinessSearchKeyword = {
    /**
     * Search query that surfaced this location.
     */
    keyword: string;
    /**
     * Exact unique-user impression count when above Google's privacy threshold, or null when thresholded.
     */
    impressions: number | null;
    /**
     * Upper privacy threshold reported by Google when exact `impressions` is withheld, or null otherwise.
     */
    threshold: number | null;
};
/**
 * Live Google Business Profile location performance metrics (Search/Maps impressions and actions).
 */
export type GoogleBusinessPerformance = {
    /**
     * Connected Google Business Profile account id.
     */
    socialAccountId: string;
    period: AnalyticsPeriod;
    summary: GoogleBusinessPerformanceSummary;
    /**
     * Chronological daily performance rows, oldest first.
     */
    daily: Array<GoogleBusinessPerformanceDay>;
};
/**
 * One UTC day of Google Business Profile location performance metrics.
 */
export type GoogleBusinessPerformanceDay = {
    date: string;
    /**
     * Impressions on Google Maps (desktop), or null when uncounted.
     */
    desktopMapsImpressions: number | null;
    /**
     * Impressions on Google Search (desktop), or null when uncounted.
     */
    desktopSearchImpressions: number | null;
    /**
     * Impressions on Google Maps (mobile), or null when uncounted.
     */
    mobileMapsImpressions: number | null;
    /**
     * Impressions on Google Search (mobile), or null when uncounted.
     */
    mobileSearchImpressions: number | null;
    /**
     * Sum of Search and Maps impressions across desktop and mobile, or null when uncounted.
     */
    totalImpressions: number | null;
    /**
     * Clicks on the location's phone number, or null when uncounted.
     */
    callClicks: number | null;
    /**
     * Clicks to the location's website, or null when uncounted.
     */
    websiteClicks: number | null;
    /**
     * Requests for directions to the location, or null when uncounted.
     */
    directionRequests: number | null;
    /**
     * Customer messaging conversations started, or null when uncounted.
     */
    conversations: number | null;
};
/**
 * Aggregated Google Business Profile location performance totals over the range.
 */
export type GoogleBusinessPerformanceSummary = {
    /**
     * Impressions on Google Maps (desktop), or null when uncounted.
     */
    desktopMapsImpressions: number | null;
    /**
     * Impressions on Google Search (desktop), or null when uncounted.
     */
    desktopSearchImpressions: number | null;
    /**
     * Impressions on Google Maps (mobile), or null when uncounted.
     */
    mobileMapsImpressions: number | null;
    /**
     * Impressions on Google Search (mobile), or null when uncounted.
     */
    mobileSearchImpressions: number | null;
    /**
     * Sum of Search and Maps impressions across desktop and mobile, or null when uncounted.
     */
    totalImpressions: number | null;
    /**
     * Clicks on the location's phone number, or null when uncounted.
     */
    callClicks: number | null;
    /**
     * Clicks to the location's website, or null when uncounted.
     */
    websiteClicks: number | null;
    /**
     * Requests for directions to the location, or null when uncounted.
     */
    directionRequests: number | null;
    /**
     * Customer messaging conversations started, or null when uncounted.
     */
    conversations: number | null;
};
/**
 * Live YouTube Analytics audience demographics (age/gender shares and top countries).
 */
export type YouTubeDemographics = {
    /**
     * Connected YouTube channel account id.
     */
    socialAccountId: string;
    period: AnalyticsPeriod;
    /**
     * Viewer share breakdown by age group and gender.
     */
    ageGender: Array<YouTubeAgeGenderShare>;
    /**
     * Top viewer countries by views.
     */
    countries: Array<YouTubeCountryViews>;
};
/**
 * YouTube channel views and watch time for one country.
 */
export type YouTubeCountryViews = {
    /**
     * ISO 3166-1 alpha-2 country code.
     */
    code: string;
    /**
     * Views from this country over the range, or null when omitted.
     */
    views: number | null;
    /**
     * Estimated minutes watched from this country, or null when omitted.
     */
    estimatedMinutesWatched: number | null;
};
/**
 * YouTube viewer percentage share by age group and gender.
 */
export type YouTubeAgeGenderShare = {
    /**
     * Age group reported by YouTube (e.g. `age25-34`).
     */
    ageGroup: string;
    /**
     * Gender reported by YouTube (`female`, `male`, `user_specified`).
     */
    gender: string;
    viewerPercentage: number | 'Infinity' | '-Infinity' | 'NaN';
};
/**
 * Live YouTube Analytics audience retention curve for one video.
 */
export type YouTubeVideoRetention = {
    /**
     * Connected YouTube channel account id.
     */
    socialAccountId: string;
    /**
     * Native YouTube video id.
     */
    videoId: string;
    period: AnalyticsPeriod;
    /**
     * Retention curve points ordered by `elapsedVideoTimeRatio` ascending.
     */
    points: Array<YouTubeRetentionPoint>;
};
/**
 * One retention sample along a YouTube video's elapsed duration.
 */
export type YouTubeRetentionPoint = {
    elapsedVideoTimeRatio: number | 'Infinity' | '-Infinity' | 'NaN';
    /**
     * Ratio of views still watching at this point (can exceed 1.0 with rewatches), or null when omitted.
     */
    audienceWatchRatio: number | 'Infinity' | '-Infinity' | 'NaN' | null;
    /**
     * Retention relative to YouTube videos of similar length (0.0–1.0), or null when omitted.
     */
    relativeRetentionPerformance: number | 'Infinity' | '-Infinity' | 'NaN' | null;
};
/**
 * Live daily YouTube channel views and watch-time time series.
 */
export type YouTubeDailyViews = {
    /**
     * Connected YouTube channel account id.
     */
    socialAccountId: string;
    period: AnalyticsPeriod;
    /**
     * Chronological daily YouTube views series, oldest first.
     */
    days: Array<YouTubeDailyViewRow>;
};
/**
 * One day of YouTube Analytics channel performance.
 */
export type YouTubeDailyViewRow = {
    date: string;
    /**
     * Daily views, or null when omitted.
     */
    views: number | null;
    /**
     * Daily estimated minutes watched, or null when omitted.
     */
    estimatedMinutesWatched: number | null;
    /**
     * Daily likes, or null when omitted.
     */
    likes: number | null;
    /**
     * Daily comments, or null when omitted.
     */
    comments: number | null;
    /**
     * Daily shares, or null when omitted.
     */
    shares: number | null;
    /**
     * Daily subscribers gained, or null when omitted.
     */
    subscribersGained: number | null;
    /**
     * Daily subscribers lost, or null when omitted.
     */
    subscribersLost: number | null;
};
/**
 * Live YouTube Analytics channel-level summary over the requested date range.
 */
export type YouTubeChannelInsights = {
    /**
     * Connected YouTube channel account id.
     */
    socialAccountId: string;
    period: AnalyticsPeriod;
    /**
     * Total views over the range, or null when unavailable.
     */
    views: number | null;
    /**
     * Total estimated minutes watched over the range, or null when unavailable.
     */
    estimatedMinutesWatched: number | null;
    /**
     * Average view duration in seconds, or null when unavailable.
     */
    averageViewDurationSeconds: number | 'Infinity' | '-Infinity' | 'NaN' | null;
    /**
     * Average percentage of video watched (0–100+), or null when unavailable.
     */
    averageViewPercentage: number | 'Infinity' | '-Infinity' | 'NaN' | null;
    /**
     * Total likes over the range, or null when unavailable.
     */
    likes: number | null;
    /**
     * Total dislikes over the range, or null when unavailable.
     */
    dislikes: number | null;
    /**
     * Total comments over the range, or null when unavailable.
     */
    comments: number | null;
    /**
     * Total shares over the range, or null when unavailable.
     */
    shares: number | null;
    /**
     * Subscribers gained over the range, or null when unavailable.
     */
    subscribersGained: number | null;
    /**
     * Subscribers lost over the range, or null when unavailable.
     */
    subscribersLost: number | null;
    /**
     * Net subscriber change (`subscribersGained - subscribersLost`), or null when unavailable.
     */
    netSubscribers: number | null;
};
/**
 * Live Facebook Page post reactions broken down by reaction type.
 */
export type FacebookPostReactions = {
    /**
     * Connected Facebook Page account id.
     */
    socialAccountId: string;
    /**
     * Native Facebook Page post id.
     */
    platformPostId: string;
    /**
     * Sum of all reactions on this post, or null when unavailable.
     */
    total: number | null;
    reactions: FacebookReactionsBreakdown;
};
/**
 * Facebook post reaction counts broken down by reaction type.
 */
export type FacebookReactionsBreakdown = {
    /**
     * Count of Like reactions, or null when unavailable.
     */
    like: number | null;
    /**
     * Count of Love reactions, or null when unavailable.
     */
    love: number | null;
    /**
     * Count of Wow reactions, or null when unavailable.
     */
    wow: number | null;
    /**
     * Count of Haha reactions, or null when unavailable.
     */
    haha: number | null;
    /**
     * Count of Sad reactions, or null when unavailable.
     */
    sad: number | null;
    /**
     * Count of Angry reactions, or null when unavailable.
     */
    angry: number | null;
};
/**
 * Live audience demographics (age/gender, cities, countries) from the platform API.
 */
export type AnalyticsAudienceDemographics = {
    /**
     * Connected social account id.
     */
    socialAccountId: string;
    platform: Platform;
    /**
     * Audience breakdown by age range and gender, highest count first.
     */
    ageGender: Array<AnalyticsAgeGenderBucket>;
    /**
     * Top audience cities, highest count first.
     */
    cities: Array<AnalyticsNamedCount>;
    /**
     * Top audience countries, highest count first.
     */
    countries: Array<AnalyticsCountryCount>;
};
/**
 * Audience count for one country code.
 */
export type AnalyticsCountryCount = {
    /**
     * ISO 3166-1 alpha-2 country code.
     */
    code: string;
    /**
     * Count in this country.
     */
    count: number;
};
/**
 * Count for one named demographic or breakdown segment.
 */
export type AnalyticsNamedCount = {
    /**
     * Segment name.
     */
    name: string;
    /**
     * Count in this segment.
     */
    count: number;
};
/**
 * Audience count segmented by age range and gender.
 */
export type AnalyticsAgeGenderBucket = {
    /**
     * Age range bucket (for example `25-34`).
     */
    age: string;
    /**
     * Gender code reported by the platform (`F`, `M`, `U`).
     */
    gender: string;
    /**
     * Audience count in this segment.
     */
    count: number;
};
/**
 * Live Facebook Page insights over the requested date range.
 */
export type FacebookPageInsights = {
    /**
     * Connected Facebook Page account id.
     */
    socialAccountId: string;
    period: AnalyticsPeriod;
    /**
     * Current Page follower count, or null when omitted.
     */
    followers: number | null;
    /**
     * Current Page fan (like) count, or null when omitted.
     */
    fans: number | null;
    summary: FacebookPageInsightSummary;
    /**
     * Chronological daily series, oldest first.
     */
    daily: Array<FacebookPageInsightDay>;
};
/**
 * One UTC day of live Facebook Page insights.
 */
export type FacebookPageInsightDay = {
    date: string;
    /**
     * Daily Page impressions, or null when omitted.
     */
    impressions: number | null;
    /**
     * Daily unique Page reach, or null when omitted.
     */
    reach: number | null;
    /**
     * Daily Page post engagements, or null when omitted.
     */
    postEngagements: number | null;
    /**
     * Daily Page profile views, or null when omitted.
     */
    pageViews: number | null;
    /**
     * Total Page fans on this day, or null when omitted.
     */
    fans: number | null;
    /**
     * New Page likes on this day, or null when omitted.
     */
    fanAdds: number | null;
    /**
     * Page unlikes on this day, or null when omitted.
     */
    fanRemoves: number | null;
    /**
     * Daily Page video views, or null when omitted.
     */
    videoViews: number | null;
};
/**
 * Aggregated live Facebook Page insight totals over the requested range.
 */
export type FacebookPageInsightSummary = {
    /**
     * Total Page impressions over the range, or null when unavailable.
     */
    impressions: number | null;
    /**
     * Sum of daily unique Page reach over the range, or null when unavailable.
     */
    reach: number | null;
    /**
     * Total Page post engagements over the range, or null when unavailable.
     */
    postEngagements: number | null;
    /**
     * Total Page views over the range, or null when unavailable.
     */
    pageViews: number | null;
    /**
     * Total new fans added over the range, or null when unavailable.
     */
    fanAdds: number | null;
    /**
     * Total fans removed over the range, or null when unavailable.
     */
    fanRemoves: number | null;
    /**
     * Total Page video views over the range, or null when unavailable.
     */
    videoViews: number | null;
};
/**
 * Live hourly distribution of when an Instagram account's followers are online.
 */
export type InstagramOnlineFollowers = {
    /**
     * Connected Instagram account id.
     */
    socialAccountId: string;
    /**
     * UTC date of the latest online-followers snapshot, or null when unavailable.
     */
    date: string | null;
    /**
     * Hourly follower counts ordered 0 through 23.
     */
    hours: Array<InstagramOnlineFollowerHour>;
};
/**
 * Count of Instagram followers active during one hour of the day.
 */
export type InstagramOnlineFollowerHour = {
    /**
     * Hour of day (0–23, Pacific time as reported by Meta).
     */
    hour: number;
    /**
     * Followers online during this hour.
     */
    followers: number;
};
/**
 * Live Instagram follower history over the requested range.
 */
export type InstagramFollowerHistory = {
    /**
     * Connected Instagram account id.
     */
    socialAccountId: string;
    period: AnalyticsPeriod;
    /**
     * Current total follower count, or null when omitted.
     */
    currentFollowers: number | null;
    /**
     * Daily new follower deltas reported by Meta (up to 30 days), oldest first.
     */
    days: Array<InstagramFollowerHistoryDay>;
};
/**
 * One UTC day of live Instagram new-follower counts.
 */
export type InstagramFollowerHistoryDay = {
    date: string;
    /**
     * New followers gained on this UTC day, or null when omitted.
     */
    newFollowers: number | null;
};
/**
 * Live Instagram account insights over the requested date range.
 */
export type InstagramAccountInsights = {
    /**
     * Connected Instagram account id.
     */
    socialAccountId: string;
    period: AnalyticsPeriod;
    /**
     * Current follower count, or null when omitted.
     */
    followers: number | null;
    /**
     * Current following count, or null when omitted.
     */
    following: number | null;
    /**
     * Current published media count, or null when omitted.
     */
    mediaCount: number | null;
    summary: InstagramAccountInsightSummary;
    /**
     * Chronological daily series, oldest first.
     */
    daily: Array<InstagramAccountInsightDay>;
};
/**
 * One UTC day of Instagram account insights.
 */
export type InstagramAccountInsightDay = {
    date: string;
    /**
     * Daily unique accounts reached, or null when omitted.
     */
    reach: number | null;
    /**
     * Daily new followers reported by Instagram, or null when omitted.
     */
    followerCount: number | null;
};
/**
 * Aggregated live Instagram account insight totals over the requested range.
 */
export type InstagramAccountInsightSummary = {
    /**
     * Sum of daily reach across the range, or null when unavailable.
     */
    reach: number | null;
    /**
     * Total views over the range, or null when unavailable.
     */
    views: number | null;
    /**
     * Total accounts engaged over the range, or null when unavailable.
     */
    accountsEngaged: number | null;
    /**
     * Total interactions over the range, or null when unavailable.
     */
    totalInteractions: number | null;
    /**
     * Profile views over the range, or null when unavailable.
     */
    profileViews: number | null;
    /**
     * Website link clicks over the range, or null when unavailable.
     */
    websiteClicks: number | null;
    /**
     * Total likes over the range, or null when unavailable.
     */
    likes: number | null;
    /**
     * Total comments over the range, or null when unavailable.
     */
    comments: number | null;
    /**
     * Total shares over the range, or null when unavailable.
     */
    shares: number | null;
    /**
     * Total saves over the range, or null when unavailable.
     */
    saves: number | null;
};
/**
 * Weekly posting-frequency vs engagement correlation report computed from synced snapshots.
 */
export type AnalyticsPostingFrequency = {
    period: AnalyticsPeriod;
    /**
     * Total ISO weeks overlapping the requested range.
     */
    totalWeeks: number;
    /**
     * ISO weeks in the range with at least one published post.
     */
    activeWeeks: number;
    averagePostsPerWeek: number | 'Infinity' | '-Infinity' | 'NaN';
    /**
     * Pearson correlation coefficient (-1 to 1) between weekly post count and average per-post engagement across active weeks, or null when fewer than 3 active weeks exist or variance is zero.
     */
    correlation: number | 'Infinity' | '-Infinity' | 'NaN' | null;
    /**
     * Chronological weekly series, oldest ISO week first.
     */
    weeks: Array<AnalyticsPostingFrequencyWeek>;
    /**
     * Aggregated performance by weekly posting cadence tier.
     */
    buckets: Array<AnalyticsPostingFrequencyBucket>;
};
/**
 * Performance rollup for weeks grouped by weekly publishing frequency.
 */
export type AnalyticsPostingFrequencyBucket = {
    /**
     * Weekly cadence label (`1-2/wk`, `3-5/wk`, `6-10/wk`, `11+/wk`).
     */
    bucket: string;
    /**
     * Inclusive lower bound of posts per week.
     */
    minPostsPerWeek: number;
    /**
     * Inclusive upper bound of posts per week, or null for the top tier.
     */
    maxPostsPerWeek: number | null;
    /**
     * Number of ISO weeks in the range falling in this tier.
     */
    weeks: number;
    /**
     * Average per-post engagement across weeks in this tier, or null when no weeks match.
     */
    averageEngagement: number | 'Infinity' | '-Infinity' | 'NaN' | null;
    /**
     * Average engagement rate (%) across weeks in this tier, or null when no weeks report exposure.
     */
    averageEngagementRate: number | 'Infinity' | '-Infinity' | 'NaN' | null;
};
/**
 * Weekly post volume and engagement statistics for one ISO week (Monday UTC).
 */
export type AnalyticsPostingFrequencyWeek = {
    weekStart: string;
    /**
     * Number of posts published during this ISO week.
     */
    posts: number;
    /**
     * Total engagement across counted posts published this week.
     */
    totalEngagement: number;
    /**
     * Average engagement per counted post this week, or null when no counted posts were published.
     */
    averageEngagement: number | 'Infinity' | '-Infinity' | 'NaN' | null;
    /**
     * Average engagement rate (%) per post with positive exposure this week, or null when none.
     */
    averageEngagementRate: number | 'Infinity' | '-Infinity' | 'NaN' | null;
    /**
     * Sum of impressions across posts this week, or null when none report impressions.
     */
    totalImpressions: number | null;
    /**
     * Sum of views across posts this week, or null when none report views.
     */
    totalViews: number | null;
};
/**
 * Filter posts by origin: `all`, `peal` (published via Peal), or `external`.
 */
export type AnalyticsPostSourceFilter = 'all' | 'peal' | 'external';
/**
 * Average content performance decay curve by hours and days elapsed since publish.
 */
export type AnalyticsContentDecay = {
    period: AnalyticsPeriod;
    /**
     * Total tracked posts in the range with at least one synced snapshot.
     */
    totalPosts: number;
    /**
     * Ordered elapsed-time buckets from `1h` through `30d`.
     */
    buckets: Array<AnalyticsContentDecayBucket>;
};
/**
 * Average performance snapshot at one elapsed-time bucket after publish.
 */
export type AnalyticsContentDecayBucket = {
    /**
     * Human label for the elapsed-time bucket (for example `1h`, `24h`, `7d`, `30d`).
     */
    label: string;
    /**
     * Upper bound of elapsed hours since publication for this bucket.
     */
    hoursSincePublish: number;
    /**
     * Number of posts with a synced snapshot in this elapsed-time bucket.
     */
    sampleSize: number;
    /**
     * Average total engagement across sampled posts in this bucket, or null when sampleSize is 0.
     */
    averageEngagement: number | 'Infinity' | '-Infinity' | 'NaN' | null;
    /**
     * Average share (0–100%) of each post's latest engagement already achieved by this bucket, or null when no sampled posts have positive final engagement.
     */
    averagePercentOfFinal: number | 'Infinity' | '-Infinity' | 'NaN' | null;
    /**
     * Average impressions across sampled posts reporting impressions, or null when none do.
     */
    averageImpressions: number | 'Infinity' | '-Infinity' | 'NaN' | null;
    /**
     * Average video/reel views across sampled posts reporting views, or null when none do.
     */
    averageViews: number | 'Infinity' | '-Infinity' | 'NaN' | null;
    /**
     * Average engagement rate (%) across sampled posts with positive exposure, or null when none do.
     */
    averageEngagementRate: number | 'Infinity' | '-Infinity' | 'NaN' | null;
};
/**
 * Incremental delta page of posts and social accounts whose metrics changed since the prior cursor.
 */
export type AnalyticsDeltaPage = {
    /**
     * Tracked posts whose metrics were refreshed strictly after the cursor.
     */
    posts: Array<AnalyticsPost>;
    /**
     * Active social accounts whose counters were refreshed strictly after the cursor.
     */
    socialAccounts: Array<AnalyticsDeltaSocialAccount>;
    /**
     * Opaque high-water mark cursor to pass on the next incremental sync poll.
     */
    nextCursor: string;
    /**
     * True when more changed posts or accounts wait beyond this page.
     */
    hasMore: boolean;
};
/**
 * A connected social account whose counters changed since the prior delta cursor.
 */
export type AnalyticsDeltaSocialAccount = {
    /**
     * Connected social account id.
     */
    socialAccountId: string;
    platform: Platform;
    refreshedAt: string;
    /**
     * Latest follower count, or null where the platform reports none.
     */
    followers: number | null;
    /**
     * Latest following count, or null where the platform reports none.
     */
    following: number | null;
    /**
     * Latest total post count, or null where the platform reports none.
     */
    posts: number | null;
};
/**
 * A tracked post with its latest synced metrics.
 */
export type AnalyticsPost = {
    /**
     * Unique tracked post target identifier in Peal analytics.
     */
    targetId: string;
    /**
     * Peal publishing post id, or null for posts synced from outside Peal.
     */
    postId: string | null;
    /**
     * Connected social account id where this post lives.
     */
    socialAccountId: string;
    platform: Platform;
    /**
     * Native post identifier assigned by the social platform.
     */
    platformPostId: string;
    /**
     * Public URL of the post on the platform, when known.
     */
    permalink: string | null;
    source: AnalyticsPostSource;
    publishedAt: string;
    untracked: AnalyticsUntrackReason | null;
    refreshedAt: string | null;
    metrics: AnalyticsPostMetrics | null;
};
/**
 * Platform metrics for one post at a point in time. Null indicates the platform does not report that metric (distinct from 0).
 */
export type AnalyticsPostMetrics = {
    /**
     * Likes, reactions, or favourites reported by the platform.
     */
    likes: number;
    /**
     * Comments or replies reported by the platform.
     */
    comments: number;
    /**
     * Shares, reposts, retweets, or boosts reported by the platform.
     */
    shares: number;
    /**
     * Quote posts counted by the platform, or null when unsupported.
     */
    quotes: number | null;
    /**
     * Total impressions reported by the platform, or null when unsupported.
     */
    impressions: number | null;
    /**
     * Post or link clicks reported by the platform, or null when unsupported.
     */
    clicks: number | null;
    /**
     * Unique accounts reached as reported by the platform, or null when unsupported.
     */
    reach: number | null;
    /**
     * Saves or bookmarks reported by the platform, or null when unsupported.
     */
    saves: number | null;
    /**
     * Video, reel, or post views reported by the platform, or null when unsupported.
     */
    views: number | null;
    /**
     * Total interactions: `likes + comments + shares + (quotes ?? 0) + (saves ?? 0)`.
     */
    engagement: number;
    /**
     * Engagement rate as a percentage (e.g. `5.25` means 5.25%), computed as `(engagement / exposure) * 100` where `exposure` is the first positive count in `[impressions, reach, views]`. Null when no positive exposure count is reported.
     */
    engagementRate: number | 'Infinity' | '-Infinity' | 'NaN' | null;
};
/**
 * Why Peal stopped refreshing this post: `window` (past 30-day refresh window), `removed` (deleted), `disconnected` (account left), or `unsupported` (platform gives no post metrics).
 */
export type AnalyticsUntrackReason = 'window' | 'disconnected' | 'unsupported' | 'removed';
/**
 * Whether the post was published through Peal (`peal`) or synced from outside Peal (`external`).
 */
export type AnalyticsPostSource = 'peal' | 'external';
/**
 * Summary of a live external-post sync across one or all workspace accounts.
 */
export type AnalyticsSyncExternalResult = {
    /**
     * Per-account sync outcomes.
     */
    accounts: Array<AnalyticsExternalSyncAccount>;
    totals: AnalyticsExternalSyncTotals;
};
/**
 * Aggregate counts across every account processed by an external-post sync.
 */
export type AnalyticsExternalSyncTotals = {
    /**
     * Total newly imported external posts.
     */
    imported: number;
    /**
     * Total existing external posts updated.
     */
    updated: number;
    /**
     * Total posts skipped as already tracked.
     */
    skippedExisting: number;
    /**
     * Total posts skipped as past platform retention.
     */
    skippedExpired: number;
};
/**
 * External-post sync outcome for one connected social account.
 */
export type AnalyticsExternalSyncAccount = {
    /**
     * Connected social account id.
     */
    socialAccountId: string;
    platform: Platform;
    status: AnalyticsExternalSyncStatus;
    /**
     * Newly discovered external posts imported.
     */
    imported: number;
    /**
     * Previously imported external posts whose inline metrics were refreshed.
     */
    updated: number;
    /**
     * Platform posts already tracked (Peal-published posts or external posts without inline metric updates).
     */
    skippedExisting: number;
    /**
     * Platform posts older than the platform's retention period.
     */
    skippedExpired: number;
};
/**
 * Outcome of syncing external posts for one social account (`synced`, `unsupported`, `paused`, `rateLimited`, `quotaBlocked`, or `unavailable`).
 */
export type AnalyticsExternalSyncStatus = 'synced' | 'unsupported' | 'paused' | 'rateLimited' | 'quotaBlocked' | 'unavailable';
/**
 * Optional filters for a live external-post sync request.
 */
export type AnalyticsSyncExternalRequest = {
    /**
     * Sync only this connected social account id. Omit to sync active connected accounts in the workspace.
     */
    socialAccountId?: string;
    /**
     * Maximum recent platform posts to inspect per account, 1 to 100 (default 50).
     */
    maxPosts?: number;
};
/**
 * One page of tracked posts with their latest metrics.
 */
export type AnalyticsPostPage = {
    /**
     * Tracked posts matching the requested filters and sort order.
     */
    items: Array<AnalyticsPost>;
    nextCursor: string | null;
    period: AnalyticsPeriod;
};
/**
 * Sort direction: `desc` (highest or newest first) or `asc` (lowest or oldest first).
 */
export type AnalyticsSortOrder = 'asc' | 'desc';
/**
 * Field to sort analytics posts by. Posts with null metric values sort last.
 */
export type AnalyticsPostSort = 'publishedAt' | 'likes' | 'comments' | 'shares' | 'impressions' | 'reach' | 'views' | 'engagementRate';
/**
 * Follower statistics across one or all connected social accounts at daily, weekly, or monthly granularity.
 */
export type AnalyticsFollowerStats = {
    period: AnalyticsPeriod;
    granularity: AnalyticsGranularity;
    /**
     * Aggregate latest follower count across matched accounts, or null when none report followers.
     */
    currentFollowers: number | null;
    /**
     * Aggregate absolute follower change across matched accounts over the range, or null when no account has at least two readings.
     */
    growth: number | null;
    /**
     * Aggregate percentage follower growth over the range, or null when `growth` is null or baseline followers are 0.
     */
    growthPercent: number | 'Infinity' | '-Infinity' | 'NaN' | null;
    /**
     * Aggregate bucketed follower series across matched accounts, oldest first.
     */
    points: Array<AnalyticsFollowerPoint>;
    /**
     * Per-account follower statistics.
     */
    accounts: Array<AnalyticsAccountFollowerStats>;
};
/**
 * Follower counts, growth, and bucketed history for one social account.
 */
export type AnalyticsAccountFollowerStats = {
    /**
     * Connected social account id.
     */
    socialAccountId: string;
    platform: Platform;
    refreshedAt: string | null;
    /**
     * Latest known follower count, or null when unreported.
     */
    currentFollowers: number | null;
    /**
     * Latest known following count, or null when unreported.
     */
    following: number | null;
    /**
     * Latest known platform post count, or null when unreported.
     */
    posts: number | null;
    /**
     * Absolute follower change from the first reading in the range to the latest reading in the range, or null when fewer than two readings exist.
     */
    growth: number | null;
    /**
     * Percentage follower growth (`(growth / startFollowers) * 100`, rounded to 4 decimal places), or null when `growth` is null or `startFollowers` is 0.
     */
    growthPercent: number | 'Infinity' | '-Infinity' | 'NaN' | null;
    /**
     * Bucketed follower series for this account, oldest first.
     */
    points: Array<AnalyticsFollowerPoint>;
};
/**
 * One daily, weekly, or monthly bucket of account follower statistics.
 */
export type AnalyticsFollowerPoint = {
    date: string;
    /**
     * Follower count at the end of this bucket, or null when unreported.
     */
    followers: number | null;
    /**
     * Following count at the end of this bucket, or null when unreported.
     */
    following: number | null;
    /**
     * Total post count at the end of this bucket, or null when unreported.
     */
    posts: number | null;
    /**
     * Sum of platform-dated account views in this bucket, or null when unreported.
     */
    views: number | null;
    /**
     * Sum of platform-dated account reach in this bucket, or null when unreported.
     */
    reach: number | null;
    /**
     * Absolute follower delta compared to the previous bucket with a follower reading, or null when unavailable.
     */
    change: number | null;
};
/**
 * Time bucket granularity for follower statistics: `daily`, `weekly`, or `monthly`.
 */
export type AnalyticsGranularity = 'daily' | 'weekly' | 'monthly';
/**
 * Best posting times for a connected social account based on historical engagement.
 */
export type AnalyticsBestTime = {
    /**
     * Social account id evaluated.
     */
    socialAccountId: string;
    /**
     * Lookback window in days (30, 90, or 180).
     */
    days: 30 | 90 | 180;
    /**
     * IANA time zone used to bucket post publish times.
     */
    timeZone: string;
    /**
     * Up to 5 top-performing weekday/hour slots, empty when `enough` is false.
     */
    best: Array<AnalyticsBestTimeHour>;
    /**
     * Every weekday/hour slot with at least one settled post.
     */
    hours: Array<AnalyticsBestTimeHour>;
    /**
     * Whether at least 20 settled posts were available to rank.
     */
    enough: boolean;
    /**
     * Total settled posts weighed in this calculation.
     */
    posts: number;
    /**
     * Minimum total posts required before slots are ranked.
     */
    minimumPosts: number;
    /**
     * Minimum posts required in a slot before a median is computed.
     */
    minimumPostsPerHour: number;
};
/**
 * Aggregated performance for one weekday and hour slot.
 */
export type AnalyticsBestTimeHour = {
    weekday: AnalyticsWeekday;
    /**
     * Hour of the day (0 to 23) in the requested time zone.
     */
    hour: number;
    /**
     * Number of settled posts published in this slot.
     */
    posts: number;
    /**
     * Median engagement score (`likes + comments + shares + quotes`) for this slot, or null when below the minimum sample floor.
     */
    median: number | 'Infinity' | '-Infinity' | 'NaN' | null;
};
/**
 * Day of the week in the requested IANA time zone.
 */
export type AnalyticsWeekday = 'sunday' | 'monday' | 'tuesday' | 'wednesday' | 'thursday' | 'friday' | 'saturday';
/**
 * Daily aggregated metrics across the workspace or filtered account/platform.
 */
export type AnalyticsDailyMetrics = {
    period: AnalyticsPeriod;
    /**
     * One aggregated entry per UTC day in the requested period, oldest first.
     */
    days: Array<AnalyticsDailyMetric>;
};
/**
 * Aggregated post and account metrics for a single UTC calendar day.
 */
export type AnalyticsDailyMetric = {
    date: string;
    /**
     * Number of counted posts published on this UTC day.
     */
    posts: number;
    /**
     * Likes on posts published on this UTC day.
     */
    likes: number;
    /**
     * Comments on posts published on this UTC day.
     */
    comments: number;
    /**
     * Shares on posts published on this UTC day.
     */
    shares: number;
    /**
     * Quotes on posts published on this UTC day, or null when unreported.
     */
    quotes: number | null;
    /**
     * Impressions on posts published on this UTC day, or null when unreported.
     */
    impressions: number | null;
    /**
     * Clicks on posts published on this UTC day, or null when unreported.
     */
    clicks: number | null;
    /**
     * Post reach on posts published on this UTC day, or null when unreported.
     */
    reach: number | null;
    /**
     * Saves on posts published on this UTC day, or null when unreported.
     */
    saves: number | null;
    /**
     * Post views on posts published on this UTC day, or null when unreported.
     */
    views: number | null;
    /**
     * Total post interactions for posts published on this UTC day.
     */
    engagement: number;
    /**
     * Aggregate engagement rate percentage for posts published on this UTC day, or null when no positive exposure count is reported.
     */
    engagementRate: number | 'Infinity' | '-Infinity' | 'NaN' | null;
    /**
     * Sum of account followers recorded on this UTC day, or null when no account was read.
     */
    followers: number | null;
    /**
     * Sum of platform-dated account views for this UTC day, or null when unreported.
     */
    accountViews: number | null;
    /**
     * Sum of platform-dated account reach for this UTC day, or null when unreported.
     */
    accountReach: number | null;
};
/**
 * Single-call analytics dashboard combining period totals, prior-period comparison, daily series, and top/recent posts.
 */
export type AnalyticsDashboard = {
    period: AnalyticsPeriod;
    previousPeriod: AnalyticsPeriod;
    /**
     * Whether every connected platform's retention window covers the entire prior period. When false, period-over-period comparisons against `previousTotals` are incomplete.
     */
    previousKept: boolean;
    totals: AnalyticsTotals;
    previousTotals: AnalyticsTotals;
    /**
     * Per-account totals for the current and prior periods.
     */
    socialAccounts: Array<AnalyticsAccountSummary>;
    /**
     * Daily aggregated metrics across the requested period, oldest first.
     */
    daily: Array<AnalyticsDailyMetric>;
    /**
     * Top performing posts in the period, sorted by total engagement descending.
     */
    topPosts: Array<AnalyticsPost>;
    /**
     * Most recently published posts in the period, newest first.
     */
    recentPosts: Array<AnalyticsPost>;
};
/**
 * One social account's current and prior-period analytics totals.
 */
export type AnalyticsAccountSummary = {
    /**
     * Connected social account id.
     */
    socialAccountId: string;
    platform: Platform;
    /**
     * Latest synced follower count for this account, or null when unreported.
     */
    followers: number | null;
    totals: AnalyticsTotals;
    previousTotals: AnalyticsTotals;
};
/**
 * Aggregated post metrics over a date range, preserving null where unreported.
 */
export type AnalyticsTotals = {
    /**
     * Number of counted posts in the range.
     */
    posts: number;
    /**
     * Sum of likes across counted posts.
     */
    likes: number;
    /**
     * Sum of comments across counted posts.
     */
    comments: number;
    /**
     * Sum of shares across counted posts.
     */
    shares: number;
    /**
     * Sum of quotes across counted posts, or null when no post reports quotes.
     */
    quotes: number | null;
    /**
     * Sum of impressions across counted posts, or null when no post reports impressions.
     */
    impressions: number | null;
    /**
     * Sum of clicks across counted posts, or null when no post reports clicks.
     */
    clicks: number | null;
    /**
     * Sum of reach across counted posts, or null when no post reports reach.
     */
    reach: number | null;
    /**
     * Sum of saves across counted posts, or null when no post reports saves.
     */
    saves: number | null;
    /**
     * Sum of views across counted posts, or null when no post reports views.
     */
    views: number | null;
    /**
     * Total interactions: `likes + comments + shares + (quotes ?? 0) + (saves ?? 0)`.
     */
    engagement: number;
    /**
     * Aggregate engagement rate percentage across the totals, or null when no positive exposure count is reported.
     */
    engagementRate: number | 'Infinity' | '-Infinity' | 'NaN' | null;
};
/**
 * A post's latest metrics alongside its historical snapshot timeline.
 */
export type AnalyticsPostTimeline = {
    /**
     * Unique tracked post target identifier in Peal analytics.
     */
    targetId: string;
    /**
     * Peal publishing post id, or null for posts synced from outside Peal.
     */
    postId: string | null;
    /**
     * Connected social account id where this post lives.
     */
    socialAccountId: string;
    platform: Platform;
    /**
     * Native post identifier assigned by the social platform.
     */
    platformPostId: string;
    /**
     * Public URL of the post on the platform, when known.
     */
    permalink: string | null;
    source: AnalyticsPostSource;
    publishedAt: string;
    untracked: AnalyticsUntrackReason | null;
    refreshedAt: string | null;
    latest: AnalyticsPostMetrics | null;
    /**
     * Chronological metric snapshots for this post, oldest first.
     */
    snapshots: Array<AnalyticsPostSnapshot>;
};
/**
 * Metrics recorded for a post at a specific refresh timestamp.
 */
export type AnalyticsPostSnapshot = {
    at: string;
    metrics: AnalyticsPostMetrics;
};
/**
 * One JSON object a line, a post or a social account's day, keyed by the columns.
 */
export type AnalyticsNdjson = string;
/**
 * One line a post or a social account's day, after a line of the columns.
 */
export type AnalyticsCsv = string;
export type ShortLinkNotFoundEncoded = {
    _tag: 'ShortLinkNotFound';
    code?: string;
    message?: string;
    requestId?: string;
};
export type ShortLinkReport = {
    days: Array<ShortLinkDay>;
    link: ShortLink;
    period: ShortLinkPeriod;
};
export type ShortLinkPeriod = {
    from: string;
    to: string;
};
export type ShortLink = {
    socialAccountId: string;
    clicks: number;
    createdAt: string;
    destination: string;
    disabled: boolean;
    code: string;
    part: number;
    postId: string;
    shortUrl: string | null;
    targetId: string;
};
export type ShortLinkDay = {
    clicks: number;
    day: string;
};
export type ShortLinkPage = {
    items: Array<ShortLink>;
    nextCursor: string | null;
    period: ShortLinkPeriod;
};
export type ShortLinkStatus = {
    available: boolean;
    base: string | null;
    byDefault: boolean;
    shortLength: number | null;
};
export type ShortLinkSettings = {
    byDefault: boolean;
};
export type Usage = {
    month: string;
    billing: boolean;
    plan: string | null;
    standing: string | null;
    meters: {
        posts: Meter;
        assistantRequests: Meter;
        assistantImages: Meter;
        outboundMessages: Meter;
        managedAds: Meter;
        xApi: Meter;
    };
    chargeCents: number;
    storageBytes: number;
    limits: {
        socialAccounts: number | null;
        members: number | null;
        postsPerMonth: number | null;
        assistantRequestsPerDay: number | null;
        storageBytes: number | null;
    };
};
export type Meter = {
    used: number;
    billed: number;
    chargeCents: number;
};
export type SocialAccountSetNotFoundEncoded = {
    _tag: 'SocialAccountSetNotFound';
    code?: string;
    message?: string;
    requestId?: string;
    socialAccountSetId?: string;
};
export type ContentRejectedEncoded = {
    _tag: 'ContentRejected';
    code?: string;
    message?: string;
    requestId?: string;
    violations?: Array<{
        [key: string]: unknown;
    }>;
};
export type OptionsWithoutSocialAccountEncoded = {
    _tag: 'OptionsWithoutSocialAccount';
    code?: string;
    message?: string;
    requestId?: string;
    socialAccountId?: string;
};
export type NameInUseEncoded = {
    _tag: 'NameInUse';
    code?: string;
    message?: string;
    requestId?: string;
    name?: string;
};
export type SocialAccountSet = {
    id: string;
    name: string;
    socialAccountIds: Array<string>;
    options: Array<{
        socialAccountId: string;
        options: TargetOptions;
    }>;
};
export type TargetOptions = {
    [key: string]: unknown;
};
export type WriteSocialAccountSet = {
    /**
     * 1 to 60 characters, without spaces around them; the workspace's only one of this name, whatever its case.
     */
    name: string;
    socialAccountIds: Array<string>;
    options?: Array<{
        socialAccountId: string;
        options: TargetOptions;
    }>;
};
export type SocialAccountSetList = {
    items: Array<SocialAccountSet>;
};
export type SignatureNotFoundEncoded = {
    _tag: 'SignatureNotFound';
    code?: string;
    message?: string;
    requestId?: string;
    signatureId?: string;
};
export type Signature = {
    id: string;
    name: string;
    text: string;
    scope: SignatureScope;
};
/**
 * What a signature is meant for.
 */
export type SignatureScope = {
    type: 'workspace';
} | {
    type: 'platform';
    platform: string;
} | {
    type: 'socialAccount';
    socialAccountId: string;
};
export type WriteSignature = {
    /**
     * 1 to 60 characters, without spaces around them; the workspace's only one of this name, whatever its case.
     */
    name: string;
    text: string;
    scope: SignatureScope;
    isDefault?: boolean;
};
export type SignatureList = {
    items: Array<Signature>;
};
export type TagNotFoundEncoded = {
    _tag: 'TagNotFound';
    code?: string;
    message?: string;
    requestId?: string;
    tagId?: string;
};
export type Tag = {
    id: string;
    name: string;
    colour: TagColour;
};
export type TagColour = 'gray' | 'red' | 'orange' | 'amber' | 'green' | 'teal' | 'blue' | 'purple' | 'pink';
export type WriteTag = {
    /**
     * 1 to 40 characters, without spaces around them; the workspace's only one of this name, whatever its case.
     */
    name: string;
    colour: TagColour;
};
export type TagList = {
    items: Array<Tag>;
};
export type FeedNotFoundEncoded = {
    _tag: 'FeedNotFound';
    code?: string;
    message?: string;
    requestId?: string;
    feedId?: string;
};
export type FeedItems = {
    items: Array<FeedItem>;
};
export type FeedItem = {
    digest: string;
    title: string | null;
    link: string | null;
    publishedAt: string | null;
    outcome: FeedItemOutcome | null;
    reason: FeedItemReason | null;
    postId: string | null;
};
export type FeedItemReason = 'existing' | 'tooMany' | 'empty' | 'contentRejected' | 'planLimit' | 'queueFull' | 'noSocialAccounts' | 'duplicate' | 'queueGone' | 'starterGone';
export type FeedItemOutcome = 'made' | 'heldBack' | 'skipped' | 'claimed' | 'abandoned';
export type FeedReadsLimitedEncoded = {
    _tag: 'FeedReadsLimited';
    code?: string;
    message?: string;
    requestId?: string;
    retryAfterSeconds?: number;
};
export type Feed = {
    id: string;
    address: string;
    title: string | null;
    mode: FeedMode;
    socialAccounts: Array<FeedSocialAccount>;
    template: string;
    status: FeedStatus;
    stopReason: FeedStopReason | null;
    pausedAt: string | null;
    stoppedAt: string | null;
    since: string;
    baseline: boolean;
    nextReadAt: string | null;
    reads: number;
    failingSince: string | null;
    lastFailure: FeedReadFailure | null;
    madeToday: number;
};
export type FeedReadFailure = 'timeout' | 'rateLimited' | 'serverError' | 'notFound' | 'gone' | 'notAFeed' | 'tooLarge' | 'refused' | 'unreachable';
export type FeedStopReason = 'unreachable' | 'notAFeed' | 'gone' | 'starterGone' | 'queueGone';
export type FeedStatus = 'active' | 'paused' | 'stopped';
export type FeedSocialAccount = {
    socialAccountId: string;
    options?: TargetOptions;
};
export type FeedMode = {
    type: 'draft';
} | {
    type: 'queue';
    queueId: string | null;
};
export type FeedAddressRefusedEncoded = {
    _tag: 'FeedAddressRefused';
    code?: string;
    message?: string;
    requestId?: string;
    reason?: 'credentials' | 'malformed' | 'notHttps' | 'notPublic';
};
export type MoveFeed = {
    address: string;
};
export type FeedTemplateInvalidEncoded = {
    _tag: 'FeedTemplateInvalid';
    code?: string;
    message?: string;
    requestId?: string;
    reason?: 'empty' | 'tooLong' | 'unknownPlaceholder';
    placeholder?: string | null;
};
export type UpdateFeed = {
    mode: FeedModeInput;
    socialAccounts: Array<FeedSocialAccount>;
    template?: string;
};
export type FeedModeInput = {
    type: 'draft';
} | {
    type: 'queue';
    queueId?: string | null;
};
export type PreviewFeedResponse = {
    status: 'read';
    title: string | null;
    items: Array<PreviewFeedItem>;
} | {
    status: 'failed';
    failure: FeedReadFailure;
};
export type PreviewFeedItem = {
    title: string | null;
    link: string | null;
    publishedAt: string | null;
    text: string | null;
};
export type PreviewFeedRequest = {
    address: string;
    template?: string | null;
};
export type TooManyFeedsEncoded = {
    _tag: 'TooManyFeeds';
    code?: string;
    message?: string;
    requestId?: string;
    allowed?: number;
};
export type CreateFeed = {
    address: string;
    mode: FeedModeInput;
    socialAccounts: Array<FeedSocialAccount>;
    template?: string;
};
export type FeedList = {
    items: Array<Feed>;
};
export type RecyclingRuleNotFoundEncoded = {
    _tag: 'RecyclingRuleNotFound';
    code?: string;
    message?: string;
    requestId?: string;
    ruleId?: string;
};
export type RecyclingRule = {
    id: string;
    sourcePostId: string;
    status: RecyclingStatus;
    endReason: RecyclingEndReason | null;
    anchorAt: string;
    timeZone: string;
    interval: RecyclingInterval;
    ending: RecyclingEnding;
    variants: Array<RecyclingVariant>;
    queueId: string | null;
    made: number;
    lastDueAt: string;
    nextDueAt: string | null;
    pausedAt: string | null;
    endedAt: string | null;
    resumptions: number;
};
export type RecyclingVariant = {
    text: string;
    overrides: Array<RecyclingVariantOverride>;
};
export type RecyclingVariantOverride = {
    socialAccountId: string;
    text: string;
};
export type RecyclingEnding = {
    count: number | null;
    until: string | null;
};
export type RecyclingInterval = {
    count: number;
    unit: RecyclingUnit;
};
export type RecyclingUnit = 'days' | 'weeks' | 'months';
export type RecyclingEndReason = 'completed' | 'stopped' | 'sourceGone' | 'starterGone' | 'noSocialAccounts' | 'contentRejected' | 'planLimit' | 'queueGone' | 'queueFull' | 'sourceWithdrawn';
export type RecyclingStatus = 'active' | 'paused' | 'ended';
export type RecyclingPlatformNotSupportedEncoded = {
    _tag: 'RecyclingPlatformNotSupported';
    code?: string;
    message?: string;
    requestId?: string;
    postId?: string;
    platforms?: Array<string>;
};
export type RecyclingEndsTooSoonEncoded = {
    _tag: 'RecyclingEndsTooSoon';
    code?: string;
    message?: string;
    requestId?: string;
    firstDueAt?: string;
};
export type TooManyRecyclingRulesEncoded = {
    _tag: 'TooManyRecyclingRules';
    code?: string;
    message?: string;
    requestId?: string;
    maximum?: number;
};
export type PostNotRecyclableEncoded = {
    _tag: 'PostNotRecyclable';
    code?: string;
    message?: string;
    requestId?: string;
    postId?: string;
    reason?: 'draft' | 'awaitingApproval' | 'cancelled' | 'repeating' | 'occurrence';
};
export type RecyclingRuleEndedEncoded = {
    _tag: 'RecyclingRuleEnded';
    code?: string;
    message?: string;
    requestId?: string;
    ruleId?: string;
    reason?: string;
};
export type ResumeRecyclingRule = {
    variants?: Array<RecyclingVariantInput> | null;
};
export type RecyclingVariantInput = {
    text: string;
    overrides?: Array<RecyclingVariantOverride>;
};
export type UpdateRecyclingRule = {
    ending?: RecyclingEndingInput;
    variants?: Array<RecyclingVariantInput>;
};
export type RecyclingEndingInput = {
    count?: number | null;
    until?: string | null;
};
export type QueueNotFoundEncoded = {
    _tag: 'QueueNotFound';
    code?: string;
    message?: string;
    requestId?: string;
    queueId?: string;
};
export type CreateRecyclingRule = {
    postId: string;
    interval: RecyclingInterval;
    ending?: RecyclingEndingInput;
    variants?: Array<RecyclingVariantInput>;
    queueId?: string | null;
};
export type RecyclingRuleList = {
    items: Array<RecyclingRule>;
};
export type QueueHasNoRoomEncoded = {
    _tag: 'QueueHasNoRoom';
    code?: string;
    message?: string;
    requestId?: string;
    reason?: 'noSlots' | 'full';
};
export type QueueReshuffleResult = {
    moved: number;
    queue: Queue;
};
export type Queue = {
    id: string;
    name: string;
    week: Array<QueueTime>;
    timeZone: string;
    socialAccountIds: Array<string>;
    isDefault: boolean;
    held: Array<{
        at: string;
        postId: string;
    }>;
};
export type QueueTime = {
    day: 'monday' | 'tuesday' | 'wednesday' | 'thursday' | 'friday' | 'saturday' | 'sunday';
    time: string;
};
export type QueuePreview = {
    queueId: string;
    timeZone: string;
    slots: Array<QueueSlot>;
    free: Array<QueueSlot>;
    occupied: Array<QueueSlot>;
};
export type QueueSlot = {
    at: string;
    date: string;
    time: string;
    day: 'monday' | 'tuesday' | 'wednesday' | 'thursday' | 'friday' | 'saturday' | 'sunday';
    status: 'free' | 'occupied';
    postId: string | null;
};
export type QueueNextSlot = {
    queueId: string;
    at: string;
    date: string;
    time: string;
    day: 'monday' | 'tuesday' | 'wednesday' | 'thursday' | 'friday' | 'saturday' | 'sunday';
    timeZone: string;
};
export type WriteQueue = {
    /**
     * 1 to 60 characters, without spaces around them; the workspace's only one of this name, whatever its case.
     */
    name: string;
    week: Array<QueueTime>;
    timeZone: string;
    socialAccountIds: Array<string>;
    isDefault?: boolean;
};
export type QueueList = {
    items: Array<Queue>;
};
export type PostPage = {
    items: Array<PostItem>;
    nextCursor: string | null;
};
export type PostItem = {
    id: string;
    status: PostStatus;
    result: PostResult | null;
    scheduledAt: string | null;
    createdAt: string;
};
/**
 * How a finished post ended across its social accounts.
 */
export type PostResult = 'published' | 'partiallyPublished' | 'unconfirmed' | 'failed' | 'cancelled';
export type PostStatus = 'draft' | 'pendingApproval' | 'scheduled' | 'publishing' | 'finished' | 'cancelled';
export type ApprovalSettings = {
    /**
     * Which posts wait for an approval before they get their time.
     */
    approvals: 'never' | 'contributorsAndApplications' | 'always';
};
export type UnsupportedMediaTypeEncoded = {
    _tag: 'UnsupportedMediaType';
    code?: string;
    message?: string;
    requestId?: string;
    contentType?: string;
};
export type ImportFailedEncoded = {
    _tag: 'ImportFailed';
    code?: string;
    message?: string;
    requestId?: string;
    reason: 'refused' | 'unreachable' | 'tooLarge';
};
export type MediaNotFoundEncoded = {
    _tag: 'MediaNotFound';
    code?: string;
    message?: string;
    requestId?: string;
    mediaId?: string;
};
export type MediaValidation = {
    valid: boolean;
    media: InspectedMedia;
    platforms: Array<PlatformMediaValidation>;
};
export type PlatformMediaValidation = {
    platform: Platform;
    valid: boolean;
    violations: Array<ValidationViolation>;
};
/**
 * A single rule violation (`_tag`, `platform`, `socialAccountId`, optional `part` and rule-specific fields).
 */
export type ValidationViolation = {
    [key: string]: unknown;
};
export type InspectedMedia = {
    contentType: string;
    kind: MediaKind;
    byteSize: number;
    width: number | null;
    height: number | null;
    durationMs: number | null;
};
export type MediaKind = 'image' | 'video' | 'document' | 'audio';
export type ValidateMedia = {
    mediaId?: string;
    url?: string;
    contentType?: MediaContentType;
    byteSize?: number;
    width?: number;
    height?: number;
    durationMs?: number;
    altText?: string;
    platforms?: Array<Platform>;
    format?: 'feed' | 'story' | 'reel';
};
/**
 * A file's content type, among those Peal stores: GIF, JPEG, PNG and WebP images, MP4 and QuickTime videos, PDF documents, and MP3, M4A and WAV audio.
 */
export type MediaContentType = 'image/gif' | 'image/jpeg' | 'image/png' | 'image/webp' | 'video/mp4' | 'video/quicktime' | 'application/pdf' | 'audio/mpeg' | 'audio/mp4' | 'audio/wav';
export type PostLengthValidation = {
    hashtags: number;
    mentions: number;
    links: number;
    platforms: Array<PlatformLength>;
};
export type PlatformLength = {
    platform: Platform;
    sendsText: boolean;
    valid: boolean;
    limits: Array<TextLimitCheck>;
    forbiddenCharacters: Array<string>;
    maxHashtags: number | null;
    maxMentions: number | null;
    maxLinks: number | null;
};
export type TextLimitCheck = {
    unit: TextUnit;
    length: number;
    maximum: number;
    remaining: number;
    exceeds: boolean;
};
/**
 * How a platform measures the length of a post's text.
 */
export type TextUnit = 'graphemes' | 'codePoints' | 'utf8Bytes' | 'emojiBytes' | 'utf16Units' | 'weighted' | 'escapedUtf16Units';
export type ValidatePostLength = {
    /**
     * The text to measure against each platform's character rules.
     */
    text: string;
    platforms?: Array<Platform>;
    hasMedia?: boolean;
    options?: {
        [key: string]: TargetOptions;
    };
};
export type PostValidation = {
    valid: boolean;
    status: PostStatus | null;
    repeats: boolean;
    emptyParts: Array<number>;
    unknownSocialAccounts: Array<string>;
    unknownMedia: Array<string>;
    violations: Array<ValidationViolation>;
    perTarget: Array<TargetValidation>;
    time: TimeValidation | null;
    queue: QueueValidation | null;
    duplicates: Array<{
        socialAccountId: string;
        postId: string;
    }>;
    awaitsApproval: boolean;
};
/**
 * Where the post stands in the named queue: the slot it would take, or why none.
 */
export type QueueValidation = {
    status: 'slot';
    at: string;
} | {
    status: 'notFound';
} | {
    status: 'noRoom';
    reason: 'noSlots' | 'full';
} | {
    status: 'needsTime';
} | {
    status: 'taken';
    slotId: string;
};
/**
 * Where the requested schedule stands: the resolved UTC instant, or in the past.
 */
export type TimeValidation = {
    status: 'kept';
    at: string;
    timeZone: string;
} | {
    status: 'inPast';
    at: string;
};
export type TargetValidation = {
    socialAccountId: string;
    valid: boolean;
    violations: Array<ValidationViolation>;
};
export type ValidatePost = {
    content: PostContent;
    targets: Array<NewPostTarget>;
    schedule?: Schedule;
    allowDuplicate?: boolean;
    postId?: string;
};
/**
 * `now`; `at` an instant; `wallClock`, a date and time on a zone's wall clock (a time the clocks skip moves to the jump, a time they repeat is the first); or `nextSlot`, the named queue's (or workspace default queue's) next free time. A time up to a minute ago means now.
 */
export type Schedule = {
    type: 'now';
    /**
     * An IANA time zone, such as `Europe/Paris`.
     */
    timeZone?: string;
} | {
    type: 'at';
    at: string;
    /**
     * An IANA time zone, such as `Europe/Paris`.
     */
    timeZone?: string;
    queueId?: string | null;
} | {
    type: 'wallClock';
    date: string;
    time: string;
    /**
     * An IANA time zone, such as `Europe/Paris`.
     */
    timeZone: string;
    queueId?: string | null;
} | {
    type: 'nextSlot';
    queueId?: string;
};
export type NewPostTarget = {
    socialAccountId: string;
    options?: TargetOptions;
    schedule?: TargetSchedule;
};
/**
 * Optional per-target publish time override (`at` an instant, or `wallClock` in a time zone with DST-safe resolution). Defaults to the post-level schedule when omitted.
 */
export type TargetSchedule = {
    type: 'at';
    at: string;
    /**
     * An IANA time zone, such as `Europe/Paris`.
     */
    timeZone?: string;
} | {
    type: 'wallClock';
    date: string;
    time: string;
    /**
     * An IANA time zone, such as `Europe/Paris`.
     */
    timeZone: string;
};
export type PostContent = {
    parts: Array<PostPart>;
    poll?: Poll;
};
export type Poll = {
    choices: Array<string>;
    durationMinutes: number;
    multipleChoice: boolean;
};
export type PostPart = {
    text: string;
    media?: Array<string>;
    mediaUrls?: Array<InlineMediaUrl>;
    delaySeconds?: number;
    overrides?: Array<{
        socialAccountId: string;
        text: string;
        media?: Array<string>;
    }>;
    altTexts?: Array<{
        mediaId: string;
        text: string;
    }>;
};
export type InlineMediaUrl = {
    url: string;
    fileName?: string;
    altText?: string;
};
export type ApprovalChangedEncoded = {
    _tag: 'ApprovalChanged';
    code?: string;
    message?: string;
    requestId?: string;
};
export type Post = {
    id: string;
    status: PostStatus;
    result: PostResult | null;
    scheduledAt: string | null;
    timeZone: string | null;
    content: PostContent;
    targets: Array<PostTarget>;
    approval: ApprovalRequest | null;
    authorId: string | null;
    revision: number;
};
export type ApprovalRequest = {
    requestId: string;
    subjectHash: string;
    requestedBy: string;
};
export type PostTarget = {
    id: string;
    socialAccountId: string;
    options: TargetOptions | null;
    scheduledAt: string | null;
    timeZone: string | null;
    status: TargetStatus;
    publishedAt: string | null;
    platformPostId: string | null;
    permalink: string | null;
    failureReason: string | null;
    failureCode: string | null;
    unconfirmedReason: string | null;
    liveParts: Array<LivePart>;
    retryable: boolean;
    removedAt: string | null;
    editedAt: string | null;
    pinned: boolean | null;
    commentsEnabled: boolean | null;
};
export type LivePart = {
    part: number;
    platformPostId: string | null;
    permalink: string | null;
    publishedAt: string;
};
/**
 * `unconfirmed`: a call reached the platform and no answer came back, so the post may be live. Peal never sends it again by itself: check the platform, then confirm or retry.
 */
export type TargetStatus = 'pending' | 'publishing' | 'published' | 'failed' | 'unconfirmed' | 'cancelled';
export type ApprovalDecision = {
    requestId: string;
    subjectHash: string;
};
export type PlanLimitReachedEncoded = {
    _tag: 'PlanLimitReached';
    code?: string;
    message?: string;
    requestId?: string;
    month?: string;
    reason?: 'monthFull' | 'overPlan';
};
export type NotChangeableEncoded = {
    _tag: 'NotChangeable';
    code?: string;
    message?: string;
    requestId?: string;
    reason?: string;
};
export type TargetNotFoundEncoded = {
    _tag: 'TargetNotFound';
    code?: string;
    message?: string;
    requestId?: string;
    targetId?: string;
};
export type TargetMetadataUpdate = {
    title?: string;
    description?: string;
    tags?: Array<string>;
    categoryId?: string;
    privacy?: 'public' | 'unlisted' | 'private';
    playlistId?: string;
    madeForKids?: boolean;
    embeddable?: boolean;
    defaultLanguage?: string;
    boardId?: string;
    boardSectionId?: string;
    link?: string;
};
export type CommentsEnabled = {
    enabled: boolean;
};
export type LiveEdit = {
    part: number;
    text: string;
};
export type LastTargetLeftEncoded = {
    _tag: 'LastTargetLeft';
    code?: string;
    message?: string;
    requestId?: string;
};
export type InvalidTransitionEncoded = {
    _tag: 'InvalidTransition';
    code?: string;
    message?: string;
    requestId?: string;
    status?: string;
    action?: string;
};
export type ConfirmTarget = {
    found: boolean;
    platformPostId?: string | null;
    permalink?: string | null;
};
export type PostTags = {
    tagIds: Array<string>;
};
export type TooManyTagsEncoded = {
    _tag: 'TooManyTags';
    code?: string;
    message?: string;
    requestId?: string;
    maximum?: number;
};
export type UnknownMediaEncoded = {
    _tag: 'UnknownMedia';
    code?: string;
    message?: string;
    requestId?: string;
    mediaIds?: Array<string>;
};
export type UnknownSocialAccountsEncoded = {
    _tag: 'UnknownSocialAccounts';
    code?: string;
    message?: string;
    requestId?: string;
    socialAccountIds?: Array<string>;
};
export type EmptyPartEncoded = {
    _tag: 'EmptyPart';
    code?: string;
    message?: string;
    requestId?: string;
    part?: number;
};
export type SlotNeedsTimeEncoded = {
    _tag: 'SlotNeedsTime';
    code?: string;
    message?: string;
    requestId?: string;
};
export type ScheduleInPastEncoded = {
    _tag: 'ScheduleInPast';
    code?: string;
    message?: string;
    requestId?: string;
    at?: string;
    now?: string;
};
export type SlotTakenEncoded = {
    _tag: 'SlotTaken';
    code?: string;
    message?: string;
    requestId?: string;
};
export type SchedulePost = {
    schedule: Schedule;
};
export type StorageFullEncoded = {
    _tag: 'StorageFull';
    code?: string;
    message?: string;
    requestId?: string;
    allowance?: number;
    used?: number;
    requested?: number;
};
export type MediaTooLargeEncoded = {
    _tag: 'MediaTooLarge';
    code?: string;
    message?: string;
    requestId?: string;
    byteSize?: number;
    kind?: string;
    maxByteSize?: number;
};
export type MediaRejectedEncoded = {
    _tag: 'MediaRejected';
    code?: string;
    message?: string;
    requestId?: string;
    reason?: 'sizeMismatch' | 'typeMismatch';
};
export type AltTextTooLongEncoded = {
    _tag: 'AltTextTooLong';
    code?: string;
    message?: string;
    requestId?: string;
    length?: number;
    maxLength?: number;
};
export type DuplicateSocialAccountEncoded = {
    _tag: 'DuplicateSocialAccount';
    code?: string;
    message?: string;
    requestId?: string;
};
export type DuplicatePostEncoded = {
    _tag: 'DuplicatePost';
    code?: string;
    message?: string;
    requestId?: string;
    socialAccountId?: string;
    postId?: string;
};
export type EditPost = {
    content: PostContent;
    targets: Array<NewPostTarget>;
    schedule?: Schedule | null;
    allowDuplicate?: boolean;
};
export type ImportNotFoundEncoded = {
    _tag: 'ImportNotFound';
    code?: string;
    message?: string;
    requestId?: string;
    importId?: string;
};
export type BulkImportProgress = {
    id: string;
    importKey: string;
    importedBy: string;
    acceptedAt: string;
    rows: number;
    done: boolean;
    outcomes: Array<BulkImportRowOutcome>;
};
export type BulkImportRowOutcome = {
    status: 'sent';
    row: number;
    postId: string;
} | {
    status: 'refused';
    row: number;
    postId: string;
    rejection: {
        [key: string]: unknown;
    };
};
export type ImportKeyReusedEncoded = {
    _tag: 'ImportKeyReused';
    code?: string;
    message?: string;
    requestId?: string;
    importId?: string;
};
export type RowsRepeatEncoded = {
    _tag: 'RowsRepeat';
    code?: string;
    message?: string;
    requestId?: string;
    rows?: Array<{
        row: number;
        earlier: number;
        socialAccountIds: Array<string>;
    }>;
};
export type RowsUnreadableEncoded = {
    _tag: 'RowsUnreadable';
    code?: string;
    message?: string;
    requestId?: string;
    rows?: Array<{
        row: number;
        problems: Array<{
            column: string;
            problem: 'invalid' | 'missing';
        }>;
        cellCount: {
            expected: number;
            found: number;
        } | null;
    }>;
};
export type ImportUnreadableEncoded = {
    _tag: 'ImportUnreadable';
    code?: string;
    message?: string;
    requestId?: string;
    fault?: {
        column: string | null;
        problem: 'empty' | 'missingColumn' | 'repeatedColumn' | 'strayQuote' | 'tooManyRows' | 'unknownColumn' | 'unterminatedQuote';
    };
};
export type BulkImportResult = {
    dryRun: true;
    importId: string;
    rows: Array<CheckedImportRow>;
} | {
    dryRun: false;
    importId: string;
    rows: number;
};
export type CheckedImportRow = {
    status: 'unreadable';
    row: number;
    problems: Array<{
        column: string;
        problem: 'invalid' | 'missing';
    }>;
    cellCount: {
        expected: number;
        found: number;
    } | null;
} | {
    status: 'checked';
    row: number;
    postId: string;
    sendable: boolean;
    emptyParts: Array<number>;
    unknownSocialAccounts: Array<string>;
    unknownMedia: Array<string>;
    violations: Array<{
        [key: string]: unknown;
    }>;
    duplicates: Array<{
        socialAccountId: string;
        postId: string;
    }>;
    awaitsApproval: boolean;
    repeats: {
        earlier: number;
        socialAccountIds: Array<string>;
    } | null;
};
export type BulkImport = {
    csv: string;
    dryRun?: boolean;
    importKey?: string;
};
export type CreatedPost = {
    id: string;
    status: PostStatus;
    result: PostResult | null;
    scheduledAt: string | null;
    timeZone: string | null;
    content: PostContent;
    targets: Array<PostTarget>;
    approval: ApprovalRequest | null;
    authorId: string | null;
    revision: number;
    recyclingRuleId?: string;
};
export type NewPost = {
    content: PostContent;
    targets: Array<NewPostTarget>;
    schedule?: Schedule;
    allowDuplicate?: boolean;
    recycling?: InlineRecycling;
};
export type InlineRecycling = {
    interval: RecyclingInterval;
    ending?: RecyclingEndingInput;
    variants?: Array<RecyclingVariantInput>;
    queueId?: string | null;
};
export type MediaInUseEncoded = {
    _tag: 'MediaInUse';
    code?: string;
    message?: string;
    requestId?: string;
};
export type Media = {
    id: string;
    status: MediaStatus;
    contentType: string;
    kind: MediaKind;
    byteSize: number;
    fileName: string | null;
    altText: string | null;
    createdAt: string;
    metadata: MediaMetadata | null;
    probeFailure: string | null;
    rejection: 'sizeMismatch' | 'typeMismatch' | null;
    usedBy: Array<{
        type: 'post' | 'article';
        id: string;
    }>;
};
export type MediaMetadata = {
    width: number | null;
    height: number | null;
    durationMs: number | null;
    codec: string | null;
    pages: number | null;
};
/**
 * `pending` until its bytes are sent and the upload completed, `checking` while the bucket is read, `uploaded` while it is probed, then `ready`, or `rejected` when the bucket held another size or type than declared.
 */
export type MediaStatus = 'pending' | 'checking' | 'uploaded' | 'ready' | 'rejected';
export type DescribeMedia = {
    /**
     * What the file shows, for people who cannot see it. Empty text clears it.
     */
    altText: string;
};
export type PreparedMedia = {
    media: Media;
    ready: boolean;
    transcodeRequired: boolean;
    platforms: Array<PlatformMediaPreparation>;
};
export type PlatformMediaPreparation = {
    platform: Platform;
    ready: boolean;
    transcodeRequired: boolean;
    reasons: Array<string>;
    violations: Array<{
        [key: string]: unknown;
    }>;
};
export type PrepareMedia = {
    platforms?: Array<Platform>;
    format?: 'feed' | 'story' | 'reel';
    waitForProbe?: boolean;
};
export type UploadExpiredEncoded = {
    _tag: 'UploadExpired';
    code?: string;
    message?: string;
    requestId?: string;
};
export type PartsNotOpenEncoded = {
    _tag: 'PartsNotOpen';
    code?: string;
    message?: string;
    requestId?: string;
};
export type UploadNotPendingEncoded = {
    _tag: 'UploadNotPending';
    code?: string;
    message?: string;
    requestId?: string;
    status?: string;
};
export type Upload = {
    requests: Array<{
        partNumber: number | null;
        byteSize: number;
        request: SignedRequest;
    }>;
    completeBy: string | null;
};
export type SignedRequest = {
    method: 'PUT' | 'GET';
    url: string;
    headers: {
        [key: string]: string;
    };
    expiresAt: string;
};
export type ImportMedia = {
    /**
     * The file's public HTTPS address. Peal fetches it once, from its own servers, and stores what it answers.
     */
    url: string;
    fileName?: string;
    altText?: string;
};
export type CreatedMedia = {
    media: Media;
    upload: Upload;
};
export type NewMedia = {
    /**
     * The file's content type, as browsers name it: `image/png`, `video/mp4`, `application/pdf`…
     */
    contentType: string;
    /**
     * Its exact size in bytes.
     */
    byteSize: number;
    fileName?: string;
    altText?: string;
};
export type MediaPage = {
    items: Array<MediaItem>;
    nextCursor: string | null;
};
export type MediaItem = {
    id: string;
    status: 'pending' | 'uploaded' | 'ready' | 'rejected';
    contentType: string;
    byteSize: number;
    createdAt: string;
};
export type ConnectLinkNotFoundEncoded = {
    _tag: 'ConnectLinkNotFound';
    code?: string;
    message?: string;
    requestId?: string;
};
export type ConnectLink = {
    id: string;
    status: ConnectLinkStatus;
    platforms: Array<string>;
    connectedPlatforms: Array<string>;
    socialAccountIds: Array<string>;
    socialAccountId: string | null;
    expiresAt: string;
};
export type ConnectLinkStatus = 'pending' | 'completed' | 'revoked' | 'expired';
export type PlatformNotSupportedEncoded = {
    _tag: 'PlatformNotSupported';
    code?: string;
    message?: string;
    requestId?: string;
    platform?: string;
};
export type TooManyConnectLinksEncoded = {
    _tag: 'TooManyConnectLinks';
    code?: string;
    message?: string;
    requestId?: string;
    maximum?: number;
};
export type CreatedConnectLink = {
    id: string;
    url: string;
    expiresAt: string;
};
export type NewConnectLink = {
    platforms: [
        string,
        string
    ];
    socialAccountId?: string | null;
    login?: string | null;
    /**
     * How long the link can be used, 1 to 720 hours; 168 (a week) by default.
     */
    hours?: number;
    returnUrl?: string | null;
    locale?: 'en' | 'fr' | null;
};
export type ConnectLinkList = {
    items: Array<ConnectLink>;
};
export type OAuthAppNotFoundEncoded = {
    _tag: 'OAuthAppNotFound';
    code?: string;
    message?: string;
    requestId?: string;
    oauthAppId?: string;
};
export type OAuthApp = {
    id: string;
    platform: string;
    name: string;
    clientId: string;
    redirectUri: string | null;
    scopes: Array<string>;
    createdAt: string;
    updatedAt: string;
};
export type UpdateOAuthApp = {
    name?: string;
    clientId?: string;
    clientSecret?: string;
    redirectUri?: string | null;
    scopes?: Array<string>;
};
export type CreateOAuthApp = {
    platform: string;
    name: string;
    clientId: string;
    clientSecret: string;
    redirectUri?: string | null;
    scopes?: Array<string>;
};
export type OAuthAppList = {
    items: Array<OAuthApp>;
};
export type ConnectRateLimitedEncoded = {
    _tag: 'ConnectRateLimited';
    code?: string;
    message?: string;
    requestId?: string;
};
export type ConnectConflictEncoded = {
    _tag: 'ConnectConflict';
    code?: string;
    message?: string;
    requestId?: string;
    reason?: string;
};
export type ConnectFailedEncoded = {
    _tag: 'ConnectFailed';
    code?: string;
    message?: string;
    requestId?: string;
    reason?: string;
};
export type ConnectOutcome = {
    status: 'connected';
    socialAccountIds: Array<string>;
    accounts: Array<ConnectedAccount>;
} | {
    status: 'choose';
    selection: string;
    expiresAt: string;
    options: Array<{
        platformAccountId: string;
        handle: string;
        displayName: string | null;
    }>;
};
export type ConnectedAccount = {
    socialAccountId: string;
    handle: string;
    displayName: string | null;
};
export type ConnectSecret = {
    identifier?: string;
    secret: string;
    server?: string;
    reconnectAccountId?: string;
    login?: string;
};
export type ConnectChoose = {
    selection: string;
    picked: Array<string>;
};
export type ConnectCallback = {
    state: string;
    code?: string;
    error?: string;
    iss?: string;
};
export type StartedConnect = {
    url: string;
    expiresAt: string;
    redirectUri: string;
};
export type StartConnect = {
    redirectUrl?: string;
    scopes?: Array<string>;
    reconnectAccountId?: string;
    server?: string;
    login?: string;
    oauthAppId?: string;
};
export type ConnectPlatformList = {
    platforms: Array<ConnectPlatformInfo>;
};
export type ConnectPlatformInfo = {
    platform: string;
    signIn: 'oauth' | 'secret';
    serverRequired: boolean;
    logins: Array<string>;
    capabilities: {
        posts: boolean;
        threads: boolean;
        maxMedia: number;
        unpublish: boolean;
        edit: boolean;
        pin: boolean;
        commentsEnabled: boolean;
        updateMetadata: boolean;
        listPosts: boolean;
    };
};
export type PlatformRateLimitedEncoded = {
    _tag: 'PlatformRateLimited';
    code?: string;
    message?: string;
    requestId?: string;
};
export type LookupInputInvalidEncoded = {
    _tag: 'LookupInputInvalid';
    code?: string;
    message?: string;
    requestId?: string;
    field?: string;
};
export type PinterestBoard = {
    id: string;
    name: string;
    privacy: string | null;
};
export type CreatePinterestBoard = {
    name: string;
    description?: string;
    privacy?: 'PUBLIC' | 'SECRET';
};
export type YouTubePlaylist = {
    id: string;
    title: string;
    privacy: string | null;
};
export type CreateYouTubePlaylist = {
    title: string;
    description?: string;
    privacy?: 'public' | 'unlisted' | 'private';
};
export type TikTokAccount = {
    posting: {
        _tag: 'ready';
        creator: TikTokCreator;
    } | {
        _tag: 'blocked';
        reason: TikTokBlock;
    };
    takesPhotos: boolean;
};
export type TikTokBlock = 'postLimit' | 'banned' | 'clientLimit';
export type TikTokCreator = {
    avatarUrl: string | null;
    nickname: string;
    username: string;
    privacyLevels: Array<string>;
    commentDisabled: boolean;
    duetDisabled: boolean;
    stitchDisabled: boolean;
    maxVideoDurationMs: number | null;
};
export type LookupNotFoundEncoded = {
    _tag: 'LookupNotFound';
    code?: string;
    message?: string;
    requestId?: string;
};
export type LookupResult = {
    _tag: 'pinterestBoards';
    items: Array<PinterestBoard>;
    nextCursor: string | null;
} | {
    _tag: 'pinterestBoardSections';
    items: Array<PinterestBoardSection>;
    nextCursor: string | null;
} | {
    _tag: 'youtubePlaylists';
    items: Array<YouTubePlaylist>;
    nextCursor: string | null;
} | {
    _tag: 'youtubeCaptions';
    items: Array<YouTubeCaptionTrack>;
    nextCursor: string | null;
} | {
    _tag: 'youtubeVideoCategories';
    items: Array<YouTubeVideoCategory>;
    nextCursor: string | null;
} | {
    _tag: 'linkedinOrganizations';
    items: Array<LinkedInOrganization>;
    nextCursor: string | null;
} | {
    _tag: 'tiktokCreator';
    items: Array<TikTokAccount>;
    nextCursor: string | null;
};
export type LinkedInOrganization = {
    name: string;
    urn: string;
    vanityName: string | null;
};
export type YouTubeVideoCategory = {
    id: string;
    title: string;
};
export type YouTubeCaptionTrack = {
    id: string;
    language: string;
    name: string;
    trackKind: string | null;
    status: string | null;
};
export type PinterestBoardSection = {
    id: string;
    name: string;
};
export type LookupList = {
    items: Array<LookupDescription>;
};
export type LookupDescription = {
    name: LookupName;
    platform: string;
    input: Array<{
        field: LookupField;
        required: boolean;
    }>;
    paged: boolean;
    fills: Array<string>;
};
export type LookupField = 'cursor' | 'boardId' | 'videoId' | 'regionCode' | 'language' | 'vanityName';
export type LookupName = 'pinterestBoards' | 'pinterestBoardSections' | 'youtubePlaylists' | 'youtubeCaptions' | 'youtubeVideoCategories' | 'linkedinOrganizations' | 'tiktokCreator';
/**
 * Direct messaging opt-in state for a connected social account.
 */
export type SocialAccountMessagesStatus = {
    socialAccountId: string;
    enabled: boolean;
    nextReadAt: string | null;
};
/**
 * Request body for turning direct messages on or off for a social account.
 */
export type SetSocialAccountMessages = {
    enabled: boolean;
};
export type SocialAccountDefaults = {
    socialAccountId: string;
    options: TargetOptions | null;
};
export type SetSocialAccountDefaults = {
    options: TargetOptions;
};
export type ExternalPostPage = {
    items: Array<ExternalPost>;
    nextCursor: string | null;
};
export type ExternalPost = {
    platformPostId: string;
    permalink: string | null;
    text: string;
    publishedAt: string | null;
    mediaType: 'text' | 'image' | 'video' | 'carousel' | 'unknown';
    likes: number | null;
    comments: number | null;
    shares: number | null;
};
export type SocialAccountHealth = {
    id: string;
    platform: string;
    handle: string;
    status: SocialAccountStatus;
    healthy: boolean;
    tokenValid: boolean;
    tokenExpiresAt: string | null;
    tokenRenews: boolean;
    scopes: Array<string>;
    missingScopes: Array<string>;
    reconnectNeeded: boolean;
    reconnectReason: ReconnectReason | null;
};
export type ReconnectReason = 'tokenRejected' | 'tokenExpired';
/**
 * `pending` while its sign-in is being admitted, `active`, `reconnectNeeded` once its token stopped working, `disabled` while turned off.
 */
export type SocialAccountStatus = 'pending' | 'active' | 'reconnectNeeded' | 'disabled';
export type SocialAccountDetails = {
    id: string;
    platform: string;
    login: string | null;
    handle: string;
    displayName: string | null;
    avatarUrl: string | null;
    label: string | null;
    status: SocialAccountStatus;
    scopes: Array<string>;
    tokenExpiresAt: string | null;
    connectedAt: string | null;
};
export type SocialAccountRename = {
    /**
     * The name the workspace calls the social account by; null takes it back.
     */
    label: string | null;
};
export type SocialAccountHealthList = {
    summary: {
        total: number;
        healthy: number;
        unhealthy: number;
        reconnectNeeded: number;
        disabled: number;
        pending: number;
    };
    items: Array<SocialAccountHealth>;
};
export type SocialAccountPage = {
    items: Array<SocialAccount>;
    nextCursor: string | null;
};
export type SocialAccount = {
    id: string;
    platform: string;
    login: string | null;
    handle: string;
    displayName: string | null;
    avatarUrl: string | null;
    label: string | null;
    status: SocialAccountStatus;
};
export type Members = {
    items: Array<Member>;
};
export type Member = {
    userId: string;
    role: Role;
};
export type Role = 'owner' | 'admin' | 'editor' | 'contributor' | 'viewer';
export type Workspace = {
    id: string;
    name: string;
    slug: string;
    twoStepRequired: boolean;
};
export type WorkspaceGetData = {
    body?: never;
    headers?: {
        /**
         * The workspace the request acts in. An API key acts in its own workspace, so it may leave this out.
         */
        'peal-workspace'?: string;
    };
    path?: never;
    query?: never;
    url: '/api/v1/workspace';
};
export type WorkspaceGetErrors = {
    /**
     * The request does not match what the endpoint takes: `issues` lists what was wrong, each with its place in the request (`path`, `query`, `headers` or `body`, then the field), and `field` names the first. Reading may stop at the first problem. Nothing was done.
     */
    400: InvalidRequestEncoded;
    /**
     * Send an API key as a bearer token, or sign in: the request has no valid credentials.
     */
    401: UnauthenticatedEncoded;
    /**
     * The credentials are valid but do not allow this: `permission` names what the caller's role, key or token lacks, or `reason` says why.
     */
    403: ForbiddenEncoded;
    /**
     * No workspace has this id, or you are not a member of it: both are answered alike. Check the `Peal-Workspace` header.
     */
    404: WorkspaceNotFoundEncoded;
    /**
     * The key or application sent more requests this minute than it may: wait `retryAfterSeconds` (the `Retry-After` header), then send again. Nothing was done. `RateLimit-Limit`, `RateLimit-Remaining` and `RateLimit-Reset` on every answer say where the caller stands.
     */
    429: RateLimitedEncoded;
};
export type WorkspaceGetError = WorkspaceGetErrors[keyof WorkspaceGetErrors];
export type WorkspaceGetResponses = {
    /**
     * Workspace
     */
    200: Workspace;
};
export type WorkspaceGetResponse = WorkspaceGetResponses[keyof WorkspaceGetResponses];
export type WorkspaceMembersData = {
    body?: never;
    headers?: {
        /**
         * The workspace the request acts in. An API key acts in its own workspace, so it may leave this out.
         */
        'peal-workspace'?: string;
    };
    path?: never;
    query?: never;
    url: '/api/v1/members';
};
export type WorkspaceMembersErrors = {
    /**
     * The request does not match what the endpoint takes: `issues` lists what was wrong, each with its place in the request (`path`, `query`, `headers` or `body`, then the field), and `field` names the first. Reading may stop at the first problem. Nothing was done.
     */
    400: InvalidRequestEncoded;
    /**
     * Send an API key as a bearer token, or sign in: the request has no valid credentials.
     */
    401: UnauthenticatedEncoded;
    /**
     * The credentials are valid but do not allow this: `permission` names what the caller's role, key or token lacks, or `reason` says why.
     */
    403: ForbiddenEncoded;
    /**
     * No workspace has this id, or you are not a member of it: both are answered alike. Check the `Peal-Workspace` header.
     */
    404: WorkspaceNotFoundEncoded;
    /**
     * The key or application sent more requests this minute than it may: wait `retryAfterSeconds` (the `Retry-After` header), then send again. Nothing was done. `RateLimit-Limit`, `RateLimit-Remaining` and `RateLimit-Reset` on every answer say where the caller stands.
     */
    429: RateLimitedEncoded;
};
export type WorkspaceMembersError = WorkspaceMembersErrors[keyof WorkspaceMembersErrors];
export type WorkspaceMembersResponses = {
    /**
     * Members
     */
    200: Members;
};
export type WorkspaceMembersResponse = WorkspaceMembersResponses[keyof WorkspaceMembersResponses];
export type SocialAccountsListData = {
    body?: never;
    headers?: {
        /**
         * The workspace the request acts in. An API key acts in its own workspace, so it may leave this out.
         */
        'peal-workspace'?: string;
    };
    path?: never;
    query?: {
        /**
         * The `nextCursor` of the page before, as given. Leave it out for the first page.
         */
        cursor?: string;
        limit?: string;
    };
    url: '/api/v1/social-accounts';
};
export type SocialAccountsListErrors = {
    /**
     * The cursor is not one this list gave. Start again from the first page. | The request does not match what the endpoint takes: `issues` lists what was wrong, each with its place in the request (`path`, `query`, `headers` or `body`, then the field), and `field` names the first. Reading may stop at the first problem. Nothing was done.
     */
    400: InvalidCursorEncoded | InvalidRequestEncoded;
    /**
     * Send an API key as a bearer token, or sign in: the request has no valid credentials.
     */
    401: UnauthenticatedEncoded;
    /**
     * The credentials are valid but do not allow this: `permission` names what the caller's role, key or token lacks, or `reason` says why.
     */
    403: ForbiddenEncoded;
    /**
     * No workspace has this id, or you are not a member of it: both are answered alike. Check the `Peal-Workspace` header.
     */
    404: WorkspaceNotFoundEncoded;
    /**
     * The key or application sent more requests this minute than it may: wait `retryAfterSeconds` (the `Retry-After` header), then send again. Nothing was done. `RateLimit-Limit`, `RateLimit-Remaining` and `RateLimit-Reset` on every answer say where the caller stands.
     */
    429: RateLimitedEncoded;
};
export type SocialAccountsListError = SocialAccountsListErrors[keyof SocialAccountsListErrors];
export type SocialAccountsListResponses = {
    /**
     * SocialAccountPage
     */
    200: SocialAccountPage;
};
export type SocialAccountsListResponse = SocialAccountsListResponses[keyof SocialAccountsListResponses];
export type SocialAccountsHealthSummaryData = {
    body?: never;
    headers?: {
        /**
         * The workspace the request acts in. An API key acts in its own workspace, so it may leave this out.
         */
        'peal-workspace'?: string;
    };
    path?: never;
    query?: never;
    url: '/api/v1/social-accounts/health';
};
export type SocialAccountsHealthSummaryErrors = {
    /**
     * The request does not match what the endpoint takes: `issues` lists what was wrong, each with its place in the request (`path`, `query`, `headers` or `body`, then the field), and `field` names the first. Reading may stop at the first problem. Nothing was done.
     */
    400: InvalidRequestEncoded;
    /**
     * Send an API key as a bearer token, or sign in: the request has no valid credentials.
     */
    401: UnauthenticatedEncoded;
    /**
     * The credentials are valid but do not allow this: `permission` names what the caller's role, key or token lacks, or `reason` says why.
     */
    403: ForbiddenEncoded;
    /**
     * No workspace has this id, or you are not a member of it: both are answered alike. Check the `Peal-Workspace` header.
     */
    404: WorkspaceNotFoundEncoded;
    /**
     * The key or application sent more requests this minute than it may: wait `retryAfterSeconds` (the `Retry-After` header), then send again. Nothing was done. `RateLimit-Limit`, `RateLimit-Remaining` and `RateLimit-Reset` on every answer say where the caller stands.
     */
    429: RateLimitedEncoded;
};
export type SocialAccountsHealthSummaryError = SocialAccountsHealthSummaryErrors[keyof SocialAccountsHealthSummaryErrors];
export type SocialAccountsHealthSummaryResponses = {
    /**
     * SocialAccountHealthList
     */
    200: SocialAccountHealthList;
};
export type SocialAccountsHealthSummaryResponse = SocialAccountsHealthSummaryResponses[keyof SocialAccountsHealthSummaryResponses];
export type SocialAccountsDisconnectData = {
    body?: never;
    headers?: {
        /**
         * The workspace the request acts in. An API key acts in its own workspace, so it may leave this out.
         */
        'peal-workspace'?: string;
        /**
         * Any string of 1 to 255 characters the client draws once per change it means to make. Sent again with the same request within 30 days, the change applies once and the first answer comes back; sent with another request, it is refused (`idempotency_key_reused`) where the request creates something. The webhooks routes differ, as their descriptions say: a create under a key that made an endpoint is refused (`webhook_already_created`), with no expiry, since a secret is never shown twice; a rotation draws a new secret each time; a change applies again alike.
         */
        'idempotency-key'?: string;
    };
    path: {
        socialAccountId: string;
    };
    query?: never;
    url: '/api/v1/social-accounts/{socialAccountId}';
};
export type SocialAccountsDisconnectErrors = {
    /**
     * The request does not match what the endpoint takes: `issues` lists what was wrong, each with its place in the request (`path`, `query`, `headers` or `body`, then the field), and `field` names the first. Reading may stop at the first problem. Nothing was done.
     */
    400: InvalidRequestEncoded;
    /**
     * Send an API key as a bearer token, or sign in: the request has no valid credentials.
     */
    401: UnauthenticatedEncoded;
    /**
     * The credentials are valid but do not allow this: `permission` names what the caller's role, key or token lacks, or `reason` says why.
     */
    403: ForbiddenEncoded;
    /**
     * No workspace has this id, or you are not a member of it: both are answered alike. Check the `Peal-Workspace` header. | No social account of the workspace has this id.
     */
    404: WorkspaceNotFoundEncoded | SocialAccountNotFoundEncoded;
    /**
     * The key or application sent more requests this minute than it may: wait `retryAfterSeconds` (the `Retry-After` header), then send again. Nothing was done. `RateLimit-Limit`, `RateLimit-Remaining` and `RateLimit-Reset` on every answer say where the caller stands.
     */
    429: RateLimitedEncoded;
};
export type SocialAccountsDisconnectError = SocialAccountsDisconnectErrors[keyof SocialAccountsDisconnectErrors];
export type SocialAccountsDisconnectResponses = {
    /**
     * <No Content>
     */
    204: void;
};
export type SocialAccountsDisconnectResponse = SocialAccountsDisconnectResponses[keyof SocialAccountsDisconnectResponses];
export type SocialAccountsGetData = {
    body?: never;
    headers?: {
        /**
         * The workspace the request acts in. An API key acts in its own workspace, so it may leave this out.
         */
        'peal-workspace'?: string;
    };
    path: {
        socialAccountId: string;
    };
    query?: never;
    url: '/api/v1/social-accounts/{socialAccountId}';
};
export type SocialAccountsGetErrors = {
    /**
     * The request does not match what the endpoint takes: `issues` lists what was wrong, each with its place in the request (`path`, `query`, `headers` or `body`, then the field), and `field` names the first. Reading may stop at the first problem. Nothing was done.
     */
    400: InvalidRequestEncoded;
    /**
     * Send an API key as a bearer token, or sign in: the request has no valid credentials.
     */
    401: UnauthenticatedEncoded;
    /**
     * The credentials are valid but do not allow this: `permission` names what the caller's role, key or token lacks, or `reason` says why.
     */
    403: ForbiddenEncoded;
    /**
     * No workspace has this id, or you are not a member of it: both are answered alike. Check the `Peal-Workspace` header. | No social account of the workspace has this id.
     */
    404: WorkspaceNotFoundEncoded | SocialAccountNotFoundEncoded;
    /**
     * The key or application sent more requests this minute than it may: wait `retryAfterSeconds` (the `Retry-After` header), then send again. Nothing was done. `RateLimit-Limit`, `RateLimit-Remaining` and `RateLimit-Reset` on every answer say where the caller stands.
     */
    429: RateLimitedEncoded;
};
export type SocialAccountsGetError = SocialAccountsGetErrors[keyof SocialAccountsGetErrors];
export type SocialAccountsGetResponses = {
    /**
     * SocialAccountDetails
     */
    200: SocialAccountDetails;
};
export type SocialAccountsGetResponse = SocialAccountsGetResponses[keyof SocialAccountsGetResponses];
export type SocialAccountsRenameData = {
    body: SocialAccountRename;
    headers?: {
        /**
         * The workspace the request acts in. An API key acts in its own workspace, so it may leave this out.
         */
        'peal-workspace'?: string;
        /**
         * Any string of 1 to 255 characters the client draws once per change it means to make. Sent again with the same request within 30 days, the change applies once and the first answer comes back; sent with another request, it is refused (`idempotency_key_reused`) where the request creates something. The webhooks routes differ, as their descriptions say: a create under a key that made an endpoint is refused (`webhook_already_created`), with no expiry, since a secret is never shown twice; a rotation draws a new secret each time; a change applies again alike.
         */
        'idempotency-key'?: string;
    };
    path: {
        socialAccountId: string;
    };
    query?: never;
    url: '/api/v1/social-accounts/{socialAccountId}';
};
export type SocialAccountsRenameErrors = {
    /**
     * The request does not match what the endpoint takes: `issues` lists what was wrong, each with its place in the request (`path`, `query`, `headers` or `body`, then the field), and `field` names the first. Reading may stop at the first problem. Nothing was done.
     */
    400: InvalidRequestEncoded;
    /**
     * Send an API key as a bearer token, or sign in: the request has no valid credentials.
     */
    401: UnauthenticatedEncoded;
    /**
     * The credentials are valid but do not allow this: `permission` names what the caller's role, key or token lacks, or `reason` says why.
     */
    403: ForbiddenEncoded;
    /**
     * No workspace has this id, or you are not a member of it: both are answered alike. Check the `Peal-Workspace` header. | No social account of the workspace has this id.
     */
    404: WorkspaceNotFoundEncoded | SocialAccountNotFoundEncoded;
    /**
     * The key or application sent more requests this minute than it may: wait `retryAfterSeconds` (the `Retry-After` header), then send again. Nothing was done. `RateLimit-Limit`, `RateLimit-Remaining` and `RateLimit-Reset` on every answer say where the caller stands.
     */
    429: RateLimitedEncoded;
};
export type SocialAccountsRenameError = SocialAccountsRenameErrors[keyof SocialAccountsRenameErrors];
export type SocialAccountsRenameResponses = {
    /**
     * SocialAccountDetails
     */
    200: SocialAccountDetails;
};
export type SocialAccountsRenameResponse = SocialAccountsRenameResponses[keyof SocialAccountsRenameResponses];
export type SocialAccountsDisableData = {
    body?: never;
    headers?: {
        /**
         * The workspace the request acts in. An API key acts in its own workspace, so it may leave this out.
         */
        'peal-workspace'?: string;
        /**
         * Any string of 1 to 255 characters the client draws once per change it means to make. Sent again with the same request within 30 days, the change applies once and the first answer comes back; sent with another request, it is refused (`idempotency_key_reused`) where the request creates something. The webhooks routes differ, as their descriptions say: a create under a key that made an endpoint is refused (`webhook_already_created`), with no expiry, since a secret is never shown twice; a rotation draws a new secret each time; a change applies again alike.
         */
        'idempotency-key'?: string;
    };
    path: {
        socialAccountId: string;
    };
    query?: never;
    url: '/api/v1/social-accounts/{socialAccountId}/disable';
};
export type SocialAccountsDisableErrors = {
    /**
     * The request does not match what the endpoint takes: `issues` lists what was wrong, each with its place in the request (`path`, `query`, `headers` or `body`, then the field), and `field` names the first. Reading may stop at the first problem. Nothing was done.
     */
    400: InvalidRequestEncoded;
    /**
     * Send an API key as a bearer token, or sign in: the request has no valid credentials.
     */
    401: UnauthenticatedEncoded;
    /**
     * The credentials are valid but do not allow this: `permission` names what the caller's role, key or token lacks, or `reason` says why.
     */
    403: ForbiddenEncoded;
    /**
     * No workspace has this id, or you are not a member of it: both are answered alike. Check the `Peal-Workspace` header. | No social account of the workspace has this id.
     */
    404: WorkspaceNotFoundEncoded | SocialAccountNotFoundEncoded;
    /**
     * The key or application sent more requests this minute than it may: wait `retryAfterSeconds` (the `Retry-After` header), then send again. Nothing was done. `RateLimit-Limit`, `RateLimit-Remaining` and `RateLimit-Reset` on every answer say where the caller stands.
     */
    429: RateLimitedEncoded;
};
export type SocialAccountsDisableError = SocialAccountsDisableErrors[keyof SocialAccountsDisableErrors];
export type SocialAccountsDisableResponses = {
    /**
     * SocialAccountDetails
     */
    200: SocialAccountDetails;
};
export type SocialAccountsDisableResponse = SocialAccountsDisableResponses[keyof SocialAccountsDisableResponses];
export type SocialAccountsEnableData = {
    body?: never;
    headers?: {
        /**
         * The workspace the request acts in. An API key acts in its own workspace, so it may leave this out.
         */
        'peal-workspace'?: string;
        /**
         * Any string of 1 to 255 characters the client draws once per change it means to make. Sent again with the same request within 30 days, the change applies once and the first answer comes back; sent with another request, it is refused (`idempotency_key_reused`) where the request creates something. The webhooks routes differ, as their descriptions say: a create under a key that made an endpoint is refused (`webhook_already_created`), with no expiry, since a secret is never shown twice; a rotation draws a new secret each time; a change applies again alike.
         */
        'idempotency-key'?: string;
    };
    path: {
        socialAccountId: string;
    };
    query?: never;
    url: '/api/v1/social-accounts/{socialAccountId}/enable';
};
export type SocialAccountsEnableErrors = {
    /**
     * The request does not match what the endpoint takes: `issues` lists what was wrong, each with its place in the request (`path`, `query`, `headers` or `body`, then the field), and `field` names the first. Reading may stop at the first problem. Nothing was done.
     */
    400: InvalidRequestEncoded;
    /**
     * Send an API key as a bearer token, or sign in: the request has no valid credentials.
     */
    401: UnauthenticatedEncoded;
    /**
     * The credentials are valid but do not allow this: `permission` names what the caller's role, key or token lacks, or `reason` says why.
     */
    403: ForbiddenEncoded;
    /**
     * No workspace has this id, or you are not a member of it: both are answered alike. Check the `Peal-Workspace` header. | No social account of the workspace has this id.
     */
    404: WorkspaceNotFoundEncoded | SocialAccountNotFoundEncoded;
    /**
     * The key or application sent more requests this minute than it may: wait `retryAfterSeconds` (the `Retry-After` header), then send again. Nothing was done. `RateLimit-Limit`, `RateLimit-Remaining` and `RateLimit-Reset` on every answer say where the caller stands.
     */
    429: RateLimitedEncoded;
};
export type SocialAccountsEnableError = SocialAccountsEnableErrors[keyof SocialAccountsEnableErrors];
export type SocialAccountsEnableResponses = {
    /**
     * SocialAccountDetails
     */
    200: SocialAccountDetails;
};
export type SocialAccountsEnableResponse = SocialAccountsEnableResponses[keyof SocialAccountsEnableResponses];
export type SocialAccountsHealthData = {
    body?: never;
    headers?: {
        /**
         * The workspace the request acts in. An API key acts in its own workspace, so it may leave this out.
         */
        'peal-workspace'?: string;
    };
    path: {
        socialAccountId: string;
    };
    query?: never;
    url: '/api/v1/social-accounts/{socialAccountId}/health';
};
export type SocialAccountsHealthErrors = {
    /**
     * The request does not match what the endpoint takes: `issues` lists what was wrong, each with its place in the request (`path`, `query`, `headers` or `body`, then the field), and `field` names the first. Reading may stop at the first problem. Nothing was done.
     */
    400: InvalidRequestEncoded;
    /**
     * Send an API key as a bearer token, or sign in: the request has no valid credentials.
     */
    401: UnauthenticatedEncoded;
    /**
     * The credentials are valid but do not allow this: `permission` names what the caller's role, key or token lacks, or `reason` says why.
     */
    403: ForbiddenEncoded;
    /**
     * No workspace has this id, or you are not a member of it: both are answered alike. Check the `Peal-Workspace` header. | No social account of the workspace has this id.
     */
    404: WorkspaceNotFoundEncoded | SocialAccountNotFoundEncoded;
    /**
     * The key or application sent more requests this minute than it may: wait `retryAfterSeconds` (the `Retry-After` header), then send again. Nothing was done. `RateLimit-Limit`, `RateLimit-Remaining` and `RateLimit-Reset` on every answer say where the caller stands.
     */
    429: RateLimitedEncoded;
};
export type SocialAccountsHealthError = SocialAccountsHealthErrors[keyof SocialAccountsHealthErrors];
export type SocialAccountsHealthResponses = {
    /**
     * SocialAccountHealth
     */
    200: SocialAccountHealth;
};
export type SocialAccountsHealthResponse = SocialAccountsHealthResponses[keyof SocialAccountsHealthResponses];
export type SocialAccountsListPostsData = {
    body?: never;
    headers?: {
        /**
         * The workspace the request acts in. An API key acts in its own workspace, so it may leave this out.
         */
        'peal-workspace'?: string;
    };
    path: {
        socialAccountId: string;
    };
    query?: {
        limit?: string;
        cursor?: string;
    };
    url: '/api/v1/social-accounts/{socialAccountId}/posts';
};
export type SocialAccountsListPostsErrors = {
    /**
     * Connect links do not connect this platform. | The request does not match what the endpoint takes: `issues` lists what was wrong, each with its place in the request (`path`, `query`, `headers` or `body`, then the field), and `field` names the first. Reading may stop at the first problem. Nothing was done.
     */
    400: PlatformNotSupportedEncoded | InvalidRequestEncoded;
    /**
     * Send an API key as a bearer token, or sign in: the request has no valid credentials.
     */
    401: UnauthenticatedEncoded;
    /**
     * The credentials are valid but do not allow this: `permission` names what the caller's role, key or token lacks, or `reason` says why.
     */
    403: ForbiddenEncoded;
    /**
     * No workspace has this id, or you are not a member of it: both are answered alike. Check the `Peal-Workspace` header. | No social account of the workspace has this id.
     */
    404: WorkspaceNotFoundEncoded | SocialAccountNotFoundEncoded;
    /**
     * The social account is turned off, or its platform refused its token: reconnect it in the web app.
     */
    409: SocialAccountCannotPostEncoded;
    /**
     * The platform asked to slow down for this account: ask again in a few minutes. | The key or application sent more requests this minute than it may: wait `retryAfterSeconds` (the `Retry-After` header), then send again. Nothing was done. `RateLimit-Limit`, `RateLimit-Remaining` and `RateLimit-Reset` on every answer say where the caller stands.
     */
    429: PlatformRateLimitedEncoded | RateLimitedEncoded;
    /**
     * The platform did not answer: ask again later.
     */
    502: PlatformUnreachableEncoded;
};
export type SocialAccountsListPostsError = SocialAccountsListPostsErrors[keyof SocialAccountsListPostsErrors];
export type SocialAccountsListPostsResponses = {
    /**
     * ExternalPostPage
     */
    200: ExternalPostPage;
};
export type SocialAccountsListPostsResponse = SocialAccountsListPostsResponses[keyof SocialAccountsListPostsResponses];
export type SocialAccountsClearDefaultsData = {
    body?: never;
    headers?: {
        /**
         * The workspace the request acts in. An API key acts in its own workspace, so it may leave this out.
         */
        'peal-workspace'?: string;
        /**
         * Any string of 1 to 255 characters the client draws once per change it means to make. Sent again with the same request within 30 days, the change applies once and the first answer comes back; sent with another request, it is refused (`idempotency_key_reused`) where the request creates something. The webhooks routes differ, as their descriptions say: a create under a key that made an endpoint is refused (`webhook_already_created`), with no expiry, since a secret is never shown twice; a rotation draws a new secret each time; a change applies again alike.
         */
        'idempotency-key'?: string;
    };
    path: {
        socialAccountId: string;
    };
    query?: never;
    url: '/api/v1/social-accounts/{socialAccountId}/defaults';
};
export type SocialAccountsClearDefaultsErrors = {
    /**
     * The request does not match what the endpoint takes: `issues` lists what was wrong, each with its place in the request (`path`, `query`, `headers` or `body`, then the field), and `field` names the first. Reading may stop at the first problem. Nothing was done.
     */
    400: InvalidRequestEncoded;
    /**
     * Send an API key as a bearer token, or sign in: the request has no valid credentials.
     */
    401: UnauthenticatedEncoded;
    /**
     * The credentials are valid but do not allow this: `permission` names what the caller's role, key or token lacks, or `reason` says why.
     */
    403: ForbiddenEncoded;
    /**
     * No workspace has this id, or you are not a member of it: both are answered alike. Check the `Peal-Workspace` header. | No social account of the workspace has this id.
     */
    404: WorkspaceNotFoundEncoded | SocialAccountNotFoundEncoded;
    /**
     * The key or application sent more requests this minute than it may: wait `retryAfterSeconds` (the `Retry-After` header), then send again. Nothing was done. `RateLimit-Limit`, `RateLimit-Remaining` and `RateLimit-Reset` on every answer say where the caller stands.
     */
    429: RateLimitedEncoded;
};
export type SocialAccountsClearDefaultsError = SocialAccountsClearDefaultsErrors[keyof SocialAccountsClearDefaultsErrors];
export type SocialAccountsClearDefaultsResponses = {
    /**
     * <No Content>
     */
    204: void;
};
export type SocialAccountsClearDefaultsResponse = SocialAccountsClearDefaultsResponses[keyof SocialAccountsClearDefaultsResponses];
export type SocialAccountsGetDefaultsData = {
    body?: never;
    headers?: {
        /**
         * The workspace the request acts in. An API key acts in its own workspace, so it may leave this out.
         */
        'peal-workspace'?: string;
    };
    path: {
        socialAccountId: string;
    };
    query?: never;
    url: '/api/v1/social-accounts/{socialAccountId}/defaults';
};
export type SocialAccountsGetDefaultsErrors = {
    /**
     * The request does not match what the endpoint takes: `issues` lists what was wrong, each with its place in the request (`path`, `query`, `headers` or `body`, then the field), and `field` names the first. Reading may stop at the first problem. Nothing was done.
     */
    400: InvalidRequestEncoded;
    /**
     * Send an API key as a bearer token, or sign in: the request has no valid credentials.
     */
    401: UnauthenticatedEncoded;
    /**
     * The credentials are valid but do not allow this: `permission` names what the caller's role, key or token lacks, or `reason` says why.
     */
    403: ForbiddenEncoded;
    /**
     * No workspace has this id, or you are not a member of it: both are answered alike. Check the `Peal-Workspace` header. | No social account of the workspace has this id.
     */
    404: WorkspaceNotFoundEncoded | SocialAccountNotFoundEncoded;
    /**
     * The key or application sent more requests this minute than it may: wait `retryAfterSeconds` (the `Retry-After` header), then send again. Nothing was done. `RateLimit-Limit`, `RateLimit-Remaining` and `RateLimit-Reset` on every answer say where the caller stands.
     */
    429: RateLimitedEncoded;
};
export type SocialAccountsGetDefaultsError = SocialAccountsGetDefaultsErrors[keyof SocialAccountsGetDefaultsErrors];
export type SocialAccountsGetDefaultsResponses = {
    /**
     * SocialAccountDefaults
     */
    200: SocialAccountDefaults;
};
export type SocialAccountsGetDefaultsResponse = SocialAccountsGetDefaultsResponses[keyof SocialAccountsGetDefaultsResponses];
export type SocialAccountsSetDefaultsData = {
    body: SetSocialAccountDefaults;
    headers?: {
        /**
         * The workspace the request acts in. An API key acts in its own workspace, so it may leave this out.
         */
        'peal-workspace'?: string;
        /**
         * Any string of 1 to 255 characters the client draws once per change it means to make. Sent again with the same request within 30 days, the change applies once and the first answer comes back; sent with another request, it is refused (`idempotency_key_reused`) where the request creates something. The webhooks routes differ, as their descriptions say: a create under a key that made an endpoint is refused (`webhook_already_created`), with no expiry, since a secret is never shown twice; a rotation draws a new secret each time; a change applies again alike.
         */
        'idempotency-key'?: string;
    };
    path: {
        socialAccountId: string;
    };
    query?: never;
    url: '/api/v1/social-accounts/{socialAccountId}/defaults';
};
export type SocialAccountsSetDefaultsErrors = {
    /**
     * The request does not match what the endpoint takes: `issues` lists what was wrong, each with its place in the request (`path`, `query`, `headers` or `body`, then the field), and `field` names the first. Reading may stop at the first problem. Nothing was done.
     */
    400: InvalidRequestEncoded;
    /**
     * Send an API key as a bearer token, or sign in: the request has no valid credentials.
     */
    401: UnauthenticatedEncoded;
    /**
     * The credentials are valid but do not allow this: `permission` names what the caller's role, key or token lacks, or `reason` says why.
     */
    403: ForbiddenEncoded;
    /**
     * No workspace has this id, or you are not a member of it: both are answered alike. Check the `Peal-Workspace` header. | No social account of the workspace has this id.
     */
    404: WorkspaceNotFoundEncoded | SocialAccountNotFoundEncoded;
    /**
     * What the post says breaks the rules of a platform it goes to: `violations` lists each rule, with the part and the social account.
     */
    422: ContentRejectedEncoded;
    /**
     * The key or application sent more requests this minute than it may: wait `retryAfterSeconds` (the `Retry-After` header), then send again. Nothing was done. `RateLimit-Limit`, `RateLimit-Remaining` and `RateLimit-Reset` on every answer say where the caller stands.
     */
    429: RateLimitedEncoded;
};
export type SocialAccountsSetDefaultsError = SocialAccountsSetDefaultsErrors[keyof SocialAccountsSetDefaultsErrors];
export type SocialAccountsSetDefaultsResponses = {
    /**
     * SocialAccountDefaults
     */
    200: SocialAccountDefaults;
};
export type SocialAccountsSetDefaultsResponse = SocialAccountsSetDefaultsResponses[keyof SocialAccountsSetDefaultsResponses];
export type SocialAccountsSetMessagesData = {
    body: SetSocialAccountMessages;
    headers?: {
        /**
         * The workspace the request acts in. An API key acts in its own workspace, so it may leave this out.
         */
        'peal-workspace'?: string;
        /**
         * Any string of 1 to 255 characters the client draws once per change it means to make. Sent again with the same request within 30 days, the change applies once and the first answer comes back; sent with another request, it is refused (`idempotency_key_reused`) where the request creates something. The webhooks routes differ, as their descriptions say: a create under a key that made an endpoint is refused (`webhook_already_created`), with no expiry, since a secret is never shown twice; a rotation draws a new secret each time; a change applies again alike.
         */
        'idempotency-key'?: string;
    };
    path: {
        socialAccountId: string;
    };
    query?: never;
    url: '/api/v1/social-accounts/{socialAccountId}/messages';
};
export type SocialAccountsSetMessagesErrors = {
    /**
     * The request does not match what the endpoint takes: `issues` lists what was wrong, each with its place in the request (`path`, `query`, `headers` or `body`, then the field), and `field` names the first. Reading may stop at the first problem. Nothing was done.
     */
    400: InvalidRequestEncoded;
    /**
     * Send an API key as a bearer token, or sign in: the request has no valid credentials.
     */
    401: UnauthenticatedEncoded;
    /**
     * The credentials are valid but do not allow this: `permission` names what the caller's role, key or token lacks, or `reason` says why.
     */
    403: ForbiddenEncoded;
    /**
     * No workspace has this id, or you are not a member of it: both are answered alike. Check the `Peal-Workspace` header. | No social account of the workspace has this id.
     */
    404: WorkspaceNotFoundEncoded | SocialAccountNotFoundEncoded;
    /**
     * Direct messages are unavailable for this social account: reconnect it with messaging permissions, or this platform does not support direct messages on this server. | The `Idempotency-Key` was sent before with another request: nothing was made. Send a new request under a new key.
     */
    409: MessagesUnavailableEncoded | IdempotencyKeyReusedEncoded;
    /**
     * The key or application sent more requests this minute than it may: wait `retryAfterSeconds` (the `Retry-After` header), then send again. Nothing was done. `RateLimit-Limit`, `RateLimit-Remaining` and `RateLimit-Reset` on every answer say where the caller stands.
     */
    429: RateLimitedEncoded;
};
export type SocialAccountsSetMessagesError = SocialAccountsSetMessagesErrors[keyof SocialAccountsSetMessagesErrors];
export type SocialAccountsSetMessagesResponses = {
    /**
     * Direct messaging opt-in state for a connected social account.
     */
    200: SocialAccountMessagesStatus;
};
export type SocialAccountsSetMessagesResponse = SocialAccountsSetMessagesResponses[keyof SocialAccountsSetMessagesResponses];
export type LookupsListData = {
    body?: never;
    headers?: {
        /**
         * The workspace the request acts in. An API key acts in its own workspace, so it may leave this out.
         */
        'peal-workspace'?: string;
    };
    path: {
        socialAccountId: string;
    };
    query?: never;
    url: '/api/v1/social-accounts/{socialAccountId}/lookups';
};
export type LookupsListErrors = {
    /**
     * The request does not match what the endpoint takes: `issues` lists what was wrong, each with its place in the request (`path`, `query`, `headers` or `body`, then the field), and `field` names the first. Reading may stop at the first problem. Nothing was done.
     */
    400: InvalidRequestEncoded;
    /**
     * Send an API key as a bearer token, or sign in: the request has no valid credentials.
     */
    401: UnauthenticatedEncoded;
    /**
     * The credentials are valid but do not allow this: `permission` names what the caller's role, key or token lacks, or `reason` says why.
     */
    403: ForbiddenEncoded;
    /**
     * No workspace has this id, or you are not a member of it: both are answered alike. Check the `Peal-Workspace` header. | No social account of the workspace has this id.
     */
    404: WorkspaceNotFoundEncoded | SocialAccountNotFoundEncoded;
    /**
     * The key or application sent more requests this minute than it may: wait `retryAfterSeconds` (the `Retry-After` header), then send again. Nothing was done. `RateLimit-Limit`, `RateLimit-Remaining` and `RateLimit-Reset` on every answer say where the caller stands.
     */
    429: RateLimitedEncoded;
};
export type LookupsListError = LookupsListErrors[keyof LookupsListErrors];
export type LookupsListResponses = {
    /**
     * LookupList
     */
    200: LookupList;
};
export type LookupsListResponse = LookupsListResponses[keyof LookupsListResponses];
export type LookupsRunData = {
    body?: never;
    headers?: {
        /**
         * The workspace the request acts in. An API key acts in its own workspace, so it may leave this out.
         */
        'peal-workspace'?: string;
    };
    path: {
        socialAccountId: string;
        name: string;
    };
    query?: {
        cursor?: string;
        boardId?: string;
        videoId?: string;
        regionCode?: string;
        language?: string;
        vanityName?: string;
    };
    url: '/api/v1/social-accounts/{socialAccountId}/lookups/{name}';
};
export type LookupsRunErrors = {
    /**
     * The request does not match what the endpoint takes: `issues` lists what was wrong, each with its place in the request (`path`, `query`, `headers` or `body`, then the field), and `field` names the first. Reading may stop at the first problem. Nothing was done.
     */
    400: InvalidRequestEncoded;
    /**
     * Send an API key as a bearer token, or sign in: the request has no valid credentials.
     */
    401: UnauthenticatedEncoded;
    /**
     * The credentials are valid but do not allow this: `permission` names what the caller's role, key or token lacks, or `reason` says why.
     */
    403: ForbiddenEncoded;
    /**
     * No workspace has this id, or you are not a member of it: both are answered alike. Check the `Peal-Workspace` header. | No social account of the workspace has this id. | The social account's platform has no lookup of this name: list its lookups for those it has.
     */
    404: WorkspaceNotFoundEncoded | SocialAccountNotFoundEncoded | LookupNotFoundEncoded;
    /**
     * The social account is turned off, or its platform refused its token: reconnect it in the web app.
     */
    409: SocialAccountCannotPostEncoded;
    /**
     * The lookup refused its input: a field it does not take, one it needs left out (`field` names it), or a value the platform does not have for this account (a board of another account).
     */
    422: LookupInputInvalidEncoded;
    /**
     * The platform asked to slow down for this account: ask again in a few minutes. | The key or application sent more requests this minute than it may: wait `retryAfterSeconds` (the `Retry-After` header), then send again. Nothing was done. `RateLimit-Limit`, `RateLimit-Remaining` and `RateLimit-Reset` on every answer say where the caller stands.
     */
    429: PlatformRateLimitedEncoded | RateLimitedEncoded;
    /**
     * The platform did not answer: ask again later.
     */
    502: PlatformUnreachableEncoded;
};
export type LookupsRunError = LookupsRunErrors[keyof LookupsRunErrors];
export type LookupsRunResponses = {
    /**
     * LookupResult
     */
    200: LookupResult;
};
export type LookupsRunResponse = LookupsRunResponses[keyof LookupsRunResponses];
export type LookupsTiktokCreatorData = {
    body?: never;
    headers?: {
        /**
         * The workspace the request acts in. An API key acts in its own workspace, so it may leave this out.
         */
        'peal-workspace'?: string;
    };
    path: {
        socialAccountId: string;
    };
    query?: never;
    url: '/api/v1/social-accounts/{socialAccountId}/tiktok-creator';
};
export type LookupsTiktokCreatorErrors = {
    /**
     * The request does not match what the endpoint takes: `issues` lists what was wrong, each with its place in the request (`path`, `query`, `headers` or `body`, then the field), and `field` names the first. Reading may stop at the first problem. Nothing was done.
     */
    400: InvalidRequestEncoded;
    /**
     * Send an API key as a bearer token, or sign in: the request has no valid credentials.
     */
    401: UnauthenticatedEncoded;
    /**
     * The credentials are valid but do not allow this: `permission` names what the caller's role, key or token lacks, or `reason` says why.
     */
    403: ForbiddenEncoded;
    /**
     * No workspace has this id, or you are not a member of it: both are answered alike. Check the `Peal-Workspace` header. | No social account of the workspace has this id.
     */
    404: WorkspaceNotFoundEncoded | SocialAccountNotFoundEncoded;
    /**
     * The social account is turned off, or its platform refused its token: reconnect it in the web app.
     */
    409: SocialAccountCannotPostEncoded;
    /**
     * The platform asked to slow down for this account: ask again in a few minutes. | The key or application sent more requests this minute than it may: wait `retryAfterSeconds` (the `Retry-After` header), then send again. Nothing was done. `RateLimit-Limit`, `RateLimit-Remaining` and `RateLimit-Reset` on every answer say where the caller stands.
     */
    429: PlatformRateLimitedEncoded | RateLimitedEncoded;
    /**
     * The platform did not answer: ask again later.
     */
    502: PlatformUnreachableEncoded;
};
export type LookupsTiktokCreatorError = LookupsTiktokCreatorErrors[keyof LookupsTiktokCreatorErrors];
export type LookupsTiktokCreatorResponses = {
    /**
     * TikTokAccount
     */
    200: TikTokAccount;
};
export type LookupsTiktokCreatorResponse = LookupsTiktokCreatorResponses[keyof LookupsTiktokCreatorResponses];
export type LookupsCreateYouTubePlaylistData = {
    body: CreateYouTubePlaylist;
    headers?: {
        /**
         * The workspace the request acts in. An API key acts in its own workspace, so it may leave this out.
         */
        'peal-workspace'?: string;
        /**
         * Any string of 1 to 255 characters the client draws once per change it means to make. Sent again with the same request within 30 days, the change applies once and the first answer comes back; sent with another request, it is refused (`idempotency_key_reused`) where the request creates something. The webhooks routes differ, as their descriptions say: a create under a key that made an endpoint is refused (`webhook_already_created`), with no expiry, since a secret is never shown twice; a rotation draws a new secret each time; a change applies again alike.
         */
        'idempotency-key'?: string;
    };
    path: {
        socialAccountId: string;
    };
    query?: never;
    url: '/api/v1/social-accounts/{socialAccountId}/youtube-playlists';
};
export type LookupsCreateYouTubePlaylistErrors = {
    /**
     * The request does not match what the endpoint takes: `issues` lists what was wrong, each with its place in the request (`path`, `query`, `headers` or `body`, then the field), and `field` names the first. Reading may stop at the first problem. Nothing was done.
     */
    400: InvalidRequestEncoded;
    /**
     * Send an API key as a bearer token, or sign in: the request has no valid credentials.
     */
    401: UnauthenticatedEncoded;
    /**
     * The credentials are valid but do not allow this: `permission` names what the caller's role, key or token lacks, or `reason` says why.
     */
    403: ForbiddenEncoded;
    /**
     * No workspace has this id, or you are not a member of it: both are answered alike. Check the `Peal-Workspace` header. | No social account of the workspace has this id.
     */
    404: WorkspaceNotFoundEncoded | SocialAccountNotFoundEncoded;
    /**
     * The social account is turned off, or its platform refused its token: reconnect it in the web app.
     */
    409: SocialAccountCannotPostEncoded;
    /**
     * The lookup refused its input: a field it does not take, one it needs left out (`field` names it), or a value the platform does not have for this account (a board of another account).
     */
    422: LookupInputInvalidEncoded;
    /**
     * The platform asked to slow down for this account: ask again in a few minutes. | The key or application sent more requests this minute than it may: wait `retryAfterSeconds` (the `Retry-After` header), then send again. Nothing was done. `RateLimit-Limit`, `RateLimit-Remaining` and `RateLimit-Reset` on every answer say where the caller stands.
     */
    429: PlatformRateLimitedEncoded | RateLimitedEncoded;
    /**
     * The platform did not answer: ask again later.
     */
    502: PlatformUnreachableEncoded;
};
export type LookupsCreateYouTubePlaylistError = LookupsCreateYouTubePlaylistErrors[keyof LookupsCreateYouTubePlaylistErrors];
export type LookupsCreateYouTubePlaylistResponses = {
    /**
     * YouTubePlaylist
     */
    200: YouTubePlaylist;
};
export type LookupsCreateYouTubePlaylistResponse = LookupsCreateYouTubePlaylistResponses[keyof LookupsCreateYouTubePlaylistResponses];
export type LookupsCreatePinterestBoardData = {
    body: CreatePinterestBoard;
    headers?: {
        /**
         * The workspace the request acts in. An API key acts in its own workspace, so it may leave this out.
         */
        'peal-workspace'?: string;
        /**
         * Any string of 1 to 255 characters the client draws once per change it means to make. Sent again with the same request within 30 days, the change applies once and the first answer comes back; sent with another request, it is refused (`idempotency_key_reused`) where the request creates something. The webhooks routes differ, as their descriptions say: a create under a key that made an endpoint is refused (`webhook_already_created`), with no expiry, since a secret is never shown twice; a rotation draws a new secret each time; a change applies again alike.
         */
        'idempotency-key'?: string;
    };
    path: {
        socialAccountId: string;
    };
    query?: never;
    url: '/api/v1/social-accounts/{socialAccountId}/pinterest-boards';
};
export type LookupsCreatePinterestBoardErrors = {
    /**
     * The request does not match what the endpoint takes: `issues` lists what was wrong, each with its place in the request (`path`, `query`, `headers` or `body`, then the field), and `field` names the first. Reading may stop at the first problem. Nothing was done.
     */
    400: InvalidRequestEncoded;
    /**
     * Send an API key as a bearer token, or sign in: the request has no valid credentials.
     */
    401: UnauthenticatedEncoded;
    /**
     * The credentials are valid but do not allow this: `permission` names what the caller's role, key or token lacks, or `reason` says why.
     */
    403: ForbiddenEncoded;
    /**
     * No workspace has this id, or you are not a member of it: both are answered alike. Check the `Peal-Workspace` header. | No social account of the workspace has this id.
     */
    404: WorkspaceNotFoundEncoded | SocialAccountNotFoundEncoded;
    /**
     * The social account is turned off, or its platform refused its token: reconnect it in the web app.
     */
    409: SocialAccountCannotPostEncoded;
    /**
     * The lookup refused its input: a field it does not take, one it needs left out (`field` names it), or a value the platform does not have for this account (a board of another account).
     */
    422: LookupInputInvalidEncoded;
    /**
     * The platform asked to slow down for this account: ask again in a few minutes. | The key or application sent more requests this minute than it may: wait `retryAfterSeconds` (the `Retry-After` header), then send again. Nothing was done. `RateLimit-Limit`, `RateLimit-Remaining` and `RateLimit-Reset` on every answer say where the caller stands.
     */
    429: PlatformRateLimitedEncoded | RateLimitedEncoded;
    /**
     * The platform did not answer: ask again later.
     */
    502: PlatformUnreachableEncoded;
};
export type LookupsCreatePinterestBoardError = LookupsCreatePinterestBoardErrors[keyof LookupsCreatePinterestBoardErrors];
export type LookupsCreatePinterestBoardResponses = {
    /**
     * PinterestBoard
     */
    200: PinterestBoard;
};
export type LookupsCreatePinterestBoardResponse = LookupsCreatePinterestBoardResponses[keyof LookupsCreatePinterestBoardResponses];
export type ConnectPlatformsData = {
    body?: never;
    headers?: {
        /**
         * The workspace the request acts in. An API key acts in its own workspace, so it may leave this out.
         */
        'peal-workspace'?: string;
    };
    path?: never;
    query?: never;
    url: '/api/v1/connect/platforms';
};
export type ConnectPlatformsErrors = {
    /**
     * The request does not match what the endpoint takes: `issues` lists what was wrong, each with its place in the request (`path`, `query`, `headers` or `body`, then the field), and `field` names the first. Reading may stop at the first problem. Nothing was done.
     */
    400: InvalidRequestEncoded;
    /**
     * Send an API key as a bearer token, or sign in: the request has no valid credentials.
     */
    401: UnauthenticatedEncoded;
    /**
     * The credentials are valid but do not allow this: `permission` names what the caller's role, key or token lacks, or `reason` says why.
     */
    403: ForbiddenEncoded;
    /**
     * No workspace has this id, or you are not a member of it: both are answered alike. Check the `Peal-Workspace` header.
     */
    404: WorkspaceNotFoundEncoded;
    /**
     * The key or application sent more requests this minute than it may: wait `retryAfterSeconds` (the `Retry-After` header), then send again. Nothing was done. `RateLimit-Limit`, `RateLimit-Remaining` and `RateLimit-Reset` on every answer say where the caller stands.
     */
    429: RateLimitedEncoded;
};
export type ConnectPlatformsError = ConnectPlatformsErrors[keyof ConnectPlatformsErrors];
export type ConnectPlatformsResponses = {
    /**
     * ConnectPlatformList
     */
    200: ConnectPlatformList;
};
export type ConnectPlatformsResponse = ConnectPlatformsResponses[keyof ConnectPlatformsResponses];
export type ConnectStartData = {
    body: StartConnect;
    headers?: {
        /**
         * The workspace the request acts in. An API key acts in its own workspace, so it may leave this out.
         */
        'peal-workspace'?: string;
        /**
         * Any string of 1 to 255 characters the client draws once per change it means to make. Sent again with the same request within 30 days, the change applies once and the first answer comes back; sent with another request, it is refused (`idempotency_key_reused`) where the request creates something. The webhooks routes differ, as their descriptions say: a create under a key that made an endpoint is refused (`webhook_already_created`), with no expiry, since a secret is never shown twice; a rotation draws a new secret each time; a change applies again alike.
         */
        'idempotency-key'?: string;
    };
    path: {
        platform: string;
    };
    query?: never;
    url: '/api/v1/connect/{platform}';
};
export type ConnectStartErrors = {
    /**
     * Connect links do not connect this platform. | The request does not match what the endpoint takes: `issues` lists what was wrong, each with its place in the request (`path`, `query`, `headers` or `body`, then the field), and `field` names the first. Reading may stop at the first problem. Nothing was done.
     */
    400: PlatformNotSupportedEncoded | InvalidRequestEncoded;
    /**
     * Send an API key as a bearer token, or sign in: the request has no valid credentials.
     */
    401: UnauthenticatedEncoded;
    /**
     * The credentials are valid but do not allow this: `permission` names what the caller's role, key or token lacks, or `reason` says why.
     */
    403: ForbiddenEncoded;
    /**
     * No workspace has this id, or you are not a member of it: both are answered alike. Check the `Peal-Workspace` header. | No social account of the workspace has this id. | No custom OAuth application with this id exists in this workspace.
     */
    404: WorkspaceNotFoundEncoded | SocialAccountNotFoundEncoded | OAuthAppNotFoundEncoded;
    /**
     * The platform account is already connected in this workspace, or a reconnect signed in to a different platform account than requested.
     */
    409: ConnectConflictEncoded;
    /**
     * The connection step did not complete: the user denied consent, the state expired, the credentials were refused, or the platform returned an error.
     */
    422: ConnectFailedEncoded;
    /**
     * This workspace reached the hourly limit for secret-based account connections. Wait before retrying. | The key or application sent more requests this minute than it may: wait `retryAfterSeconds` (the `Retry-After` header), then send again. Nothing was done. `RateLimit-Limit`, `RateLimit-Remaining` and `RateLimit-Reset` on every answer say where the caller stands.
     */
    429: ConnectRateLimitedEncoded | RateLimitedEncoded;
    /**
     * The platform did not answer: ask again later.
     */
    502: PlatformUnreachableEncoded;
};
export type ConnectStartError = ConnectStartErrors[keyof ConnectStartErrors];
export type ConnectStartResponses = {
    /**
     * StartedConnect
     */
    200: StartedConnect;
};
export type ConnectStartResponse = ConnectStartResponses[keyof ConnectStartResponses];
export type ConnectCallbackData = {
    body: ConnectCallback;
    headers?: {
        /**
         * The workspace the request acts in. An API key acts in its own workspace, so it may leave this out.
         */
        'peal-workspace'?: string;
        /**
         * Any string of 1 to 255 characters the client draws once per change it means to make. Sent again with the same request within 30 days, the change applies once and the first answer comes back; sent with another request, it is refused (`idempotency_key_reused`) where the request creates something. The webhooks routes differ, as their descriptions say: a create under a key that made an endpoint is refused (`webhook_already_created`), with no expiry, since a secret is never shown twice; a rotation draws a new secret each time; a change applies again alike.
         */
        'idempotency-key'?: string;
    };
    path: {
        platform: string;
    };
    query?: never;
    url: '/api/v1/connect/{platform}/callback';
};
export type ConnectCallbackErrors = {
    /**
     * Connect links do not connect this platform. | The request does not match what the endpoint takes: `issues` lists what was wrong, each with its place in the request (`path`, `query`, `headers` or `body`, then the field), and `field` names the first. Reading may stop at the first problem. Nothing was done.
     */
    400: PlatformNotSupportedEncoded | InvalidRequestEncoded;
    /**
     * Send an API key as a bearer token, or sign in: the request has no valid credentials.
     */
    401: UnauthenticatedEncoded;
    /**
     * The credentials are valid but do not allow this: `permission` names what the caller's role, key or token lacks, or `reason` says why.
     */
    403: ForbiddenEncoded;
    /**
     * No workspace has this id, or you are not a member of it: both are answered alike. Check the `Peal-Workspace` header. | No social account of the workspace has this id. | No custom OAuth application with this id exists in this workspace.
     */
    404: WorkspaceNotFoundEncoded | SocialAccountNotFoundEncoded | OAuthAppNotFoundEncoded;
    /**
     * The platform account is already connected in this workspace, or a reconnect signed in to a different platform account than requested.
     */
    409: ConnectConflictEncoded;
    /**
     * The connection step did not complete: the user denied consent, the state expired, the credentials were refused, or the platform returned an error.
     */
    422: ConnectFailedEncoded;
    /**
     * This workspace reached the hourly limit for secret-based account connections. Wait before retrying. | The key or application sent more requests this minute than it may: wait `retryAfterSeconds` (the `Retry-After` header), then send again. Nothing was done. `RateLimit-Limit`, `RateLimit-Remaining` and `RateLimit-Reset` on every answer say where the caller stands.
     */
    429: ConnectRateLimitedEncoded | RateLimitedEncoded;
    /**
     * The platform did not answer: ask again later.
     */
    502: PlatformUnreachableEncoded;
};
export type ConnectCallbackError = ConnectCallbackErrors[keyof ConnectCallbackErrors];
export type ConnectCallbackResponses = {
    /**
     * ConnectOutcome
     */
    200: ConnectOutcome;
};
export type ConnectCallbackResponse = ConnectCallbackResponses[keyof ConnectCallbackResponses];
export type ConnectChooseData = {
    body: ConnectChoose;
    headers?: {
        /**
         * The workspace the request acts in. An API key acts in its own workspace, so it may leave this out.
         */
        'peal-workspace'?: string;
        /**
         * Any string of 1 to 255 characters the client draws once per change it means to make. Sent again with the same request within 30 days, the change applies once and the first answer comes back; sent with another request, it is refused (`idempotency_key_reused`) where the request creates something. The webhooks routes differ, as their descriptions say: a create under a key that made an endpoint is refused (`webhook_already_created`), with no expiry, since a secret is never shown twice; a rotation draws a new secret each time; a change applies again alike.
         */
        'idempotency-key'?: string;
    };
    path: {
        platform: string;
    };
    query?: never;
    url: '/api/v1/connect/{platform}/accounts';
};
export type ConnectChooseErrors = {
    /**
     * Connect links do not connect this platform. | The request does not match what the endpoint takes: `issues` lists what was wrong, each with its place in the request (`path`, `query`, `headers` or `body`, then the field), and `field` names the first. Reading may stop at the first problem. Nothing was done.
     */
    400: PlatformNotSupportedEncoded | InvalidRequestEncoded;
    /**
     * Send an API key as a bearer token, or sign in: the request has no valid credentials.
     */
    401: UnauthenticatedEncoded;
    /**
     * The credentials are valid but do not allow this: `permission` names what the caller's role, key or token lacks, or `reason` says why.
     */
    403: ForbiddenEncoded;
    /**
     * No workspace has this id, or you are not a member of it: both are answered alike. Check the `Peal-Workspace` header. | No social account of the workspace has this id. | No custom OAuth application with this id exists in this workspace.
     */
    404: WorkspaceNotFoundEncoded | SocialAccountNotFoundEncoded | OAuthAppNotFoundEncoded;
    /**
     * The platform account is already connected in this workspace, or a reconnect signed in to a different platform account than requested.
     */
    409: ConnectConflictEncoded;
    /**
     * The connection step did not complete: the user denied consent, the state expired, the credentials were refused, or the platform returned an error.
     */
    422: ConnectFailedEncoded;
    /**
     * This workspace reached the hourly limit for secret-based account connections. Wait before retrying. | The key or application sent more requests this minute than it may: wait `retryAfterSeconds` (the `Retry-After` header), then send again. Nothing was done. `RateLimit-Limit`, `RateLimit-Remaining` and `RateLimit-Reset` on every answer say where the caller stands.
     */
    429: ConnectRateLimitedEncoded | RateLimitedEncoded;
    /**
     * The platform did not answer: ask again later.
     */
    502: PlatformUnreachableEncoded;
};
export type ConnectChooseError = ConnectChooseErrors[keyof ConnectChooseErrors];
export type ConnectChooseResponses = {
    /**
     * ConnectOutcome
     */
    200: ConnectOutcome;
};
export type ConnectChooseResponse = ConnectChooseResponses[keyof ConnectChooseResponses];
export type ConnectSecretData = {
    body: ConnectSecret;
    headers?: {
        /**
         * The workspace the request acts in. An API key acts in its own workspace, so it may leave this out.
         */
        'peal-workspace'?: string;
        /**
         * Any string of 1 to 255 characters the client draws once per change it means to make. Sent again with the same request within 30 days, the change applies once and the first answer comes back; sent with another request, it is refused (`idempotency_key_reused`) where the request creates something. The webhooks routes differ, as their descriptions say: a create under a key that made an endpoint is refused (`webhook_already_created`), with no expiry, since a secret is never shown twice; a rotation draws a new secret each time; a change applies again alike.
         */
        'idempotency-key'?: string;
    };
    path: {
        platform: string;
    };
    query?: never;
    url: '/api/v1/connect/{platform}/secret';
};
export type ConnectSecretErrors = {
    /**
     * Connect links do not connect this platform. | The request does not match what the endpoint takes: `issues` lists what was wrong, each with its place in the request (`path`, `query`, `headers` or `body`, then the field), and `field` names the first. Reading may stop at the first problem. Nothing was done.
     */
    400: PlatformNotSupportedEncoded | InvalidRequestEncoded;
    /**
     * Send an API key as a bearer token, or sign in: the request has no valid credentials.
     */
    401: UnauthenticatedEncoded;
    /**
     * The credentials are valid but do not allow this: `permission` names what the caller's role, key or token lacks, or `reason` says why.
     */
    403: ForbiddenEncoded;
    /**
     * No workspace has this id, or you are not a member of it: both are answered alike. Check the `Peal-Workspace` header. | No social account of the workspace has this id. | No custom OAuth application with this id exists in this workspace.
     */
    404: WorkspaceNotFoundEncoded | SocialAccountNotFoundEncoded | OAuthAppNotFoundEncoded;
    /**
     * The platform account is already connected in this workspace, or a reconnect signed in to a different platform account than requested.
     */
    409: ConnectConflictEncoded;
    /**
     * The connection step did not complete: the user denied consent, the state expired, the credentials were refused, or the platform returned an error.
     */
    422: ConnectFailedEncoded;
    /**
     * This workspace reached the hourly limit for secret-based account connections. Wait before retrying. | The key or application sent more requests this minute than it may: wait `retryAfterSeconds` (the `Retry-After` header), then send again. Nothing was done. `RateLimit-Limit`, `RateLimit-Remaining` and `RateLimit-Reset` on every answer say where the caller stands.
     */
    429: ConnectRateLimitedEncoded | RateLimitedEncoded;
    /**
     * The platform did not answer: ask again later.
     */
    502: PlatformUnreachableEncoded;
};
export type ConnectSecretError = ConnectSecretErrors[keyof ConnectSecretErrors];
export type ConnectSecretResponses = {
    /**
     * ConnectOutcome
     */
    200: ConnectOutcome;
};
export type ConnectSecretResponse = ConnectSecretResponses[keyof ConnectSecretResponses];
export type OauthAppsListData = {
    body?: never;
    headers?: {
        /**
         * The workspace the request acts in. An API key acts in its own workspace, so it may leave this out.
         */
        'peal-workspace'?: string;
    };
    path?: never;
    query?: never;
    url: '/api/v1/oauth-apps';
};
export type OauthAppsListErrors = {
    /**
     * The request does not match what the endpoint takes: `issues` lists what was wrong, each with its place in the request (`path`, `query`, `headers` or `body`, then the field), and `field` names the first. Reading may stop at the first problem. Nothing was done.
     */
    400: InvalidRequestEncoded;
    /**
     * Send an API key as a bearer token, or sign in: the request has no valid credentials.
     */
    401: UnauthenticatedEncoded;
    /**
     * The credentials are valid but do not allow this: `permission` names what the caller's role, key or token lacks, or `reason` says why.
     */
    403: ForbiddenEncoded;
    /**
     * No workspace has this id, or you are not a member of it: both are answered alike. Check the `Peal-Workspace` header.
     */
    404: WorkspaceNotFoundEncoded;
    /**
     * The key or application sent more requests this minute than it may: wait `retryAfterSeconds` (the `Retry-After` header), then send again. Nothing was done. `RateLimit-Limit`, `RateLimit-Remaining` and `RateLimit-Reset` on every answer say where the caller stands.
     */
    429: RateLimitedEncoded;
};
export type OauthAppsListError = OauthAppsListErrors[keyof OauthAppsListErrors];
export type OauthAppsListResponses = {
    /**
     * OAuthAppList
     */
    200: OAuthAppList;
};
export type OauthAppsListResponse = OauthAppsListResponses[keyof OauthAppsListResponses];
export type OauthAppsCreateData = {
    body: CreateOAuthApp;
    headers?: {
        /**
         * The workspace the request acts in. An API key acts in its own workspace, so it may leave this out.
         */
        'peal-workspace'?: string;
        /**
         * Any string of 1 to 255 characters the client draws once per change it means to make. Sent again with the same request within 30 days, the change applies once and the first answer comes back; sent with another request, it is refused (`idempotency_key_reused`) where the request creates something. The webhooks routes differ, as their descriptions say: a create under a key that made an endpoint is refused (`webhook_already_created`), with no expiry, since a secret is never shown twice; a rotation draws a new secret each time; a change applies again alike.
         */
        'idempotency-key'?: string;
    };
    path?: never;
    query?: never;
    url: '/api/v1/oauth-apps';
};
export type OauthAppsCreateErrors = {
    /**
     * Connect links do not connect this platform. | The request does not match what the endpoint takes: `issues` lists what was wrong, each with its place in the request (`path`, `query`, `headers` or `body`, then the field), and `field` names the first. Reading may stop at the first problem. Nothing was done.
     */
    400: PlatformNotSupportedEncoded | InvalidRequestEncoded;
    /**
     * Send an API key as a bearer token, or sign in: the request has no valid credentials.
     */
    401: UnauthenticatedEncoded;
    /**
     * The credentials are valid but do not allow this: `permission` names what the caller's role, key or token lacks, or `reason` says why.
     */
    403: ForbiddenEncoded;
    /**
     * No workspace has this id, or you are not a member of it: both are answered alike. Check the `Peal-Workspace` header.
     */
    404: WorkspaceNotFoundEncoded;
    /**
     * The key or application sent more requests this minute than it may: wait `retryAfterSeconds` (the `Retry-After` header), then send again. Nothing was done. `RateLimit-Limit`, `RateLimit-Remaining` and `RateLimit-Reset` on every answer say where the caller stands.
     */
    429: RateLimitedEncoded;
};
export type OauthAppsCreateError = OauthAppsCreateErrors[keyof OauthAppsCreateErrors];
export type OauthAppsCreateResponses = {
    /**
     * OAuthApp
     */
    200: OAuthApp;
};
export type OauthAppsCreateResponse = OauthAppsCreateResponses[keyof OauthAppsCreateResponses];
export type OauthAppsRemoveData = {
    body?: never;
    headers?: {
        /**
         * The workspace the request acts in. An API key acts in its own workspace, so it may leave this out.
         */
        'peal-workspace'?: string;
        /**
         * Any string of 1 to 255 characters the client draws once per change it means to make. Sent again with the same request within 30 days, the change applies once and the first answer comes back; sent with another request, it is refused (`idempotency_key_reused`) where the request creates something. The webhooks routes differ, as their descriptions say: a create under a key that made an endpoint is refused (`webhook_already_created`), with no expiry, since a secret is never shown twice; a rotation draws a new secret each time; a change applies again alike.
         */
        'idempotency-key'?: string;
    };
    path: {
        oauthAppId: string;
    };
    query?: never;
    url: '/api/v1/oauth-apps/{oauthAppId}';
};
export type OauthAppsRemoveErrors = {
    /**
     * The request does not match what the endpoint takes: `issues` lists what was wrong, each with its place in the request (`path`, `query`, `headers` or `body`, then the field), and `field` names the first. Reading may stop at the first problem. Nothing was done.
     */
    400: InvalidRequestEncoded;
    /**
     * Send an API key as a bearer token, or sign in: the request has no valid credentials.
     */
    401: UnauthenticatedEncoded;
    /**
     * The credentials are valid but do not allow this: `permission` names what the caller's role, key or token lacks, or `reason` says why.
     */
    403: ForbiddenEncoded;
    /**
     * No workspace has this id, or you are not a member of it: both are answered alike. Check the `Peal-Workspace` header. | No custom OAuth application with this id exists in this workspace.
     */
    404: WorkspaceNotFoundEncoded | OAuthAppNotFoundEncoded;
    /**
     * The key or application sent more requests this minute than it may: wait `retryAfterSeconds` (the `Retry-After` header), then send again. Nothing was done. `RateLimit-Limit`, `RateLimit-Remaining` and `RateLimit-Reset` on every answer say where the caller stands.
     */
    429: RateLimitedEncoded;
};
export type OauthAppsRemoveError = OauthAppsRemoveErrors[keyof OauthAppsRemoveErrors];
export type OauthAppsRemoveResponses = {
    /**
     * <No Content>
     */
    204: void;
};
export type OauthAppsRemoveResponse = OauthAppsRemoveResponses[keyof OauthAppsRemoveResponses];
export type OauthAppsGetData = {
    body?: never;
    headers?: {
        /**
         * The workspace the request acts in. An API key acts in its own workspace, so it may leave this out.
         */
        'peal-workspace'?: string;
    };
    path: {
        oauthAppId: string;
    };
    query?: never;
    url: '/api/v1/oauth-apps/{oauthAppId}';
};
export type OauthAppsGetErrors = {
    /**
     * The request does not match what the endpoint takes: `issues` lists what was wrong, each with its place in the request (`path`, `query`, `headers` or `body`, then the field), and `field` names the first. Reading may stop at the first problem. Nothing was done.
     */
    400: InvalidRequestEncoded;
    /**
     * Send an API key as a bearer token, or sign in: the request has no valid credentials.
     */
    401: UnauthenticatedEncoded;
    /**
     * The credentials are valid but do not allow this: `permission` names what the caller's role, key or token lacks, or `reason` says why.
     */
    403: ForbiddenEncoded;
    /**
     * No workspace has this id, or you are not a member of it: both are answered alike. Check the `Peal-Workspace` header. | No custom OAuth application with this id exists in this workspace.
     */
    404: WorkspaceNotFoundEncoded | OAuthAppNotFoundEncoded;
    /**
     * The key or application sent more requests this minute than it may: wait `retryAfterSeconds` (the `Retry-After` header), then send again. Nothing was done. `RateLimit-Limit`, `RateLimit-Remaining` and `RateLimit-Reset` on every answer say where the caller stands.
     */
    429: RateLimitedEncoded;
};
export type OauthAppsGetError = OauthAppsGetErrors[keyof OauthAppsGetErrors];
export type OauthAppsGetResponses = {
    /**
     * OAuthApp
     */
    200: OAuthApp;
};
export type OauthAppsGetResponse = OauthAppsGetResponses[keyof OauthAppsGetResponses];
export type OauthAppsUpdateData = {
    body: UpdateOAuthApp;
    headers?: {
        /**
         * The workspace the request acts in. An API key acts in its own workspace, so it may leave this out.
         */
        'peal-workspace'?: string;
        /**
         * Any string of 1 to 255 characters the client draws once per change it means to make. Sent again with the same request within 30 days, the change applies once and the first answer comes back; sent with another request, it is refused (`idempotency_key_reused`) where the request creates something. The webhooks routes differ, as their descriptions say: a create under a key that made an endpoint is refused (`webhook_already_created`), with no expiry, since a secret is never shown twice; a rotation draws a new secret each time; a change applies again alike.
         */
        'idempotency-key'?: string;
    };
    path: {
        oauthAppId: string;
    };
    query?: never;
    url: '/api/v1/oauth-apps/{oauthAppId}';
};
export type OauthAppsUpdateErrors = {
    /**
     * The request does not match what the endpoint takes: `issues` lists what was wrong, each with its place in the request (`path`, `query`, `headers` or `body`, then the field), and `field` names the first. Reading may stop at the first problem. Nothing was done.
     */
    400: InvalidRequestEncoded;
    /**
     * Send an API key as a bearer token, or sign in: the request has no valid credentials.
     */
    401: UnauthenticatedEncoded;
    /**
     * The credentials are valid but do not allow this: `permission` names what the caller's role, key or token lacks, or `reason` says why.
     */
    403: ForbiddenEncoded;
    /**
     * No workspace has this id, or you are not a member of it: both are answered alike. Check the `Peal-Workspace` header. | No custom OAuth application with this id exists in this workspace.
     */
    404: WorkspaceNotFoundEncoded | OAuthAppNotFoundEncoded;
    /**
     * The key or application sent more requests this minute than it may: wait `retryAfterSeconds` (the `Retry-After` header), then send again. Nothing was done. `RateLimit-Limit`, `RateLimit-Remaining` and `RateLimit-Reset` on every answer say where the caller stands.
     */
    429: RateLimitedEncoded;
};
export type OauthAppsUpdateError = OauthAppsUpdateErrors[keyof OauthAppsUpdateErrors];
export type OauthAppsUpdateResponses = {
    /**
     * OAuthApp
     */
    200: OAuthApp;
};
export type OauthAppsUpdateResponse = OauthAppsUpdateResponses[keyof OauthAppsUpdateResponses];
export type ConnectLinksListData = {
    body?: never;
    headers?: {
        /**
         * The workspace the request acts in. An API key acts in its own workspace, so it may leave this out.
         */
        'peal-workspace'?: string;
    };
    path?: never;
    query?: never;
    url: '/api/v1/connect-links';
};
export type ConnectLinksListErrors = {
    /**
     * The request does not match what the endpoint takes: `issues` lists what was wrong, each with its place in the request (`path`, `query`, `headers` or `body`, then the field), and `field` names the first. Reading may stop at the first problem. Nothing was done.
     */
    400: InvalidRequestEncoded;
    /**
     * Send an API key as a bearer token, or sign in: the request has no valid credentials.
     */
    401: UnauthenticatedEncoded;
    /**
     * The credentials are valid but do not allow this: `permission` names what the caller's role, key or token lacks, or `reason` says why.
     */
    403: ForbiddenEncoded;
    /**
     * No workspace has this id, or you are not a member of it: both are answered alike. Check the `Peal-Workspace` header.
     */
    404: WorkspaceNotFoundEncoded;
    /**
     * The key or application sent more requests this minute than it may: wait `retryAfterSeconds` (the `Retry-After` header), then send again. Nothing was done. `RateLimit-Limit`, `RateLimit-Remaining` and `RateLimit-Reset` on every answer say where the caller stands.
     */
    429: RateLimitedEncoded;
};
export type ConnectLinksListError = ConnectLinksListErrors[keyof ConnectLinksListErrors];
export type ConnectLinksListResponses = {
    /**
     * ConnectLinkList
     */
    200: ConnectLinkList;
};
export type ConnectLinksListResponse = ConnectLinksListResponses[keyof ConnectLinksListResponses];
export type ConnectLinksCreateData = {
    body: NewConnectLink;
    headers?: {
        /**
         * The workspace the request acts in. An API key acts in its own workspace, so it may leave this out.
         */
        'peal-workspace'?: string;
        /**
         * Any string of 1 to 255 characters the client draws once per change it means to make. Sent again with the same request within 30 days, the change applies once and the first answer comes back; sent with another request, it is refused (`idempotency_key_reused`) where the request creates something. The webhooks routes differ, as their descriptions say: a create under a key that made an endpoint is refused (`webhook_already_created`), with no expiry, since a secret is never shown twice; a rotation draws a new secret each time; a change applies again alike.
         */
        'idempotency-key'?: string;
    };
    path?: never;
    query?: never;
    url: '/api/v1/connect-links';
};
export type ConnectLinksCreateErrors = {
    /**
     * Connect links do not connect this platform. | The request does not match what the endpoint takes: `issues` lists what was wrong, each with its place in the request (`path`, `query`, `headers` or `body`, then the field), and `field` names the first. Reading may stop at the first problem. Nothing was done.
     */
    400: PlatformNotSupportedEncoded | InvalidRequestEncoded;
    /**
     * Send an API key as a bearer token, or sign in: the request has no valid credentials.
     */
    401: UnauthenticatedEncoded;
    /**
     * The credentials are valid but do not allow this: `permission` names what the caller's role, key or token lacks, or `reason` says why.
     */
    403: ForbiddenEncoded;
    /**
     * No workspace has this id, or you are not a member of it: both are answered alike. Check the `Peal-Workspace` header. | No social account of the workspace has this id.
     */
    404: WorkspaceNotFoundEncoded | SocialAccountNotFoundEncoded;
    /**
     * The workspace has as many connect links waiting as it may: revoke one first.
     */
    409: TooManyConnectLinksEncoded;
    /**
     * The key or application sent more requests this minute than it may: wait `retryAfterSeconds` (the `Retry-After` header), then send again. Nothing was done. `RateLimit-Limit`, `RateLimit-Remaining` and `RateLimit-Reset` on every answer say where the caller stands.
     */
    429: RateLimitedEncoded;
};
export type ConnectLinksCreateError = ConnectLinksCreateErrors[keyof ConnectLinksCreateErrors];
export type ConnectLinksCreateResponses = {
    /**
     * CreatedConnectLink
     */
    200: CreatedConnectLink;
};
export type ConnectLinksCreateResponse = ConnectLinksCreateResponses[keyof ConnectLinksCreateResponses];
export type ConnectLinksRevokeData = {
    body?: never;
    headers?: {
        /**
         * The workspace the request acts in. An API key acts in its own workspace, so it may leave this out.
         */
        'peal-workspace'?: string;
        /**
         * Any string of 1 to 255 characters the client draws once per change it means to make. Sent again with the same request within 30 days, the change applies once and the first answer comes back; sent with another request, it is refused (`idempotency_key_reused`) where the request creates something. The webhooks routes differ, as their descriptions say: a create under a key that made an endpoint is refused (`webhook_already_created`), with no expiry, since a secret is never shown twice; a rotation draws a new secret each time; a change applies again alike.
         */
        'idempotency-key'?: string;
    };
    path: {
        connectLinkId: string;
    };
    query?: never;
    url: '/api/v1/connect-links/{connectLinkId}';
};
export type ConnectLinksRevokeErrors = {
    /**
     * The request does not match what the endpoint takes: `issues` lists what was wrong, each with its place in the request (`path`, `query`, `headers` or `body`, then the field), and `field` names the first. Reading may stop at the first problem. Nothing was done.
     */
    400: InvalidRequestEncoded;
    /**
     * Send an API key as a bearer token, or sign in: the request has no valid credentials.
     */
    401: UnauthenticatedEncoded;
    /**
     * The credentials are valid but do not allow this: `permission` names what the caller's role, key or token lacks, or `reason` says why.
     */
    403: ForbiddenEncoded;
    /**
     * No workspace has this id, or you are not a member of it: both are answered alike. Check the `Peal-Workspace` header. | No connect link of the workspace has this id.
     */
    404: WorkspaceNotFoundEncoded | ConnectLinkNotFoundEncoded;
    /**
     * The key or application sent more requests this minute than it may: wait `retryAfterSeconds` (the `Retry-After` header), then send again. Nothing was done. `RateLimit-Limit`, `RateLimit-Remaining` and `RateLimit-Reset` on every answer say where the caller stands.
     */
    429: RateLimitedEncoded;
};
export type ConnectLinksRevokeError = ConnectLinksRevokeErrors[keyof ConnectLinksRevokeErrors];
export type ConnectLinksRevokeResponses = {
    /**
     * <No Content>
     */
    204: void;
};
export type ConnectLinksRevokeResponse = ConnectLinksRevokeResponses[keyof ConnectLinksRevokeResponses];
export type ConnectLinksGetData = {
    body?: never;
    headers?: {
        /**
         * The workspace the request acts in. An API key acts in its own workspace, so it may leave this out.
         */
        'peal-workspace'?: string;
    };
    path: {
        connectLinkId: string;
    };
    query?: never;
    url: '/api/v1/connect-links/{connectLinkId}';
};
export type ConnectLinksGetErrors = {
    /**
     * The request does not match what the endpoint takes: `issues` lists what was wrong, each with its place in the request (`path`, `query`, `headers` or `body`, then the field), and `field` names the first. Reading may stop at the first problem. Nothing was done.
     */
    400: InvalidRequestEncoded;
    /**
     * Send an API key as a bearer token, or sign in: the request has no valid credentials.
     */
    401: UnauthenticatedEncoded;
    /**
     * The credentials are valid but do not allow this: `permission` names what the caller's role, key or token lacks, or `reason` says why.
     */
    403: ForbiddenEncoded;
    /**
     * No workspace has this id, or you are not a member of it: both are answered alike. Check the `Peal-Workspace` header. | No connect link of the workspace has this id.
     */
    404: WorkspaceNotFoundEncoded | ConnectLinkNotFoundEncoded;
    /**
     * The key or application sent more requests this minute than it may: wait `retryAfterSeconds` (the `Retry-After` header), then send again. Nothing was done. `RateLimit-Limit`, `RateLimit-Remaining` and `RateLimit-Reset` on every answer say where the caller stands.
     */
    429: RateLimitedEncoded;
};
export type ConnectLinksGetError = ConnectLinksGetErrors[keyof ConnectLinksGetErrors];
export type ConnectLinksGetResponses = {
    /**
     * ConnectLink
     */
    200: ConnectLink;
};
export type ConnectLinksGetResponse = ConnectLinksGetResponses[keyof ConnectLinksGetResponses];
export type MediaListData = {
    body?: never;
    headers?: {
        /**
         * The workspace the request acts in. An API key acts in its own workspace, so it may leave this out.
         */
        'peal-workspace'?: string;
    };
    path?: never;
    query?: {
        /**
         * The `nextCursor` of the page before, as given. Leave it out for the first page.
         */
        cursor?: string;
        limit?: string;
        status?: 'pending' | 'uploaded' | 'ready' | 'rejected';
    };
    url: '/api/v1/media';
};
export type MediaListErrors = {
    /**
     * The cursor is not one this list gave. Start again from the first page. | The request does not match what the endpoint takes: `issues` lists what was wrong, each with its place in the request (`path`, `query`, `headers` or `body`, then the field), and `field` names the first. Reading may stop at the first problem. Nothing was done.
     */
    400: InvalidCursorEncoded | InvalidRequestEncoded;
    /**
     * Send an API key as a bearer token, or sign in: the request has no valid credentials.
     */
    401: UnauthenticatedEncoded;
    /**
     * The credentials are valid but do not allow this: `permission` names what the caller's role, key or token lacks, or `reason` says why.
     */
    403: ForbiddenEncoded;
    /**
     * No workspace has this id, or you are not a member of it: both are answered alike. Check the `Peal-Workspace` header.
     */
    404: WorkspaceNotFoundEncoded;
    /**
     * The key or application sent more requests this minute than it may: wait `retryAfterSeconds` (the `Retry-After` header), then send again. Nothing was done. `RateLimit-Limit`, `RateLimit-Remaining` and `RateLimit-Reset` on every answer say where the caller stands.
     */
    429: RateLimitedEncoded;
};
export type MediaListError = MediaListErrors[keyof MediaListErrors];
export type MediaListResponses = {
    /**
     * MediaPage
     */
    200: MediaPage;
};
export type MediaListResponse = MediaListResponses[keyof MediaListResponses];
export type MediaCreateData = {
    body: NewMedia;
    headers?: {
        /**
         * The workspace the request acts in. An API key acts in its own workspace, so it may leave this out.
         */
        'peal-workspace'?: string;
        /**
         * Any string of 1 to 255 characters the client draws once per change it means to make. Sent again with the same request within 30 days, the change applies once and the first answer comes back; sent with another request, it is refused (`idempotency_key_reused`) where the request creates something. The webhooks routes differ, as their descriptions say: a create under a key that made an endpoint is refused (`webhook_already_created`), with no expiry, since a secret is never shown twice; a rotation draws a new secret each time; a change applies again alike.
         */
        'idempotency-key'?: string;
    };
    path?: never;
    query?: never;
    url: '/api/v1/media';
};
export type MediaCreateErrors = {
    /**
     * The description is longer than Peal keeps. | The request does not match what the endpoint takes: `issues` lists what was wrong, each with its place in the request (`path`, `query`, `headers` or `body`, then the field), and `field` names the first. Reading may stop at the first problem. Nothing was done.
     */
    400: AltTextTooLongEncoded | InvalidRequestEncoded;
    /**
     * Send an API key as a bearer token, or sign in: the request has no valid credentials.
     */
    401: UnauthenticatedEncoded;
    /**
     * The workspace's storage has no room for this file: delete files, or move to a larger plan.
     */
    402: StorageFullEncoded;
    /**
     * The credentials are valid but do not allow this: `permission` names what the caller's role, key or token lacks, or `reason` says why.
     */
    403: ForbiddenEncoded;
    /**
     * No workspace has this id, or you are not a member of it: both are answered alike. Check the `Peal-Workspace` header.
     */
    404: WorkspaceNotFoundEncoded;
    /**
     * The `Idempotency-Key` was sent before with another request: nothing was made. Send a new request under a new key.
     */
    409: IdempotencyKeyReusedEncoded;
    /**
     * The file is larger than Peal stores for its kind (`maxByteSize`).
     */
    413: MediaTooLargeEncoded;
    /**
     * Peal does not store files of this content type.
     */
    415: UnsupportedMediaTypeEncoded;
    /**
     * The key or application sent more requests this minute than it may: wait `retryAfterSeconds` (the `Retry-After` header), then send again. Nothing was done. `RateLimit-Limit`, `RateLimit-Remaining` and `RateLimit-Reset` on every answer say where the caller stands.
     */
    429: RateLimitedEncoded;
};
export type MediaCreateError = MediaCreateErrors[keyof MediaCreateErrors];
export type MediaCreateResponses = {
    /**
     * CreatedMedia
     */
    200: CreatedMedia;
};
export type MediaCreateResponse = MediaCreateResponses[keyof MediaCreateResponses];
export type MediaImportData = {
    body: ImportMedia;
    headers?: {
        /**
         * The workspace the request acts in. An API key acts in its own workspace, so it may leave this out.
         */
        'peal-workspace'?: string;
        /**
         * Any string of 1 to 255 characters the client draws once per change it means to make. Sent again with the same request within 30 days, the change applies once and the first answer comes back; sent with another request, it is refused (`idempotency_key_reused`) where the request creates something. The webhooks routes differ, as their descriptions say: a create under a key that made an endpoint is refused (`webhook_already_created`), with no expiry, since a secret is never shown twice; a rotation draws a new secret each time; a change applies again alike.
         */
        'idempotency-key'?: string;
    };
    path?: never;
    query?: never;
    url: '/api/v1/media/import';
};
export type MediaImportErrors = {
    /**
     * The description is longer than Peal keeps. | The request does not match what the endpoint takes: `issues` lists what was wrong, each with its place in the request (`path`, `query`, `headers` or `body`, then the field), and `field` names the first. Reading may stop at the first problem. Nothing was done.
     */
    400: AltTextTooLongEncoded | InvalidRequestEncoded;
    /**
     * Send an API key as a bearer token, or sign in: the request has no valid credentials.
     */
    401: UnauthenticatedEncoded;
    /**
     * The workspace's storage has no room for this file: delete files, or move to a larger plan.
     */
    402: StorageFullEncoded;
    /**
     * The credentials are valid but do not allow this: `permission` names what the caller's role, key or token lacks, or `reason` says why.
     */
    403: ForbiddenEncoded;
    /**
     * No workspace has this id, or you are not a member of it: both are answered alike. Check the `Peal-Workspace` header.
     */
    404: WorkspaceNotFoundEncoded;
    /**
     * The `Idempotency-Key` was sent before with another request: nothing was made. Send a new request under a new key.
     */
    409: IdempotencyKeyReusedEncoded;
    /**
     * The file is larger than Peal stores for its kind (`maxByteSize`).
     */
    413: MediaTooLargeEncoded;
    /**
     * Peal does not store files of this content type.
     */
    415: UnsupportedMediaTypeEncoded;
    /**
     * The file could not be fetched from its address: `reason` says why. Peal fetches public HTTPS addresses only, follows no redirect to a private one, and stops past the size the file's kind takes.
     */
    422: ImportFailedEncoded;
    /**
     * The key or application sent more requests this minute than it may: wait `retryAfterSeconds` (the `Retry-After` header), then send again. Nothing was done. `RateLimit-Limit`, `RateLimit-Remaining` and `RateLimit-Reset` on every answer say where the caller stands.
     */
    429: RateLimitedEncoded;
};
export type MediaImportError = MediaImportErrors[keyof MediaImportErrors];
export type MediaImportResponses = {
    /**
     * Media
     */
    200: Media;
};
export type MediaImportResponse = MediaImportResponses[keyof MediaImportResponses];
export type MediaDeleteData = {
    body?: never;
    headers?: {
        /**
         * The workspace the request acts in. An API key acts in its own workspace, so it may leave this out.
         */
        'peal-workspace'?: string;
        /**
         * Any string of 1 to 255 characters the client draws once per change it means to make. Sent again with the same request within 30 days, the change applies once and the first answer comes back; sent with another request, it is refused (`idempotency_key_reused`) where the request creates something. The webhooks routes differ, as their descriptions say: a create under a key that made an endpoint is refused (`webhook_already_created`), with no expiry, since a secret is never shown twice; a rotation draws a new secret each time; a change applies again alike.
         */
        'idempotency-key'?: string;
    };
    path: {
        mediaId: string;
    };
    query?: never;
    url: '/api/v1/media/{mediaId}';
};
export type MediaDeleteErrors = {
    /**
     * The request does not match what the endpoint takes: `issues` lists what was wrong, each with its place in the request (`path`, `query`, `headers` or `body`, then the field), and `field` names the first. Reading may stop at the first problem. Nothing was done.
     */
    400: InvalidRequestEncoded;
    /**
     * Send an API key as a bearer token, or sign in: the request has no valid credentials.
     */
    401: UnauthenticatedEncoded;
    /**
     * The credentials are valid but do not allow this: `permission` names what the caller's role, key or token lacks, or `reason` says why.
     */
    403: ForbiddenEncoded;
    /**
     * No workspace has this id, or you are not a member of it: both are answered alike. Check the `Peal-Workspace` header. | No file of the workspace has this id.
     */
    404: WorkspaceNotFoundEncoded | MediaNotFoundEncoded;
    /**
     * A post or an article on its way shows this file: it cannot be deleted until it went out or was taken off.
     */
    409: MediaInUseEncoded;
    /**
     * The key or application sent more requests this minute than it may: wait `retryAfterSeconds` (the `Retry-After` header), then send again. Nothing was done. `RateLimit-Limit`, `RateLimit-Remaining` and `RateLimit-Reset` on every answer say where the caller stands.
     */
    429: RateLimitedEncoded;
};
export type MediaDeleteError = MediaDeleteErrors[keyof MediaDeleteErrors];
export type MediaDeleteResponses = {
    /**
     * <No Content>
     */
    204: void;
};
export type MediaDeleteResponse = MediaDeleteResponses[keyof MediaDeleteResponses];
export type MediaGetData = {
    body?: never;
    headers?: {
        /**
         * The workspace the request acts in. An API key acts in its own workspace, so it may leave this out.
         */
        'peal-workspace'?: string;
    };
    path: {
        mediaId: string;
    };
    query?: never;
    url: '/api/v1/media/{mediaId}';
};
export type MediaGetErrors = {
    /**
     * The request does not match what the endpoint takes: `issues` lists what was wrong, each with its place in the request (`path`, `query`, `headers` or `body`, then the field), and `field` names the first. Reading may stop at the first problem. Nothing was done.
     */
    400: InvalidRequestEncoded;
    /**
     * Send an API key as a bearer token, or sign in: the request has no valid credentials.
     */
    401: UnauthenticatedEncoded;
    /**
     * The credentials are valid but do not allow this: `permission` names what the caller's role, key or token lacks, or `reason` says why.
     */
    403: ForbiddenEncoded;
    /**
     * No workspace has this id, or you are not a member of it: both are answered alike. Check the `Peal-Workspace` header. | No file of the workspace has this id.
     */
    404: WorkspaceNotFoundEncoded | MediaNotFoundEncoded;
    /**
     * The key or application sent more requests this minute than it may: wait `retryAfterSeconds` (the `Retry-After` header), then send again. Nothing was done. `RateLimit-Limit`, `RateLimit-Remaining` and `RateLimit-Reset` on every answer say where the caller stands.
     */
    429: RateLimitedEncoded;
};
export type MediaGetError = MediaGetErrors[keyof MediaGetErrors];
export type MediaGetResponses = {
    /**
     * Media
     */
    200: Media;
};
export type MediaGetResponse = MediaGetResponses[keyof MediaGetResponses];
export type MediaDescribeData = {
    body: DescribeMedia;
    headers?: {
        /**
         * The workspace the request acts in. An API key acts in its own workspace, so it may leave this out.
         */
        'peal-workspace'?: string;
        /**
         * Any string of 1 to 255 characters the client draws once per change it means to make. Sent again with the same request within 30 days, the change applies once and the first answer comes back; sent with another request, it is refused (`idempotency_key_reused`) where the request creates something. The webhooks routes differ, as their descriptions say: a create under a key that made an endpoint is refused (`webhook_already_created`), with no expiry, since a secret is never shown twice; a rotation draws a new secret each time; a change applies again alike.
         */
        'idempotency-key'?: string;
    };
    path: {
        mediaId: string;
    };
    query?: never;
    url: '/api/v1/media/{mediaId}';
};
export type MediaDescribeErrors = {
    /**
     * The description is longer than Peal keeps. | The request does not match what the endpoint takes: `issues` lists what was wrong, each with its place in the request (`path`, `query`, `headers` or `body`, then the field), and `field` names the first. Reading may stop at the first problem. Nothing was done.
     */
    400: AltTextTooLongEncoded | InvalidRequestEncoded;
    /**
     * Send an API key as a bearer token, or sign in: the request has no valid credentials.
     */
    401: UnauthenticatedEncoded;
    /**
     * The credentials are valid but do not allow this: `permission` names what the caller's role, key or token lacks, or `reason` says why.
     */
    403: ForbiddenEncoded;
    /**
     * No workspace has this id, or you are not a member of it: both are answered alike. Check the `Peal-Workspace` header. | No file of the workspace has this id.
     */
    404: WorkspaceNotFoundEncoded | MediaNotFoundEncoded;
    /**
     * The key or application sent more requests this minute than it may: wait `retryAfterSeconds` (the `Retry-After` header), then send again. Nothing was done. `RateLimit-Limit`, `RateLimit-Remaining` and `RateLimit-Reset` on every answer say where the caller stands.
     */
    429: RateLimitedEncoded;
};
export type MediaDescribeError = MediaDescribeErrors[keyof MediaDescribeErrors];
export type MediaDescribeResponses = {
    /**
     * Media
     */
    200: Media;
};
export type MediaDescribeResponse = MediaDescribeResponses[keyof MediaDescribeResponses];
export type MediaUploadData = {
    body?: never;
    headers?: {
        /**
         * The workspace the request acts in. An API key acts in its own workspace, so it may leave this out.
         */
        'peal-workspace'?: string;
    };
    path: {
        mediaId: string;
    };
    query?: never;
    url: '/api/v1/media/{mediaId}/upload';
};
export type MediaUploadErrors = {
    /**
     * The request does not match what the endpoint takes: `issues` lists what was wrong, each with its place in the request (`path`, `query`, `headers` or `body`, then the field), and `field` names the first. Reading may stop at the first problem. Nothing was done.
     */
    400: InvalidRequestEncoded;
    /**
     * Send an API key as a bearer token, or sign in: the request has no valid credentials.
     */
    401: UnauthenticatedEncoded;
    /**
     * The credentials are valid but do not allow this: `permission` names what the caller's role, key or token lacks, or `reason` says why.
     */
    403: ForbiddenEncoded;
    /**
     * No workspace has this id, or you are not a member of it: both are answered alike. Check the `Peal-Workspace` header. | No file of the workspace has this id.
     */
    404: WorkspaceNotFoundEncoded | MediaNotFoundEncoded;
    /**
     * The file is not waiting for its bytes (`status`). | The file's parts cannot be signed yet. Ask again in a moment.
     */
    409: UploadNotPendingEncoded | PartsNotOpenEncoded;
    /**
     * The upload was not finished in time. Create the file again.
     */
    410: UploadExpiredEncoded;
    /**
     * The key or application sent more requests this minute than it may: wait `retryAfterSeconds` (the `Retry-After` header), then send again. Nothing was done. `RateLimit-Limit`, `RateLimit-Remaining` and `RateLimit-Reset` on every answer say where the caller stands.
     */
    429: RateLimitedEncoded;
};
export type MediaUploadError = MediaUploadErrors[keyof MediaUploadErrors];
export type MediaUploadResponses = {
    /**
     * Upload
     */
    200: Upload;
};
export type MediaUploadResponse = MediaUploadResponses[keyof MediaUploadResponses];
export type MediaCompleteData = {
    body?: never;
    headers?: {
        /**
         * The workspace the request acts in. An API key acts in its own workspace, so it may leave this out.
         */
        'peal-workspace'?: string;
        /**
         * Any string of 1 to 255 characters the client draws once per change it means to make. Sent again with the same request within 30 days, the change applies once and the first answer comes back; sent with another request, it is refused (`idempotency_key_reused`) where the request creates something. The webhooks routes differ, as their descriptions say: a create under a key that made an endpoint is refused (`webhook_already_created`), with no expiry, since a secret is never shown twice; a rotation draws a new secret each time; a change applies again alike.
         */
        'idempotency-key'?: string;
    };
    path: {
        mediaId: string;
    };
    query?: never;
    url: '/api/v1/media/{mediaId}/complete';
};
export type MediaCompleteErrors = {
    /**
     * The request does not match what the endpoint takes: `issues` lists what was wrong, each with its place in the request (`path`, `query`, `headers` or `body`, then the field), and `field` names the first. Reading may stop at the first problem. Nothing was done.
     */
    400: InvalidRequestEncoded;
    /**
     * Send an API key as a bearer token, or sign in: the request has no valid credentials.
     */
    401: UnauthenticatedEncoded;
    /**
     * The credentials are valid but do not allow this: `permission` names what the caller's role, key or token lacks, or `reason` says why.
     */
    403: ForbiddenEncoded;
    /**
     * No workspace has this id, or you are not a member of it: both are answered alike. Check the `Peal-Workspace` header. | No file of the workspace has this id.
     */
    404: WorkspaceNotFoundEncoded | MediaNotFoundEncoded;
    /**
     * The upload was not finished in time. Create the file again.
     */
    410: UploadExpiredEncoded;
    /**
     * The stored file was not the one declared (`reason`), and was deleted.
     */
    422: MediaRejectedEncoded;
    /**
     * The key or application sent more requests this minute than it may: wait `retryAfterSeconds` (the `Retry-After` header), then send again. Nothing was done. `RateLimit-Limit`, `RateLimit-Remaining` and `RateLimit-Reset` on every answer say where the caller stands.
     */
    429: RateLimitedEncoded;
};
export type MediaCompleteError = MediaCompleteErrors[keyof MediaCompleteErrors];
export type MediaCompleteResponses = {
    /**
     * Media
     */
    200: Media;
};
export type MediaCompleteResponse = MediaCompleteResponses[keyof MediaCompleteResponses];
export type MediaPrepareData = {
    body: PrepareMedia;
    headers?: {
        /**
         * The workspace the request acts in. An API key acts in its own workspace, so it may leave this out.
         */
        'peal-workspace'?: string;
        /**
         * Any string of 1 to 255 characters the client draws once per change it means to make. Sent again with the same request within 30 days, the change applies once and the first answer comes back; sent with another request, it is refused (`idempotency_key_reused`) where the request creates something. The webhooks routes differ, as their descriptions say: a create under a key that made an endpoint is refused (`webhook_already_created`), with no expiry, since a secret is never shown twice; a rotation draws a new secret each time; a change applies again alike.
         */
        'idempotency-key'?: string;
    };
    path: {
        mediaId: string;
    };
    query?: never;
    url: '/api/v1/media/{mediaId}/prepare';
};
export type MediaPrepareErrors = {
    /**
     * The request does not match what the endpoint takes: `issues` lists what was wrong, each with its place in the request (`path`, `query`, `headers` or `body`, then the field), and `field` names the first. Reading may stop at the first problem. Nothing was done.
     */
    400: InvalidRequestEncoded;
    /**
     * Send an API key as a bearer token, or sign in: the request has no valid credentials.
     */
    401: UnauthenticatedEncoded;
    /**
     * The credentials are valid but do not allow this: `permission` names what the caller's role, key or token lacks, or `reason` says why.
     */
    403: ForbiddenEncoded;
    /**
     * No workspace has this id, or you are not a member of it: both are answered alike. Check the `Peal-Workspace` header. | No file of the workspace has this id.
     */
    404: WorkspaceNotFoundEncoded | MediaNotFoundEncoded;
    /**
     * The stored file was not the one declared (`reason`), and was deleted.
     */
    422: MediaRejectedEncoded;
    /**
     * The key or application sent more requests this minute than it may: wait `retryAfterSeconds` (the `Retry-After` header), then send again. Nothing was done. `RateLimit-Limit`, `RateLimit-Remaining` and `RateLimit-Reset` on every answer say where the caller stands.
     */
    429: RateLimitedEncoded;
};
export type MediaPrepareError = MediaPrepareErrors[keyof MediaPrepareErrors];
export type MediaPrepareResponses = {
    /**
     * PreparedMedia
     */
    200: PreparedMedia;
};
export type MediaPrepareResponse = MediaPrepareResponses[keyof MediaPrepareResponses];
export type PostsListData = {
    body?: never;
    headers?: {
        /**
         * The workspace the request acts in. An API key acts in its own workspace, so it may leave this out.
         */
        'peal-workspace'?: string;
    };
    path?: never;
    query?: {
        /**
         * The `nextCursor` of the page before, as given. Leave it out for the first page.
         */
        cursor?: string;
        limit?: string;
        status?: PostStatus;
    };
    url: '/api/v1/posts';
};
export type PostsListErrors = {
    /**
     * The cursor is not one this list gave. Start again from the first page. | The request does not match what the endpoint takes: `issues` lists what was wrong, each with its place in the request (`path`, `query`, `headers` or `body`, then the field), and `field` names the first. Reading may stop at the first problem. Nothing was done.
     */
    400: InvalidCursorEncoded | InvalidRequestEncoded;
    /**
     * Send an API key as a bearer token, or sign in: the request has no valid credentials.
     */
    401: UnauthenticatedEncoded;
    /**
     * The credentials are valid but do not allow this: `permission` names what the caller's role, key or token lacks, or `reason` says why.
     */
    403: ForbiddenEncoded;
    /**
     * No workspace has this id, or you are not a member of it: both are answered alike. Check the `Peal-Workspace` header.
     */
    404: WorkspaceNotFoundEncoded;
    /**
     * The key or application sent more requests this minute than it may: wait `retryAfterSeconds` (the `Retry-After` header), then send again. Nothing was done. `RateLimit-Limit`, `RateLimit-Remaining` and `RateLimit-Reset` on every answer say where the caller stands.
     */
    429: RateLimitedEncoded;
};
export type PostsListError = PostsListErrors[keyof PostsListErrors];
export type PostsListResponses = {
    /**
     * PostPage
     */
    200: PostPage;
};
export type PostsListResponse = PostsListResponses[keyof PostsListResponses];
export type PostsCreateData = {
    body: NewPost;
    headers?: {
        /**
         * The workspace the request acts in. An API key acts in its own workspace, so it may leave this out.
         */
        'peal-workspace'?: string;
        /**
         * Any string of 1 to 255 characters the client draws once per change it means to make. Sent again with the same request within 30 days, the change applies once and the first answer comes back; sent with another request, it is refused (`idempotency_key_reused`) where the request creates something. The webhooks routes differ, as their descriptions say: a create under a key that made an endpoint is refused (`webhook_already_created`), with no expiry, since a secret is never shown twice; a rotation draws a new secret each time; a change applies again alike.
         */
        'idempotency-key'?: string;
    };
    path?: never;
    query?: never;
    url: '/api/v1/posts';
};
export type PostsCreateErrors = {
    /**
     * The post names a social account, or a target id, more than once. | The description is longer than Peal keeps. | The request does not match what the endpoint takes: `issues` lists what was wrong, each with its place in the request (`path`, `query`, `headers` or `body`, then the field), and `field` names the first. Reading may stop at the first problem. Nothing was done.
     */
    400: DuplicateSocialAccountEncoded | AltTextTooLongEncoded | InvalidRequestEncoded;
    /**
     * Send an API key as a bearer token, or sign in: the request has no valid credentials.
     */
    401: UnauthenticatedEncoded;
    /**
     * The workspace's storage has no room for this file: delete files, or move to a larger plan. | The workspace's plan has no room for this post: its month's posts are used up (`monthFull`), or it holds more social accounts or members than it pays for (`overPlan`).
     */
    402: StorageFullEncoded | PlanLimitReachedEncoded;
    /**
     * The credentials are valid but do not allow this: `permission` names what the caller's role, key or token lacks, or `reason` says why.
     */
    403: ForbiddenEncoded;
    /**
     * No workspace has this id, or you are not a member of it: both are answered alike. Check the `Peal-Workspace` header. | No queue of the workspace has this id.
     */
    404: WorkspaceNotFoundEncoded | QueueNotFoundEncoded;
    /**
     * The `Idempotency-Key` was sent before with another request: nothing was made. Send a new request under a new key. | Another post (`postId`) sends the same content to this social account within 23 hours. Send `allowDuplicate: true` to send it anyway. | The post cannot repeat: it is a draft, waits for an approval, was cancelled, already repeats, or a rule made it. | The workspace already has the maximum number of active or paused recycling rules: stop one first. | Another post holds this time of the queue. Pick another time. | The queue has no free time within a year: it has no times, or every one is held.
     */
    409: IdempotencyKeyReusedEncoded | DuplicatePostEncoded | PostNotRecyclableEncoded | TooManyRecyclingRulesEncoded | SlotTakenEncoded | QueueHasNoRoomEncoded;
    /**
     * The file is larger than Peal stores for its kind (`maxByteSize`).
     */
    413: MediaTooLargeEncoded;
    /**
     * Peal does not store files of this content type.
     */
    415: UnsupportedMediaTypeEncoded;
    /**
     * The file could not be fetched from its address: `reason` says why. Peal fetches public HTTPS addresses only, follows no redirect to a private one, and stops past the size the file's kind takes. | The stored file was not the one declared (`reason`), and was deleted. | Evergreen recycling is not supported on one or more of the post's target platforms (such as youtube or tiktok). | The ending leaves no occurrence to make: `firstDueAt` is when the next occurrence would fall. | The time asked for passed more than a minute ago. | A queue's slot is a time: give one, not now. Only a queue has a next free time: name one or set a workspace default queue. | A part of the post has neither text nor file. | The post names social accounts the workspace has not connected, or that take no posts. | The post shows files that are not the workspace's, or not ready yet. | What the post says breaks the rules of a platform it goes to: `violations` lists each rule, with the part and the social account.
     */
    422: ImportFailedEncoded | MediaRejectedEncoded | RecyclingPlatformNotSupportedEncoded | RecyclingEndsTooSoonEncoded | ScheduleInPastEncoded | SlotNeedsTimeEncoded | EmptyPartEncoded | UnknownSocialAccountsEncoded | UnknownMediaEncoded | ContentRejectedEncoded;
    /**
     * The key or application sent more requests this minute than it may: wait `retryAfterSeconds` (the `Retry-After` header), then send again. Nothing was done. `RateLimit-Limit`, `RateLimit-Remaining` and `RateLimit-Reset` on every answer say where the caller stands.
     */
    429: RateLimitedEncoded;
};
export type PostsCreateError = PostsCreateErrors[keyof PostsCreateErrors];
export type PostsCreateResponses = {
    /**
     * CreatedPost
     */
    200: CreatedPost;
};
export type PostsCreateResponse = PostsCreateResponses[keyof PostsCreateResponses];
export type PostsBulkImportData = {
    body: BulkImport;
    headers?: {
        /**
         * The workspace the request acts in. An API key acts in its own workspace, so it may leave this out.
         */
        'peal-workspace'?: string;
        /**
         * Any string of 1 to 255 characters the client draws once per change it means to make. Sent again with the same request within 30 days, the change applies once and the first answer comes back; sent with another request, it is refused (`idempotency_key_reused`) where the request creates something. The webhooks routes differ, as their descriptions say: a create under a key that made an endpoint is refused (`webhook_already_created`), with no expiry, since a secret is never shown twice; a rotation draws a new secret each time; a change applies again alike.
         */
        'idempotency-key'?: string;
    };
    path?: never;
    query?: never;
    url: '/api/v1/posts/bulk-import';
};
export type PostsBulkImportErrors = {
    /**
     * The CSV file cannot be read as posts: `fault` names the problem and offending column. | One or more CSV rows cannot be read: every bad row is listed and nothing was imported. | The request does not match what the endpoint takes: `issues` lists what was wrong, each with its place in the request (`path`, `query`, `headers` or `body`, then the field), and `field` names the first. Reading may stop at the first problem. Nothing was done.
     */
    400: ImportUnreadableEncoded | RowsUnreadableEncoded | InvalidRequestEncoded;
    /**
     * Send an API key as a bearer token, or sign in: the request has no valid credentials.
     */
    401: UnauthenticatedEncoded;
    /**
     * The credentials are valid but do not allow this: `permission` names what the caller's role, key or token lacks, or `reason` says why.
     */
    403: ForbiddenEncoded;
    /**
     * No workspace has this id, or you are not a member of it: both are answered alike. Check the `Peal-Workspace` header.
     */
    404: WorkspaceNotFoundEncoded;
    /**
     * One or more CSV rows repeat an earlier row to the same social accounts within the duplicate window: nothing was imported. | This import key already imported a different CSV file: send this file under a new key.
     */
    409: RowsRepeatEncoded | ImportKeyReusedEncoded;
    /**
     * The key or application sent more requests this minute than it may: wait `retryAfterSeconds` (the `Retry-After` header), then send again. Nothing was done. `RateLimit-Limit`, `RateLimit-Remaining` and `RateLimit-Reset` on every answer say where the caller stands.
     */
    429: RateLimitedEncoded;
};
export type PostsBulkImportError = PostsBulkImportErrors[keyof PostsBulkImportErrors];
export type PostsBulkImportResponses = {
    /**
     * BulkImportResult
     */
    200: BulkImportResult;
};
export type PostsBulkImportResponse = PostsBulkImportResponses[keyof PostsBulkImportResponses];
export type PostsGetBulkImportData = {
    body?: never;
    headers?: {
        /**
         * The workspace the request acts in. An API key acts in its own workspace, so it may leave this out.
         */
        'peal-workspace'?: string;
    };
    path: {
        importId: string;
    };
    query?: never;
    url: '/api/v1/posts/bulk-import/{importId}';
};
export type PostsGetBulkImportErrors = {
    /**
     * The request does not match what the endpoint takes: `issues` lists what was wrong, each with its place in the request (`path`, `query`, `headers` or `body`, then the field), and `field` names the first. Reading may stop at the first problem. Nothing was done.
     */
    400: InvalidRequestEncoded;
    /**
     * Send an API key as a bearer token, or sign in: the request has no valid credentials.
     */
    401: UnauthenticatedEncoded;
    /**
     * The credentials are valid but do not allow this: `permission` names what the caller's role, key or token lacks, or `reason` says why.
     */
    403: ForbiddenEncoded;
    /**
     * No workspace has this id, or you are not a member of it: both are answered alike. Check the `Peal-Workspace` header. | No bulk import of the workspace has this id.
     */
    404: WorkspaceNotFoundEncoded | ImportNotFoundEncoded;
    /**
     * The key or application sent more requests this minute than it may: wait `retryAfterSeconds` (the `Retry-After` header), then send again. Nothing was done. `RateLimit-Limit`, `RateLimit-Remaining` and `RateLimit-Reset` on every answer say where the caller stands.
     */
    429: RateLimitedEncoded;
};
export type PostsGetBulkImportError = PostsGetBulkImportErrors[keyof PostsGetBulkImportErrors];
export type PostsGetBulkImportResponses = {
    /**
     * BulkImportProgress
     */
    200: BulkImportProgress;
};
export type PostsGetBulkImportResponse = PostsGetBulkImportResponses[keyof PostsGetBulkImportResponses];
export type PostsDeleteData = {
    body?: never;
    headers?: {
        /**
         * The workspace the request acts in. An API key acts in its own workspace, so it may leave this out.
         */
        'peal-workspace'?: string;
        /**
         * Any string of 1 to 255 characters the client draws once per change it means to make. Sent again with the same request within 30 days, the change applies once and the first answer comes back; sent with another request, it is refused (`idempotency_key_reused`) where the request creates something. The webhooks routes differ, as their descriptions say: a create under a key that made an endpoint is refused (`webhook_already_created`), with no expiry, since a secret is never shown twice; a rotation draws a new secret each time; a change applies again alike.
         */
        'idempotency-key'?: string;
    };
    path: {
        postId: string;
    };
    query?: never;
    url: '/api/v1/posts/{postId}';
};
export type PostsDeleteErrors = {
    /**
     * The request does not match what the endpoint takes: `issues` lists what was wrong, each with its place in the request (`path`, `query`, `headers` or `body`, then the field), and `field` names the first. Reading may stop at the first problem. Nothing was done.
     */
    400: InvalidRequestEncoded;
    /**
     * Send an API key as a bearer token, or sign in: the request has no valid credentials.
     */
    401: UnauthenticatedEncoded;
    /**
     * The credentials are valid but do not allow this: `permission` names what the caller's role, key or token lacks, or `reason` says why.
     */
    403: ForbiddenEncoded;
    /**
     * No workspace has this id, or you are not a member of it: both are answered alike. Check the `Peal-Workspace` header. | No post of the workspace has this id.
     */
    404: WorkspaceNotFoundEncoded | PostNotFoundEncoded;
    /**
     * Where the post stands (`status`) does not allow this (`action`). | A call to a platform is under way for this post. Try again in a moment.
     */
    409: InvalidTransitionEncoded | CallInFlightEncoded;
    /**
     * The key or application sent more requests this minute than it may: wait `retryAfterSeconds` (the `Retry-After` header), then send again. Nothing was done. `RateLimit-Limit`, `RateLimit-Remaining` and `RateLimit-Reset` on every answer say where the caller stands.
     */
    429: RateLimitedEncoded;
};
export type PostsDeleteError = PostsDeleteErrors[keyof PostsDeleteErrors];
export type PostsDeleteResponses = {
    /**
     * <No Content>
     */
    204: void;
};
export type PostsDeleteResponse = PostsDeleteResponses[keyof PostsDeleteResponses];
export type PostsGetData = {
    body?: never;
    headers?: {
        /**
         * The workspace the request acts in. An API key acts in its own workspace, so it may leave this out.
         */
        'peal-workspace'?: string;
    };
    path: {
        postId: string;
    };
    query?: never;
    url: '/api/v1/posts/{postId}';
};
export type PostsGetErrors = {
    /**
     * The request does not match what the endpoint takes: `issues` lists what was wrong, each with its place in the request (`path`, `query`, `headers` or `body`, then the field), and `field` names the first. Reading may stop at the first problem. Nothing was done.
     */
    400: InvalidRequestEncoded;
    /**
     * Send an API key as a bearer token, or sign in: the request has no valid credentials.
     */
    401: UnauthenticatedEncoded;
    /**
     * The credentials are valid but do not allow this: `permission` names what the caller's role, key or token lacks, or `reason` says why.
     */
    403: ForbiddenEncoded;
    /**
     * No workspace has this id, or you are not a member of it: both are answered alike. Check the `Peal-Workspace` header. | No post of the workspace has this id.
     */
    404: WorkspaceNotFoundEncoded | PostNotFoundEncoded;
    /**
     * The key or application sent more requests this minute than it may: wait `retryAfterSeconds` (the `Retry-After` header), then send again. Nothing was done. `RateLimit-Limit`, `RateLimit-Remaining` and `RateLimit-Reset` on every answer say where the caller stands.
     */
    429: RateLimitedEncoded;
};
export type PostsGetError = PostsGetErrors[keyof PostsGetErrors];
export type PostsGetResponses = {
    /**
     * Post
     */
    200: Post;
};
export type PostsGetResponse = PostsGetResponses[keyof PostsGetResponses];
export type PostsEditData = {
    body: EditPost;
    headers?: {
        /**
         * The workspace the request acts in. An API key acts in its own workspace, so it may leave this out.
         */
        'peal-workspace'?: string;
        /**
         * Any string of 1 to 255 characters the client draws once per change it means to make. Sent again with the same request within 30 days, the change applies once and the first answer comes back; sent with another request, it is refused (`idempotency_key_reused`) where the request creates something. The webhooks routes differ, as their descriptions say: a create under a key that made an endpoint is refused (`webhook_already_created`), with no expiry, since a secret is never shown twice; a rotation draws a new secret each time; a change applies again alike.
         */
        'idempotency-key'?: string;
    };
    path: {
        postId: string;
    };
    query?: never;
    url: '/api/v1/posts/{postId}';
};
export type PostsEditErrors = {
    /**
     * The post names a social account, or a target id, more than once. | The description is longer than Peal keeps. | The request does not match what the endpoint takes: `issues` lists what was wrong, each with its place in the request (`path`, `query`, `headers` or `body`, then the field), and `field` names the first. Reading may stop at the first problem. Nothing was done.
     */
    400: DuplicateSocialAccountEncoded | AltTextTooLongEncoded | InvalidRequestEncoded;
    /**
     * Send an API key as a bearer token, or sign in: the request has no valid credentials.
     */
    401: UnauthenticatedEncoded;
    /**
     * The workspace's storage has no room for this file: delete files, or move to a larger plan. | The workspace's plan has no room for this post: its month's posts are used up (`monthFull`), or it holds more social accounts or members than it pays for (`overPlan`).
     */
    402: StorageFullEncoded | PlanLimitReachedEncoded;
    /**
     * The credentials are valid but do not allow this: `permission` names what the caller's role, key or token lacks, or `reason` says why.
     */
    403: ForbiddenEncoded;
    /**
     * No workspace has this id, or you are not a member of it: both are answered alike. Check the `Peal-Workspace` header. | No post of the workspace has this id. | No queue of the workspace has this id.
     */
    404: WorkspaceNotFoundEncoded | PostNotFoundEncoded | QueueNotFoundEncoded;
    /**
     * The `Idempotency-Key` was sent before with another request: nothing was made. Send a new request under a new key. | Where the post stands (`status`) does not allow this (`action`). | Another post (`postId`) sends the same content to this social account within 23 hours. Send `allowDuplicate: true` to send it anyway. | Another post holds this time of the queue. Pick another time. | The queue has no free time within a year: it has no times, or every one is held.
     */
    409: IdempotencyKeyReusedEncoded | InvalidTransitionEncoded | DuplicatePostEncoded | SlotTakenEncoded | QueueHasNoRoomEncoded;
    /**
     * The file is larger than Peal stores for its kind (`maxByteSize`).
     */
    413: MediaTooLargeEncoded;
    /**
     * Peal does not store files of this content type.
     */
    415: UnsupportedMediaTypeEncoded;
    /**
     * The file could not be fetched from its address: `reason` says why. Peal fetches public HTTPS addresses only, follows no redirect to a private one, and stops past the size the file's kind takes. | The stored file was not the one declared (`reason`), and was deleted. | The time asked for passed more than a minute ago. | A queue's slot is a time: give one, not now. Only a queue has a next free time: name one or set a workspace default queue. | A part of the post has neither text nor file. | The post names social accounts the workspace has not connected, or that take no posts. | The post shows files that are not the workspace's, or not ready yet. | What the post says breaks the rules of a platform it goes to: `violations` lists each rule, with the part and the social account.
     */
    422: ImportFailedEncoded | MediaRejectedEncoded | ScheduleInPastEncoded | SlotNeedsTimeEncoded | EmptyPartEncoded | UnknownSocialAccountsEncoded | UnknownMediaEncoded | ContentRejectedEncoded;
    /**
     * The key or application sent more requests this minute than it may: wait `retryAfterSeconds` (the `Retry-After` header), then send again. Nothing was done. `RateLimit-Limit`, `RateLimit-Remaining` and `RateLimit-Reset` on every answer say where the caller stands.
     */
    429: RateLimitedEncoded;
};
export type PostsEditError = PostsEditErrors[keyof PostsEditErrors];
export type PostsEditResponses = {
    /**
     * Post
     */
    200: Post;
};
export type PostsEditResponse = PostsEditResponses[keyof PostsEditResponses];
export type PostsCopyData = {
    body?: never;
    headers?: {
        /**
         * The workspace the request acts in. An API key acts in its own workspace, so it may leave this out.
         */
        'peal-workspace'?: string;
        /**
         * Any string of 1 to 255 characters the client draws once per change it means to make. Sent again with the same request within 30 days, the change applies once and the first answer comes back; sent with another request, it is refused (`idempotency_key_reused`) where the request creates something. The webhooks routes differ, as their descriptions say: a create under a key that made an endpoint is refused (`webhook_already_created`), with no expiry, since a secret is never shown twice; a rotation draws a new secret each time; a change applies again alike.
         */
        'idempotency-key'?: string;
    };
    path: {
        postId: string;
    };
    query?: never;
    url: '/api/v1/posts/{postId}/copy';
};
export type PostsCopyErrors = {
    /**
     * The request does not match what the endpoint takes: `issues` lists what was wrong, each with its place in the request (`path`, `query`, `headers` or `body`, then the field), and `field` names the first. Reading may stop at the first problem. Nothing was done.
     */
    400: InvalidRequestEncoded;
    /**
     * Send an API key as a bearer token, or sign in: the request has no valid credentials.
     */
    401: UnauthenticatedEncoded;
    /**
     * The credentials are valid but do not allow this: `permission` names what the caller's role, key or token lacks, or `reason` says why.
     */
    403: ForbiddenEncoded;
    /**
     * No workspace has this id, or you are not a member of it: both are answered alike. Check the `Peal-Workspace` header. | No post of the workspace has this id.
     */
    404: WorkspaceNotFoundEncoded | PostNotFoundEncoded;
    /**
     * The `Idempotency-Key` was sent before with another request: nothing was made. Send a new request under a new key.
     */
    409: IdempotencyKeyReusedEncoded;
    /**
     * The key or application sent more requests this minute than it may: wait `retryAfterSeconds` (the `Retry-After` header), then send again. Nothing was done. `RateLimit-Limit`, `RateLimit-Remaining` and `RateLimit-Reset` on every answer say where the caller stands.
     */
    429: RateLimitedEncoded;
};
export type PostsCopyError = PostsCopyErrors[keyof PostsCopyErrors];
export type PostsCopyResponses = {
    /**
     * Post
     */
    200: Post;
};
export type PostsCopyResponse = PostsCopyResponses[keyof PostsCopyResponses];
export type PostsScheduleData = {
    body: SchedulePost;
    headers?: {
        /**
         * The workspace the request acts in. An API key acts in its own workspace, so it may leave this out.
         */
        'peal-workspace'?: string;
        /**
         * Any string of 1 to 255 characters the client draws once per change it means to make. Sent again with the same request within 30 days, the change applies once and the first answer comes back; sent with another request, it is refused (`idempotency_key_reused`) where the request creates something. The webhooks routes differ, as their descriptions say: a create under a key that made an endpoint is refused (`webhook_already_created`), with no expiry, since a secret is never shown twice; a rotation draws a new secret each time; a change applies again alike.
         */
        'idempotency-key'?: string;
    };
    path: {
        postId: string;
    };
    query?: never;
    url: '/api/v1/posts/{postId}/schedule';
};
export type PostsScheduleErrors = {
    /**
     * The request does not match what the endpoint takes: `issues` lists what was wrong, each with its place in the request (`path`, `query`, `headers` or `body`, then the field), and `field` names the first. Reading may stop at the first problem. Nothing was done.
     */
    400: InvalidRequestEncoded;
    /**
     * Send an API key as a bearer token, or sign in: the request has no valid credentials.
     */
    401: UnauthenticatedEncoded;
    /**
     * The workspace's plan has no room for this post: its month's posts are used up (`monthFull`), or it holds more social accounts or members than it pays for (`overPlan`).
     */
    402: PlanLimitReachedEncoded;
    /**
     * The credentials are valid but do not allow this: `permission` names what the caller's role, key or token lacks, or `reason` says why.
     */
    403: ForbiddenEncoded;
    /**
     * No workspace has this id, or you are not a member of it: both are answered alike. Check the `Peal-Workspace` header. | No post of the workspace has this id. | No queue of the workspace has this id.
     */
    404: WorkspaceNotFoundEncoded | PostNotFoundEncoded | QueueNotFoundEncoded;
    /**
     * Where the post stands (`status`) does not allow this (`action`). | Another post holds this time of the queue. Pick another time. | The queue has no free time within a year: it has no times, or every one is held.
     */
    409: InvalidTransitionEncoded | SlotTakenEncoded | QueueHasNoRoomEncoded;
    /**
     * The time asked for passed more than a minute ago. | A queue's slot is a time: give one, not now. Only a queue has a next free time: name one or set a workspace default queue. | A part of the post has neither text nor file. | The post names social accounts the workspace has not connected, or that take no posts. | The post shows files that are not the workspace's, or not ready yet. | What the post says breaks the rules of a platform it goes to: `violations` lists each rule, with the part and the social account.
     */
    422: ScheduleInPastEncoded | SlotNeedsTimeEncoded | EmptyPartEncoded | UnknownSocialAccountsEncoded | UnknownMediaEncoded | ContentRejectedEncoded;
    /**
     * The key or application sent more requests this minute than it may: wait `retryAfterSeconds` (the `Retry-After` header), then send again. Nothing was done. `RateLimit-Limit`, `RateLimit-Remaining` and `RateLimit-Reset` on every answer say where the caller stands.
     */
    429: RateLimitedEncoded;
};
export type PostsScheduleError = PostsScheduleErrors[keyof PostsScheduleErrors];
export type PostsScheduleResponses = {
    /**
     * Post
     */
    200: Post;
};
export type PostsScheduleResponse = PostsScheduleResponses[keyof PostsScheduleResponses];
export type PostsSendData = {
    body?: never;
    headers?: {
        /**
         * The workspace the request acts in. An API key acts in its own workspace, so it may leave this out.
         */
        'peal-workspace'?: string;
        /**
         * Any string of 1 to 255 characters the client draws once per change it means to make. Sent again with the same request within 30 days, the change applies once and the first answer comes back; sent with another request, it is refused (`idempotency_key_reused`) where the request creates something. The webhooks routes differ, as their descriptions say: a create under a key that made an endpoint is refused (`webhook_already_created`), with no expiry, since a secret is never shown twice; a rotation draws a new secret each time; a change applies again alike.
         */
        'idempotency-key'?: string;
    };
    path: {
        postId: string;
    };
    query?: never;
    url: '/api/v1/posts/{postId}/send';
};
export type PostsSendErrors = {
    /**
     * The request does not match what the endpoint takes: `issues` lists what was wrong, each with its place in the request (`path`, `query`, `headers` or `body`, then the field), and `field` names the first. Reading may stop at the first problem. Nothing was done.
     */
    400: InvalidRequestEncoded;
    /**
     * Send an API key as a bearer token, or sign in: the request has no valid credentials.
     */
    401: UnauthenticatedEncoded;
    /**
     * The workspace's plan has no room for this post: its month's posts are used up (`monthFull`), or it holds more social accounts or members than it pays for (`overPlan`).
     */
    402: PlanLimitReachedEncoded;
    /**
     * The credentials are valid but do not allow this: `permission` names what the caller's role, key or token lacks, or `reason` says why.
     */
    403: ForbiddenEncoded;
    /**
     * No workspace has this id, or you are not a member of it: both are answered alike. Check the `Peal-Workspace` header. | No post of the workspace has this id. | No queue of the workspace has this id.
     */
    404: WorkspaceNotFoundEncoded | PostNotFoundEncoded | QueueNotFoundEncoded;
    /**
     * Where the post stands (`status`) does not allow this (`action`). | Another post holds this time of the queue. Pick another time. | The queue has no free time within a year: it has no times, or every one is held.
     */
    409: InvalidTransitionEncoded | SlotTakenEncoded | QueueHasNoRoomEncoded;
    /**
     * The time asked for passed more than a minute ago. | A queue's slot is a time: give one, not now. Only a queue has a next free time: name one or set a workspace default queue. | A part of the post has neither text nor file. | The post names social accounts the workspace has not connected, or that take no posts. | The post shows files that are not the workspace's, or not ready yet. | What the post says breaks the rules of a platform it goes to: `violations` lists each rule, with the part and the social account.
     */
    422: ScheduleInPastEncoded | SlotNeedsTimeEncoded | EmptyPartEncoded | UnknownSocialAccountsEncoded | UnknownMediaEncoded | ContentRejectedEncoded;
    /**
     * The key or application sent more requests this minute than it may: wait `retryAfterSeconds` (the `Retry-After` header), then send again. Nothing was done. `RateLimit-Limit`, `RateLimit-Remaining` and `RateLimit-Reset` on every answer say where the caller stands.
     */
    429: RateLimitedEncoded;
};
export type PostsSendError = PostsSendErrors[keyof PostsSendErrors];
export type PostsSendResponses = {
    /**
     * Post
     */
    200: Post;
};
export type PostsSendResponse = PostsSendResponses[keyof PostsSendResponses];
export type PostsUnscheduleData = {
    body?: never;
    headers?: {
        /**
         * The workspace the request acts in. An API key acts in its own workspace, so it may leave this out.
         */
        'peal-workspace'?: string;
        /**
         * Any string of 1 to 255 characters the client draws once per change it means to make. Sent again with the same request within 30 days, the change applies once and the first answer comes back; sent with another request, it is refused (`idempotency_key_reused`) where the request creates something. The webhooks routes differ, as their descriptions say: a create under a key that made an endpoint is refused (`webhook_already_created`), with no expiry, since a secret is never shown twice; a rotation draws a new secret each time; a change applies again alike.
         */
        'idempotency-key'?: string;
    };
    path: {
        postId: string;
    };
    query?: never;
    url: '/api/v1/posts/{postId}/unschedule';
};
export type PostsUnscheduleErrors = {
    /**
     * The request does not match what the endpoint takes: `issues` lists what was wrong, each with its place in the request (`path`, `query`, `headers` or `body`, then the field), and `field` names the first. Reading may stop at the first problem. Nothing was done.
     */
    400: InvalidRequestEncoded;
    /**
     * Send an API key as a bearer token, or sign in: the request has no valid credentials.
     */
    401: UnauthenticatedEncoded;
    /**
     * The credentials are valid but do not allow this: `permission` names what the caller's role, key or token lacks, or `reason` says why.
     */
    403: ForbiddenEncoded;
    /**
     * No workspace has this id, or you are not a member of it: both are answered alike. Check the `Peal-Workspace` header. | No post of the workspace has this id.
     */
    404: WorkspaceNotFoundEncoded | PostNotFoundEncoded;
    /**
     * Where the post stands (`status`) does not allow this (`action`).
     */
    409: InvalidTransitionEncoded;
    /**
     * The key or application sent more requests this minute than it may: wait `retryAfterSeconds` (the `Retry-After` header), then send again. Nothing was done. `RateLimit-Limit`, `RateLimit-Remaining` and `RateLimit-Reset` on every answer say where the caller stands.
     */
    429: RateLimitedEncoded;
};
export type PostsUnscheduleError = PostsUnscheduleErrors[keyof PostsUnscheduleErrors];
export type PostsUnscheduleResponses = {
    /**
     * Post
     */
    200: Post;
};
export type PostsUnscheduleResponse = PostsUnscheduleResponses[keyof PostsUnscheduleResponses];
export type PostsCancelData = {
    body?: never;
    headers?: {
        /**
         * The workspace the request acts in. An API key acts in its own workspace, so it may leave this out.
         */
        'peal-workspace'?: string;
        /**
         * Any string of 1 to 255 characters the client draws once per change it means to make. Sent again with the same request within 30 days, the change applies once and the first answer comes back; sent with another request, it is refused (`idempotency_key_reused`) where the request creates something. The webhooks routes differ, as their descriptions say: a create under a key that made an endpoint is refused (`webhook_already_created`), with no expiry, since a secret is never shown twice; a rotation draws a new secret each time; a change applies again alike.
         */
        'idempotency-key'?: string;
    };
    path: {
        postId: string;
    };
    query?: never;
    url: '/api/v1/posts/{postId}/cancel';
};
export type PostsCancelErrors = {
    /**
     * The request does not match what the endpoint takes: `issues` lists what was wrong, each with its place in the request (`path`, `query`, `headers` or `body`, then the field), and `field` names the first. Reading may stop at the first problem. Nothing was done.
     */
    400: InvalidRequestEncoded;
    /**
     * Send an API key as a bearer token, or sign in: the request has no valid credentials.
     */
    401: UnauthenticatedEncoded;
    /**
     * The credentials are valid but do not allow this: `permission` names what the caller's role, key or token lacks, or `reason` says why.
     */
    403: ForbiddenEncoded;
    /**
     * No workspace has this id, or you are not a member of it: both are answered alike. Check the `Peal-Workspace` header. | No post of the workspace has this id.
     */
    404: WorkspaceNotFoundEncoded | PostNotFoundEncoded;
    /**
     * Where the post stands (`status`) does not allow this (`action`).
     */
    409: InvalidTransitionEncoded;
    /**
     * The key or application sent more requests this minute than it may: wait `retryAfterSeconds` (the `Retry-After` header), then send again. Nothing was done. `RateLimit-Limit`, `RateLimit-Remaining` and `RateLimit-Reset` on every answer say where the caller stands.
     */
    429: RateLimitedEncoded;
};
export type PostsCancelError = PostsCancelErrors[keyof PostsCancelErrors];
export type PostsCancelResponses = {
    /**
     * Post
     */
    200: Post;
};
export type PostsCancelResponse = PostsCancelResponses[keyof PostsCancelResponses];
export type PostsTagsData = {
    body?: never;
    headers?: {
        /**
         * The workspace the request acts in. An API key acts in its own workspace, so it may leave this out.
         */
        'peal-workspace'?: string;
    };
    path: {
        postId: string;
    };
    query?: never;
    url: '/api/v1/posts/{postId}/tags';
};
export type PostsTagsErrors = {
    /**
     * The request does not match what the endpoint takes: `issues` lists what was wrong, each with its place in the request (`path`, `query`, `headers` or `body`, then the field), and `field` names the first. Reading may stop at the first problem. Nothing was done.
     */
    400: InvalidRequestEncoded;
    /**
     * Send an API key as a bearer token, or sign in: the request has no valid credentials.
     */
    401: UnauthenticatedEncoded;
    /**
     * The credentials are valid but do not allow this: `permission` names what the caller's role, key or token lacks, or `reason` says why.
     */
    403: ForbiddenEncoded;
    /**
     * No workspace has this id, or you are not a member of it: both are answered alike. Check the `Peal-Workspace` header. | No post of the workspace has this id.
     */
    404: WorkspaceNotFoundEncoded | PostNotFoundEncoded;
    /**
     * The key or application sent more requests this minute than it may: wait `retryAfterSeconds` (the `Retry-After` header), then send again. Nothing was done. `RateLimit-Limit`, `RateLimit-Remaining` and `RateLimit-Reset` on every answer say where the caller stands.
     */
    429: RateLimitedEncoded;
};
export type PostsTagsError = PostsTagsErrors[keyof PostsTagsErrors];
export type PostsTagsResponses = {
    /**
     * PostTags
     */
    200: PostTags;
};
export type PostsTagsResponse = PostsTagsResponses[keyof PostsTagsResponses];
export type PostsTagData = {
    body: PostTags;
    headers?: {
        /**
         * The workspace the request acts in. An API key acts in its own workspace, so it may leave this out.
         */
        'peal-workspace'?: string;
        /**
         * Any string of 1 to 255 characters the client draws once per change it means to make. Sent again with the same request within 30 days, the change applies once and the first answer comes back; sent with another request, it is refused (`idempotency_key_reused`) where the request creates something. The webhooks routes differ, as their descriptions say: a create under a key that made an endpoint is refused (`webhook_already_created`), with no expiry, since a secret is never shown twice; a rotation draws a new secret each time; a change applies again alike.
         */
        'idempotency-key'?: string;
    };
    path: {
        postId: string;
    };
    query?: never;
    url: '/api/v1/posts/{postId}/tags';
};
export type PostsTagErrors = {
    /**
     * The request does not match what the endpoint takes: `issues` lists what was wrong, each with its place in the request (`path`, `query`, `headers` or `body`, then the field), and `field` names the first. Reading may stop at the first problem. Nothing was done.
     */
    400: InvalidRequestEncoded;
    /**
     * Send an API key as a bearer token, or sign in: the request has no valid credentials.
     */
    401: UnauthenticatedEncoded;
    /**
     * The credentials are valid but do not allow this: `permission` names what the caller's role, key or token lacks, or `reason` says why.
     */
    403: ForbiddenEncoded;
    /**
     * No workspace has this id, or you are not a member of it: both are answered alike. Check the `Peal-Workspace` header. | No post of the workspace has this id. | No tag of the workspace has this id.
     */
    404: WorkspaceNotFoundEncoded | PostNotFoundEncoded | TagNotFoundEncoded;
    /**
     * A post has 10 tags at most, each once.
     */
    422: TooManyTagsEncoded;
    /**
     * The key or application sent more requests this minute than it may: wait `retryAfterSeconds` (the `Retry-After` header), then send again. Nothing was done. `RateLimit-Limit`, `RateLimit-Remaining` and `RateLimit-Reset` on every answer say where the caller stands.
     */
    429: RateLimitedEncoded;
};
export type PostsTagError = PostsTagErrors[keyof PostsTagErrors];
export type PostsTagResponses = {
    /**
     * PostTags
     */
    200: PostTags;
};
export type PostsTagResponse = PostsTagResponses[keyof PostsTagResponses];
export type PostsRetryData = {
    body?: never;
    headers?: {
        /**
         * The workspace the request acts in. An API key acts in its own workspace, so it may leave this out.
         */
        'peal-workspace'?: string;
        /**
         * Any string of 1 to 255 characters the client draws once per change it means to make. Sent again with the same request within 30 days, the change applies once and the first answer comes back; sent with another request, it is refused (`idempotency_key_reused`) where the request creates something. The webhooks routes differ, as their descriptions say: a create under a key that made an endpoint is refused (`webhook_already_created`), with no expiry, since a secret is never shown twice; a rotation draws a new secret each time; a change applies again alike.
         */
        'idempotency-key'?: string;
    };
    path: {
        postId: string;
    };
    query?: never;
    url: '/api/v1/posts/{postId}/retry';
};
export type PostsRetryErrors = {
    /**
     * The request does not match what the endpoint takes: `issues` lists what was wrong, each with its place in the request (`path`, `query`, `headers` or `body`, then the field), and `field` names the first. Reading may stop at the first problem. Nothing was done.
     */
    400: InvalidRequestEncoded;
    /**
     * Send an API key as a bearer token, or sign in: the request has no valid credentials.
     */
    401: UnauthenticatedEncoded;
    /**
     * The credentials are valid but do not allow this: `permission` names what the caller's role, key or token lacks, or `reason` says why.
     */
    403: ForbiddenEncoded;
    /**
     * No workspace has this id, or you are not a member of it: both are answered alike. Check the `Peal-Workspace` header. | No post of the workspace has this id.
     */
    404: WorkspaceNotFoundEncoded | PostNotFoundEncoded;
    /**
     * Where the post stands (`status`) does not allow this (`action`).
     */
    409: InvalidTransitionEncoded;
    /**
     * The key or application sent more requests this minute than it may: wait `retryAfterSeconds` (the `Retry-After` header), then send again. Nothing was done. `RateLimit-Limit`, `RateLimit-Remaining` and `RateLimit-Reset` on every answer say where the caller stands.
     */
    429: RateLimitedEncoded;
};
export type PostsRetryError = PostsRetryErrors[keyof PostsRetryErrors];
export type PostsRetryResponses = {
    /**
     * Post
     */
    200: Post;
};
export type PostsRetryResponse = PostsRetryResponses[keyof PostsRetryResponses];
export type PostsRetryTargetData = {
    body?: never;
    headers?: {
        /**
         * The workspace the request acts in. An API key acts in its own workspace, so it may leave this out.
         */
        'peal-workspace'?: string;
        /**
         * Any string of 1 to 255 characters the client draws once per change it means to make. Sent again with the same request within 30 days, the change applies once and the first answer comes back; sent with another request, it is refused (`idempotency_key_reused`) where the request creates something. The webhooks routes differ, as their descriptions say: a create under a key that made an endpoint is refused (`webhook_already_created`), with no expiry, since a secret is never shown twice; a rotation draws a new secret each time; a change applies again alike.
         */
        'idempotency-key'?: string;
    };
    path: {
        postId: string;
        targetId: string;
    };
    query?: never;
    url: '/api/v1/posts/{postId}/targets/{targetId}/retry';
};
export type PostsRetryTargetErrors = {
    /**
     * The request does not match what the endpoint takes: `issues` lists what was wrong, each with its place in the request (`path`, `query`, `headers` or `body`, then the field), and `field` names the first. Reading may stop at the first problem. Nothing was done.
     */
    400: InvalidRequestEncoded;
    /**
     * Send an API key as a bearer token, or sign in: the request has no valid credentials.
     */
    401: UnauthenticatedEncoded;
    /**
     * The credentials are valid but do not allow this: `permission` names what the caller's role, key or token lacks, or `reason` says why.
     */
    403: ForbiddenEncoded;
    /**
     * No workspace has this id, or you are not a member of it: both are answered alike. Check the `Peal-Workspace` header. | No post of the workspace has this id. | The post has no target with this id.
     */
    404: WorkspaceNotFoundEncoded | PostNotFoundEncoded | TargetNotFoundEncoded;
    /**
     * Where the post stands (`status`) does not allow this (`action`).
     */
    409: InvalidTransitionEncoded;
    /**
     * The key or application sent more requests this minute than it may: wait `retryAfterSeconds` (the `Retry-After` header), then send again. Nothing was done. `RateLimit-Limit`, `RateLimit-Remaining` and `RateLimit-Reset` on every answer say where the caller stands.
     */
    429: RateLimitedEncoded;
};
export type PostsRetryTargetError = PostsRetryTargetErrors[keyof PostsRetryTargetErrors];
export type PostsRetryTargetResponses = {
    /**
     * Post
     */
    200: Post;
};
export type PostsRetryTargetResponse = PostsRetryTargetResponses[keyof PostsRetryTargetResponses];
export type PostsConfirmTargetData = {
    body: ConfirmTarget;
    headers?: {
        /**
         * The workspace the request acts in. An API key acts in its own workspace, so it may leave this out.
         */
        'peal-workspace'?: string;
        /**
         * Any string of 1 to 255 characters the client draws once per change it means to make. Sent again with the same request within 30 days, the change applies once and the first answer comes back; sent with another request, it is refused (`idempotency_key_reused`) where the request creates something. The webhooks routes differ, as their descriptions say: a create under a key that made an endpoint is refused (`webhook_already_created`), with no expiry, since a secret is never shown twice; a rotation draws a new secret each time; a change applies again alike.
         */
        'idempotency-key'?: string;
    };
    path: {
        postId: string;
        targetId: string;
    };
    query?: never;
    url: '/api/v1/posts/{postId}/targets/{targetId}/confirm';
};
export type PostsConfirmTargetErrors = {
    /**
     * The request does not match what the endpoint takes: `issues` lists what was wrong, each with its place in the request (`path`, `query`, `headers` or `body`, then the field), and `field` names the first. Reading may stop at the first problem. Nothing was done.
     */
    400: InvalidRequestEncoded;
    /**
     * Send an API key as a bearer token, or sign in: the request has no valid credentials.
     */
    401: UnauthenticatedEncoded;
    /**
     * The credentials are valid but do not allow this: `permission` names what the caller's role, key or token lacks, or `reason` says why.
     */
    403: ForbiddenEncoded;
    /**
     * No workspace has this id, or you are not a member of it: both are answered alike. Check the `Peal-Workspace` header. | No post of the workspace has this id. | The post has no target with this id.
     */
    404: WorkspaceNotFoundEncoded | PostNotFoundEncoded | TargetNotFoundEncoded;
    /**
     * Where the post stands (`status`) does not allow this (`action`).
     */
    409: InvalidTransitionEncoded;
    /**
     * The key or application sent more requests this minute than it may: wait `retryAfterSeconds` (the `Retry-After` header), then send again. Nothing was done. `RateLimit-Limit`, `RateLimit-Remaining` and `RateLimit-Reset` on every answer say where the caller stands.
     */
    429: RateLimitedEncoded;
};
export type PostsConfirmTargetError = PostsConfirmTargetErrors[keyof PostsConfirmTargetErrors];
export type PostsConfirmTargetResponses = {
    /**
     * Post
     */
    200: Post;
};
export type PostsConfirmTargetResponse = PostsConfirmTargetResponses[keyof PostsConfirmTargetResponses];
export type PostsDropTargetData = {
    body?: never;
    headers?: {
        /**
         * The workspace the request acts in. An API key acts in its own workspace, so it may leave this out.
         */
        'peal-workspace'?: string;
        /**
         * Any string of 1 to 255 characters the client draws once per change it means to make. Sent again with the same request within 30 days, the change applies once and the first answer comes back; sent with another request, it is refused (`idempotency_key_reused`) where the request creates something. The webhooks routes differ, as their descriptions say: a create under a key that made an endpoint is refused (`webhook_already_created`), with no expiry, since a secret is never shown twice; a rotation draws a new secret each time; a change applies again alike.
         */
        'idempotency-key'?: string;
    };
    path: {
        postId: string;
        targetId: string;
    };
    query?: never;
    url: '/api/v1/posts/{postId}/targets/{targetId}';
};
export type PostsDropTargetErrors = {
    /**
     * The request does not match what the endpoint takes: `issues` lists what was wrong, each with its place in the request (`path`, `query`, `headers` or `body`, then the field), and `field` names the first. Reading may stop at the first problem. Nothing was done.
     */
    400: InvalidRequestEncoded;
    /**
     * Send an API key as a bearer token, or sign in: the request has no valid credentials.
     */
    401: UnauthenticatedEncoded;
    /**
     * The credentials are valid but do not allow this: `permission` names what the caller's role, key or token lacks, or `reason` says why.
     */
    403: ForbiddenEncoded;
    /**
     * No workspace has this id, or you are not a member of it: both are answered alike. Check the `Peal-Workspace` header. | No post of the workspace has this id. | The post has no target with this id.
     */
    404: WorkspaceNotFoundEncoded | PostNotFoundEncoded | TargetNotFoundEncoded;
    /**
     * Where the post stands (`status`) does not allow this (`action`). | The post would go out nowhere: cancel it instead.
     */
    409: InvalidTransitionEncoded | LastTargetLeftEncoded;
    /**
     * The key or application sent more requests this minute than it may: wait `retryAfterSeconds` (the `Retry-After` header), then send again. Nothing was done. `RateLimit-Limit`, `RateLimit-Remaining` and `RateLimit-Reset` on every answer say where the caller stands.
     */
    429: RateLimitedEncoded;
};
export type PostsDropTargetError = PostsDropTargetErrors[keyof PostsDropTargetErrors];
export type PostsDropTargetResponses = {
    /**
     * Post
     */
    200: Post;
};
export type PostsDropTargetResponse = PostsDropTargetResponses[keyof PostsDropTargetResponses];
export type PostsEditLiveData = {
    body: LiveEdit;
    headers?: {
        /**
         * The workspace the request acts in. An API key acts in its own workspace, so it may leave this out.
         */
        'peal-workspace'?: string;
        /**
         * Any string of 1 to 255 characters the client draws once per change it means to make. Sent again with the same request within 30 days, the change applies once and the first answer comes back; sent with another request, it is refused (`idempotency_key_reused`) where the request creates something. The webhooks routes differ, as their descriptions say: a create under a key that made an endpoint is refused (`webhook_already_created`), with no expiry, since a secret is never shown twice; a rotation draws a new secret each time; a change applies again alike.
         */
        'idempotency-key'?: string;
    };
    path: {
        postId: string;
        targetId: string;
    };
    query?: never;
    url: '/api/v1/posts/{postId}/targets/{targetId}/edit';
};
export type PostsEditLiveErrors = {
    /**
     * The request does not match what the endpoint takes: `issues` lists what was wrong, each with its place in the request (`path`, `query`, `headers` or `body`, then the field), and `field` names the first. Reading may stop at the first problem. Nothing was done.
     */
    400: InvalidRequestEncoded;
    /**
     * Send an API key as a bearer token, or sign in: the request has no valid credentials.
     */
    401: UnauthenticatedEncoded;
    /**
     * The credentials are valid but do not allow this: `permission` names what the caller's role, key or token lacks, or `reason` says why.
     */
    403: ForbiddenEncoded;
    /**
     * No workspace has this id, or you are not a member of it: both are answered alike. Check the `Peal-Workspace` header. | No post of the workspace has this id. | The post has no target with this id.
     */
    404: WorkspaceNotFoundEncoded | PostNotFoundEncoded | TargetNotFoundEncoded;
    /**
     * The live post cannot be changed on this social account now: `reason` says why.
     */
    409: NotChangeableEncoded;
    /**
     * What the post says breaks the rules of a platform it goes to: `violations` lists each rule, with the part and the social account.
     */
    422: ContentRejectedEncoded;
    /**
     * The key or application sent more requests this minute than it may: wait `retryAfterSeconds` (the `Retry-After` header), then send again. Nothing was done. `RateLimit-Limit`, `RateLimit-Remaining` and `RateLimit-Reset` on every answer say where the caller stands.
     */
    429: RateLimitedEncoded;
};
export type PostsEditLiveError = PostsEditLiveErrors[keyof PostsEditLiveErrors];
export type PostsEditLiveResponses = {
    /**
     * Post
     */
    200: Post;
};
export type PostsEditLiveResponse = PostsEditLiveResponses[keyof PostsEditLiveResponses];
export type PostsUnpublishData = {
    body?: never;
    headers?: {
        /**
         * The workspace the request acts in. An API key acts in its own workspace, so it may leave this out.
         */
        'peal-workspace'?: string;
        /**
         * Any string of 1 to 255 characters the client draws once per change it means to make. Sent again with the same request within 30 days, the change applies once and the first answer comes back; sent with another request, it is refused (`idempotency_key_reused`) where the request creates something. The webhooks routes differ, as their descriptions say: a create under a key that made an endpoint is refused (`webhook_already_created`), with no expiry, since a secret is never shown twice; a rotation draws a new secret each time; a change applies again alike.
         */
        'idempotency-key'?: string;
    };
    path: {
        postId: string;
        targetId: string;
    };
    query?: never;
    url: '/api/v1/posts/{postId}/targets/{targetId}/unpublish';
};
export type PostsUnpublishErrors = {
    /**
     * The request does not match what the endpoint takes: `issues` lists what was wrong, each with its place in the request (`path`, `query`, `headers` or `body`, then the field), and `field` names the first. Reading may stop at the first problem. Nothing was done.
     */
    400: InvalidRequestEncoded;
    /**
     * Send an API key as a bearer token, or sign in: the request has no valid credentials.
     */
    401: UnauthenticatedEncoded;
    /**
     * The credentials are valid but do not allow this: `permission` names what the caller's role, key or token lacks, or `reason` says why.
     */
    403: ForbiddenEncoded;
    /**
     * No workspace has this id, or you are not a member of it: both are answered alike. Check the `Peal-Workspace` header. | No post of the workspace has this id. | The post has no target with this id.
     */
    404: WorkspaceNotFoundEncoded | PostNotFoundEncoded | TargetNotFoundEncoded;
    /**
     * The live post cannot be changed on this social account now: `reason` says why.
     */
    409: NotChangeableEncoded;
    /**
     * The key or application sent more requests this minute than it may: wait `retryAfterSeconds` (the `Retry-After` header), then send again. Nothing was done. `RateLimit-Limit`, `RateLimit-Remaining` and `RateLimit-Reset` on every answer say where the caller stands.
     */
    429: RateLimitedEncoded;
};
export type PostsUnpublishError = PostsUnpublishErrors[keyof PostsUnpublishErrors];
export type PostsUnpublishResponses = {
    /**
     * Post
     */
    200: Post;
};
export type PostsUnpublishResponse = PostsUnpublishResponses[keyof PostsUnpublishResponses];
export type PostsUnpinTargetData = {
    body?: never;
    headers?: {
        /**
         * The workspace the request acts in. An API key acts in its own workspace, so it may leave this out.
         */
        'peal-workspace'?: string;
        /**
         * Any string of 1 to 255 characters the client draws once per change it means to make. Sent again with the same request within 30 days, the change applies once and the first answer comes back; sent with another request, it is refused (`idempotency_key_reused`) where the request creates something. The webhooks routes differ, as their descriptions say: a create under a key that made an endpoint is refused (`webhook_already_created`), with no expiry, since a secret is never shown twice; a rotation draws a new secret each time; a change applies again alike.
         */
        'idempotency-key'?: string;
    };
    path: {
        postId: string;
        targetId: string;
    };
    query?: never;
    url: '/api/v1/posts/{postId}/targets/{targetId}/pin';
};
export type PostsUnpinTargetErrors = {
    /**
     * The request does not match what the endpoint takes: `issues` lists what was wrong, each with its place in the request (`path`, `query`, `headers` or `body`, then the field), and `field` names the first. Reading may stop at the first problem. Nothing was done.
     */
    400: InvalidRequestEncoded;
    /**
     * Send an API key as a bearer token, or sign in: the request has no valid credentials.
     */
    401: UnauthenticatedEncoded;
    /**
     * The credentials are valid but do not allow this: `permission` names what the caller's role, key or token lacks, or `reason` says why.
     */
    403: ForbiddenEncoded;
    /**
     * No workspace has this id, or you are not a member of it: both are answered alike. Check the `Peal-Workspace` header. | No post of the workspace has this id. | The post has no target with this id.
     */
    404: WorkspaceNotFoundEncoded | PostNotFoundEncoded | TargetNotFoundEncoded;
    /**
     * The live post cannot be changed on this social account now: `reason` says why.
     */
    409: NotChangeableEncoded;
    /**
     * The key or application sent more requests this minute than it may: wait `retryAfterSeconds` (the `Retry-After` header), then send again. Nothing was done. `RateLimit-Limit`, `RateLimit-Remaining` and `RateLimit-Reset` on every answer say where the caller stands.
     */
    429: RateLimitedEncoded;
};
export type PostsUnpinTargetError = PostsUnpinTargetErrors[keyof PostsUnpinTargetErrors];
export type PostsUnpinTargetResponses = {
    /**
     * Post
     */
    200: Post;
};
export type PostsUnpinTargetResponse = PostsUnpinTargetResponses[keyof PostsUnpinTargetResponses];
export type PostsPinTargetData = {
    body?: never;
    headers?: {
        /**
         * The workspace the request acts in. An API key acts in its own workspace, so it may leave this out.
         */
        'peal-workspace'?: string;
        /**
         * Any string of 1 to 255 characters the client draws once per change it means to make. Sent again with the same request within 30 days, the change applies once and the first answer comes back; sent with another request, it is refused (`idempotency_key_reused`) where the request creates something. The webhooks routes differ, as their descriptions say: a create under a key that made an endpoint is refused (`webhook_already_created`), with no expiry, since a secret is never shown twice; a rotation draws a new secret each time; a change applies again alike.
         */
        'idempotency-key'?: string;
    };
    path: {
        postId: string;
        targetId: string;
    };
    query?: never;
    url: '/api/v1/posts/{postId}/targets/{targetId}/pin';
};
export type PostsPinTargetErrors = {
    /**
     * The request does not match what the endpoint takes: `issues` lists what was wrong, each with its place in the request (`path`, `query`, `headers` or `body`, then the field), and `field` names the first. Reading may stop at the first problem. Nothing was done.
     */
    400: InvalidRequestEncoded;
    /**
     * Send an API key as a bearer token, or sign in: the request has no valid credentials.
     */
    401: UnauthenticatedEncoded;
    /**
     * The credentials are valid but do not allow this: `permission` names what the caller's role, key or token lacks, or `reason` says why.
     */
    403: ForbiddenEncoded;
    /**
     * No workspace has this id, or you are not a member of it: both are answered alike. Check the `Peal-Workspace` header. | No post of the workspace has this id. | The post has no target with this id.
     */
    404: WorkspaceNotFoundEncoded | PostNotFoundEncoded | TargetNotFoundEncoded;
    /**
     * The live post cannot be changed on this social account now: `reason` says why.
     */
    409: NotChangeableEncoded;
    /**
     * The key or application sent more requests this minute than it may: wait `retryAfterSeconds` (the `Retry-After` header), then send again. Nothing was done. `RateLimit-Limit`, `RateLimit-Remaining` and `RateLimit-Reset` on every answer say where the caller stands.
     */
    429: RateLimitedEncoded;
};
export type PostsPinTargetError = PostsPinTargetErrors[keyof PostsPinTargetErrors];
export type PostsPinTargetResponses = {
    /**
     * Post
     */
    200: Post;
};
export type PostsPinTargetResponse = PostsPinTargetResponses[keyof PostsPinTargetResponses];
export type PostsSetCommentsEnabledData = {
    body: CommentsEnabled;
    headers?: {
        /**
         * The workspace the request acts in. An API key acts in its own workspace, so it may leave this out.
         */
        'peal-workspace'?: string;
        /**
         * Any string of 1 to 255 characters the client draws once per change it means to make. Sent again with the same request within 30 days, the change applies once and the first answer comes back; sent with another request, it is refused (`idempotency_key_reused`) where the request creates something. The webhooks routes differ, as their descriptions say: a create under a key that made an endpoint is refused (`webhook_already_created`), with no expiry, since a secret is never shown twice; a rotation draws a new secret each time; a change applies again alike.
         */
        'idempotency-key'?: string;
    };
    path: {
        postId: string;
        targetId: string;
    };
    query?: never;
    url: '/api/v1/posts/{postId}/targets/{targetId}/comments-enabled';
};
export type PostsSetCommentsEnabledErrors = {
    /**
     * The request does not match what the endpoint takes: `issues` lists what was wrong, each with its place in the request (`path`, `query`, `headers` or `body`, then the field), and `field` names the first. Reading may stop at the first problem. Nothing was done.
     */
    400: InvalidRequestEncoded;
    /**
     * Send an API key as a bearer token, or sign in: the request has no valid credentials.
     */
    401: UnauthenticatedEncoded;
    /**
     * The credentials are valid but do not allow this: `permission` names what the caller's role, key or token lacks, or `reason` says why.
     */
    403: ForbiddenEncoded;
    /**
     * No workspace has this id, or you are not a member of it: both are answered alike. Check the `Peal-Workspace` header. | No post of the workspace has this id. | The post has no target with this id.
     */
    404: WorkspaceNotFoundEncoded | PostNotFoundEncoded | TargetNotFoundEncoded;
    /**
     * The live post cannot be changed on this social account now: `reason` says why.
     */
    409: NotChangeableEncoded;
    /**
     * The key or application sent more requests this minute than it may: wait `retryAfterSeconds` (the `Retry-After` header), then send again. Nothing was done. `RateLimit-Limit`, `RateLimit-Remaining` and `RateLimit-Reset` on every answer say where the caller stands.
     */
    429: RateLimitedEncoded;
};
export type PostsSetCommentsEnabledError = PostsSetCommentsEnabledErrors[keyof PostsSetCommentsEnabledErrors];
export type PostsSetCommentsEnabledResponses = {
    /**
     * Post
     */
    200: Post;
};
export type PostsSetCommentsEnabledResponse = PostsSetCommentsEnabledResponses[keyof PostsSetCommentsEnabledResponses];
export type PostsUpdateTargetMetadataData = {
    body: TargetMetadataUpdate;
    headers?: {
        /**
         * The workspace the request acts in. An API key acts in its own workspace, so it may leave this out.
         */
        'peal-workspace'?: string;
        /**
         * Any string of 1 to 255 characters the client draws once per change it means to make. Sent again with the same request within 30 days, the change applies once and the first answer comes back; sent with another request, it is refused (`idempotency_key_reused`) where the request creates something. The webhooks routes differ, as their descriptions say: a create under a key that made an endpoint is refused (`webhook_already_created`), with no expiry, since a secret is never shown twice; a rotation draws a new secret each time; a change applies again alike.
         */
        'idempotency-key'?: string;
    };
    path: {
        postId: string;
        targetId: string;
    };
    query?: never;
    url: '/api/v1/posts/{postId}/targets/{targetId}/metadata';
};
export type PostsUpdateTargetMetadataErrors = {
    /**
     * The request does not match what the endpoint takes: `issues` lists what was wrong, each with its place in the request (`path`, `query`, `headers` or `body`, then the field), and `field` names the first. Reading may stop at the first problem. Nothing was done.
     */
    400: InvalidRequestEncoded;
    /**
     * Send an API key as a bearer token, or sign in: the request has no valid credentials.
     */
    401: UnauthenticatedEncoded;
    /**
     * The credentials are valid but do not allow this: `permission` names what the caller's role, key or token lacks, or `reason` says why.
     */
    403: ForbiddenEncoded;
    /**
     * No workspace has this id, or you are not a member of it: both are answered alike. Check the `Peal-Workspace` header. | No post of the workspace has this id. | The post has no target with this id.
     */
    404: WorkspaceNotFoundEncoded | PostNotFoundEncoded | TargetNotFoundEncoded;
    /**
     * The live post cannot be changed on this social account now: `reason` says why.
     */
    409: NotChangeableEncoded;
    /**
     * The key or application sent more requests this minute than it may: wait `retryAfterSeconds` (the `Retry-After` header), then send again. Nothing was done. `RateLimit-Limit`, `RateLimit-Remaining` and `RateLimit-Reset` on every answer say where the caller stands.
     */
    429: RateLimitedEncoded;
};
export type PostsUpdateTargetMetadataError = PostsUpdateTargetMetadataErrors[keyof PostsUpdateTargetMetadataErrors];
export type PostsUpdateTargetMetadataResponses = {
    /**
     * Post
     */
    200: Post;
};
export type PostsUpdateTargetMetadataResponse = PostsUpdateTargetMetadataResponses[keyof PostsUpdateTargetMetadataResponses];
export type PostsApproveData = {
    body: ApprovalDecision;
    headers?: {
        /**
         * The workspace the request acts in. An API key acts in its own workspace, so it may leave this out.
         */
        'peal-workspace'?: string;
        /**
         * Any string of 1 to 255 characters the client draws once per change it means to make. Sent again with the same request within 30 days, the change applies once and the first answer comes back; sent with another request, it is refused (`idempotency_key_reused`) where the request creates something. The webhooks routes differ, as their descriptions say: a create under a key that made an endpoint is refused (`webhook_already_created`), with no expiry, since a secret is never shown twice; a rotation draws a new secret each time; a change applies again alike.
         */
        'idempotency-key'?: string;
    };
    path: {
        postId: string;
    };
    query?: never;
    url: '/api/v1/posts/{postId}/approve';
};
export type PostsApproveErrors = {
    /**
     * The request does not match what the endpoint takes: `issues` lists what was wrong, each with its place in the request (`path`, `query`, `headers` or `body`, then the field), and `field` names the first. Reading may stop at the first problem. Nothing was done.
     */
    400: InvalidRequestEncoded;
    /**
     * Send an API key as a bearer token, or sign in: the request has no valid credentials.
     */
    401: UnauthenticatedEncoded;
    /**
     * The workspace's plan has no room for this post: its month's posts are used up (`monthFull`), or it holds more social accounts or members than it pays for (`overPlan`).
     */
    402: PlanLimitReachedEncoded;
    /**
     * The credentials are valid but do not allow this: `permission` names what the caller's role, key or token lacks, or `reason` says why.
     */
    403: ForbiddenEncoded;
    /**
     * No workspace has this id, or you are not a member of it: both are answered alike. Check the `Peal-Workspace` header. | No post of the workspace has this id.
     */
    404: WorkspaceNotFoundEncoded | PostNotFoundEncoded;
    /**
     * The post or its approval request changed since it was read. Read it again.
     */
    409: ApprovalChangedEncoded;
    /**
     * The key or application sent more requests this minute than it may: wait `retryAfterSeconds` (the `Retry-After` header), then send again. Nothing was done. `RateLimit-Limit`, `RateLimit-Remaining` and `RateLimit-Reset` on every answer say where the caller stands.
     */
    429: RateLimitedEncoded;
};
export type PostsApproveError = PostsApproveErrors[keyof PostsApproveErrors];
export type PostsApproveResponses = {
    /**
     * Post
     */
    200: Post;
};
export type PostsApproveResponse = PostsApproveResponses[keyof PostsApproveResponses];
export type PostsRejectData = {
    body: ApprovalDecision;
    headers?: {
        /**
         * The workspace the request acts in. An API key acts in its own workspace, so it may leave this out.
         */
        'peal-workspace'?: string;
        /**
         * Any string of 1 to 255 characters the client draws once per change it means to make. Sent again with the same request within 30 days, the change applies once and the first answer comes back; sent with another request, it is refused (`idempotency_key_reused`) where the request creates something. The webhooks routes differ, as their descriptions say: a create under a key that made an endpoint is refused (`webhook_already_created`), with no expiry, since a secret is never shown twice; a rotation draws a new secret each time; a change applies again alike.
         */
        'idempotency-key'?: string;
    };
    path: {
        postId: string;
    };
    query?: never;
    url: '/api/v1/posts/{postId}/reject';
};
export type PostsRejectErrors = {
    /**
     * The request does not match what the endpoint takes: `issues` lists what was wrong, each with its place in the request (`path`, `query`, `headers` or `body`, then the field), and `field` names the first. Reading may stop at the first problem. Nothing was done.
     */
    400: InvalidRequestEncoded;
    /**
     * Send an API key as a bearer token, or sign in: the request has no valid credentials.
     */
    401: UnauthenticatedEncoded;
    /**
     * The credentials are valid but do not allow this: `permission` names what the caller's role, key or token lacks, or `reason` says why.
     */
    403: ForbiddenEncoded;
    /**
     * No workspace has this id, or you are not a member of it: both are answered alike. Check the `Peal-Workspace` header. | No post of the workspace has this id.
     */
    404: WorkspaceNotFoundEncoded | PostNotFoundEncoded;
    /**
     * The post or its approval request changed since it was read. Read it again.
     */
    409: ApprovalChangedEncoded;
    /**
     * The key or application sent more requests this minute than it may: wait `retryAfterSeconds` (the `Retry-After` header), then send again. Nothing was done. `RateLimit-Limit`, `RateLimit-Remaining` and `RateLimit-Reset` on every answer say where the caller stands.
     */
    429: RateLimitedEncoded;
};
export type PostsRejectError = PostsRejectErrors[keyof PostsRejectErrors];
export type PostsRejectResponses = {
    /**
     * Post
     */
    200: Post;
};
export type PostsRejectResponse = PostsRejectResponses[keyof PostsRejectResponses];
export type ValidatePostData = {
    body: ValidatePost;
    headers?: {
        /**
         * The workspace the request acts in. An API key acts in its own workspace, so it may leave this out.
         */
        'peal-workspace'?: string;
        /**
         * Any string of 1 to 255 characters the client draws once per change it means to make. Sent again with the same request within 30 days, the change applies once and the first answer comes back; sent with another request, it is refused (`idempotency_key_reused`) where the request creates something. The webhooks routes differ, as their descriptions say: a create under a key that made an endpoint is refused (`webhook_already_created`), with no expiry, since a secret is never shown twice; a rotation draws a new secret each time; a change applies again alike.
         */
        'idempotency-key'?: string;
    };
    path?: never;
    query?: never;
    url: '/api/v1/validate/post';
};
export type ValidatePostErrors = {
    /**
     * The request does not match what the endpoint takes: `issues` lists what was wrong, each with its place in the request (`path`, `query`, `headers` or `body`, then the field), and `field` names the first. Reading may stop at the first problem. Nothing was done.
     */
    400: InvalidRequestEncoded;
    /**
     * Send an API key as a bearer token, or sign in: the request has no valid credentials.
     */
    401: UnauthenticatedEncoded;
    /**
     * The credentials are valid but do not allow this: `permission` names what the caller's role, key or token lacks, or `reason` says why.
     */
    403: ForbiddenEncoded;
    /**
     * No workspace has this id, or you are not a member of it: both are answered alike. Check the `Peal-Workspace` header.
     */
    404: WorkspaceNotFoundEncoded;
    /**
     * The key or application sent more requests this minute than it may: wait `retryAfterSeconds` (the `Retry-After` header), then send again. Nothing was done. `RateLimit-Limit`, `RateLimit-Remaining` and `RateLimit-Reset` on every answer say where the caller stands.
     */
    429: RateLimitedEncoded;
};
export type ValidatePostError = ValidatePostErrors[keyof ValidatePostErrors];
export type ValidatePostResponses = {
    /**
     * PostValidation
     */
    200: PostValidation;
};
export type ValidatePostResponse = ValidatePostResponses[keyof ValidatePostResponses];
export type ValidatePostLengthData = {
    body: ValidatePostLength;
    headers?: {
        /**
         * The workspace the request acts in. An API key acts in its own workspace, so it may leave this out.
         */
        'peal-workspace'?: string;
        /**
         * Any string of 1 to 255 characters the client draws once per change it means to make. Sent again with the same request within 30 days, the change applies once and the first answer comes back; sent with another request, it is refused (`idempotency_key_reused`) where the request creates something. The webhooks routes differ, as their descriptions say: a create under a key that made an endpoint is refused (`webhook_already_created`), with no expiry, since a secret is never shown twice; a rotation draws a new secret each time; a change applies again alike.
         */
        'idempotency-key'?: string;
    };
    path?: never;
    query?: never;
    url: '/api/v1/validate/post-length';
};
export type ValidatePostLengthErrors = {
    /**
     * The request does not match what the endpoint takes: `issues` lists what was wrong, each with its place in the request (`path`, `query`, `headers` or `body`, then the field), and `field` names the first. Reading may stop at the first problem. Nothing was done.
     */
    400: InvalidRequestEncoded;
    /**
     * Send an API key as a bearer token, or sign in: the request has no valid credentials.
     */
    401: UnauthenticatedEncoded;
    /**
     * The credentials are valid but do not allow this: `permission` names what the caller's role, key or token lacks, or `reason` says why.
     */
    403: ForbiddenEncoded;
    /**
     * No workspace has this id, or you are not a member of it: both are answered alike. Check the `Peal-Workspace` header.
     */
    404: WorkspaceNotFoundEncoded;
    /**
     * The key or application sent more requests this minute than it may: wait `retryAfterSeconds` (the `Retry-After` header), then send again. Nothing was done. `RateLimit-Limit`, `RateLimit-Remaining` and `RateLimit-Reset` on every answer say where the caller stands.
     */
    429: RateLimitedEncoded;
};
export type ValidatePostLengthError = ValidatePostLengthErrors[keyof ValidatePostLengthErrors];
export type ValidatePostLengthResponses = {
    /**
     * PostLengthValidation
     */
    200: PostLengthValidation;
};
export type ValidatePostLengthResponse = ValidatePostLengthResponses[keyof ValidatePostLengthResponses];
export type ValidateMediaData = {
    body: ValidateMedia;
    headers?: {
        /**
         * The workspace the request acts in. An API key acts in its own workspace, so it may leave this out.
         */
        'peal-workspace'?: string;
        /**
         * Any string of 1 to 255 characters the client draws once per change it means to make. Sent again with the same request within 30 days, the change applies once and the first answer comes back; sent with another request, it is refused (`idempotency_key_reused`) where the request creates something. The webhooks routes differ, as their descriptions say: a create under a key that made an endpoint is refused (`webhook_already_created`), with no expiry, since a secret is never shown twice; a rotation draws a new secret each time; a change applies again alike.
         */
        'idempotency-key'?: string;
    };
    path?: never;
    query?: never;
    url: '/api/v1/validate/media';
};
export type ValidateMediaErrors = {
    /**
     * The request does not match what the endpoint takes: `issues` lists what was wrong, each with its place in the request (`path`, `query`, `headers` or `body`, then the field), and `field` names the first. Reading may stop at the first problem. Nothing was done.
     */
    400: InvalidRequestEncoded;
    /**
     * Send an API key as a bearer token, or sign in: the request has no valid credentials.
     */
    401: UnauthenticatedEncoded;
    /**
     * The credentials are valid but do not allow this: `permission` names what the caller's role, key or token lacks, or `reason` says why.
     */
    403: ForbiddenEncoded;
    /**
     * No workspace has this id, or you are not a member of it: both are answered alike. Check the `Peal-Workspace` header. | No file of the workspace has this id.
     */
    404: WorkspaceNotFoundEncoded | MediaNotFoundEncoded;
    /**
     * Peal does not store files of this content type.
     */
    415: UnsupportedMediaTypeEncoded;
    /**
     * The file could not be fetched from its address: `reason` says why. Peal fetches public HTTPS addresses only, follows no redirect to a private one, and stops past the size the file's kind takes.
     */
    422: ImportFailedEncoded;
    /**
     * The key or application sent more requests this minute than it may: wait `retryAfterSeconds` (the `Retry-After` header), then send again. Nothing was done. `RateLimit-Limit`, `RateLimit-Remaining` and `RateLimit-Reset` on every answer say where the caller stands.
     */
    429: RateLimitedEncoded;
};
export type ValidateMediaError = ValidateMediaErrors[keyof ValidateMediaErrors];
export type ValidateMediaResponses = {
    /**
     * MediaValidation
     */
    200: MediaValidation;
};
export type ValidateMediaResponse = ValidateMediaResponses[keyof ValidateMediaResponses];
export type ApprovalsGetData = {
    body?: never;
    headers?: {
        /**
         * The workspace the request acts in. An API key acts in its own workspace, so it may leave this out.
         */
        'peal-workspace'?: string;
    };
    path?: never;
    query?: never;
    url: '/api/v1/approval-settings';
};
export type ApprovalsGetErrors = {
    /**
     * The request does not match what the endpoint takes: `issues` lists what was wrong, each with its place in the request (`path`, `query`, `headers` or `body`, then the field), and `field` names the first. Reading may stop at the first problem. Nothing was done.
     */
    400: InvalidRequestEncoded;
    /**
     * Send an API key as a bearer token, or sign in: the request has no valid credentials.
     */
    401: UnauthenticatedEncoded;
    /**
     * The credentials are valid but do not allow this: `permission` names what the caller's role, key or token lacks, or `reason` says why.
     */
    403: ForbiddenEncoded;
    /**
     * No workspace has this id, or you are not a member of it: both are answered alike. Check the `Peal-Workspace` header.
     */
    404: WorkspaceNotFoundEncoded;
    /**
     * The key or application sent more requests this minute than it may: wait `retryAfterSeconds` (the `Retry-After` header), then send again. Nothing was done. `RateLimit-Limit`, `RateLimit-Remaining` and `RateLimit-Reset` on every answer say where the caller stands.
     */
    429: RateLimitedEncoded;
};
export type ApprovalsGetError = ApprovalsGetErrors[keyof ApprovalsGetErrors];
export type ApprovalsGetResponses = {
    /**
     * ApprovalSettings
     */
    200: ApprovalSettings;
};
export type ApprovalsGetResponse = ApprovalsGetResponses[keyof ApprovalsGetResponses];
export type ApprovalsSetData = {
    body: ApprovalSettings;
    headers?: {
        /**
         * The workspace the request acts in. An API key acts in its own workspace, so it may leave this out.
         */
        'peal-workspace'?: string;
        /**
         * Any string of 1 to 255 characters the client draws once per change it means to make. Sent again with the same request within 30 days, the change applies once and the first answer comes back; sent with another request, it is refused (`idempotency_key_reused`) where the request creates something. The webhooks routes differ, as their descriptions say: a create under a key that made an endpoint is refused (`webhook_already_created`), with no expiry, since a secret is never shown twice; a rotation draws a new secret each time; a change applies again alike.
         */
        'idempotency-key'?: string;
    };
    path?: never;
    query?: never;
    url: '/api/v1/approval-settings';
};
export type ApprovalsSetErrors = {
    /**
     * The request does not match what the endpoint takes: `issues` lists what was wrong, each with its place in the request (`path`, `query`, `headers` or `body`, then the field), and `field` names the first. Reading may stop at the first problem. Nothing was done.
     */
    400: InvalidRequestEncoded;
    /**
     * Send an API key as a bearer token, or sign in: the request has no valid credentials.
     */
    401: UnauthenticatedEncoded;
    /**
     * The credentials are valid but do not allow this: `permission` names what the caller's role, key or token lacks, or `reason` says why.
     */
    403: ForbiddenEncoded;
    /**
     * No workspace has this id, or you are not a member of it: both are answered alike. Check the `Peal-Workspace` header.
     */
    404: WorkspaceNotFoundEncoded;
    /**
     * The key or application sent more requests this minute than it may: wait `retryAfterSeconds` (the `Retry-After` header), then send again. Nothing was done. `RateLimit-Limit`, `RateLimit-Remaining` and `RateLimit-Reset` on every answer say where the caller stands.
     */
    429: RateLimitedEncoded;
};
export type ApprovalsSetError = ApprovalsSetErrors[keyof ApprovalsSetErrors];
export type ApprovalsSetResponses = {
    /**
     * ApprovalSettings
     */
    200: ApprovalSettings;
};
export type ApprovalsSetResponse = ApprovalsSetResponses[keyof ApprovalsSetResponses];
export type PendingApprovalsListData = {
    body?: never;
    headers?: {
        /**
         * The workspace the request acts in. An API key acts in its own workspace, so it may leave this out.
         */
        'peal-workspace'?: string;
    };
    path?: never;
    query?: {
        /**
         * The `nextCursor` of the page before, as given. Leave it out for the first page.
         */
        cursor?: string;
        limit?: string;
    };
    url: '/api/v1/approvals';
};
export type PendingApprovalsListErrors = {
    /**
     * The cursor is not one this list gave. Start again from the first page. | The request does not match what the endpoint takes: `issues` lists what was wrong, each with its place in the request (`path`, `query`, `headers` or `body`, then the field), and `field` names the first. Reading may stop at the first problem. Nothing was done.
     */
    400: InvalidCursorEncoded | InvalidRequestEncoded;
    /**
     * Send an API key as a bearer token, or sign in: the request has no valid credentials.
     */
    401: UnauthenticatedEncoded;
    /**
     * The credentials are valid but do not allow this: `permission` names what the caller's role, key or token lacks, or `reason` says why.
     */
    403: ForbiddenEncoded;
    /**
     * No workspace has this id, or you are not a member of it: both are answered alike. Check the `Peal-Workspace` header.
     */
    404: WorkspaceNotFoundEncoded;
    /**
     * The key or application sent more requests this minute than it may: wait `retryAfterSeconds` (the `Retry-After` header), then send again. Nothing was done. `RateLimit-Limit`, `RateLimit-Remaining` and `RateLimit-Reset` on every answer say where the caller stands.
     */
    429: RateLimitedEncoded;
};
export type PendingApprovalsListError = PendingApprovalsListErrors[keyof PendingApprovalsListErrors];
export type PendingApprovalsListResponses = {
    /**
     * PostPage
     */
    200: PostPage;
};
export type PendingApprovalsListResponse = PendingApprovalsListResponses[keyof PendingApprovalsListResponses];
export type QueuesListData = {
    body?: never;
    headers?: {
        /**
         * The workspace the request acts in. An API key acts in its own workspace, so it may leave this out.
         */
        'peal-workspace'?: string;
    };
    path?: never;
    query?: never;
    url: '/api/v1/queues';
};
export type QueuesListErrors = {
    /**
     * The request does not match what the endpoint takes: `issues` lists what was wrong, each with its place in the request (`path`, `query`, `headers` or `body`, then the field), and `field` names the first. Reading may stop at the first problem. Nothing was done.
     */
    400: InvalidRequestEncoded;
    /**
     * Send an API key as a bearer token, or sign in: the request has no valid credentials.
     */
    401: UnauthenticatedEncoded;
    /**
     * The credentials are valid but do not allow this: `permission` names what the caller's role, key or token lacks, or `reason` says why.
     */
    403: ForbiddenEncoded;
    /**
     * No workspace has this id, or you are not a member of it: both are answered alike. Check the `Peal-Workspace` header.
     */
    404: WorkspaceNotFoundEncoded;
    /**
     * The key or application sent more requests this minute than it may: wait `retryAfterSeconds` (the `Retry-After` header), then send again. Nothing was done. `RateLimit-Limit`, `RateLimit-Remaining` and `RateLimit-Reset` on every answer say where the caller stands.
     */
    429: RateLimitedEncoded;
};
export type QueuesListError = QueuesListErrors[keyof QueuesListErrors];
export type QueuesListResponses = {
    /**
     * QueueList
     */
    200: QueueList;
};
export type QueuesListResponse = QueuesListResponses[keyof QueuesListResponses];
export type QueuesCreateData = {
    body: WriteQueue;
    headers?: {
        /**
         * The workspace the request acts in. An API key acts in its own workspace, so it may leave this out.
         */
        'peal-workspace'?: string;
        /**
         * Any string of 1 to 255 characters the client draws once per change it means to make. Sent again with the same request within 30 days, the change applies once and the first answer comes back; sent with another request, it is refused (`idempotency_key_reused`) where the request creates something. The webhooks routes differ, as their descriptions say: a create under a key that made an endpoint is refused (`webhook_already_created`), with no expiry, since a secret is never shown twice; a rotation draws a new secret each time; a change applies again alike.
         */
        'idempotency-key'?: string;
    };
    path?: never;
    query?: never;
    url: '/api/v1/queues';
};
export type QueuesCreateErrors = {
    /**
     * The request does not match what the endpoint takes: `issues` lists what was wrong, each with its place in the request (`path`, `query`, `headers` or `body`, then the field), and `field` names the first. Reading may stop at the first problem. Nothing was done.
     */
    400: InvalidRequestEncoded;
    /**
     * Send an API key as a bearer token, or sign in: the request has no valid credentials.
     */
    401: UnauthenticatedEncoded;
    /**
     * The credentials are valid but do not allow this: `permission` names what the caller's role, key or token lacks, or `reason` says why.
     */
    403: ForbiddenEncoded;
    /**
     * No workspace has this id, or you are not a member of it: both are answered alike. Check the `Peal-Workspace` header.
     */
    404: WorkspaceNotFoundEncoded;
    /**
     * The `Idempotency-Key` was sent before with another request: nothing was made. Send a new request under a new key. | Another of the workspace's things of this kind has this name, whatever its case. | The workspace keeps as many of these as it may (`maximum`): remove one first.
     */
    409: IdempotencyKeyReusedEncoded | NameInUseEncoded | LimitReachedEncoded;
    /**
     * The key or application sent more requests this minute than it may: wait `retryAfterSeconds` (the `Retry-After` header), then send again. Nothing was done. `RateLimit-Limit`, `RateLimit-Remaining` and `RateLimit-Reset` on every answer say where the caller stands.
     */
    429: RateLimitedEncoded;
};
export type QueuesCreateError = QueuesCreateErrors[keyof QueuesCreateErrors];
export type QueuesCreateResponses = {
    /**
     * Queue
     */
    200: Queue;
};
export type QueuesCreateResponse = QueuesCreateResponses[keyof QueuesCreateResponses];
export type QueuesRemoveData = {
    body?: never;
    headers?: {
        /**
         * The workspace the request acts in. An API key acts in its own workspace, so it may leave this out.
         */
        'peal-workspace'?: string;
        /**
         * Any string of 1 to 255 characters the client draws once per change it means to make. Sent again with the same request within 30 days, the change applies once and the first answer comes back; sent with another request, it is refused (`idempotency_key_reused`) where the request creates something. The webhooks routes differ, as their descriptions say: a create under a key that made an endpoint is refused (`webhook_already_created`), with no expiry, since a secret is never shown twice; a rotation draws a new secret each time; a change applies again alike.
         */
        'idempotency-key'?: string;
    };
    path: {
        queueId: string;
    };
    query?: never;
    url: '/api/v1/queues/{queueId}';
};
export type QueuesRemoveErrors = {
    /**
     * The request does not match what the endpoint takes: `issues` lists what was wrong, each with its place in the request (`path`, `query`, `headers` or `body`, then the field), and `field` names the first. Reading may stop at the first problem. Nothing was done.
     */
    400: InvalidRequestEncoded;
    /**
     * Send an API key as a bearer token, or sign in: the request has no valid credentials.
     */
    401: UnauthenticatedEncoded;
    /**
     * The credentials are valid but do not allow this: `permission` names what the caller's role, key or token lacks, or `reason` says why.
     */
    403: ForbiddenEncoded;
    /**
     * No workspace has this id, or you are not a member of it: both are answered alike. Check the `Peal-Workspace` header. | No queue of the workspace has this id.
     */
    404: WorkspaceNotFoundEncoded | QueueNotFoundEncoded;
    /**
     * The key or application sent more requests this minute than it may: wait `retryAfterSeconds` (the `Retry-After` header), then send again. Nothing was done. `RateLimit-Limit`, `RateLimit-Remaining` and `RateLimit-Reset` on every answer say where the caller stands.
     */
    429: RateLimitedEncoded;
};
export type QueuesRemoveError = QueuesRemoveErrors[keyof QueuesRemoveErrors];
export type QueuesRemoveResponses = {
    /**
     * <No Content>
     */
    204: void;
};
export type QueuesRemoveResponse = QueuesRemoveResponses[keyof QueuesRemoveResponses];
export type QueuesGetData = {
    body?: never;
    headers?: {
        /**
         * The workspace the request acts in. An API key acts in its own workspace, so it may leave this out.
         */
        'peal-workspace'?: string;
    };
    path: {
        queueId: string;
    };
    query?: never;
    url: '/api/v1/queues/{queueId}';
};
export type QueuesGetErrors = {
    /**
     * The request does not match what the endpoint takes: `issues` lists what was wrong, each with its place in the request (`path`, `query`, `headers` or `body`, then the field), and `field` names the first. Reading may stop at the first problem. Nothing was done.
     */
    400: InvalidRequestEncoded;
    /**
     * Send an API key as a bearer token, or sign in: the request has no valid credentials.
     */
    401: UnauthenticatedEncoded;
    /**
     * The credentials are valid but do not allow this: `permission` names what the caller's role, key or token lacks, or `reason` says why.
     */
    403: ForbiddenEncoded;
    /**
     * No workspace has this id, or you are not a member of it: both are answered alike. Check the `Peal-Workspace` header. | No queue of the workspace has this id.
     */
    404: WorkspaceNotFoundEncoded | QueueNotFoundEncoded;
    /**
     * The key or application sent more requests this minute than it may: wait `retryAfterSeconds` (the `Retry-After` header), then send again. Nothing was done. `RateLimit-Limit`, `RateLimit-Remaining` and `RateLimit-Reset` on every answer say where the caller stands.
     */
    429: RateLimitedEncoded;
};
export type QueuesGetError = QueuesGetErrors[keyof QueuesGetErrors];
export type QueuesGetResponses = {
    /**
     * Queue
     */
    200: Queue;
};
export type QueuesGetResponse = QueuesGetResponses[keyof QueuesGetResponses];
export type QueuesReplaceData = {
    body: WriteQueue;
    headers?: {
        /**
         * The workspace the request acts in. An API key acts in its own workspace, so it may leave this out.
         */
        'peal-workspace'?: string;
        /**
         * Any string of 1 to 255 characters the client draws once per change it means to make. Sent again with the same request within 30 days, the change applies once and the first answer comes back; sent with another request, it is refused (`idempotency_key_reused`) where the request creates something. The webhooks routes differ, as their descriptions say: a create under a key that made an endpoint is refused (`webhook_already_created`), with no expiry, since a secret is never shown twice; a rotation draws a new secret each time; a change applies again alike.
         */
        'idempotency-key'?: string;
    };
    path: {
        queueId: string;
    };
    query?: never;
    url: '/api/v1/queues/{queueId}';
};
export type QueuesReplaceErrors = {
    /**
     * The request does not match what the endpoint takes: `issues` lists what was wrong, each with its place in the request (`path`, `query`, `headers` or `body`, then the field), and `field` names the first. Reading may stop at the first problem. Nothing was done.
     */
    400: InvalidRequestEncoded;
    /**
     * Send an API key as a bearer token, or sign in: the request has no valid credentials.
     */
    401: UnauthenticatedEncoded;
    /**
     * The credentials are valid but do not allow this: `permission` names what the caller's role, key or token lacks, or `reason` says why.
     */
    403: ForbiddenEncoded;
    /**
     * No workspace has this id, or you are not a member of it: both are answered alike. Check the `Peal-Workspace` header. | No queue of the workspace has this id.
     */
    404: WorkspaceNotFoundEncoded | QueueNotFoundEncoded;
    /**
     * Another of the workspace's things of this kind has this name, whatever its case.
     */
    409: NameInUseEncoded;
    /**
     * The key or application sent more requests this minute than it may: wait `retryAfterSeconds` (the `Retry-After` header), then send again. Nothing was done. `RateLimit-Limit`, `RateLimit-Remaining` and `RateLimit-Reset` on every answer say where the caller stands.
     */
    429: RateLimitedEncoded;
};
export type QueuesReplaceError = QueuesReplaceErrors[keyof QueuesReplaceErrors];
export type QueuesReplaceResponses = {
    /**
     * Queue
     */
    200: Queue;
};
export type QueuesReplaceResponse = QueuesReplaceResponses[keyof QueuesReplaceResponses];
export type QueuesNextSlotData = {
    body?: never;
    headers?: {
        /**
         * The workspace the request acts in. An API key acts in its own workspace, so it may leave this out.
         */
        'peal-workspace'?: string;
    };
    path: {
        queueId: string;
    };
    query?: never;
    url: '/api/v1/queues/{queueId}/next-slot';
};
export type QueuesNextSlotErrors = {
    /**
     * The request does not match what the endpoint takes: `issues` lists what was wrong, each with its place in the request (`path`, `query`, `headers` or `body`, then the field), and `field` names the first. Reading may stop at the first problem. Nothing was done.
     */
    400: InvalidRequestEncoded;
    /**
     * Send an API key as a bearer token, or sign in: the request has no valid credentials.
     */
    401: UnauthenticatedEncoded;
    /**
     * The credentials are valid but do not allow this: `permission` names what the caller's role, key or token lacks, or `reason` says why.
     */
    403: ForbiddenEncoded;
    /**
     * No workspace has this id, or you are not a member of it: both are answered alike. Check the `Peal-Workspace` header. | No queue of the workspace has this id.
     */
    404: WorkspaceNotFoundEncoded | QueueNotFoundEncoded;
    /**
     * The queue has no free time within a year: it has no times, or every one is held.
     */
    409: QueueHasNoRoomEncoded;
    /**
     * The key or application sent more requests this minute than it may: wait `retryAfterSeconds` (the `Retry-After` header), then send again. Nothing was done. `RateLimit-Limit`, `RateLimit-Remaining` and `RateLimit-Reset` on every answer say where the caller stands.
     */
    429: RateLimitedEncoded;
};
export type QueuesNextSlotError = QueuesNextSlotErrors[keyof QueuesNextSlotErrors];
export type QueuesNextSlotResponses = {
    /**
     * QueueNextSlot
     */
    200: QueueNextSlot;
};
export type QueuesNextSlotResponse = QueuesNextSlotResponses[keyof QueuesNextSlotResponses];
export type QueuesPreviewData = {
    body?: never;
    headers?: {
        /**
         * The workspace the request acts in. An API key acts in its own workspace, so it may leave this out.
         */
        'peal-workspace'?: string;
    };
    path: {
        queueId: string;
    };
    query?: {
        count?: string;
    };
    url: '/api/v1/queues/{queueId}/preview';
};
export type QueuesPreviewErrors = {
    /**
     * The request does not match what the endpoint takes: `issues` lists what was wrong, each with its place in the request (`path`, `query`, `headers` or `body`, then the field), and `field` names the first. Reading may stop at the first problem. Nothing was done.
     */
    400: InvalidRequestEncoded;
    /**
     * Send an API key as a bearer token, or sign in: the request has no valid credentials.
     */
    401: UnauthenticatedEncoded;
    /**
     * The credentials are valid but do not allow this: `permission` names what the caller's role, key or token lacks, or `reason` says why.
     */
    403: ForbiddenEncoded;
    /**
     * No workspace has this id, or you are not a member of it: both are answered alike. Check the `Peal-Workspace` header. | No queue of the workspace has this id.
     */
    404: WorkspaceNotFoundEncoded | QueueNotFoundEncoded;
    /**
     * The key or application sent more requests this minute than it may: wait `retryAfterSeconds` (the `Retry-After` header), then send again. Nothing was done. `RateLimit-Limit`, `RateLimit-Remaining` and `RateLimit-Reset` on every answer say where the caller stands.
     */
    429: RateLimitedEncoded;
};
export type QueuesPreviewError = QueuesPreviewErrors[keyof QueuesPreviewErrors];
export type QueuesPreviewResponses = {
    /**
     * QueuePreview
     */
    200: QueuePreview;
};
export type QueuesPreviewResponse = QueuesPreviewResponses[keyof QueuesPreviewResponses];
export type QueuesReshuffleData = {
    body?: never;
    headers?: {
        /**
         * The workspace the request acts in. An API key acts in its own workspace, so it may leave this out.
         */
        'peal-workspace'?: string;
        /**
         * Any string of 1 to 255 characters the client draws once per change it means to make. Sent again with the same request within 30 days, the change applies once and the first answer comes back; sent with another request, it is refused (`idempotency_key_reused`) where the request creates something. The webhooks routes differ, as their descriptions say: a create under a key that made an endpoint is refused (`webhook_already_created`), with no expiry, since a secret is never shown twice; a rotation draws a new secret each time; a change applies again alike.
         */
        'idempotency-key'?: string;
    };
    path: {
        queueId: string;
    };
    query?: never;
    url: '/api/v1/queues/{queueId}/reshuffle';
};
export type QueuesReshuffleErrors = {
    /**
     * The request does not match what the endpoint takes: `issues` lists what was wrong, each with its place in the request (`path`, `query`, `headers` or `body`, then the field), and `field` names the first. Reading may stop at the first problem. Nothing was done.
     */
    400: InvalidRequestEncoded;
    /**
     * Send an API key as a bearer token, or sign in: the request has no valid credentials.
     */
    401: UnauthenticatedEncoded;
    /**
     * The credentials are valid but do not allow this: `permission` names what the caller's role, key or token lacks, or `reason` says why.
     */
    403: ForbiddenEncoded;
    /**
     * No workspace has this id, or you are not a member of it: both are answered alike. Check the `Peal-Workspace` header. | No queue of the workspace has this id.
     */
    404: WorkspaceNotFoundEncoded | QueueNotFoundEncoded;
    /**
     * The queue has no free time within a year: it has no times, or every one is held.
     */
    409: QueueHasNoRoomEncoded;
    /**
     * The key or application sent more requests this minute than it may: wait `retryAfterSeconds` (the `Retry-After` header), then send again. Nothing was done. `RateLimit-Limit`, `RateLimit-Remaining` and `RateLimit-Reset` on every answer say where the caller stands.
     */
    429: RateLimitedEncoded;
};
export type QueuesReshuffleError = QueuesReshuffleErrors[keyof QueuesReshuffleErrors];
export type QueuesReshuffleResponses = {
    /**
     * QueueReshuffleResult
     */
    200: QueueReshuffleResult;
};
export type QueuesReshuffleResponse = QueuesReshuffleResponses[keyof QueuesReshuffleResponses];
export type RecyclingListData = {
    body?: never;
    headers?: {
        /**
         * The workspace the request acts in. An API key acts in its own workspace, so it may leave this out.
         */
        'peal-workspace'?: string;
    };
    path?: never;
    query?: {
        status?: 'active' | 'paused' | 'ended' | 'all';
    };
    url: '/api/v1/recycling';
};
export type RecyclingListErrors = {
    /**
     * The request does not match what the endpoint takes: `issues` lists what was wrong, each with its place in the request (`path`, `query`, `headers` or `body`, then the field), and `field` names the first. Reading may stop at the first problem. Nothing was done.
     */
    400: InvalidRequestEncoded;
    /**
     * Send an API key as a bearer token, or sign in: the request has no valid credentials.
     */
    401: UnauthenticatedEncoded;
    /**
     * The credentials are valid but do not allow this: `permission` names what the caller's role, key or token lacks, or `reason` says why.
     */
    403: ForbiddenEncoded;
    /**
     * No workspace has this id, or you are not a member of it: both are answered alike. Check the `Peal-Workspace` header.
     */
    404: WorkspaceNotFoundEncoded;
    /**
     * The key or application sent more requests this minute than it may: wait `retryAfterSeconds` (the `Retry-After` header), then send again. Nothing was done. `RateLimit-Limit`, `RateLimit-Remaining` and `RateLimit-Reset` on every answer say where the caller stands.
     */
    429: RateLimitedEncoded;
};
export type RecyclingListError = RecyclingListErrors[keyof RecyclingListErrors];
export type RecyclingListResponses = {
    /**
     * RecyclingRuleList
     */
    200: RecyclingRuleList;
};
export type RecyclingListResponse = RecyclingListResponses[keyof RecyclingListResponses];
export type RecyclingCreateData = {
    body: CreateRecyclingRule;
    headers?: {
        /**
         * The workspace the request acts in. An API key acts in its own workspace, so it may leave this out.
         */
        'peal-workspace'?: string;
        /**
         * Any string of 1 to 255 characters the client draws once per change it means to make. Sent again with the same request within 30 days, the change applies once and the first answer comes back; sent with another request, it is refused (`idempotency_key_reused`) where the request creates something. The webhooks routes differ, as their descriptions say: a create under a key that made an endpoint is refused (`webhook_already_created`), with no expiry, since a secret is never shown twice; a rotation draws a new secret each time; a change applies again alike.
         */
        'idempotency-key'?: string;
    };
    path?: never;
    query?: never;
    url: '/api/v1/recycling';
};
export type RecyclingCreateErrors = {
    /**
     * The request does not match what the endpoint takes: `issues` lists what was wrong, each with its place in the request (`path`, `query`, `headers` or `body`, then the field), and `field` names the first. Reading may stop at the first problem. Nothing was done.
     */
    400: InvalidRequestEncoded;
    /**
     * Send an API key as a bearer token, or sign in: the request has no valid credentials.
     */
    401: UnauthenticatedEncoded;
    /**
     * The credentials are valid but do not allow this: `permission` names what the caller's role, key or token lacks, or `reason` says why.
     */
    403: ForbiddenEncoded;
    /**
     * No workspace has this id, or you are not a member of it: both are answered alike. Check the `Peal-Workspace` header. | No post of the workspace has this id. | No queue of the workspace has this id.
     */
    404: WorkspaceNotFoundEncoded | PostNotFoundEncoded | QueueNotFoundEncoded;
    /**
     * The `Idempotency-Key` was sent before with another request: nothing was made. Send a new request under a new key. | The post cannot repeat: it is a draft, waits for an approval, was cancelled, already repeats, or a rule made it. | The workspace already has the maximum number of active or paused recycling rules: stop one first.
     */
    409: IdempotencyKeyReusedEncoded | PostNotRecyclableEncoded | TooManyRecyclingRulesEncoded;
    /**
     * Evergreen recycling is not supported on one or more of the post's target platforms (such as youtube or tiktok). | The ending leaves no occurrence to make: `firstDueAt` is when the next occurrence would fall.
     */
    422: RecyclingPlatformNotSupportedEncoded | RecyclingEndsTooSoonEncoded;
    /**
     * The key or application sent more requests this minute than it may: wait `retryAfterSeconds` (the `Retry-After` header), then send again. Nothing was done. `RateLimit-Limit`, `RateLimit-Remaining` and `RateLimit-Reset` on every answer say where the caller stands.
     */
    429: RateLimitedEncoded;
};
export type RecyclingCreateError = RecyclingCreateErrors[keyof RecyclingCreateErrors];
export type RecyclingCreateResponses = {
    /**
     * RecyclingRule
     */
    200: RecyclingRule;
};
export type RecyclingCreateResponse = RecyclingCreateResponses[keyof RecyclingCreateResponses];
export type RecyclingGetData = {
    body?: never;
    headers?: {
        /**
         * The workspace the request acts in. An API key acts in its own workspace, so it may leave this out.
         */
        'peal-workspace'?: string;
    };
    path: {
        ruleId: string;
    };
    query?: never;
    url: '/api/v1/recycling/{ruleId}';
};
export type RecyclingGetErrors = {
    /**
     * The request does not match what the endpoint takes: `issues` lists what was wrong, each with its place in the request (`path`, `query`, `headers` or `body`, then the field), and `field` names the first. Reading may stop at the first problem. Nothing was done.
     */
    400: InvalidRequestEncoded;
    /**
     * Send an API key as a bearer token, or sign in: the request has no valid credentials.
     */
    401: UnauthenticatedEncoded;
    /**
     * The credentials are valid but do not allow this: `permission` names what the caller's role, key or token lacks, or `reason` says why.
     */
    403: ForbiddenEncoded;
    /**
     * No workspace has this id, or you are not a member of it: both are answered alike. Check the `Peal-Workspace` header. | No recycling rule of the workspace has this id.
     */
    404: WorkspaceNotFoundEncoded | RecyclingRuleNotFoundEncoded;
    /**
     * The key or application sent more requests this minute than it may: wait `retryAfterSeconds` (the `Retry-After` header), then send again. Nothing was done. `RateLimit-Limit`, `RateLimit-Remaining` and `RateLimit-Reset` on every answer say where the caller stands.
     */
    429: RateLimitedEncoded;
};
export type RecyclingGetError = RecyclingGetErrors[keyof RecyclingGetErrors];
export type RecyclingGetResponses = {
    /**
     * RecyclingRule
     */
    200: RecyclingRule;
};
export type RecyclingGetResponse = RecyclingGetResponses[keyof RecyclingGetResponses];
export type RecyclingUpdateData = {
    body: UpdateRecyclingRule;
    headers?: {
        /**
         * The workspace the request acts in. An API key acts in its own workspace, so it may leave this out.
         */
        'peal-workspace'?: string;
        /**
         * Any string of 1 to 255 characters the client draws once per change it means to make. Sent again with the same request within 30 days, the change applies once and the first answer comes back; sent with another request, it is refused (`idempotency_key_reused`) where the request creates something. The webhooks routes differ, as their descriptions say: a create under a key that made an endpoint is refused (`webhook_already_created`), with no expiry, since a secret is never shown twice; a rotation draws a new secret each time; a change applies again alike.
         */
        'idempotency-key'?: string;
    };
    path: {
        ruleId: string;
    };
    query?: never;
    url: '/api/v1/recycling/{ruleId}';
};
export type RecyclingUpdateErrors = {
    /**
     * The request does not match what the endpoint takes: `issues` lists what was wrong, each with its place in the request (`path`, `query`, `headers` or `body`, then the field), and `field` names the first. Reading may stop at the first problem. Nothing was done.
     */
    400: InvalidRequestEncoded;
    /**
     * Send an API key as a bearer token, or sign in: the request has no valid credentials.
     */
    401: UnauthenticatedEncoded;
    /**
     * The credentials are valid but do not allow this: `permission` names what the caller's role, key or token lacks, or `reason` says why.
     */
    403: ForbiddenEncoded;
    /**
     * No workspace has this id, or you are not a member of it: both are answered alike. Check the `Peal-Workspace` header. | No recycling rule of the workspace has this id.
     */
    404: WorkspaceNotFoundEncoded | RecyclingRuleNotFoundEncoded;
    /**
     * The recycling rule has ended and cannot be changed, paused, or resumed for its end `reason`.
     */
    409: RecyclingRuleEndedEncoded;
    /**
     * The ending leaves no occurrence to make: `firstDueAt` is when the next occurrence would fall.
     */
    422: RecyclingEndsTooSoonEncoded;
    /**
     * The key or application sent more requests this minute than it may: wait `retryAfterSeconds` (the `Retry-After` header), then send again. Nothing was done. `RateLimit-Limit`, `RateLimit-Remaining` and `RateLimit-Reset` on every answer say where the caller stands.
     */
    429: RateLimitedEncoded;
};
export type RecyclingUpdateError = RecyclingUpdateErrors[keyof RecyclingUpdateErrors];
export type RecyclingUpdateResponses = {
    /**
     * RecyclingRule
     */
    200: RecyclingRule;
};
export type RecyclingUpdateResponse = RecyclingUpdateResponses[keyof RecyclingUpdateResponses];
export type RecyclingPauseData = {
    body?: never;
    headers?: {
        /**
         * The workspace the request acts in. An API key acts in its own workspace, so it may leave this out.
         */
        'peal-workspace'?: string;
        /**
         * Any string of 1 to 255 characters the client draws once per change it means to make. Sent again with the same request within 30 days, the change applies once and the first answer comes back; sent with another request, it is refused (`idempotency_key_reused`) where the request creates something. The webhooks routes differ, as their descriptions say: a create under a key that made an endpoint is refused (`webhook_already_created`), with no expiry, since a secret is never shown twice; a rotation draws a new secret each time; a change applies again alike.
         */
        'idempotency-key'?: string;
    };
    path: {
        ruleId: string;
    };
    query?: never;
    url: '/api/v1/recycling/{ruleId}/pause';
};
export type RecyclingPauseErrors = {
    /**
     * The request does not match what the endpoint takes: `issues` lists what was wrong, each with its place in the request (`path`, `query`, `headers` or `body`, then the field), and `field` names the first. Reading may stop at the first problem. Nothing was done.
     */
    400: InvalidRequestEncoded;
    /**
     * Send an API key as a bearer token, or sign in: the request has no valid credentials.
     */
    401: UnauthenticatedEncoded;
    /**
     * The credentials are valid but do not allow this: `permission` names what the caller's role, key or token lacks, or `reason` says why.
     */
    403: ForbiddenEncoded;
    /**
     * No workspace has this id, or you are not a member of it: both are answered alike. Check the `Peal-Workspace` header. | No recycling rule of the workspace has this id.
     */
    404: WorkspaceNotFoundEncoded | RecyclingRuleNotFoundEncoded;
    /**
     * The recycling rule has ended and cannot be changed, paused, or resumed for its end `reason`.
     */
    409: RecyclingRuleEndedEncoded;
    /**
     * The key or application sent more requests this minute than it may: wait `retryAfterSeconds` (the `Retry-After` header), then send again. Nothing was done. `RateLimit-Limit`, `RateLimit-Remaining` and `RateLimit-Reset` on every answer say where the caller stands.
     */
    429: RateLimitedEncoded;
};
export type RecyclingPauseError = RecyclingPauseErrors[keyof RecyclingPauseErrors];
export type RecyclingPauseResponses = {
    /**
     * RecyclingRule
     */
    200: RecyclingRule;
};
export type RecyclingPauseResponse = RecyclingPauseResponses[keyof RecyclingPauseResponses];
export type RecyclingResumeData = {
    body: ResumeRecyclingRule;
    headers?: {
        /**
         * The workspace the request acts in. An API key acts in its own workspace, so it may leave this out.
         */
        'peal-workspace'?: string;
        /**
         * Any string of 1 to 255 characters the client draws once per change it means to make. Sent again with the same request within 30 days, the change applies once and the first answer comes back; sent with another request, it is refused (`idempotency_key_reused`) where the request creates something. The webhooks routes differ, as their descriptions say: a create under a key that made an endpoint is refused (`webhook_already_created`), with no expiry, since a secret is never shown twice; a rotation draws a new secret each time; a change applies again alike.
         */
        'idempotency-key'?: string;
    };
    path: {
        ruleId: string;
    };
    query?: never;
    url: '/api/v1/recycling/{ruleId}/resume';
};
export type RecyclingResumeErrors = {
    /**
     * The request does not match what the endpoint takes: `issues` lists what was wrong, each with its place in the request (`path`, `query`, `headers` or `body`, then the field), and `field` names the first. Reading may stop at the first problem. Nothing was done.
     */
    400: InvalidRequestEncoded;
    /**
     * Send an API key as a bearer token, or sign in: the request has no valid credentials.
     */
    401: UnauthenticatedEncoded;
    /**
     * The credentials are valid but do not allow this: `permission` names what the caller's role, key or token lacks, or `reason` says why.
     */
    403: ForbiddenEncoded;
    /**
     * No workspace has this id, or you are not a member of it: both are answered alike. Check the `Peal-Workspace` header. | No recycling rule of the workspace has this id.
     */
    404: WorkspaceNotFoundEncoded | RecyclingRuleNotFoundEncoded;
    /**
     * The recycling rule has ended and cannot be changed, paused, or resumed for its end `reason`. | The post cannot repeat: it is a draft, waits for an approval, was cancelled, already repeats, or a rule made it. | The workspace already has the maximum number of active or paused recycling rules: stop one first.
     */
    409: RecyclingRuleEndedEncoded | PostNotRecyclableEncoded | TooManyRecyclingRulesEncoded;
    /**
     * The ending leaves no occurrence to make: `firstDueAt` is when the next occurrence would fall. | Evergreen recycling is not supported on one or more of the post's target platforms (such as youtube or tiktok).
     */
    422: RecyclingEndsTooSoonEncoded | RecyclingPlatformNotSupportedEncoded;
    /**
     * The key or application sent more requests this minute than it may: wait `retryAfterSeconds` (the `Retry-After` header), then send again. Nothing was done. `RateLimit-Limit`, `RateLimit-Remaining` and `RateLimit-Reset` on every answer say where the caller stands.
     */
    429: RateLimitedEncoded;
};
export type RecyclingResumeError = RecyclingResumeErrors[keyof RecyclingResumeErrors];
export type RecyclingResumeResponses = {
    /**
     * RecyclingRule
     */
    200: RecyclingRule;
};
export type RecyclingResumeResponse = RecyclingResumeResponses[keyof RecyclingResumeResponses];
export type RecyclingStopData = {
    body?: never;
    headers?: {
        /**
         * The workspace the request acts in. An API key acts in its own workspace, so it may leave this out.
         */
        'peal-workspace'?: string;
        /**
         * Any string of 1 to 255 characters the client draws once per change it means to make. Sent again with the same request within 30 days, the change applies once and the first answer comes back; sent with another request, it is refused (`idempotency_key_reused`) where the request creates something. The webhooks routes differ, as their descriptions say: a create under a key that made an endpoint is refused (`webhook_already_created`), with no expiry, since a secret is never shown twice; a rotation draws a new secret each time; a change applies again alike.
         */
        'idempotency-key'?: string;
    };
    path: {
        ruleId: string;
    };
    query?: never;
    url: '/api/v1/recycling/{ruleId}/stop';
};
export type RecyclingStopErrors = {
    /**
     * The request does not match what the endpoint takes: `issues` lists what was wrong, each with its place in the request (`path`, `query`, `headers` or `body`, then the field), and `field` names the first. Reading may stop at the first problem. Nothing was done.
     */
    400: InvalidRequestEncoded;
    /**
     * Send an API key as a bearer token, or sign in: the request has no valid credentials.
     */
    401: UnauthenticatedEncoded;
    /**
     * The credentials are valid but do not allow this: `permission` names what the caller's role, key or token lacks, or `reason` says why.
     */
    403: ForbiddenEncoded;
    /**
     * No workspace has this id, or you are not a member of it: both are answered alike. Check the `Peal-Workspace` header. | No recycling rule of the workspace has this id.
     */
    404: WorkspaceNotFoundEncoded | RecyclingRuleNotFoundEncoded;
    /**
     * The key or application sent more requests this minute than it may: wait `retryAfterSeconds` (the `Retry-After` header), then send again. Nothing was done. `RateLimit-Limit`, `RateLimit-Remaining` and `RateLimit-Reset` on every answer say where the caller stands.
     */
    429: RateLimitedEncoded;
};
export type RecyclingStopError = RecyclingStopErrors[keyof RecyclingStopErrors];
export type RecyclingStopResponses = {
    /**
     * RecyclingRule
     */
    200: RecyclingRule;
};
export type RecyclingStopResponse = RecyclingStopResponses[keyof RecyclingStopResponses];
export type FeedsListData = {
    body?: never;
    headers?: {
        /**
         * The workspace the request acts in. An API key acts in its own workspace, so it may leave this out.
         */
        'peal-workspace'?: string;
    };
    path?: never;
    query?: never;
    url: '/api/v1/feeds';
};
export type FeedsListErrors = {
    /**
     * The request does not match what the endpoint takes: `issues` lists what was wrong, each with its place in the request (`path`, `query`, `headers` or `body`, then the field), and `field` names the first. Reading may stop at the first problem. Nothing was done.
     */
    400: InvalidRequestEncoded;
    /**
     * Send an API key as a bearer token, or sign in: the request has no valid credentials.
     */
    401: UnauthenticatedEncoded;
    /**
     * The credentials are valid but do not allow this: `permission` names what the caller's role, key or token lacks, or `reason` says why.
     */
    403: ForbiddenEncoded;
    /**
     * No workspace has this id, or you are not a member of it: both are answered alike. Check the `Peal-Workspace` header.
     */
    404: WorkspaceNotFoundEncoded;
    /**
     * The key or application sent more requests this minute than it may: wait `retryAfterSeconds` (the `Retry-After` header), then send again. Nothing was done. `RateLimit-Limit`, `RateLimit-Remaining` and `RateLimit-Reset` on every answer say where the caller stands.
     */
    429: RateLimitedEncoded;
};
export type FeedsListError = FeedsListErrors[keyof FeedsListErrors];
export type FeedsListResponses = {
    /**
     * FeedList
     */
    200: FeedList;
};
export type FeedsListResponse = FeedsListResponses[keyof FeedsListResponses];
export type FeedsCreateData = {
    body: CreateFeed;
    headers?: {
        /**
         * The workspace the request acts in. An API key acts in its own workspace, so it may leave this out.
         */
        'peal-workspace'?: string;
        /**
         * Any string of 1 to 255 characters the client draws once per change it means to make. Sent again with the same request within 30 days, the change applies once and the first answer comes back; sent with another request, it is refused (`idempotency_key_reused`) where the request creates something. The webhooks routes differ, as their descriptions say: a create under a key that made an endpoint is refused (`webhook_already_created`), with no expiry, since a secret is never shown twice; a rotation draws a new secret each time; a change applies again alike.
         */
        'idempotency-key'?: string;
    };
    path?: never;
    query?: never;
    url: '/api/v1/feeds';
};
export type FeedsCreateErrors = {
    /**
     * The request does not match what the endpoint takes: `issues` lists what was wrong, each with its place in the request (`path`, `query`, `headers` or `body`, then the field), and `field` names the first. Reading may stop at the first problem. Nothing was done.
     */
    400: InvalidRequestEncoded;
    /**
     * Send an API key as a bearer token, or sign in: the request has no valid credentials.
     */
    401: UnauthenticatedEncoded;
    /**
     * The credentials are valid but do not allow this: `permission` names what the caller's role, key or token lacks, or `reason` says why.
     */
    403: ForbiddenEncoded;
    /**
     * No workspace has this id, or you are not a member of it: both are answered alike. Check the `Peal-Workspace` header.
     */
    404: WorkspaceNotFoundEncoded;
    /**
     * The `Idempotency-Key` was sent before with another request: nothing was made. Send a new request under a new key. | The workspace follows as many feeds as it may: remove one first.
     */
    409: IdempotencyKeyReusedEncoded | TooManyFeedsEncoded;
    /**
     * Peal does not read this address: give an HTTPS address of a public host, without credentials. | The feed template writes no post: it is empty, too long, or names a placeholder other than `{title}`, `{link}`, and `{summary}`.
     */
    422: FeedAddressRefusedEncoded | FeedTemplateInvalidEncoded;
    /**
     * Too many feed addresses read this hour. Try again after `retryAfterSeconds`. | The key or application sent more requests this minute than it may: wait `retryAfterSeconds` (the `Retry-After` header), then send again. Nothing was done. `RateLimit-Limit`, `RateLimit-Remaining` and `RateLimit-Reset` on every answer say where the caller stands.
     */
    429: FeedReadsLimitedEncoded | RateLimitedEncoded;
};
export type FeedsCreateError = FeedsCreateErrors[keyof FeedsCreateErrors];
export type FeedsCreateResponses = {
    /**
     * Feed
     */
    200: Feed;
};
export type FeedsCreateResponse = FeedsCreateResponses[keyof FeedsCreateResponses];
export type FeedsPreviewData = {
    body: PreviewFeedRequest;
    headers?: {
        /**
         * The workspace the request acts in. An API key acts in its own workspace, so it may leave this out.
         */
        'peal-workspace'?: string;
        /**
         * Any string of 1 to 255 characters the client draws once per change it means to make. Sent again with the same request within 30 days, the change applies once and the first answer comes back; sent with another request, it is refused (`idempotency_key_reused`) where the request creates something. The webhooks routes differ, as their descriptions say: a create under a key that made an endpoint is refused (`webhook_already_created`), with no expiry, since a secret is never shown twice; a rotation draws a new secret each time; a change applies again alike.
         */
        'idempotency-key'?: string;
    };
    path?: never;
    query?: never;
    url: '/api/v1/feeds/preview';
};
export type FeedsPreviewErrors = {
    /**
     * The request does not match what the endpoint takes: `issues` lists what was wrong, each with its place in the request (`path`, `query`, `headers` or `body`, then the field), and `field` names the first. Reading may stop at the first problem. Nothing was done.
     */
    400: InvalidRequestEncoded;
    /**
     * Send an API key as a bearer token, or sign in: the request has no valid credentials.
     */
    401: UnauthenticatedEncoded;
    /**
     * The credentials are valid but do not allow this: `permission` names what the caller's role, key or token lacks, or `reason` says why.
     */
    403: ForbiddenEncoded;
    /**
     * No workspace has this id, or you are not a member of it: both are answered alike. Check the `Peal-Workspace` header.
     */
    404: WorkspaceNotFoundEncoded;
    /**
     * Peal does not read this address: give an HTTPS address of a public host, without credentials. | The feed template writes no post: it is empty, too long, or names a placeholder other than `{title}`, `{link}`, and `{summary}`.
     */
    422: FeedAddressRefusedEncoded | FeedTemplateInvalidEncoded;
    /**
     * The key or application sent more requests this minute than it may: wait `retryAfterSeconds` (the `Retry-After` header), then send again. Nothing was done. `RateLimit-Limit`, `RateLimit-Remaining` and `RateLimit-Reset` on every answer say where the caller stands.
     */
    429: RateLimitedEncoded;
};
export type FeedsPreviewError = FeedsPreviewErrors[keyof FeedsPreviewErrors];
export type FeedsPreviewResponses = {
    /**
     * PreviewFeedResponse
     */
    200: PreviewFeedResponse;
};
export type FeedsPreviewResponse = FeedsPreviewResponses[keyof FeedsPreviewResponses];
export type FeedsDeleteData = {
    body?: never;
    headers?: {
        /**
         * The workspace the request acts in. An API key acts in its own workspace, so it may leave this out.
         */
        'peal-workspace'?: string;
        /**
         * Any string of 1 to 255 characters the client draws once per change it means to make. Sent again with the same request within 30 days, the change applies once and the first answer comes back; sent with another request, it is refused (`idempotency_key_reused`) where the request creates something. The webhooks routes differ, as their descriptions say: a create under a key that made an endpoint is refused (`webhook_already_created`), with no expiry, since a secret is never shown twice; a rotation draws a new secret each time; a change applies again alike.
         */
        'idempotency-key'?: string;
    };
    path: {
        feedId: string;
    };
    query?: never;
    url: '/api/v1/feeds/{feedId}';
};
export type FeedsDeleteErrors = {
    /**
     * The request does not match what the endpoint takes: `issues` lists what was wrong, each with its place in the request (`path`, `query`, `headers` or `body`, then the field), and `field` names the first. Reading may stop at the first problem. Nothing was done.
     */
    400: InvalidRequestEncoded;
    /**
     * Send an API key as a bearer token, or sign in: the request has no valid credentials.
     */
    401: UnauthenticatedEncoded;
    /**
     * The credentials are valid but do not allow this: `permission` names what the caller's role, key or token lacks, or `reason` says why.
     */
    403: ForbiddenEncoded;
    /**
     * No workspace has this id, or you are not a member of it: both are answered alike. Check the `Peal-Workspace` header. | No feed of the workspace has this id.
     */
    404: WorkspaceNotFoundEncoded | FeedNotFoundEncoded;
    /**
     * The key or application sent more requests this minute than it may: wait `retryAfterSeconds` (the `Retry-After` header), then send again. Nothing was done. `RateLimit-Limit`, `RateLimit-Remaining` and `RateLimit-Reset` on every answer say where the caller stands.
     */
    429: RateLimitedEncoded;
};
export type FeedsDeleteError = FeedsDeleteErrors[keyof FeedsDeleteErrors];
export type FeedsDeleteResponses = {
    /**
     * <No Content>
     */
    204: void;
};
export type FeedsDeleteResponse = FeedsDeleteResponses[keyof FeedsDeleteResponses];
export type FeedsGetData = {
    body?: never;
    headers?: {
        /**
         * The workspace the request acts in. An API key acts in its own workspace, so it may leave this out.
         */
        'peal-workspace'?: string;
    };
    path: {
        feedId: string;
    };
    query?: never;
    url: '/api/v1/feeds/{feedId}';
};
export type FeedsGetErrors = {
    /**
     * The request does not match what the endpoint takes: `issues` lists what was wrong, each with its place in the request (`path`, `query`, `headers` or `body`, then the field), and `field` names the first. Reading may stop at the first problem. Nothing was done.
     */
    400: InvalidRequestEncoded;
    /**
     * Send an API key as a bearer token, or sign in: the request has no valid credentials.
     */
    401: UnauthenticatedEncoded;
    /**
     * The credentials are valid but do not allow this: `permission` names what the caller's role, key or token lacks, or `reason` says why.
     */
    403: ForbiddenEncoded;
    /**
     * No workspace has this id, or you are not a member of it: both are answered alike. Check the `Peal-Workspace` header. | No feed of the workspace has this id.
     */
    404: WorkspaceNotFoundEncoded | FeedNotFoundEncoded;
    /**
     * The key or application sent more requests this minute than it may: wait `retryAfterSeconds` (the `Retry-After` header), then send again. Nothing was done. `RateLimit-Limit`, `RateLimit-Remaining` and `RateLimit-Reset` on every answer say where the caller stands.
     */
    429: RateLimitedEncoded;
};
export type FeedsGetError = FeedsGetErrors[keyof FeedsGetErrors];
export type FeedsGetResponses = {
    /**
     * Feed
     */
    200: Feed;
};
export type FeedsGetResponse = FeedsGetResponses[keyof FeedsGetResponses];
export type FeedsUpdateData = {
    body: UpdateFeed;
    headers?: {
        /**
         * The workspace the request acts in. An API key acts in its own workspace, so it may leave this out.
         */
        'peal-workspace'?: string;
        /**
         * Any string of 1 to 255 characters the client draws once per change it means to make. Sent again with the same request within 30 days, the change applies once and the first answer comes back; sent with another request, it is refused (`idempotency_key_reused`) where the request creates something. The webhooks routes differ, as their descriptions say: a create under a key that made an endpoint is refused (`webhook_already_created`), with no expiry, since a secret is never shown twice; a rotation draws a new secret each time; a change applies again alike.
         */
        'idempotency-key'?: string;
    };
    path: {
        feedId: string;
    };
    query?: never;
    url: '/api/v1/feeds/{feedId}';
};
export type FeedsUpdateErrors = {
    /**
     * The request does not match what the endpoint takes: `issues` lists what was wrong, each with its place in the request (`path`, `query`, `headers` or `body`, then the field), and `field` names the first. Reading may stop at the first problem. Nothing was done.
     */
    400: InvalidRequestEncoded;
    /**
     * Send an API key as a bearer token, or sign in: the request has no valid credentials.
     */
    401: UnauthenticatedEncoded;
    /**
     * The credentials are valid but do not allow this: `permission` names what the caller's role, key or token lacks, or `reason` says why.
     */
    403: ForbiddenEncoded;
    /**
     * No workspace has this id, or you are not a member of it: both are answered alike. Check the `Peal-Workspace` header. | No feed of the workspace has this id.
     */
    404: WorkspaceNotFoundEncoded | FeedNotFoundEncoded;
    /**
     * The feed template writes no post: it is empty, too long, or names a placeholder other than `{title}`, `{link}`, and `{summary}`.
     */
    422: FeedTemplateInvalidEncoded;
    /**
     * The key or application sent more requests this minute than it may: wait `retryAfterSeconds` (the `Retry-After` header), then send again. Nothing was done. `RateLimit-Limit`, `RateLimit-Remaining` and `RateLimit-Reset` on every answer say where the caller stands.
     */
    429: RateLimitedEncoded;
};
export type FeedsUpdateError = FeedsUpdateErrors[keyof FeedsUpdateErrors];
export type FeedsUpdateResponses = {
    /**
     * Feed
     */
    200: Feed;
};
export type FeedsUpdateResponse = FeedsUpdateResponses[keyof FeedsUpdateResponses];
export type FeedsMoveData = {
    body: MoveFeed;
    headers?: {
        /**
         * The workspace the request acts in. An API key acts in its own workspace, so it may leave this out.
         */
        'peal-workspace'?: string;
        /**
         * Any string of 1 to 255 characters the client draws once per change it means to make. Sent again with the same request within 30 days, the change applies once and the first answer comes back; sent with another request, it is refused (`idempotency_key_reused`) where the request creates something. The webhooks routes differ, as their descriptions say: a create under a key that made an endpoint is refused (`webhook_already_created`), with no expiry, since a secret is never shown twice; a rotation draws a new secret each time; a change applies again alike.
         */
        'idempotency-key'?: string;
    };
    path: {
        feedId: string;
    };
    query?: never;
    url: '/api/v1/feeds/{feedId}/move';
};
export type FeedsMoveErrors = {
    /**
     * The request does not match what the endpoint takes: `issues` lists what was wrong, each with its place in the request (`path`, `query`, `headers` or `body`, then the field), and `field` names the first. Reading may stop at the first problem. Nothing was done.
     */
    400: InvalidRequestEncoded;
    /**
     * Send an API key as a bearer token, or sign in: the request has no valid credentials.
     */
    401: UnauthenticatedEncoded;
    /**
     * The credentials are valid but do not allow this: `permission` names what the caller's role, key or token lacks, or `reason` says why.
     */
    403: ForbiddenEncoded;
    /**
     * No workspace has this id, or you are not a member of it: both are answered alike. Check the `Peal-Workspace` header. | No feed of the workspace has this id.
     */
    404: WorkspaceNotFoundEncoded | FeedNotFoundEncoded;
    /**
     * Peal does not read this address: give an HTTPS address of a public host, without credentials.
     */
    422: FeedAddressRefusedEncoded;
    /**
     * Too many feed addresses read this hour. Try again after `retryAfterSeconds`. | The key or application sent more requests this minute than it may: wait `retryAfterSeconds` (the `Retry-After` header), then send again. Nothing was done. `RateLimit-Limit`, `RateLimit-Remaining` and `RateLimit-Reset` on every answer say where the caller stands.
     */
    429: FeedReadsLimitedEncoded | RateLimitedEncoded;
};
export type FeedsMoveError = FeedsMoveErrors[keyof FeedsMoveErrors];
export type FeedsMoveResponses = {
    /**
     * Feed
     */
    200: Feed;
};
export type FeedsMoveResponse = FeedsMoveResponses[keyof FeedsMoveResponses];
export type FeedsPauseData = {
    body?: never;
    headers?: {
        /**
         * The workspace the request acts in. An API key acts in its own workspace, so it may leave this out.
         */
        'peal-workspace'?: string;
        /**
         * Any string of 1 to 255 characters the client draws once per change it means to make. Sent again with the same request within 30 days, the change applies once and the first answer comes back; sent with another request, it is refused (`idempotency_key_reused`) where the request creates something. The webhooks routes differ, as their descriptions say: a create under a key that made an endpoint is refused (`webhook_already_created`), with no expiry, since a secret is never shown twice; a rotation draws a new secret each time; a change applies again alike.
         */
        'idempotency-key'?: string;
    };
    path: {
        feedId: string;
    };
    query?: never;
    url: '/api/v1/feeds/{feedId}/pause';
};
export type FeedsPauseErrors = {
    /**
     * The request does not match what the endpoint takes: `issues` lists what was wrong, each with its place in the request (`path`, `query`, `headers` or `body`, then the field), and `field` names the first. Reading may stop at the first problem. Nothing was done.
     */
    400: InvalidRequestEncoded;
    /**
     * Send an API key as a bearer token, or sign in: the request has no valid credentials.
     */
    401: UnauthenticatedEncoded;
    /**
     * The credentials are valid but do not allow this: `permission` names what the caller's role, key or token lacks, or `reason` says why.
     */
    403: ForbiddenEncoded;
    /**
     * No workspace has this id, or you are not a member of it: both are answered alike. Check the `Peal-Workspace` header. | No feed of the workspace has this id.
     */
    404: WorkspaceNotFoundEncoded | FeedNotFoundEncoded;
    /**
     * The key or application sent more requests this minute than it may: wait `retryAfterSeconds` (the `Retry-After` header), then send again. Nothing was done. `RateLimit-Limit`, `RateLimit-Remaining` and `RateLimit-Reset` on every answer say where the caller stands.
     */
    429: RateLimitedEncoded;
};
export type FeedsPauseError = FeedsPauseErrors[keyof FeedsPauseErrors];
export type FeedsPauseResponses = {
    /**
     * Feed
     */
    200: Feed;
};
export type FeedsPauseResponse = FeedsPauseResponses[keyof FeedsPauseResponses];
export type FeedsResumeData = {
    body?: never;
    headers?: {
        /**
         * The workspace the request acts in. An API key acts in its own workspace, so it may leave this out.
         */
        'peal-workspace'?: string;
        /**
         * Any string of 1 to 255 characters the client draws once per change it means to make. Sent again with the same request within 30 days, the change applies once and the first answer comes back; sent with another request, it is refused (`idempotency_key_reused`) where the request creates something. The webhooks routes differ, as their descriptions say: a create under a key that made an endpoint is refused (`webhook_already_created`), with no expiry, since a secret is never shown twice; a rotation draws a new secret each time; a change applies again alike.
         */
        'idempotency-key'?: string;
    };
    path: {
        feedId: string;
    };
    query?: never;
    url: '/api/v1/feeds/{feedId}/resume';
};
export type FeedsResumeErrors = {
    /**
     * The request does not match what the endpoint takes: `issues` lists what was wrong, each with its place in the request (`path`, `query`, `headers` or `body`, then the field), and `field` names the first. Reading may stop at the first problem. Nothing was done.
     */
    400: InvalidRequestEncoded;
    /**
     * Send an API key as a bearer token, or sign in: the request has no valid credentials.
     */
    401: UnauthenticatedEncoded;
    /**
     * The credentials are valid but do not allow this: `permission` names what the caller's role, key or token lacks, or `reason` says why.
     */
    403: ForbiddenEncoded;
    /**
     * No workspace has this id, or you are not a member of it: both are answered alike. Check the `Peal-Workspace` header. | No feed of the workspace has this id.
     */
    404: WorkspaceNotFoundEncoded | FeedNotFoundEncoded;
    /**
     * Too many feed addresses read this hour. Try again after `retryAfterSeconds`. | The key or application sent more requests this minute than it may: wait `retryAfterSeconds` (the `Retry-After` header), then send again. Nothing was done. `RateLimit-Limit`, `RateLimit-Remaining` and `RateLimit-Reset` on every answer say where the caller stands.
     */
    429: FeedReadsLimitedEncoded | RateLimitedEncoded;
};
export type FeedsResumeError = FeedsResumeErrors[keyof FeedsResumeErrors];
export type FeedsResumeResponses = {
    /**
     * Feed
     */
    200: Feed;
};
export type FeedsResumeResponse = FeedsResumeResponses[keyof FeedsResumeResponses];
export type FeedsItemsData = {
    body?: never;
    headers?: {
        /**
         * The workspace the request acts in. An API key acts in its own workspace, so it may leave this out.
         */
        'peal-workspace'?: string;
    };
    path: {
        feedId: string;
    };
    query?: never;
    url: '/api/v1/feeds/{feedId}/items';
};
export type FeedsItemsErrors = {
    /**
     * The request does not match what the endpoint takes: `issues` lists what was wrong, each with its place in the request (`path`, `query`, `headers` or `body`, then the field), and `field` names the first. Reading may stop at the first problem. Nothing was done.
     */
    400: InvalidRequestEncoded;
    /**
     * Send an API key as a bearer token, or sign in: the request has no valid credentials.
     */
    401: UnauthenticatedEncoded;
    /**
     * The credentials are valid but do not allow this: `permission` names what the caller's role, key or token lacks, or `reason` says why.
     */
    403: ForbiddenEncoded;
    /**
     * No workspace has this id, or you are not a member of it: both are answered alike. Check the `Peal-Workspace` header. | No feed of the workspace has this id.
     */
    404: WorkspaceNotFoundEncoded | FeedNotFoundEncoded;
    /**
     * The key or application sent more requests this minute than it may: wait `retryAfterSeconds` (the `Retry-After` header), then send again. Nothing was done. `RateLimit-Limit`, `RateLimit-Remaining` and `RateLimit-Reset` on every answer say where the caller stands.
     */
    429: RateLimitedEncoded;
};
export type FeedsItemsError = FeedsItemsErrors[keyof FeedsItemsErrors];
export type FeedsItemsResponses = {
    /**
     * FeedItems
     */
    200: FeedItems;
};
export type FeedsItemsResponse = FeedsItemsResponses[keyof FeedsItemsResponses];
export type TagsListData = {
    body?: never;
    headers?: {
        /**
         * The workspace the request acts in. An API key acts in its own workspace, so it may leave this out.
         */
        'peal-workspace'?: string;
    };
    path?: never;
    query?: never;
    url: '/api/v1/tags';
};
export type TagsListErrors = {
    /**
     * The request does not match what the endpoint takes: `issues` lists what was wrong, each with its place in the request (`path`, `query`, `headers` or `body`, then the field), and `field` names the first. Reading may stop at the first problem. Nothing was done.
     */
    400: InvalidRequestEncoded;
    /**
     * Send an API key as a bearer token, or sign in: the request has no valid credentials.
     */
    401: UnauthenticatedEncoded;
    /**
     * The credentials are valid but do not allow this: `permission` names what the caller's role, key or token lacks, or `reason` says why.
     */
    403: ForbiddenEncoded;
    /**
     * No workspace has this id, or you are not a member of it: both are answered alike. Check the `Peal-Workspace` header.
     */
    404: WorkspaceNotFoundEncoded;
    /**
     * The key or application sent more requests this minute than it may: wait `retryAfterSeconds` (the `Retry-After` header), then send again. Nothing was done. `RateLimit-Limit`, `RateLimit-Remaining` and `RateLimit-Reset` on every answer say where the caller stands.
     */
    429: RateLimitedEncoded;
};
export type TagsListError = TagsListErrors[keyof TagsListErrors];
export type TagsListResponses = {
    /**
     * TagList
     */
    200: TagList;
};
export type TagsListResponse = TagsListResponses[keyof TagsListResponses];
export type TagsCreateData = {
    body: WriteTag;
    headers?: {
        /**
         * The workspace the request acts in. An API key acts in its own workspace, so it may leave this out.
         */
        'peal-workspace'?: string;
        /**
         * Any string of 1 to 255 characters the client draws once per change it means to make. Sent again with the same request within 30 days, the change applies once and the first answer comes back; sent with another request, it is refused (`idempotency_key_reused`) where the request creates something. The webhooks routes differ, as their descriptions say: a create under a key that made an endpoint is refused (`webhook_already_created`), with no expiry, since a secret is never shown twice; a rotation draws a new secret each time; a change applies again alike.
         */
        'idempotency-key'?: string;
    };
    path?: never;
    query?: never;
    url: '/api/v1/tags';
};
export type TagsCreateErrors = {
    /**
     * The request does not match what the endpoint takes: `issues` lists what was wrong, each with its place in the request (`path`, `query`, `headers` or `body`, then the field), and `field` names the first. Reading may stop at the first problem. Nothing was done.
     */
    400: InvalidRequestEncoded;
    /**
     * Send an API key as a bearer token, or sign in: the request has no valid credentials.
     */
    401: UnauthenticatedEncoded;
    /**
     * The credentials are valid but do not allow this: `permission` names what the caller's role, key or token lacks, or `reason` says why.
     */
    403: ForbiddenEncoded;
    /**
     * No workspace has this id, or you are not a member of it: both are answered alike. Check the `Peal-Workspace` header.
     */
    404: WorkspaceNotFoundEncoded;
    /**
     * The `Idempotency-Key` was sent before with another request: nothing was made. Send a new request under a new key. | Another of the workspace's things of this kind has this name, whatever its case. | The workspace keeps as many of these as it may (`maximum`): remove one first.
     */
    409: IdempotencyKeyReusedEncoded | NameInUseEncoded | LimitReachedEncoded;
    /**
     * The key or application sent more requests this minute than it may: wait `retryAfterSeconds` (the `Retry-After` header), then send again. Nothing was done. `RateLimit-Limit`, `RateLimit-Remaining` and `RateLimit-Reset` on every answer say where the caller stands.
     */
    429: RateLimitedEncoded;
};
export type TagsCreateError = TagsCreateErrors[keyof TagsCreateErrors];
export type TagsCreateResponses = {
    /**
     * Tag
     */
    200: Tag;
};
export type TagsCreateResponse = TagsCreateResponses[keyof TagsCreateResponses];
export type TagsRemoveData = {
    body?: never;
    headers?: {
        /**
         * The workspace the request acts in. An API key acts in its own workspace, so it may leave this out.
         */
        'peal-workspace'?: string;
        /**
         * Any string of 1 to 255 characters the client draws once per change it means to make. Sent again with the same request within 30 days, the change applies once and the first answer comes back; sent with another request, it is refused (`idempotency_key_reused`) where the request creates something. The webhooks routes differ, as their descriptions say: a create under a key that made an endpoint is refused (`webhook_already_created`), with no expiry, since a secret is never shown twice; a rotation draws a new secret each time; a change applies again alike.
         */
        'idempotency-key'?: string;
    };
    path: {
        tagId: string;
    };
    query?: never;
    url: '/api/v1/tags/{tagId}';
};
export type TagsRemoveErrors = {
    /**
     * The request does not match what the endpoint takes: `issues` lists what was wrong, each with its place in the request (`path`, `query`, `headers` or `body`, then the field), and `field` names the first. Reading may stop at the first problem. Nothing was done.
     */
    400: InvalidRequestEncoded;
    /**
     * Send an API key as a bearer token, or sign in: the request has no valid credentials.
     */
    401: UnauthenticatedEncoded;
    /**
     * The credentials are valid but do not allow this: `permission` names what the caller's role, key or token lacks, or `reason` says why.
     */
    403: ForbiddenEncoded;
    /**
     * No workspace has this id, or you are not a member of it: both are answered alike. Check the `Peal-Workspace` header. | No tag of the workspace has this id.
     */
    404: WorkspaceNotFoundEncoded | TagNotFoundEncoded;
    /**
     * The key or application sent more requests this minute than it may: wait `retryAfterSeconds` (the `Retry-After` header), then send again. Nothing was done. `RateLimit-Limit`, `RateLimit-Remaining` and `RateLimit-Reset` on every answer say where the caller stands.
     */
    429: RateLimitedEncoded;
};
export type TagsRemoveError = TagsRemoveErrors[keyof TagsRemoveErrors];
export type TagsRemoveResponses = {
    /**
     * <No Content>
     */
    204: void;
};
export type TagsRemoveResponse = TagsRemoveResponses[keyof TagsRemoveResponses];
export type TagsGetData = {
    body?: never;
    headers?: {
        /**
         * The workspace the request acts in. An API key acts in its own workspace, so it may leave this out.
         */
        'peal-workspace'?: string;
    };
    path: {
        tagId: string;
    };
    query?: never;
    url: '/api/v1/tags/{tagId}';
};
export type TagsGetErrors = {
    /**
     * The request does not match what the endpoint takes: `issues` lists what was wrong, each with its place in the request (`path`, `query`, `headers` or `body`, then the field), and `field` names the first. Reading may stop at the first problem. Nothing was done.
     */
    400: InvalidRequestEncoded;
    /**
     * Send an API key as a bearer token, or sign in: the request has no valid credentials.
     */
    401: UnauthenticatedEncoded;
    /**
     * The credentials are valid but do not allow this: `permission` names what the caller's role, key or token lacks, or `reason` says why.
     */
    403: ForbiddenEncoded;
    /**
     * No workspace has this id, or you are not a member of it: both are answered alike. Check the `Peal-Workspace` header. | No tag of the workspace has this id.
     */
    404: WorkspaceNotFoundEncoded | TagNotFoundEncoded;
    /**
     * The key or application sent more requests this minute than it may: wait `retryAfterSeconds` (the `Retry-After` header), then send again. Nothing was done. `RateLimit-Limit`, `RateLimit-Remaining` and `RateLimit-Reset` on every answer say where the caller stands.
     */
    429: RateLimitedEncoded;
};
export type TagsGetError = TagsGetErrors[keyof TagsGetErrors];
export type TagsGetResponses = {
    /**
     * Tag
     */
    200: Tag;
};
export type TagsGetResponse = TagsGetResponses[keyof TagsGetResponses];
export type TagsReplaceData = {
    body: WriteTag;
    headers?: {
        /**
         * The workspace the request acts in. An API key acts in its own workspace, so it may leave this out.
         */
        'peal-workspace'?: string;
        /**
         * Any string of 1 to 255 characters the client draws once per change it means to make. Sent again with the same request within 30 days, the change applies once and the first answer comes back; sent with another request, it is refused (`idempotency_key_reused`) where the request creates something. The webhooks routes differ, as their descriptions say: a create under a key that made an endpoint is refused (`webhook_already_created`), with no expiry, since a secret is never shown twice; a rotation draws a new secret each time; a change applies again alike.
         */
        'idempotency-key'?: string;
    };
    path: {
        tagId: string;
    };
    query?: never;
    url: '/api/v1/tags/{tagId}';
};
export type TagsReplaceErrors = {
    /**
     * The request does not match what the endpoint takes: `issues` lists what was wrong, each with its place in the request (`path`, `query`, `headers` or `body`, then the field), and `field` names the first. Reading may stop at the first problem. Nothing was done.
     */
    400: InvalidRequestEncoded;
    /**
     * Send an API key as a bearer token, or sign in: the request has no valid credentials.
     */
    401: UnauthenticatedEncoded;
    /**
     * The credentials are valid but do not allow this: `permission` names what the caller's role, key or token lacks, or `reason` says why.
     */
    403: ForbiddenEncoded;
    /**
     * No workspace has this id, or you are not a member of it: both are answered alike. Check the `Peal-Workspace` header. | No tag of the workspace has this id.
     */
    404: WorkspaceNotFoundEncoded | TagNotFoundEncoded;
    /**
     * Another of the workspace's things of this kind has this name, whatever its case.
     */
    409: NameInUseEncoded;
    /**
     * The key or application sent more requests this minute than it may: wait `retryAfterSeconds` (the `Retry-After` header), then send again. Nothing was done. `RateLimit-Limit`, `RateLimit-Remaining` and `RateLimit-Reset` on every answer say where the caller stands.
     */
    429: RateLimitedEncoded;
};
export type TagsReplaceError = TagsReplaceErrors[keyof TagsReplaceErrors];
export type TagsReplaceResponses = {
    /**
     * Tag
     */
    200: Tag;
};
export type TagsReplaceResponse = TagsReplaceResponses[keyof TagsReplaceResponses];
export type SignaturesListData = {
    body?: never;
    headers?: {
        /**
         * The workspace the request acts in. An API key acts in its own workspace, so it may leave this out.
         */
        'peal-workspace'?: string;
    };
    path?: never;
    query?: never;
    url: '/api/v1/signatures';
};
export type SignaturesListErrors = {
    /**
     * The request does not match what the endpoint takes: `issues` lists what was wrong, each with its place in the request (`path`, `query`, `headers` or `body`, then the field), and `field` names the first. Reading may stop at the first problem. Nothing was done.
     */
    400: InvalidRequestEncoded;
    /**
     * Send an API key as a bearer token, or sign in: the request has no valid credentials.
     */
    401: UnauthenticatedEncoded;
    /**
     * The credentials are valid but do not allow this: `permission` names what the caller's role, key or token lacks, or `reason` says why.
     */
    403: ForbiddenEncoded;
    /**
     * No workspace has this id, or you are not a member of it: both are answered alike. Check the `Peal-Workspace` header.
     */
    404: WorkspaceNotFoundEncoded;
    /**
     * The key or application sent more requests this minute than it may: wait `retryAfterSeconds` (the `Retry-After` header), then send again. Nothing was done. `RateLimit-Limit`, `RateLimit-Remaining` and `RateLimit-Reset` on every answer say where the caller stands.
     */
    429: RateLimitedEncoded;
};
export type SignaturesListError = SignaturesListErrors[keyof SignaturesListErrors];
export type SignaturesListResponses = {
    /**
     * SignatureList
     */
    200: SignatureList;
};
export type SignaturesListResponse = SignaturesListResponses[keyof SignaturesListResponses];
export type SignaturesCreateData = {
    body: WriteSignature;
    headers?: {
        /**
         * The workspace the request acts in. An API key acts in its own workspace, so it may leave this out.
         */
        'peal-workspace'?: string;
        /**
         * Any string of 1 to 255 characters the client draws once per change it means to make. Sent again with the same request within 30 days, the change applies once and the first answer comes back; sent with another request, it is refused (`idempotency_key_reused`) where the request creates something. The webhooks routes differ, as their descriptions say: a create under a key that made an endpoint is refused (`webhook_already_created`), with no expiry, since a secret is never shown twice; a rotation draws a new secret each time; a change applies again alike.
         */
        'idempotency-key'?: string;
    };
    path?: never;
    query?: never;
    url: '/api/v1/signatures';
};
export type SignaturesCreateErrors = {
    /**
     * The request does not match what the endpoint takes: `issues` lists what was wrong, each with its place in the request (`path`, `query`, `headers` or `body`, then the field), and `field` names the first. Reading may stop at the first problem. Nothing was done.
     */
    400: InvalidRequestEncoded;
    /**
     * Send an API key as a bearer token, or sign in: the request has no valid credentials.
     */
    401: UnauthenticatedEncoded;
    /**
     * The credentials are valid but do not allow this: `permission` names what the caller's role, key or token lacks, or `reason` says why.
     */
    403: ForbiddenEncoded;
    /**
     * No workspace has this id, or you are not a member of it: both are answered alike. Check the `Peal-Workspace` header.
     */
    404: WorkspaceNotFoundEncoded;
    /**
     * The `Idempotency-Key` was sent before with another request: nothing was made. Send a new request under a new key. | Another of the workspace's things of this kind has this name, whatever its case. | The workspace keeps as many of these as it may (`maximum`): remove one first.
     */
    409: IdempotencyKeyReusedEncoded | NameInUseEncoded | LimitReachedEncoded;
    /**
     * The key or application sent more requests this minute than it may: wait `retryAfterSeconds` (the `Retry-After` header), then send again. Nothing was done. `RateLimit-Limit`, `RateLimit-Remaining` and `RateLimit-Reset` on every answer say where the caller stands.
     */
    429: RateLimitedEncoded;
};
export type SignaturesCreateError = SignaturesCreateErrors[keyof SignaturesCreateErrors];
export type SignaturesCreateResponses = {
    /**
     * Signature
     */
    200: Signature;
};
export type SignaturesCreateResponse = SignaturesCreateResponses[keyof SignaturesCreateResponses];
export type SignaturesRemoveData = {
    body?: never;
    headers?: {
        /**
         * The workspace the request acts in. An API key acts in its own workspace, so it may leave this out.
         */
        'peal-workspace'?: string;
        /**
         * Any string of 1 to 255 characters the client draws once per change it means to make. Sent again with the same request within 30 days, the change applies once and the first answer comes back; sent with another request, it is refused (`idempotency_key_reused`) where the request creates something. The webhooks routes differ, as their descriptions say: a create under a key that made an endpoint is refused (`webhook_already_created`), with no expiry, since a secret is never shown twice; a rotation draws a new secret each time; a change applies again alike.
         */
        'idempotency-key'?: string;
    };
    path: {
        signatureId: string;
    };
    query?: never;
    url: '/api/v1/signatures/{signatureId}';
};
export type SignaturesRemoveErrors = {
    /**
     * The request does not match what the endpoint takes: `issues` lists what was wrong, each with its place in the request (`path`, `query`, `headers` or `body`, then the field), and `field` names the first. Reading may stop at the first problem. Nothing was done.
     */
    400: InvalidRequestEncoded;
    /**
     * Send an API key as a bearer token, or sign in: the request has no valid credentials.
     */
    401: UnauthenticatedEncoded;
    /**
     * The credentials are valid but do not allow this: `permission` names what the caller's role, key or token lacks, or `reason` says why.
     */
    403: ForbiddenEncoded;
    /**
     * No workspace has this id, or you are not a member of it: both are answered alike. Check the `Peal-Workspace` header. | No signature of the workspace has this id.
     */
    404: WorkspaceNotFoundEncoded | SignatureNotFoundEncoded;
    /**
     * The key or application sent more requests this minute than it may: wait `retryAfterSeconds` (the `Retry-After` header), then send again. Nothing was done. `RateLimit-Limit`, `RateLimit-Remaining` and `RateLimit-Reset` on every answer say where the caller stands.
     */
    429: RateLimitedEncoded;
};
export type SignaturesRemoveError = SignaturesRemoveErrors[keyof SignaturesRemoveErrors];
export type SignaturesRemoveResponses = {
    /**
     * <No Content>
     */
    204: void;
};
export type SignaturesRemoveResponse = SignaturesRemoveResponses[keyof SignaturesRemoveResponses];
export type SignaturesGetData = {
    body?: never;
    headers?: {
        /**
         * The workspace the request acts in. An API key acts in its own workspace, so it may leave this out.
         */
        'peal-workspace'?: string;
    };
    path: {
        signatureId: string;
    };
    query?: never;
    url: '/api/v1/signatures/{signatureId}';
};
export type SignaturesGetErrors = {
    /**
     * The request does not match what the endpoint takes: `issues` lists what was wrong, each with its place in the request (`path`, `query`, `headers` or `body`, then the field), and `field` names the first. Reading may stop at the first problem. Nothing was done.
     */
    400: InvalidRequestEncoded;
    /**
     * Send an API key as a bearer token, or sign in: the request has no valid credentials.
     */
    401: UnauthenticatedEncoded;
    /**
     * The credentials are valid but do not allow this: `permission` names what the caller's role, key or token lacks, or `reason` says why.
     */
    403: ForbiddenEncoded;
    /**
     * No workspace has this id, or you are not a member of it: both are answered alike. Check the `Peal-Workspace` header. | No signature of the workspace has this id.
     */
    404: WorkspaceNotFoundEncoded | SignatureNotFoundEncoded;
    /**
     * The key or application sent more requests this minute than it may: wait `retryAfterSeconds` (the `Retry-After` header), then send again. Nothing was done. `RateLimit-Limit`, `RateLimit-Remaining` and `RateLimit-Reset` on every answer say where the caller stands.
     */
    429: RateLimitedEncoded;
};
export type SignaturesGetError = SignaturesGetErrors[keyof SignaturesGetErrors];
export type SignaturesGetResponses = {
    /**
     * Signature
     */
    200: Signature;
};
export type SignaturesGetResponse = SignaturesGetResponses[keyof SignaturesGetResponses];
export type SignaturesReplaceData = {
    body: WriteSignature;
    headers?: {
        /**
         * The workspace the request acts in. An API key acts in its own workspace, so it may leave this out.
         */
        'peal-workspace'?: string;
        /**
         * Any string of 1 to 255 characters the client draws once per change it means to make. Sent again with the same request within 30 days, the change applies once and the first answer comes back; sent with another request, it is refused (`idempotency_key_reused`) where the request creates something. The webhooks routes differ, as their descriptions say: a create under a key that made an endpoint is refused (`webhook_already_created`), with no expiry, since a secret is never shown twice; a rotation draws a new secret each time; a change applies again alike.
         */
        'idempotency-key'?: string;
    };
    path: {
        signatureId: string;
    };
    query?: never;
    url: '/api/v1/signatures/{signatureId}';
};
export type SignaturesReplaceErrors = {
    /**
     * The request does not match what the endpoint takes: `issues` lists what was wrong, each with its place in the request (`path`, `query`, `headers` or `body`, then the field), and `field` names the first. Reading may stop at the first problem. Nothing was done.
     */
    400: InvalidRequestEncoded;
    /**
     * Send an API key as a bearer token, or sign in: the request has no valid credentials.
     */
    401: UnauthenticatedEncoded;
    /**
     * The credentials are valid but do not allow this: `permission` names what the caller's role, key or token lacks, or `reason` says why.
     */
    403: ForbiddenEncoded;
    /**
     * No workspace has this id, or you are not a member of it: both are answered alike. Check the `Peal-Workspace` header. | No signature of the workspace has this id.
     */
    404: WorkspaceNotFoundEncoded | SignatureNotFoundEncoded;
    /**
     * Another of the workspace's things of this kind has this name, whatever its case.
     */
    409: NameInUseEncoded;
    /**
     * The key or application sent more requests this minute than it may: wait `retryAfterSeconds` (the `Retry-After` header), then send again. Nothing was done. `RateLimit-Limit`, `RateLimit-Remaining` and `RateLimit-Reset` on every answer say where the caller stands.
     */
    429: RateLimitedEncoded;
};
export type SignaturesReplaceError = SignaturesReplaceErrors[keyof SignaturesReplaceErrors];
export type SignaturesReplaceResponses = {
    /**
     * Signature
     */
    200: Signature;
};
export type SignaturesReplaceResponse = SignaturesReplaceResponses[keyof SignaturesReplaceResponses];
export type SocialAccountSetsListData = {
    body?: never;
    headers?: {
        /**
         * The workspace the request acts in. An API key acts in its own workspace, so it may leave this out.
         */
        'peal-workspace'?: string;
    };
    path?: never;
    query?: never;
    url: '/api/v1/social-account-sets';
};
export type SocialAccountSetsListErrors = {
    /**
     * The request does not match what the endpoint takes: `issues` lists what was wrong, each with its place in the request (`path`, `query`, `headers` or `body`, then the field), and `field` names the first. Reading may stop at the first problem. Nothing was done.
     */
    400: InvalidRequestEncoded;
    /**
     * Send an API key as a bearer token, or sign in: the request has no valid credentials.
     */
    401: UnauthenticatedEncoded;
    /**
     * The credentials are valid but do not allow this: `permission` names what the caller's role, key or token lacks, or `reason` says why.
     */
    403: ForbiddenEncoded;
    /**
     * No workspace has this id, or you are not a member of it: both are answered alike. Check the `Peal-Workspace` header.
     */
    404: WorkspaceNotFoundEncoded;
    /**
     * The key or application sent more requests this minute than it may: wait `retryAfterSeconds` (the `Retry-After` header), then send again. Nothing was done. `RateLimit-Limit`, `RateLimit-Remaining` and `RateLimit-Reset` on every answer say where the caller stands.
     */
    429: RateLimitedEncoded;
};
export type SocialAccountSetsListError = SocialAccountSetsListErrors[keyof SocialAccountSetsListErrors];
export type SocialAccountSetsListResponses = {
    /**
     * SocialAccountSetList
     */
    200: SocialAccountSetList;
};
export type SocialAccountSetsListResponse = SocialAccountSetsListResponses[keyof SocialAccountSetsListResponses];
export type SocialAccountSetsCreateData = {
    body: WriteSocialAccountSet;
    headers?: {
        /**
         * The workspace the request acts in. An API key acts in its own workspace, so it may leave this out.
         */
        'peal-workspace'?: string;
        /**
         * Any string of 1 to 255 characters the client draws once per change it means to make. Sent again with the same request within 30 days, the change applies once and the first answer comes back; sent with another request, it is refused (`idempotency_key_reused`) where the request creates something. The webhooks routes differ, as their descriptions say: a create under a key that made an endpoint is refused (`webhook_already_created`), with no expiry, since a secret is never shown twice; a rotation draws a new secret each time; a change applies again alike.
         */
        'idempotency-key'?: string;
    };
    path?: never;
    query?: never;
    url: '/api/v1/social-account-sets';
};
export type SocialAccountSetsCreateErrors = {
    /**
     * The request does not match what the endpoint takes: `issues` lists what was wrong, each with its place in the request (`path`, `query`, `headers` or `body`, then the field), and `field` names the first. Reading may stop at the first problem. Nothing was done.
     */
    400: InvalidRequestEncoded;
    /**
     * Send an API key as a bearer token, or sign in: the request has no valid credentials.
     */
    401: UnauthenticatedEncoded;
    /**
     * The credentials are valid but do not allow this: `permission` names what the caller's role, key or token lacks, or `reason` says why.
     */
    403: ForbiddenEncoded;
    /**
     * No workspace has this id, or you are not a member of it: both are answered alike. Check the `Peal-Workspace` header.
     */
    404: WorkspaceNotFoundEncoded;
    /**
     * The `Idempotency-Key` was sent before with another request: nothing was made. Send a new request under a new key. | Another of the workspace's things of this kind has this name, whatever its case. | The workspace keeps as many of these as it may (`maximum`): remove one first.
     */
    409: IdempotencyKeyReusedEncoded | NameInUseEncoded | LimitReachedEncoded;
    /**
     * The set gives options for a social account it does not hold. | What the post says breaks the rules of a platform it goes to: `violations` lists each rule, with the part and the social account.
     */
    422: OptionsWithoutSocialAccountEncoded | ContentRejectedEncoded;
    /**
     * The key or application sent more requests this minute than it may: wait `retryAfterSeconds` (the `Retry-After` header), then send again. Nothing was done. `RateLimit-Limit`, `RateLimit-Remaining` and `RateLimit-Reset` on every answer say where the caller stands.
     */
    429: RateLimitedEncoded;
};
export type SocialAccountSetsCreateError = SocialAccountSetsCreateErrors[keyof SocialAccountSetsCreateErrors];
export type SocialAccountSetsCreateResponses = {
    /**
     * SocialAccountSet
     */
    200: SocialAccountSet;
};
export type SocialAccountSetsCreateResponse = SocialAccountSetsCreateResponses[keyof SocialAccountSetsCreateResponses];
export type SocialAccountSetsRemoveData = {
    body?: never;
    headers?: {
        /**
         * The workspace the request acts in. An API key acts in its own workspace, so it may leave this out.
         */
        'peal-workspace'?: string;
        /**
         * Any string of 1 to 255 characters the client draws once per change it means to make. Sent again with the same request within 30 days, the change applies once and the first answer comes back; sent with another request, it is refused (`idempotency_key_reused`) where the request creates something. The webhooks routes differ, as their descriptions say: a create under a key that made an endpoint is refused (`webhook_already_created`), with no expiry, since a secret is never shown twice; a rotation draws a new secret each time; a change applies again alike.
         */
        'idempotency-key'?: string;
    };
    path: {
        socialAccountSetId: string;
    };
    query?: never;
    url: '/api/v1/social-account-sets/{socialAccountSetId}';
};
export type SocialAccountSetsRemoveErrors = {
    /**
     * The request does not match what the endpoint takes: `issues` lists what was wrong, each with its place in the request (`path`, `query`, `headers` or `body`, then the field), and `field` names the first. Reading may stop at the first problem. Nothing was done.
     */
    400: InvalidRequestEncoded;
    /**
     * Send an API key as a bearer token, or sign in: the request has no valid credentials.
     */
    401: UnauthenticatedEncoded;
    /**
     * The credentials are valid but do not allow this: `permission` names what the caller's role, key or token lacks, or `reason` says why.
     */
    403: ForbiddenEncoded;
    /**
     * No workspace has this id, or you are not a member of it: both are answered alike. Check the `Peal-Workspace` header. | No social account set of the workspace has this id.
     */
    404: WorkspaceNotFoundEncoded | SocialAccountSetNotFoundEncoded;
    /**
     * The key or application sent more requests this minute than it may: wait `retryAfterSeconds` (the `Retry-After` header), then send again. Nothing was done. `RateLimit-Limit`, `RateLimit-Remaining` and `RateLimit-Reset` on every answer say where the caller stands.
     */
    429: RateLimitedEncoded;
};
export type SocialAccountSetsRemoveError = SocialAccountSetsRemoveErrors[keyof SocialAccountSetsRemoveErrors];
export type SocialAccountSetsRemoveResponses = {
    /**
     * <No Content>
     */
    204: void;
};
export type SocialAccountSetsRemoveResponse = SocialAccountSetsRemoveResponses[keyof SocialAccountSetsRemoveResponses];
export type SocialAccountSetsGetData = {
    body?: never;
    headers?: {
        /**
         * The workspace the request acts in. An API key acts in its own workspace, so it may leave this out.
         */
        'peal-workspace'?: string;
    };
    path: {
        socialAccountSetId: string;
    };
    query?: never;
    url: '/api/v1/social-account-sets/{socialAccountSetId}';
};
export type SocialAccountSetsGetErrors = {
    /**
     * The request does not match what the endpoint takes: `issues` lists what was wrong, each with its place in the request (`path`, `query`, `headers` or `body`, then the field), and `field` names the first. Reading may stop at the first problem. Nothing was done.
     */
    400: InvalidRequestEncoded;
    /**
     * Send an API key as a bearer token, or sign in: the request has no valid credentials.
     */
    401: UnauthenticatedEncoded;
    /**
     * The credentials are valid but do not allow this: `permission` names what the caller's role, key or token lacks, or `reason` says why.
     */
    403: ForbiddenEncoded;
    /**
     * No workspace has this id, or you are not a member of it: both are answered alike. Check the `Peal-Workspace` header. | No social account set of the workspace has this id.
     */
    404: WorkspaceNotFoundEncoded | SocialAccountSetNotFoundEncoded;
    /**
     * The key or application sent more requests this minute than it may: wait `retryAfterSeconds` (the `Retry-After` header), then send again. Nothing was done. `RateLimit-Limit`, `RateLimit-Remaining` and `RateLimit-Reset` on every answer say where the caller stands.
     */
    429: RateLimitedEncoded;
};
export type SocialAccountSetsGetError = SocialAccountSetsGetErrors[keyof SocialAccountSetsGetErrors];
export type SocialAccountSetsGetResponses = {
    /**
     * SocialAccountSet
     */
    200: SocialAccountSet;
};
export type SocialAccountSetsGetResponse = SocialAccountSetsGetResponses[keyof SocialAccountSetsGetResponses];
export type SocialAccountSetsReplaceData = {
    body: WriteSocialAccountSet;
    headers?: {
        /**
         * The workspace the request acts in. An API key acts in its own workspace, so it may leave this out.
         */
        'peal-workspace'?: string;
        /**
         * Any string of 1 to 255 characters the client draws once per change it means to make. Sent again with the same request within 30 days, the change applies once and the first answer comes back; sent with another request, it is refused (`idempotency_key_reused`) where the request creates something. The webhooks routes differ, as their descriptions say: a create under a key that made an endpoint is refused (`webhook_already_created`), with no expiry, since a secret is never shown twice; a rotation draws a new secret each time; a change applies again alike.
         */
        'idempotency-key'?: string;
    };
    path: {
        socialAccountSetId: string;
    };
    query?: never;
    url: '/api/v1/social-account-sets/{socialAccountSetId}';
};
export type SocialAccountSetsReplaceErrors = {
    /**
     * The request does not match what the endpoint takes: `issues` lists what was wrong, each with its place in the request (`path`, `query`, `headers` or `body`, then the field), and `field` names the first. Reading may stop at the first problem. Nothing was done.
     */
    400: InvalidRequestEncoded;
    /**
     * Send an API key as a bearer token, or sign in: the request has no valid credentials.
     */
    401: UnauthenticatedEncoded;
    /**
     * The credentials are valid but do not allow this: `permission` names what the caller's role, key or token lacks, or `reason` says why.
     */
    403: ForbiddenEncoded;
    /**
     * No workspace has this id, or you are not a member of it: both are answered alike. Check the `Peal-Workspace` header. | No social account set of the workspace has this id.
     */
    404: WorkspaceNotFoundEncoded | SocialAccountSetNotFoundEncoded;
    /**
     * Another of the workspace's things of this kind has this name, whatever its case.
     */
    409: NameInUseEncoded;
    /**
     * The set gives options for a social account it does not hold. | What the post says breaks the rules of a platform it goes to: `violations` lists each rule, with the part and the social account.
     */
    422: OptionsWithoutSocialAccountEncoded | ContentRejectedEncoded;
    /**
     * The key or application sent more requests this minute than it may: wait `retryAfterSeconds` (the `Retry-After` header), then send again. Nothing was done. `RateLimit-Limit`, `RateLimit-Remaining` and `RateLimit-Reset` on every answer say where the caller stands.
     */
    429: RateLimitedEncoded;
};
export type SocialAccountSetsReplaceError = SocialAccountSetsReplaceErrors[keyof SocialAccountSetsReplaceErrors];
export type SocialAccountSetsReplaceResponses = {
    /**
     * SocialAccountSet
     */
    200: SocialAccountSet;
};
export type SocialAccountSetsReplaceResponse = SocialAccountSetsReplaceResponses[keyof SocialAccountSetsReplaceResponses];
export type UsageGetData = {
    body?: never;
    headers?: {
        /**
         * The workspace the request acts in. An API key acts in its own workspace, so it may leave this out.
         */
        'peal-workspace'?: string;
    };
    path?: never;
    query?: {
        /**
         * `2026-12`; this month by default.
         */
        month?: string;
    };
    url: '/api/v1/usage';
};
export type UsageGetErrors = {
    /**
     * The request does not match what the endpoint takes: `issues` lists what was wrong, each with its place in the request (`path`, `query`, `headers` or `body`, then the field), and `field` names the first. Reading may stop at the first problem. Nothing was done.
     */
    400: InvalidRequestEncoded;
    /**
     * Send an API key as a bearer token, or sign in: the request has no valid credentials.
     */
    401: UnauthenticatedEncoded;
    /**
     * The credentials are valid but do not allow this: `permission` names what the caller's role, key or token lacks, or `reason` says why.
     */
    403: ForbiddenEncoded;
    /**
     * No workspace has this id, or you are not a member of it: both are answered alike. Check the `Peal-Workspace` header.
     */
    404: WorkspaceNotFoundEncoded;
    /**
     * The key or application sent more requests this minute than it may: wait `retryAfterSeconds` (the `Retry-After` header), then send again. Nothing was done. `RateLimit-Limit`, `RateLimit-Remaining` and `RateLimit-Reset` on every answer say where the caller stands.
     */
    429: RateLimitedEncoded;
};
export type UsageGetError = UsageGetErrors[keyof UsageGetErrors];
export type UsageGetResponses = {
    /**
     * Usage
     */
    200: Usage;
};
export type UsageGetResponse = UsageGetResponses[keyof UsageGetResponses];
export type LinksStatusData = {
    body?: never;
    headers?: {
        /**
         * The workspace the request acts in. An API key acts in its own workspace, so it may leave this out.
         */
        'peal-workspace'?: string;
    };
    path?: never;
    query?: never;
    url: '/api/v1/links/status';
};
export type LinksStatusErrors = {
    /**
     * The request does not match what the endpoint takes: `issues` lists what was wrong, each with its place in the request (`path`, `query`, `headers` or `body`, then the field), and `field` names the first. Reading may stop at the first problem. Nothing was done.
     */
    400: InvalidRequestEncoded;
    /**
     * Send an API key as a bearer token, or sign in: the request has no valid credentials.
     */
    401: UnauthenticatedEncoded;
    /**
     * The credentials are valid but do not allow this: `permission` names what the caller's role, key or token lacks, or `reason` says why.
     */
    403: ForbiddenEncoded;
    /**
     * No workspace has this id, or you are not a member of it: both are answered alike. Check the `Peal-Workspace` header.
     */
    404: WorkspaceNotFoundEncoded;
    /**
     * The key or application sent more requests this minute than it may: wait `retryAfterSeconds` (the `Retry-After` header), then send again. Nothing was done. `RateLimit-Limit`, `RateLimit-Remaining` and `RateLimit-Reset` on every answer say where the caller stands.
     */
    429: RateLimitedEncoded;
};
export type LinksStatusError = LinksStatusErrors[keyof LinksStatusErrors];
export type LinksStatusResponses = {
    /**
     * ShortLinkStatus
     */
    200: ShortLinkStatus;
};
export type LinksStatusResponse = LinksStatusResponses[keyof LinksStatusResponses];
export type LinksSetDefaultData = {
    body: ShortLinkSettings;
    headers?: {
        /**
         * The workspace the request acts in. An API key acts in its own workspace, so it may leave this out.
         */
        'peal-workspace'?: string;
        /**
         * Any string of 1 to 255 characters the client draws once per change it means to make. Sent again with the same request within 30 days, the change applies once and the first answer comes back; sent with another request, it is refused (`idempotency_key_reused`) where the request creates something. The webhooks routes differ, as their descriptions say: a create under a key that made an endpoint is refused (`webhook_already_created`), with no expiry, since a secret is never shown twice; a rotation draws a new secret each time; a change applies again alike.
         */
        'idempotency-key'?: string;
    };
    path?: never;
    query?: never;
    url: '/api/v1/links/settings';
};
export type LinksSetDefaultErrors = {
    /**
     * The request does not match what the endpoint takes: `issues` lists what was wrong, each with its place in the request (`path`, `query`, `headers` or `body`, then the field), and `field` names the first. Reading may stop at the first problem. Nothing was done.
     */
    400: InvalidRequestEncoded;
    /**
     * Send an API key as a bearer token, or sign in: the request has no valid credentials.
     */
    401: UnauthenticatedEncoded;
    /**
     * The credentials are valid but do not allow this: `permission` names what the caller's role, key or token lacks, or `reason` says why.
     */
    403: ForbiddenEncoded;
    /**
     * No workspace has this id, or you are not a member of it: both are answered alike. Check the `Peal-Workspace` header.
     */
    404: WorkspaceNotFoundEncoded;
    /**
     * The key or application sent more requests this minute than it may: wait `retryAfterSeconds` (the `Retry-After` header), then send again. Nothing was done. `RateLimit-Limit`, `RateLimit-Remaining` and `RateLimit-Reset` on every answer say where the caller stands.
     */
    429: RateLimitedEncoded;
};
export type LinksSetDefaultError = LinksSetDefaultErrors[keyof LinksSetDefaultErrors];
export type LinksSetDefaultResponses = {
    /**
     * ShortLinkStatus
     */
    200: ShortLinkStatus;
};
export type LinksSetDefaultResponse = LinksSetDefaultResponses[keyof LinksSetDefaultResponses];
export type LinksListData = {
    body?: never;
    headers?: {
        /**
         * The workspace the request acts in. An API key acts in its own workspace, so it may leave this out.
         */
        'peal-workspace'?: string;
    };
    path?: never;
    query?: {
        socialAccountId?: string;
        /**
         * The `nextCursor` of the page before, as given.
         */
        cursor?: string;
        from?: string;
        limit?: string;
        postId?: string;
        to?: string;
    };
    url: '/api/v1/links';
};
export type LinksListErrors = {
    /**
     * The cursor is not one this list gave. Start again from the first page. | The range of days ends before it starts, or spans more days than the endpoint counts. | The request does not match what the endpoint takes: `issues` lists what was wrong, each with its place in the request (`path`, `query`, `headers` or `body`, then the field), and `field` names the first. Reading may stop at the first problem. Nothing was done.
     */
    400: InvalidCursorEncoded | InvalidDateRangeEncoded | InvalidRequestEncoded;
    /**
     * Send an API key as a bearer token, or sign in: the request has no valid credentials.
     */
    401: UnauthenticatedEncoded;
    /**
     * The credentials are valid but do not allow this: `permission` names what the caller's role, key or token lacks, or `reason` says why.
     */
    403: ForbiddenEncoded;
    /**
     * No workspace has this id, or you are not a member of it: both are answered alike. Check the `Peal-Workspace` header.
     */
    404: WorkspaceNotFoundEncoded;
    /**
     * The key or application sent more requests this minute than it may: wait `retryAfterSeconds` (the `Retry-After` header), then send again. Nothing was done. `RateLimit-Limit`, `RateLimit-Remaining` and `RateLimit-Reset` on every answer say where the caller stands.
     */
    429: RateLimitedEncoded;
};
export type LinksListError = LinksListErrors[keyof LinksListErrors];
export type LinksListResponses = {
    /**
     * ShortLinkPage
     */
    200: ShortLinkPage;
};
export type LinksListResponse = LinksListResponses[keyof LinksListResponses];
export type LinksGetData = {
    body?: never;
    headers?: {
        /**
         * The workspace the request acts in. An API key acts in its own workspace, so it may leave this out.
         */
        'peal-workspace'?: string;
    };
    path: {
        code: string;
    };
    query?: {
        from?: string;
        to?: string;
    };
    url: '/api/v1/links/{code}';
};
export type LinksGetErrors = {
    /**
     * The range of days ends before it starts, or spans more days than the endpoint counts. | The request does not match what the endpoint takes: `issues` lists what was wrong, each with its place in the request (`path`, `query`, `headers` or `body`, then the field), and `field` names the first. Reading may stop at the first problem. Nothing was done.
     */
    400: InvalidDateRangeEncoded | InvalidRequestEncoded;
    /**
     * Send an API key as a bearer token, or sign in: the request has no valid credentials.
     */
    401: UnauthenticatedEncoded;
    /**
     * The credentials are valid but do not allow this: `permission` names what the caller's role, key or token lacks, or `reason` says why.
     */
    403: ForbiddenEncoded;
    /**
     * No workspace has this id, or you are not a member of it: both are answered alike. Check the `Peal-Workspace` header. | The workspace has no short link with this code.
     */
    404: WorkspaceNotFoundEncoded | ShortLinkNotFoundEncoded;
    /**
     * The key or application sent more requests this minute than it may: wait `retryAfterSeconds` (the `Retry-After` header), then send again. Nothing was done. `RateLimit-Limit`, `RateLimit-Remaining` and `RateLimit-Reset` on every answer say where the caller stands.
     */
    429: RateLimitedEncoded;
};
export type LinksGetError = LinksGetErrors[keyof LinksGetErrors];
export type LinksGetResponses = {
    /**
     * ShortLinkReport
     */
    200: ShortLinkReport;
};
export type LinksGetResponse = LinksGetResponses[keyof LinksGetResponses];
export type AnalyticsExportData = {
    body?: never;
    headers?: {
        /**
         * The workspace the request acts in. An API key acts in its own workspace, so it may leave this out.
         */
        'peal-workspace'?: string;
    };
    path?: never;
    query: {
        /**
         * `posts`: each post published over the range, with its counts. `days`: each social account's days.
         */
        kind: 'posts' | 'days';
        /**
         * `csv`, or `ndjson`: one JSON object a line.
         */
        format: 'csv' | 'ndjson';
        from: string;
        to: string;
    };
    url: '/api/v1/analytics/export';
};
export type AnalyticsExportErrors = {
    /**
     * The range of days ends before it starts, or spans more days than the endpoint counts. | The request does not match what the endpoint takes: `issues` lists what was wrong, each with its place in the request (`path`, `query`, `headers` or `body`, then the field), and `field` names the first. Reading may stop at the first problem. Nothing was done.
     */
    400: InvalidDateRangeEncoded | InvalidRequestEncoded;
    /**
     * Send an API key as a bearer token, or sign in: the request has no valid credentials.
     */
    401: UnauthenticatedEncoded;
    /**
     * The credentials are valid but do not allow this: `permission` names what the caller's role, key or token lacks, or `reason` says why.
     */
    403: ForbiddenEncoded;
    /**
     * No workspace has this id, or you are not a member of it: both are answered alike. Check the `Peal-Workspace` header.
     */
    404: WorkspaceNotFoundEncoded;
    /**
     * The key or application sent more requests this minute than it may: wait `retryAfterSeconds` (the `Retry-After` header), then send again. Nothing was done. `RateLimit-Limit`, `RateLimit-Remaining` and `RateLimit-Reset` on every answer say where the caller stands.
     */
    429: RateLimitedEncoded;
};
export type AnalyticsExportError = AnalyticsExportErrors[keyof AnalyticsExportErrors];
export type AnalyticsExportResponses = {
    /**
     * One line a post or a social account's day, after a line of the columns. | One JSON object a line, a post or a social account's day, keyed by the columns.
     */
    200: AnalyticsCsv;
};
export type AnalyticsExportResponse = AnalyticsExportResponses[keyof AnalyticsExportResponses];
export type AnalyticsPostsData = {
    body?: never;
    headers?: {
        /**
         * The workspace the request acts in. An API key acts in its own workspace, so it may leave this out.
         */
        'peal-workspace'?: string;
    };
    path?: never;
    query?: {
        from?: string;
        to?: string;
        /**
         * Limit results to one connected social account id.
         */
        socialAccountId?: string;
        platform?: Platform;
        source?: AnalyticsPostSourceFilter;
        /**
         * Comma-separated tag ids (at most 50) to filter Peal posts by.
         */
        tags?: string;
        sort?: AnalyticsPostSort;
        order?: AnalyticsSortOrder;
        /**
         * The `nextCursor` of the page before, as given. Leave it out for the first page.
         */
        cursor?: string;
        limit?: string;
    };
    url: '/api/v1/analytics/posts';
};
export type AnalyticsPostsErrors = {
    /**
     * The cursor is not one this list gave. Start again from the first page. | The range of days ends before it starts, or spans more days than the endpoint counts. | The request does not match what the endpoint takes: `issues` lists what was wrong, each with its place in the request (`path`, `query`, `headers` or `body`, then the field), and `field` names the first. Reading may stop at the first problem. Nothing was done.
     */
    400: InvalidCursorEncoded | InvalidDateRangeEncoded | InvalidRequestEncoded;
    /**
     * Send an API key as a bearer token, or sign in: the request has no valid credentials.
     */
    401: UnauthenticatedEncoded;
    /**
     * The credentials are valid but do not allow this: `permission` names what the caller's role, key or token lacks, or `reason` says why.
     */
    403: ForbiddenEncoded;
    /**
     * No workspace has this id, or you are not a member of it: both are answered alike. Check the `Peal-Workspace` header.
     */
    404: WorkspaceNotFoundEncoded;
    /**
     * The key or application sent more requests this minute than it may: wait `retryAfterSeconds` (the `Retry-After` header), then send again. Nothing was done. `RateLimit-Limit`, `RateLimit-Remaining` and `RateLimit-Reset` on every answer say where the caller stands.
     */
    429: RateLimitedEncoded;
};
export type AnalyticsPostsError = AnalyticsPostsErrors[keyof AnalyticsPostsErrors];
export type AnalyticsPostsResponses = {
    /**
     * One page of tracked posts with their latest metrics.
     */
    200: AnalyticsPostPage;
};
export type AnalyticsPostsResponse = AnalyticsPostsResponses[keyof AnalyticsPostsResponses];
export type AnalyticsPostTimelineData = {
    body?: never;
    headers?: {
        /**
         * The workspace the request acts in. An API key acts in its own workspace, so it may leave this out.
         */
        'peal-workspace'?: string;
    };
    path: {
        /**
         * A tracked target id or Peal publishing post id.
         */
        postId: string;
    };
    query?: {
        /**
         * When looking up a multi-account publishing post id, narrow to one connected social account.
         */
        socialAccountId?: string;
    };
    url: '/api/v1/analytics/posts/{postId}/timeline';
};
export type AnalyticsPostTimelineErrors = {
    /**
     * The request does not match what the endpoint takes: `issues` lists what was wrong, each with its place in the request (`path`, `query`, `headers` or `body`, then the field), and `field` names the first. Reading may stop at the first problem. Nothing was done.
     */
    400: InvalidRequestEncoded;
    /**
     * Send an API key as a bearer token, or sign in: the request has no valid credentials.
     */
    401: UnauthenticatedEncoded;
    /**
     * The credentials are valid but do not allow this: `permission` names what the caller's role, key or token lacks, or `reason` says why.
     */
    403: ForbiddenEncoded;
    /**
     * No workspace has this id, or you are not a member of it: both are answered alike. Check the `Peal-Workspace` header. | No post of the workspace has this id.
     */
    404: WorkspaceNotFoundEncoded | PostNotFoundEncoded;
    /**
     * The key or application sent more requests this minute than it may: wait `retryAfterSeconds` (the `Retry-After` header), then send again. Nothing was done. `RateLimit-Limit`, `RateLimit-Remaining` and `RateLimit-Reset` on every answer say where the caller stands.
     */
    429: RateLimitedEncoded;
};
export type AnalyticsPostTimelineError = AnalyticsPostTimelineErrors[keyof AnalyticsPostTimelineErrors];
export type AnalyticsPostTimelineResponses = {
    /**
     * A post's latest metrics alongside its historical snapshot timeline.
     */
    200: AnalyticsPostTimeline;
};
export type AnalyticsPostTimelineResponse = AnalyticsPostTimelineResponses[keyof AnalyticsPostTimelineResponses];
export type AnalyticsDashboardData = {
    body?: never;
    headers?: {
        /**
         * The workspace the request acts in. An API key acts in its own workspace, so it may leave this out.
         */
        'peal-workspace'?: string;
    };
    path?: never;
    query?: {
        from?: string;
        to?: string;
        /**
         * Limit results to one connected social account id.
         */
        socialAccountId?: string;
        platform?: Platform;
        topPostsLimit?: string;
        recentPostsLimit?: string;
    };
    url: '/api/v1/analytics/dashboard';
};
export type AnalyticsDashboardErrors = {
    /**
     * The range of days ends before it starts, or spans more days than the endpoint counts. | The request does not match what the endpoint takes: `issues` lists what was wrong, each with its place in the request (`path`, `query`, `headers` or `body`, then the field), and `field` names the first. Reading may stop at the first problem. Nothing was done.
     */
    400: InvalidDateRangeEncoded | InvalidRequestEncoded;
    /**
     * Send an API key as a bearer token, or sign in: the request has no valid credentials.
     */
    401: UnauthenticatedEncoded;
    /**
     * The credentials are valid but do not allow this: `permission` names what the caller's role, key or token lacks, or `reason` says why.
     */
    403: ForbiddenEncoded;
    /**
     * No workspace has this id, or you are not a member of it: both are answered alike. Check the `Peal-Workspace` header.
     */
    404: WorkspaceNotFoundEncoded;
    /**
     * The key or application sent more requests this minute than it may: wait `retryAfterSeconds` (the `Retry-After` header), then send again. Nothing was done. `RateLimit-Limit`, `RateLimit-Remaining` and `RateLimit-Reset` on every answer say where the caller stands.
     */
    429: RateLimitedEncoded;
};
export type AnalyticsDashboardError = AnalyticsDashboardErrors[keyof AnalyticsDashboardErrors];
export type AnalyticsDashboardResponses = {
    /**
     * Single-call analytics dashboard combining period totals, prior-period comparison, daily series, and top/recent posts.
     */
    200: AnalyticsDashboard;
};
export type AnalyticsDashboardResponse = AnalyticsDashboardResponses[keyof AnalyticsDashboardResponses];
export type AnalyticsDailyMetricsData = {
    body?: never;
    headers?: {
        /**
         * The workspace the request acts in. An API key acts in its own workspace, so it may leave this out.
         */
        'peal-workspace'?: string;
    };
    path?: never;
    query?: {
        from?: string;
        to?: string;
        /**
         * Limit results to one connected social account id.
         */
        socialAccountId?: string;
        platform?: Platform;
    };
    url: '/api/v1/analytics/daily-metrics';
};
export type AnalyticsDailyMetricsErrors = {
    /**
     * The range of days ends before it starts, or spans more days than the endpoint counts. | The request does not match what the endpoint takes: `issues` lists what was wrong, each with its place in the request (`path`, `query`, `headers` or `body`, then the field), and `field` names the first. Reading may stop at the first problem. Nothing was done.
     */
    400: InvalidDateRangeEncoded | InvalidRequestEncoded;
    /**
     * Send an API key as a bearer token, or sign in: the request has no valid credentials.
     */
    401: UnauthenticatedEncoded;
    /**
     * The credentials are valid but do not allow this: `permission` names what the caller's role, key or token lacks, or `reason` says why.
     */
    403: ForbiddenEncoded;
    /**
     * No workspace has this id, or you are not a member of it: both are answered alike. Check the `Peal-Workspace` header.
     */
    404: WorkspaceNotFoundEncoded;
    /**
     * The key or application sent more requests this minute than it may: wait `retryAfterSeconds` (the `Retry-After` header), then send again. Nothing was done. `RateLimit-Limit`, `RateLimit-Remaining` and `RateLimit-Reset` on every answer say where the caller stands.
     */
    429: RateLimitedEncoded;
};
export type AnalyticsDailyMetricsError = AnalyticsDailyMetricsErrors[keyof AnalyticsDailyMetricsErrors];
export type AnalyticsDailyMetricsResponses = {
    /**
     * Daily aggregated metrics across the workspace or filtered account/platform.
     */
    200: AnalyticsDailyMetrics;
};
export type AnalyticsDailyMetricsResponse = AnalyticsDailyMetricsResponses[keyof AnalyticsDailyMetricsResponses];
export type AnalyticsBestTimeData = {
    body?: never;
    headers?: {
        /**
         * The workspace the request acts in. An API key acts in its own workspace, so it may leave this out.
         */
        'peal-workspace'?: string;
    };
    path?: never;
    query: {
        /**
         * Connected social account id to compute best posting times for.
         */
        socialAccountId: string;
        days?: string;
        /**
         * IANA time zone such as `Europe/Paris` (defaults to `UTC`).
         */
        timeZone?: string;
    };
    url: '/api/v1/analytics/best-time';
};
export type AnalyticsBestTimeErrors = {
    /**
     * The request does not match what the endpoint takes: `issues` lists what was wrong, each with its place in the request (`path`, `query`, `headers` or `body`, then the field), and `field` names the first. Reading may stop at the first problem. Nothing was done.
     */
    400: InvalidRequestEncoded;
    /**
     * Send an API key as a bearer token, or sign in: the request has no valid credentials.
     */
    401: UnauthenticatedEncoded;
    /**
     * The credentials are valid but do not allow this: `permission` names what the caller's role, key or token lacks, or `reason` says why.
     */
    403: ForbiddenEncoded;
    /**
     * No workspace has this id, or you are not a member of it: both are answered alike. Check the `Peal-Workspace` header. | No social account of the workspace has this id.
     */
    404: WorkspaceNotFoundEncoded | SocialAccountNotFoundEncoded;
    /**
     * The key or application sent more requests this minute than it may: wait `retryAfterSeconds` (the `Retry-After` header), then send again. Nothing was done. `RateLimit-Limit`, `RateLimit-Remaining` and `RateLimit-Reset` on every answer say where the caller stands.
     */
    429: RateLimitedEncoded;
};
export type AnalyticsBestTimeError = AnalyticsBestTimeErrors[keyof AnalyticsBestTimeErrors];
export type AnalyticsBestTimeResponses = {
    /**
     * Best posting times for a connected social account based on historical engagement.
     */
    200: AnalyticsBestTime;
};
export type AnalyticsBestTimeResponse = AnalyticsBestTimeResponses[keyof AnalyticsBestTimeResponses];
export type AnalyticsFollowerStatsData = {
    body?: never;
    headers?: {
        /**
         * The workspace the request acts in. An API key acts in its own workspace, so it may leave this out.
         */
        'peal-workspace'?: string;
    };
    path?: never;
    query?: {
        from?: string;
        to?: string;
        /**
         * Limit results to one connected social account id.
         */
        socialAccountId?: string;
        platform?: Platform;
        granularity?: AnalyticsGranularity;
    };
    url: '/api/v1/analytics/follower-stats';
};
export type AnalyticsFollowerStatsErrors = {
    /**
     * The range of days ends before it starts, or spans more days than the endpoint counts. | The request does not match what the endpoint takes: `issues` lists what was wrong, each with its place in the request (`path`, `query`, `headers` or `body`, then the field), and `field` names the first. Reading may stop at the first problem. Nothing was done.
     */
    400: InvalidDateRangeEncoded | InvalidRequestEncoded;
    /**
     * Send an API key as a bearer token, or sign in: the request has no valid credentials.
     */
    401: UnauthenticatedEncoded;
    /**
     * The credentials are valid but do not allow this: `permission` names what the caller's role, key or token lacks, or `reason` says why.
     */
    403: ForbiddenEncoded;
    /**
     * No workspace has this id, or you are not a member of it: both are answered alike. Check the `Peal-Workspace` header. | No social account of the workspace has this id.
     */
    404: WorkspaceNotFoundEncoded | SocialAccountNotFoundEncoded;
    /**
     * The key or application sent more requests this minute than it may: wait `retryAfterSeconds` (the `Retry-After` header), then send again. Nothing was done. `RateLimit-Limit`, `RateLimit-Remaining` and `RateLimit-Reset` on every answer say where the caller stands.
     */
    429: RateLimitedEncoded;
};
export type AnalyticsFollowerStatsError = AnalyticsFollowerStatsErrors[keyof AnalyticsFollowerStatsErrors];
export type AnalyticsFollowerStatsResponses = {
    /**
     * Follower statistics across one or all connected social accounts at daily, weekly, or monthly granularity.
     */
    200: AnalyticsFollowerStats;
};
export type AnalyticsFollowerStatsResponse = AnalyticsFollowerStatsResponses[keyof AnalyticsFollowerStatsResponses];
export type AnalyticsExternalPostsData = {
    body?: never;
    headers?: {
        /**
         * The workspace the request acts in. An API key acts in its own workspace, so it may leave this out.
         */
        'peal-workspace'?: string;
    };
    path?: never;
    query?: {
        from?: string;
        to?: string;
        /**
         * Limit results to one connected social account id.
         */
        socialAccountId?: string;
        platform?: Platform;
        sort?: AnalyticsPostSort;
        order?: AnalyticsSortOrder;
        /**
         * The `nextCursor` of the page before, as given. Leave it out for the first page.
         */
        cursor?: string;
        limit?: string;
    };
    url: '/api/v1/analytics/external-posts';
};
export type AnalyticsExternalPostsErrors = {
    /**
     * The cursor is not one this list gave. Start again from the first page. | The range of days ends before it starts, or spans more days than the endpoint counts. | The request does not match what the endpoint takes: `issues` lists what was wrong, each with its place in the request (`path`, `query`, `headers` or `body`, then the field), and `field` names the first. Reading may stop at the first problem. Nothing was done.
     */
    400: InvalidCursorEncoded | InvalidDateRangeEncoded | InvalidRequestEncoded;
    /**
     * Send an API key as a bearer token, or sign in: the request has no valid credentials.
     */
    401: UnauthenticatedEncoded;
    /**
     * The credentials are valid but do not allow this: `permission` names what the caller's role, key or token lacks, or `reason` says why.
     */
    403: ForbiddenEncoded;
    /**
     * No workspace has this id, or you are not a member of it: both are answered alike. Check the `Peal-Workspace` header.
     */
    404: WorkspaceNotFoundEncoded;
    /**
     * The key or application sent more requests this minute than it may: wait `retryAfterSeconds` (the `Retry-After` header), then send again. Nothing was done. `RateLimit-Limit`, `RateLimit-Remaining` and `RateLimit-Reset` on every answer say where the caller stands.
     */
    429: RateLimitedEncoded;
};
export type AnalyticsExternalPostsError = AnalyticsExternalPostsErrors[keyof AnalyticsExternalPostsErrors];
export type AnalyticsExternalPostsResponses = {
    /**
     * One page of tracked posts with their latest metrics.
     */
    200: AnalyticsPostPage;
};
export type AnalyticsExternalPostsResponse = AnalyticsExternalPostsResponses[keyof AnalyticsExternalPostsResponses];
export type AnalyticsSyncExternalPostsData = {
    body: AnalyticsSyncExternalRequest;
    headers?: {
        /**
         * The workspace the request acts in. An API key acts in its own workspace, so it may leave this out.
         */
        'peal-workspace'?: string;
        /**
         * Any string of 1 to 255 characters the client draws once per change it means to make. Sent again with the same request within 30 days, the change applies once and the first answer comes back; sent with another request, it is refused (`idempotency_key_reused`) where the request creates something. The webhooks routes differ, as their descriptions say: a create under a key that made an endpoint is refused (`webhook_already_created`), with no expiry, since a secret is never shown twice; a rotation draws a new secret each time; a change applies again alike.
         */
        'idempotency-key'?: string;
    };
    path?: never;
    query?: never;
    url: '/api/v1/analytics/posts/sync-external';
};
export type AnalyticsSyncExternalPostsErrors = {
    /**
     * The request does not match what the endpoint takes: `issues` lists what was wrong, each with its place in the request (`path`, `query`, `headers` or `body`, then the field), and `field` names the first. Reading may stop at the first problem. Nothing was done.
     */
    400: InvalidRequestEncoded;
    /**
     * Send an API key as a bearer token, or sign in: the request has no valid credentials.
     */
    401: UnauthenticatedEncoded;
    /**
     * The credentials are valid but do not allow this: `permission` names what the caller's role, key or token lacks, or `reason` says why.
     */
    403: ForbiddenEncoded;
    /**
     * No workspace has this id, or you are not a member of it: both are answered alike. Check the `Peal-Workspace` header. | No social account of the workspace has this id.
     */
    404: WorkspaceNotFoundEncoded | SocialAccountNotFoundEncoded;
    /**
     * The key or application sent more requests this minute than it may: wait `retryAfterSeconds` (the `Retry-After` header), then send again. Nothing was done. `RateLimit-Limit`, `RateLimit-Remaining` and `RateLimit-Reset` on every answer say where the caller stands.
     */
    429: RateLimitedEncoded;
};
export type AnalyticsSyncExternalPostsError = AnalyticsSyncExternalPostsErrors[keyof AnalyticsSyncExternalPostsErrors];
export type AnalyticsSyncExternalPostsResponses = {
    /**
     * Summary of a live external-post sync across one or all workspace accounts.
     */
    200: AnalyticsSyncExternalResult;
};
export type AnalyticsSyncExternalPostsResponse = AnalyticsSyncExternalPostsResponses[keyof AnalyticsSyncExternalPostsResponses];
export type AnalyticsDeltaData = {
    body?: never;
    headers?: {
        /**
         * The workspace the request acts in. An API key acts in its own workspace, so it may leave this out.
         */
        'peal-workspace'?: string;
    };
    path?: never;
    query?: {
        /**
         * Limit results to one connected social account id.
         */
        socialAccountId?: string;
        platform?: Platform;
        /**
         * Opaque high-water mark returned as `nextCursor` by the previous delta response. Omit on the initial backfill.
         */
        cursor?: string;
        limit?: string;
    };
    url: '/api/v1/analytics/delta';
};
export type AnalyticsDeltaErrors = {
    /**
     * The cursor is not one this list gave. Start again from the first page. | The request does not match what the endpoint takes: `issues` lists what was wrong, each with its place in the request (`path`, `query`, `headers` or `body`, then the field), and `field` names the first. Reading may stop at the first problem. Nothing was done.
     */
    400: InvalidCursorEncoded | InvalidRequestEncoded;
    /**
     * Send an API key as a bearer token, or sign in: the request has no valid credentials.
     */
    401: UnauthenticatedEncoded;
    /**
     * The credentials are valid but do not allow this: `permission` names what the caller's role, key or token lacks, or `reason` says why.
     */
    403: ForbiddenEncoded;
    /**
     * No workspace has this id, or you are not a member of it: both are answered alike. Check the `Peal-Workspace` header.
     */
    404: WorkspaceNotFoundEncoded;
    /**
     * The key or application sent more requests this minute than it may: wait `retryAfterSeconds` (the `Retry-After` header), then send again. Nothing was done. `RateLimit-Limit`, `RateLimit-Remaining` and `RateLimit-Reset` on every answer say where the caller stands.
     */
    429: RateLimitedEncoded;
};
export type AnalyticsDeltaError = AnalyticsDeltaErrors[keyof AnalyticsDeltaErrors];
export type AnalyticsDeltaResponses = {
    /**
     * Incremental delta page of posts and social accounts whose metrics changed since the prior cursor.
     */
    200: AnalyticsDeltaPage;
};
export type AnalyticsDeltaResponse = AnalyticsDeltaResponses[keyof AnalyticsDeltaResponses];
export type AnalyticsContentDecayData = {
    body?: never;
    headers?: {
        /**
         * The workspace the request acts in. An API key acts in its own workspace, so it may leave this out.
         */
        'peal-workspace'?: string;
    };
    path?: never;
    query?: {
        from?: string;
        to?: string;
        /**
         * Limit results to one connected social account id.
         */
        socialAccountId?: string;
        platform?: Platform;
        source?: AnalyticsPostSourceFilter;
    };
    url: '/api/v1/analytics/content-decay';
};
export type AnalyticsContentDecayErrors = {
    /**
     * The range of days ends before it starts, or spans more days than the endpoint counts. | The request does not match what the endpoint takes: `issues` lists what was wrong, each with its place in the request (`path`, `query`, `headers` or `body`, then the field), and `field` names the first. Reading may stop at the first problem. Nothing was done.
     */
    400: InvalidDateRangeEncoded | InvalidRequestEncoded;
    /**
     * Send an API key as a bearer token, or sign in: the request has no valid credentials.
     */
    401: UnauthenticatedEncoded;
    /**
     * The credentials are valid but do not allow this: `permission` names what the caller's role, key or token lacks, or `reason` says why.
     */
    403: ForbiddenEncoded;
    /**
     * No workspace has this id, or you are not a member of it: both are answered alike. Check the `Peal-Workspace` header.
     */
    404: WorkspaceNotFoundEncoded;
    /**
     * The key or application sent more requests this minute than it may: wait `retryAfterSeconds` (the `Retry-After` header), then send again. Nothing was done. `RateLimit-Limit`, `RateLimit-Remaining` and `RateLimit-Reset` on every answer say where the caller stands.
     */
    429: RateLimitedEncoded;
};
export type AnalyticsContentDecayError = AnalyticsContentDecayErrors[keyof AnalyticsContentDecayErrors];
export type AnalyticsContentDecayResponses = {
    /**
     * Average content performance decay curve by hours and days elapsed since publish.
     */
    200: AnalyticsContentDecay;
};
export type AnalyticsContentDecayResponse = AnalyticsContentDecayResponses[keyof AnalyticsContentDecayResponses];
export type AnalyticsPostingFrequencyData = {
    body?: never;
    headers?: {
        /**
         * The workspace the request acts in. An API key acts in its own workspace, so it may leave this out.
         */
        'peal-workspace'?: string;
    };
    path?: never;
    query?: {
        from?: string;
        to?: string;
        /**
         * Limit results to one connected social account id.
         */
        socialAccountId?: string;
        platform?: Platform;
        source?: AnalyticsPostSourceFilter;
    };
    url: '/api/v1/analytics/posting-frequency';
};
export type AnalyticsPostingFrequencyErrors = {
    /**
     * The range of days ends before it starts, or spans more days than the endpoint counts. | The request does not match what the endpoint takes: `issues` lists what was wrong, each with its place in the request (`path`, `query`, `headers` or `body`, then the field), and `field` names the first. Reading may stop at the first problem. Nothing was done.
     */
    400: InvalidDateRangeEncoded | InvalidRequestEncoded;
    /**
     * Send an API key as a bearer token, or sign in: the request has no valid credentials.
     */
    401: UnauthenticatedEncoded;
    /**
     * The credentials are valid but do not allow this: `permission` names what the caller's role, key or token lacks, or `reason` says why.
     */
    403: ForbiddenEncoded;
    /**
     * No workspace has this id, or you are not a member of it: both are answered alike. Check the `Peal-Workspace` header.
     */
    404: WorkspaceNotFoundEncoded;
    /**
     * The key or application sent more requests this minute than it may: wait `retryAfterSeconds` (the `Retry-After` header), then send again. Nothing was done. `RateLimit-Limit`, `RateLimit-Remaining` and `RateLimit-Reset` on every answer say where the caller stands.
     */
    429: RateLimitedEncoded;
};
export type AnalyticsPostingFrequencyError = AnalyticsPostingFrequencyErrors[keyof AnalyticsPostingFrequencyErrors];
export type AnalyticsPostingFrequencyResponses = {
    /**
     * Weekly posting-frequency vs engagement correlation report computed from synced snapshots.
     */
    200: AnalyticsPostingFrequency;
};
export type AnalyticsPostingFrequencyResponse = AnalyticsPostingFrequencyResponses[keyof AnalyticsPostingFrequencyResponses];
export type AnalyticsInstagramAccountInsightsData = {
    body?: never;
    headers?: {
        /**
         * The workspace the request acts in. An API key acts in its own workspace, so it may leave this out.
         */
        'peal-workspace'?: string;
    };
    path: {
        /**
         * Connected social account id.
         */
        socialAccountId: string;
    };
    query?: {
        from?: string;
        to?: string;
    };
    url: '/api/v1/analytics/platforms/instagram/{socialAccountId}/insights';
};
export type AnalyticsInstagramAccountInsightsErrors = {
    /**
     * The range of days ends before it starts, or spans more days than the endpoint counts. | The request does not match what the endpoint takes: `issues` lists what was wrong, each with its place in the request (`path`, `query`, `headers` or `body`, then the field), and `field` names the first. Reading may stop at the first problem. Nothing was done.
     */
    400: InvalidDateRangeEncoded | InvalidRequestEncoded;
    /**
     * Send an API key as a bearer token, or sign in: the request has no valid credentials.
     */
    401: UnauthenticatedEncoded;
    /**
     * The credentials are valid but do not allow this: `permission` names what the caller's role, key or token lacks, or `reason` says why.
     */
    403: ForbiddenEncoded;
    /**
     * No workspace has this id, or you are not a member of it: both are answered alike. Check the `Peal-Workspace` header. | No social account of the workspace has this id.
     */
    404: WorkspaceNotFoundEncoded | SocialAccountNotFoundEncoded;
    /**
     * The social account is turned off, or its platform refused its token: reconnect it in the web app.
     */
    409: SocialAccountCannotPostEncoded;
    /**
     * The key or application sent more requests this minute than it may: wait `retryAfterSeconds` (the `Retry-After` header), then send again. Nothing was done. `RateLimit-Limit`, `RateLimit-Remaining` and `RateLimit-Reset` on every answer say where the caller stands.
     */
    429: RateLimitedEncoded;
    /**
     * The platform did not answer: ask again later.
     */
    502: PlatformUnreachableEncoded;
};
export type AnalyticsInstagramAccountInsightsError = AnalyticsInstagramAccountInsightsErrors[keyof AnalyticsInstagramAccountInsightsErrors];
export type AnalyticsInstagramAccountInsightsResponses = {
    /**
     * Live Instagram account insights over the requested date range.
     */
    200: InstagramAccountInsights;
};
export type AnalyticsInstagramAccountInsightsResponse = AnalyticsInstagramAccountInsightsResponses[keyof AnalyticsInstagramAccountInsightsResponses];
export type AnalyticsInstagramDemographicsData = {
    body?: never;
    headers?: {
        /**
         * The workspace the request acts in. An API key acts in its own workspace, so it may leave this out.
         */
        'peal-workspace'?: string;
    };
    path: {
        /**
         * Connected social account id.
         */
        socialAccountId: string;
    };
    query?: {
        /**
         * Demographic audience cohort: `follower_demographics` (default) or `engaged_audience_demographics`.
         */
        metric?: 'follower_demographics' | 'engaged_audience_demographics';
        /**
         * Timeframe for demographic breakdown (default `last_30_days`).
         */
        timeframe?: 'this_month' | 'last_30_days' | 'last_90_days';
    };
    url: '/api/v1/analytics/platforms/instagram/{socialAccountId}/demographics';
};
export type AnalyticsInstagramDemographicsErrors = {
    /**
     * The request does not match what the endpoint takes: `issues` lists what was wrong, each with its place in the request (`path`, `query`, `headers` or `body`, then the field), and `field` names the first. Reading may stop at the first problem. Nothing was done.
     */
    400: InvalidRequestEncoded;
    /**
     * Send an API key as a bearer token, or sign in: the request has no valid credentials.
     */
    401: UnauthenticatedEncoded;
    /**
     * The credentials are valid but do not allow this: `permission` names what the caller's role, key or token lacks, or `reason` says why.
     */
    403: ForbiddenEncoded;
    /**
     * No workspace has this id, or you are not a member of it: both are answered alike. Check the `Peal-Workspace` header. | No social account of the workspace has this id.
     */
    404: WorkspaceNotFoundEncoded | SocialAccountNotFoundEncoded;
    /**
     * The social account is turned off, or its platform refused its token: reconnect it in the web app.
     */
    409: SocialAccountCannotPostEncoded;
    /**
     * The key or application sent more requests this minute than it may: wait `retryAfterSeconds` (the `Retry-After` header), then send again. Nothing was done. `RateLimit-Limit`, `RateLimit-Remaining` and `RateLimit-Reset` on every answer say where the caller stands.
     */
    429: RateLimitedEncoded;
    /**
     * The platform did not answer: ask again later.
     */
    502: PlatformUnreachableEncoded;
};
export type AnalyticsInstagramDemographicsError = AnalyticsInstagramDemographicsErrors[keyof AnalyticsInstagramDemographicsErrors];
export type AnalyticsInstagramDemographicsResponses = {
    /**
     * Live audience demographics (age/gender, cities, countries) from the platform API.
     */
    200: AnalyticsAudienceDemographics;
};
export type AnalyticsInstagramDemographicsResponse = AnalyticsInstagramDemographicsResponses[keyof AnalyticsInstagramDemographicsResponses];
export type AnalyticsInstagramFollowerHistoryData = {
    body?: never;
    headers?: {
        /**
         * The workspace the request acts in. An API key acts in its own workspace, so it may leave this out.
         */
        'peal-workspace'?: string;
    };
    path: {
        /**
         * Connected social account id.
         */
        socialAccountId: string;
    };
    query?: {
        from?: string;
        to?: string;
    };
    url: '/api/v1/analytics/platforms/instagram/{socialAccountId}/follower-history';
};
export type AnalyticsInstagramFollowerHistoryErrors = {
    /**
     * The range of days ends before it starts, or spans more days than the endpoint counts. | The request does not match what the endpoint takes: `issues` lists what was wrong, each with its place in the request (`path`, `query`, `headers` or `body`, then the field), and `field` names the first. Reading may stop at the first problem. Nothing was done.
     */
    400: InvalidDateRangeEncoded | InvalidRequestEncoded;
    /**
     * Send an API key as a bearer token, or sign in: the request has no valid credentials.
     */
    401: UnauthenticatedEncoded;
    /**
     * The credentials are valid but do not allow this: `permission` names what the caller's role, key or token lacks, or `reason` says why.
     */
    403: ForbiddenEncoded;
    /**
     * No workspace has this id, or you are not a member of it: both are answered alike. Check the `Peal-Workspace` header. | No social account of the workspace has this id.
     */
    404: WorkspaceNotFoundEncoded | SocialAccountNotFoundEncoded;
    /**
     * The social account is turned off, or its platform refused its token: reconnect it in the web app.
     */
    409: SocialAccountCannotPostEncoded;
    /**
     * The key or application sent more requests this minute than it may: wait `retryAfterSeconds` (the `Retry-After` header), then send again. Nothing was done. `RateLimit-Limit`, `RateLimit-Remaining` and `RateLimit-Reset` on every answer say where the caller stands.
     */
    429: RateLimitedEncoded;
    /**
     * The platform did not answer: ask again later.
     */
    502: PlatformUnreachableEncoded;
};
export type AnalyticsInstagramFollowerHistoryError = AnalyticsInstagramFollowerHistoryErrors[keyof AnalyticsInstagramFollowerHistoryErrors];
export type AnalyticsInstagramFollowerHistoryResponses = {
    /**
     * Live Instagram follower history over the requested range.
     */
    200: InstagramFollowerHistory;
};
export type AnalyticsInstagramFollowerHistoryResponse = AnalyticsInstagramFollowerHistoryResponses[keyof AnalyticsInstagramFollowerHistoryResponses];
export type AnalyticsInstagramOnlineFollowersData = {
    body?: never;
    headers?: {
        /**
         * The workspace the request acts in. An API key acts in its own workspace, so it may leave this out.
         */
        'peal-workspace'?: string;
    };
    path: {
        /**
         * Connected social account id.
         */
        socialAccountId: string;
    };
    query?: never;
    url: '/api/v1/analytics/platforms/instagram/{socialAccountId}/online-followers';
};
export type AnalyticsInstagramOnlineFollowersErrors = {
    /**
     * The request does not match what the endpoint takes: `issues` lists what was wrong, each with its place in the request (`path`, `query`, `headers` or `body`, then the field), and `field` names the first. Reading may stop at the first problem. Nothing was done.
     */
    400: InvalidRequestEncoded;
    /**
     * Send an API key as a bearer token, or sign in: the request has no valid credentials.
     */
    401: UnauthenticatedEncoded;
    /**
     * The credentials are valid but do not allow this: `permission` names what the caller's role, key or token lacks, or `reason` says why.
     */
    403: ForbiddenEncoded;
    /**
     * No workspace has this id, or you are not a member of it: both are answered alike. Check the `Peal-Workspace` header. | No social account of the workspace has this id.
     */
    404: WorkspaceNotFoundEncoded | SocialAccountNotFoundEncoded;
    /**
     * The social account is turned off, or its platform refused its token: reconnect it in the web app.
     */
    409: SocialAccountCannotPostEncoded;
    /**
     * The key or application sent more requests this minute than it may: wait `retryAfterSeconds` (the `Retry-After` header), then send again. Nothing was done. `RateLimit-Limit`, `RateLimit-Remaining` and `RateLimit-Reset` on every answer say where the caller stands.
     */
    429: RateLimitedEncoded;
    /**
     * The platform did not answer: ask again later.
     */
    502: PlatformUnreachableEncoded;
};
export type AnalyticsInstagramOnlineFollowersError = AnalyticsInstagramOnlineFollowersErrors[keyof AnalyticsInstagramOnlineFollowersErrors];
export type AnalyticsInstagramOnlineFollowersResponses = {
    /**
     * Live hourly distribution of when an Instagram account's followers are online.
     */
    200: InstagramOnlineFollowers;
};
export type AnalyticsInstagramOnlineFollowersResponse = AnalyticsInstagramOnlineFollowersResponses[keyof AnalyticsInstagramOnlineFollowersResponses];
export type AnalyticsFacebookPageInsightsData = {
    body?: never;
    headers?: {
        /**
         * The workspace the request acts in. An API key acts in its own workspace, so it may leave this out.
         */
        'peal-workspace'?: string;
    };
    path: {
        /**
         * Connected social account id.
         */
        socialAccountId: string;
    };
    query?: {
        from?: string;
        to?: string;
    };
    url: '/api/v1/analytics/platforms/facebook/{socialAccountId}/insights';
};
export type AnalyticsFacebookPageInsightsErrors = {
    /**
     * The range of days ends before it starts, or spans more days than the endpoint counts. | The request does not match what the endpoint takes: `issues` lists what was wrong, each with its place in the request (`path`, `query`, `headers` or `body`, then the field), and `field` names the first. Reading may stop at the first problem. Nothing was done.
     */
    400: InvalidDateRangeEncoded | InvalidRequestEncoded;
    /**
     * Send an API key as a bearer token, or sign in: the request has no valid credentials.
     */
    401: UnauthenticatedEncoded;
    /**
     * The credentials are valid but do not allow this: `permission` names what the caller's role, key or token lacks, or `reason` says why.
     */
    403: ForbiddenEncoded;
    /**
     * No workspace has this id, or you are not a member of it: both are answered alike. Check the `Peal-Workspace` header. | No social account of the workspace has this id.
     */
    404: WorkspaceNotFoundEncoded | SocialAccountNotFoundEncoded;
    /**
     * The social account is turned off, or its platform refused its token: reconnect it in the web app.
     */
    409: SocialAccountCannotPostEncoded;
    /**
     * The key or application sent more requests this minute than it may: wait `retryAfterSeconds` (the `Retry-After` header), then send again. Nothing was done. `RateLimit-Limit`, `RateLimit-Remaining` and `RateLimit-Reset` on every answer say where the caller stands.
     */
    429: RateLimitedEncoded;
    /**
     * The platform did not answer: ask again later.
     */
    502: PlatformUnreachableEncoded;
};
export type AnalyticsFacebookPageInsightsError = AnalyticsFacebookPageInsightsErrors[keyof AnalyticsFacebookPageInsightsErrors];
export type AnalyticsFacebookPageInsightsResponses = {
    /**
     * Live Facebook Page insights over the requested date range.
     */
    200: FacebookPageInsights;
};
export type AnalyticsFacebookPageInsightsResponse = AnalyticsFacebookPageInsightsResponses[keyof AnalyticsFacebookPageInsightsResponses];
export type AnalyticsFacebookPageDemographicsData = {
    body?: never;
    headers?: {
        /**
         * The workspace the request acts in. An API key acts in its own workspace, so it may leave this out.
         */
        'peal-workspace'?: string;
    };
    path: {
        /**
         * Connected social account id.
         */
        socialAccountId: string;
    };
    query?: never;
    url: '/api/v1/analytics/platforms/facebook/{socialAccountId}/demographics';
};
export type AnalyticsFacebookPageDemographicsErrors = {
    /**
     * The request does not match what the endpoint takes: `issues` lists what was wrong, each with its place in the request (`path`, `query`, `headers` or `body`, then the field), and `field` names the first. Reading may stop at the first problem. Nothing was done.
     */
    400: InvalidRequestEncoded;
    /**
     * Send an API key as a bearer token, or sign in: the request has no valid credentials.
     */
    401: UnauthenticatedEncoded;
    /**
     * The credentials are valid but do not allow this: `permission` names what the caller's role, key or token lacks, or `reason` says why.
     */
    403: ForbiddenEncoded;
    /**
     * No workspace has this id, or you are not a member of it: both are answered alike. Check the `Peal-Workspace` header. | No social account of the workspace has this id.
     */
    404: WorkspaceNotFoundEncoded | SocialAccountNotFoundEncoded;
    /**
     * The social account is turned off, or its platform refused its token: reconnect it in the web app.
     */
    409: SocialAccountCannotPostEncoded;
    /**
     * The key or application sent more requests this minute than it may: wait `retryAfterSeconds` (the `Retry-After` header), then send again. Nothing was done. `RateLimit-Limit`, `RateLimit-Remaining` and `RateLimit-Reset` on every answer say where the caller stands.
     */
    429: RateLimitedEncoded;
    /**
     * The platform did not answer: ask again later.
     */
    502: PlatformUnreachableEncoded;
};
export type AnalyticsFacebookPageDemographicsError = AnalyticsFacebookPageDemographicsErrors[keyof AnalyticsFacebookPageDemographicsErrors];
export type AnalyticsFacebookPageDemographicsResponses = {
    /**
     * Live audience demographics (age/gender, cities, countries) from the platform API.
     */
    200: AnalyticsAudienceDemographics;
};
export type AnalyticsFacebookPageDemographicsResponse = AnalyticsFacebookPageDemographicsResponses[keyof AnalyticsFacebookPageDemographicsResponses];
export type AnalyticsFacebookPostReactionsData = {
    body?: never;
    headers?: {
        /**
         * The workspace the request acts in. An API key acts in its own workspace, so it may leave this out.
         */
        'peal-workspace'?: string;
    };
    path: {
        /**
         * Connected social account id.
         */
        socialAccountId: string;
        /**
         * Tracked Peal target id or native Facebook Page post id.
         */
        postId: string;
    };
    query?: never;
    url: '/api/v1/analytics/platforms/facebook/{socialAccountId}/posts/{postId}/reactions';
};
export type AnalyticsFacebookPostReactionsErrors = {
    /**
     * The request does not match what the endpoint takes: `issues` lists what was wrong, each with its place in the request (`path`, `query`, `headers` or `body`, then the field), and `field` names the first. Reading may stop at the first problem. Nothing was done.
     */
    400: InvalidRequestEncoded;
    /**
     * Send an API key as a bearer token, or sign in: the request has no valid credentials.
     */
    401: UnauthenticatedEncoded;
    /**
     * The credentials are valid but do not allow this: `permission` names what the caller's role, key or token lacks, or `reason` says why.
     */
    403: ForbiddenEncoded;
    /**
     * No workspace has this id, or you are not a member of it: both are answered alike. Check the `Peal-Workspace` header. | No social account of the workspace has this id. | No post of the workspace has this id.
     */
    404: WorkspaceNotFoundEncoded | SocialAccountNotFoundEncoded | PostNotFoundEncoded;
    /**
     * The social account is turned off, or its platform refused its token: reconnect it in the web app.
     */
    409: SocialAccountCannotPostEncoded;
    /**
     * The key or application sent more requests this minute than it may: wait `retryAfterSeconds` (the `Retry-After` header), then send again. Nothing was done. `RateLimit-Limit`, `RateLimit-Remaining` and `RateLimit-Reset` on every answer say where the caller stands.
     */
    429: RateLimitedEncoded;
    /**
     * The platform did not answer: ask again later.
     */
    502: PlatformUnreachableEncoded;
};
export type AnalyticsFacebookPostReactionsError = AnalyticsFacebookPostReactionsErrors[keyof AnalyticsFacebookPostReactionsErrors];
export type AnalyticsFacebookPostReactionsResponses = {
    /**
     * Live Facebook Page post reactions broken down by reaction type.
     */
    200: FacebookPostReactions;
};
export type AnalyticsFacebookPostReactionsResponse = AnalyticsFacebookPostReactionsResponses[keyof AnalyticsFacebookPostReactionsResponses];
export type AnalyticsYoutubeChannelInsightsData = {
    body?: never;
    headers?: {
        /**
         * The workspace the request acts in. An API key acts in its own workspace, so it may leave this out.
         */
        'peal-workspace'?: string;
    };
    path: {
        /**
         * Connected social account id.
         */
        socialAccountId: string;
    };
    query?: {
        from?: string;
        to?: string;
    };
    url: '/api/v1/analytics/platforms/youtube/{socialAccountId}/insights';
};
export type AnalyticsYoutubeChannelInsightsErrors = {
    /**
     * The range of days ends before it starts, or spans more days than the endpoint counts. | The request does not match what the endpoint takes: `issues` lists what was wrong, each with its place in the request (`path`, `query`, `headers` or `body`, then the field), and `field` names the first. Reading may stop at the first problem. Nothing was done.
     */
    400: InvalidDateRangeEncoded | InvalidRequestEncoded;
    /**
     * Send an API key as a bearer token, or sign in: the request has no valid credentials.
     */
    401: UnauthenticatedEncoded;
    /**
     * The credentials are valid but do not allow this: `permission` names what the caller's role, key or token lacks, or `reason` says why.
     */
    403: ForbiddenEncoded;
    /**
     * No workspace has this id, or you are not a member of it: both are answered alike. Check the `Peal-Workspace` header. | No social account of the workspace has this id.
     */
    404: WorkspaceNotFoundEncoded | SocialAccountNotFoundEncoded;
    /**
     * The social account is turned off, or its platform refused its token: reconnect it in the web app.
     */
    409: SocialAccountCannotPostEncoded;
    /**
     * The key or application sent more requests this minute than it may: wait `retryAfterSeconds` (the `Retry-After` header), then send again. Nothing was done. `RateLimit-Limit`, `RateLimit-Remaining` and `RateLimit-Reset` on every answer say where the caller stands.
     */
    429: RateLimitedEncoded;
    /**
     * The platform did not answer: ask again later.
     */
    502: PlatformUnreachableEncoded;
};
export type AnalyticsYoutubeChannelInsightsError = AnalyticsYoutubeChannelInsightsErrors[keyof AnalyticsYoutubeChannelInsightsErrors];
export type AnalyticsYoutubeChannelInsightsResponses = {
    /**
     * Live YouTube Analytics channel-level summary over the requested date range.
     */
    200: YouTubeChannelInsights;
};
export type AnalyticsYoutubeChannelInsightsResponse = AnalyticsYoutubeChannelInsightsResponses[keyof AnalyticsYoutubeChannelInsightsResponses];
export type AnalyticsYoutubeDailyViewsData = {
    body?: never;
    headers?: {
        /**
         * The workspace the request acts in. An API key acts in its own workspace, so it may leave this out.
         */
        'peal-workspace'?: string;
    };
    path: {
        /**
         * Connected social account id.
         */
        socialAccountId: string;
    };
    query?: {
        from?: string;
        to?: string;
    };
    url: '/api/v1/analytics/platforms/youtube/{socialAccountId}/daily-views';
};
export type AnalyticsYoutubeDailyViewsErrors = {
    /**
     * The range of days ends before it starts, or spans more days than the endpoint counts. | The request does not match what the endpoint takes: `issues` lists what was wrong, each with its place in the request (`path`, `query`, `headers` or `body`, then the field), and `field` names the first. Reading may stop at the first problem. Nothing was done.
     */
    400: InvalidDateRangeEncoded | InvalidRequestEncoded;
    /**
     * Send an API key as a bearer token, or sign in: the request has no valid credentials.
     */
    401: UnauthenticatedEncoded;
    /**
     * The credentials are valid but do not allow this: `permission` names what the caller's role, key or token lacks, or `reason` says why.
     */
    403: ForbiddenEncoded;
    /**
     * No workspace has this id, or you are not a member of it: both are answered alike. Check the `Peal-Workspace` header. | No social account of the workspace has this id.
     */
    404: WorkspaceNotFoundEncoded | SocialAccountNotFoundEncoded;
    /**
     * The social account is turned off, or its platform refused its token: reconnect it in the web app.
     */
    409: SocialAccountCannotPostEncoded;
    /**
     * The key or application sent more requests this minute than it may: wait `retryAfterSeconds` (the `Retry-After` header), then send again. Nothing was done. `RateLimit-Limit`, `RateLimit-Remaining` and `RateLimit-Reset` on every answer say where the caller stands.
     */
    429: RateLimitedEncoded;
    /**
     * The platform did not answer: ask again later.
     */
    502: PlatformUnreachableEncoded;
};
export type AnalyticsYoutubeDailyViewsError = AnalyticsYoutubeDailyViewsErrors[keyof AnalyticsYoutubeDailyViewsErrors];
export type AnalyticsYoutubeDailyViewsResponses = {
    /**
     * Live daily YouTube channel views and watch-time time series.
     */
    200: YouTubeDailyViews;
};
export type AnalyticsYoutubeDailyViewsResponse = AnalyticsYoutubeDailyViewsResponses[keyof AnalyticsYoutubeDailyViewsResponses];
export type AnalyticsYoutubeVideoRetentionData = {
    body?: never;
    headers?: {
        /**
         * The workspace the request acts in. An API key acts in its own workspace, so it may leave this out.
         */
        'peal-workspace'?: string;
    };
    path: {
        /**
         * Connected social account id.
         */
        socialAccountId: string;
        /**
         * Tracked Peal target id or native YouTube video id.
         */
        videoId: string;
    };
    query?: {
        from?: string;
        to?: string;
    };
    url: '/api/v1/analytics/platforms/youtube/{socialAccountId}/videos/{videoId}/retention';
};
export type AnalyticsYoutubeVideoRetentionErrors = {
    /**
     * The range of days ends before it starts, or spans more days than the endpoint counts. | The request does not match what the endpoint takes: `issues` lists what was wrong, each with its place in the request (`path`, `query`, `headers` or `body`, then the field), and `field` names the first. Reading may stop at the first problem. Nothing was done.
     */
    400: InvalidDateRangeEncoded | InvalidRequestEncoded;
    /**
     * Send an API key as a bearer token, or sign in: the request has no valid credentials.
     */
    401: UnauthenticatedEncoded;
    /**
     * The credentials are valid but do not allow this: `permission` names what the caller's role, key or token lacks, or `reason` says why.
     */
    403: ForbiddenEncoded;
    /**
     * No workspace has this id, or you are not a member of it: both are answered alike. Check the `Peal-Workspace` header. | No social account of the workspace has this id. | No post of the workspace has this id.
     */
    404: WorkspaceNotFoundEncoded | SocialAccountNotFoundEncoded | PostNotFoundEncoded;
    /**
     * The social account is turned off, or its platform refused its token: reconnect it in the web app.
     */
    409: SocialAccountCannotPostEncoded;
    /**
     * The key or application sent more requests this minute than it may: wait `retryAfterSeconds` (the `Retry-After` header), then send again. Nothing was done. `RateLimit-Limit`, `RateLimit-Remaining` and `RateLimit-Reset` on every answer say where the caller stands.
     */
    429: RateLimitedEncoded;
    /**
     * The platform did not answer: ask again later.
     */
    502: PlatformUnreachableEncoded;
};
export type AnalyticsYoutubeVideoRetentionError = AnalyticsYoutubeVideoRetentionErrors[keyof AnalyticsYoutubeVideoRetentionErrors];
export type AnalyticsYoutubeVideoRetentionResponses = {
    /**
     * Live YouTube Analytics audience retention curve for one video.
     */
    200: YouTubeVideoRetention;
};
export type AnalyticsYoutubeVideoRetentionResponse = AnalyticsYoutubeVideoRetentionResponses[keyof AnalyticsYoutubeVideoRetentionResponses];
export type AnalyticsYoutubeDemographicsData = {
    body?: never;
    headers?: {
        /**
         * The workspace the request acts in. An API key acts in its own workspace, so it may leave this out.
         */
        'peal-workspace'?: string;
    };
    path: {
        /**
         * Connected social account id.
         */
        socialAccountId: string;
    };
    query?: {
        from?: string;
        to?: string;
    };
    url: '/api/v1/analytics/platforms/youtube/{socialAccountId}/demographics';
};
export type AnalyticsYoutubeDemographicsErrors = {
    /**
     * The range of days ends before it starts, or spans more days than the endpoint counts. | The request does not match what the endpoint takes: `issues` lists what was wrong, each with its place in the request (`path`, `query`, `headers` or `body`, then the field), and `field` names the first. Reading may stop at the first problem. Nothing was done.
     */
    400: InvalidDateRangeEncoded | InvalidRequestEncoded;
    /**
     * Send an API key as a bearer token, or sign in: the request has no valid credentials.
     */
    401: UnauthenticatedEncoded;
    /**
     * The credentials are valid but do not allow this: `permission` names what the caller's role, key or token lacks, or `reason` says why.
     */
    403: ForbiddenEncoded;
    /**
     * No workspace has this id, or you are not a member of it: both are answered alike. Check the `Peal-Workspace` header. | No social account of the workspace has this id.
     */
    404: WorkspaceNotFoundEncoded | SocialAccountNotFoundEncoded;
    /**
     * The social account is turned off, or its platform refused its token: reconnect it in the web app.
     */
    409: SocialAccountCannotPostEncoded;
    /**
     * The key or application sent more requests this minute than it may: wait `retryAfterSeconds` (the `Retry-After` header), then send again. Nothing was done. `RateLimit-Limit`, `RateLimit-Remaining` and `RateLimit-Reset` on every answer say where the caller stands.
     */
    429: RateLimitedEncoded;
    /**
     * The platform did not answer: ask again later.
     */
    502: PlatformUnreachableEncoded;
};
export type AnalyticsYoutubeDemographicsError = AnalyticsYoutubeDemographicsErrors[keyof AnalyticsYoutubeDemographicsErrors];
export type AnalyticsYoutubeDemographicsResponses = {
    /**
     * Live YouTube Analytics audience demographics (age/gender shares and top countries).
     */
    200: YouTubeDemographics;
};
export type AnalyticsYoutubeDemographicsResponse = AnalyticsYoutubeDemographicsResponses[keyof AnalyticsYoutubeDemographicsResponses];
export type AnalyticsGoogleBusinessPerformanceData = {
    body?: never;
    headers?: {
        /**
         * The workspace the request acts in. An API key acts in its own workspace, so it may leave this out.
         */
        'peal-workspace'?: string;
    };
    path: {
        /**
         * Connected social account id.
         */
        socialAccountId: string;
    };
    query?: {
        from?: string;
        to?: string;
    };
    url: '/api/v1/analytics/platforms/google-business/{socialAccountId}/performance';
};
export type AnalyticsGoogleBusinessPerformanceErrors = {
    /**
     * The range of days ends before it starts, or spans more days than the endpoint counts. | The request does not match what the endpoint takes: `issues` lists what was wrong, each with its place in the request (`path`, `query`, `headers` or `body`, then the field), and `field` names the first. Reading may stop at the first problem. Nothing was done.
     */
    400: InvalidDateRangeEncoded | InvalidRequestEncoded;
    /**
     * Send an API key as a bearer token, or sign in: the request has no valid credentials.
     */
    401: UnauthenticatedEncoded;
    /**
     * The credentials are valid but do not allow this: `permission` names what the caller's role, key or token lacks, or `reason` says why.
     */
    403: ForbiddenEncoded;
    /**
     * No workspace has this id, or you are not a member of it: both are answered alike. Check the `Peal-Workspace` header. | No social account of the workspace has this id.
     */
    404: WorkspaceNotFoundEncoded | SocialAccountNotFoundEncoded;
    /**
     * The social account is turned off, or its platform refused its token: reconnect it in the web app.
     */
    409: SocialAccountCannotPostEncoded;
    /**
     * The key or application sent more requests this minute than it may: wait `retryAfterSeconds` (the `Retry-After` header), then send again. Nothing was done. `RateLimit-Limit`, `RateLimit-Remaining` and `RateLimit-Reset` on every answer say where the caller stands.
     */
    429: RateLimitedEncoded;
    /**
     * The platform did not answer: ask again later.
     */
    502: PlatformUnreachableEncoded;
};
export type AnalyticsGoogleBusinessPerformanceError = AnalyticsGoogleBusinessPerformanceErrors[keyof AnalyticsGoogleBusinessPerformanceErrors];
export type AnalyticsGoogleBusinessPerformanceResponses = {
    /**
     * Live Google Business Profile location performance metrics (Search/Maps impressions and actions).
     */
    200: GoogleBusinessPerformance;
};
export type AnalyticsGoogleBusinessPerformanceResponse = AnalyticsGoogleBusinessPerformanceResponses[keyof AnalyticsGoogleBusinessPerformanceResponses];
export type AnalyticsGoogleBusinessSearchKeywordsData = {
    body?: never;
    headers?: {
        /**
         * The workspace the request acts in. An API key acts in its own workspace, so it may leave this out.
         */
        'peal-workspace'?: string;
    };
    path: {
        /**
         * Connected social account id.
         */
        socialAccountId: string;
    };
    query?: {
        from?: string;
        to?: string;
        limit?: string;
    };
    url: '/api/v1/analytics/platforms/google-business/{socialAccountId}/search-keywords';
};
export type AnalyticsGoogleBusinessSearchKeywordsErrors = {
    /**
     * The range of days ends before it starts, or spans more days than the endpoint counts. | The request does not match what the endpoint takes: `issues` lists what was wrong, each with its place in the request (`path`, `query`, `headers` or `body`, then the field), and `field` names the first. Reading may stop at the first problem. Nothing was done.
     */
    400: InvalidDateRangeEncoded | InvalidRequestEncoded;
    /**
     * Send an API key as a bearer token, or sign in: the request has no valid credentials.
     */
    401: UnauthenticatedEncoded;
    /**
     * The credentials are valid but do not allow this: `permission` names what the caller's role, key or token lacks, or `reason` says why.
     */
    403: ForbiddenEncoded;
    /**
     * No workspace has this id, or you are not a member of it: both are answered alike. Check the `Peal-Workspace` header. | No social account of the workspace has this id.
     */
    404: WorkspaceNotFoundEncoded | SocialAccountNotFoundEncoded;
    /**
     * The social account is turned off, or its platform refused its token: reconnect it in the web app.
     */
    409: SocialAccountCannotPostEncoded;
    /**
     * The key or application sent more requests this minute than it may: wait `retryAfterSeconds` (the `Retry-After` header), then send again. Nothing was done. `RateLimit-Limit`, `RateLimit-Remaining` and `RateLimit-Reset` on every answer say where the caller stands.
     */
    429: RateLimitedEncoded;
    /**
     * The platform did not answer: ask again later.
     */
    502: PlatformUnreachableEncoded;
};
export type AnalyticsGoogleBusinessSearchKeywordsError = AnalyticsGoogleBusinessSearchKeywordsErrors[keyof AnalyticsGoogleBusinessSearchKeywordsErrors];
export type AnalyticsGoogleBusinessSearchKeywordsResponses = {
    /**
     * Live Google Business Profile monthly search keywords report.
     */
    200: GoogleBusinessSearchKeywords;
};
export type AnalyticsGoogleBusinessSearchKeywordsResponse = AnalyticsGoogleBusinessSearchKeywordsResponses[keyof AnalyticsGoogleBusinessSearchKeywordsResponses];
export type AnalyticsTiktokAccountInsightsData = {
    body?: never;
    headers?: {
        /**
         * The workspace the request acts in. An API key acts in its own workspace, so it may leave this out.
         */
        'peal-workspace'?: string;
    };
    path: {
        /**
         * Connected social account id.
         */
        socialAccountId: string;
    };
    query?: {
        from?: string;
        to?: string;
    };
    url: '/api/v1/analytics/platforms/tiktok/{socialAccountId}/insights';
};
export type AnalyticsTiktokAccountInsightsErrors = {
    /**
     * The range of days ends before it starts, or spans more days than the endpoint counts. | The request does not match what the endpoint takes: `issues` lists what was wrong, each with its place in the request (`path`, `query`, `headers` or `body`, then the field), and `field` names the first. Reading may stop at the first problem. Nothing was done.
     */
    400: InvalidDateRangeEncoded | InvalidRequestEncoded;
    /**
     * Send an API key as a bearer token, or sign in: the request has no valid credentials.
     */
    401: UnauthenticatedEncoded;
    /**
     * The credentials are valid but do not allow this: `permission` names what the caller's role, key or token lacks, or `reason` says why.
     */
    403: ForbiddenEncoded;
    /**
     * No workspace has this id, or you are not a member of it: both are answered alike. Check the `Peal-Workspace` header. | No social account of the workspace has this id.
     */
    404: WorkspaceNotFoundEncoded | SocialAccountNotFoundEncoded;
    /**
     * The social account is turned off, or its platform refused its token: reconnect it in the web app.
     */
    409: SocialAccountCannotPostEncoded;
    /**
     * The key or application sent more requests this minute than it may: wait `retryAfterSeconds` (the `Retry-After` header), then send again. Nothing was done. `RateLimit-Limit`, `RateLimit-Remaining` and `RateLimit-Reset` on every answer say where the caller stands.
     */
    429: RateLimitedEncoded;
    /**
     * The platform did not answer: ask again later.
     */
    502: PlatformUnreachableEncoded;
};
export type AnalyticsTiktokAccountInsightsError = AnalyticsTiktokAccountInsightsErrors[keyof AnalyticsTiktokAccountInsightsErrors];
export type AnalyticsTiktokAccountInsightsResponses = {
    /**
     * Live TikTok account insights and recent in-range video totals.
     */
    200: TikTokAccountInsights;
};
export type AnalyticsTiktokAccountInsightsResponse = AnalyticsTiktokAccountInsightsResponses[keyof AnalyticsTiktokAccountInsightsResponses];
export type AnalyticsTiktokDemographicsData = {
    body?: never;
    headers?: {
        /**
         * The workspace the request acts in. An API key acts in its own workspace, so it may leave this out.
         */
        'peal-workspace'?: string;
    };
    path: {
        /**
         * Connected social account id.
         */
        socialAccountId: string;
    };
    query?: never;
    url: '/api/v1/analytics/platforms/tiktok/{socialAccountId}/demographics';
};
export type AnalyticsTiktokDemographicsErrors = {
    /**
     * The request does not match what the endpoint takes: `issues` lists what was wrong, each with its place in the request (`path`, `query`, `headers` or `body`, then the field), and `field` names the first. Reading may stop at the first problem. Nothing was done.
     */
    400: InvalidRequestEncoded;
    /**
     * Send an API key as a bearer token, or sign in: the request has no valid credentials.
     */
    401: UnauthenticatedEncoded;
    /**
     * The credentials are valid but do not allow this: `permission` names what the caller's role, key or token lacks, or `reason` says why.
     */
    403: ForbiddenEncoded;
    /**
     * No workspace has this id, or you are not a member of it: both are answered alike. Check the `Peal-Workspace` header. | No social account of the workspace has this id.
     */
    404: WorkspaceNotFoundEncoded | SocialAccountNotFoundEncoded;
    /**
     * The social account is turned off, or its platform refused its token: reconnect it in the web app.
     */
    409: SocialAccountCannotPostEncoded;
    /**
     * The key or application sent more requests this minute than it may: wait `retryAfterSeconds` (the `Retry-After` header), then send again. Nothing was done. `RateLimit-Limit`, `RateLimit-Remaining` and `RateLimit-Reset` on every answer say where the caller stands.
     */
    429: RateLimitedEncoded;
    /**
     * The platform did not answer: ask again later.
     */
    502: PlatformUnreachableEncoded;
};
export type AnalyticsTiktokDemographicsError = AnalyticsTiktokDemographicsErrors[keyof AnalyticsTiktokDemographicsErrors];
export type AnalyticsTiktokDemographicsResponses = {
    /**
     * Live TikTok Business Account follower demographics (gender, country, age).
     */
    200: TikTokDemographics;
};
export type AnalyticsTiktokDemographicsResponse = AnalyticsTiktokDemographicsResponses[keyof AnalyticsTiktokDemographicsResponses];
export type AnalyticsLinkedinOrganizationInsightsData = {
    body?: never;
    headers?: {
        /**
         * The workspace the request acts in. An API key acts in its own workspace, so it may leave this out.
         */
        'peal-workspace'?: string;
    };
    path: {
        /**
         * Connected social account id.
         */
        socialAccountId: string;
    };
    query?: {
        from?: string;
        to?: string;
    };
    url: '/api/v1/analytics/platforms/linkedin/{socialAccountId}/insights';
};
export type AnalyticsLinkedinOrganizationInsightsErrors = {
    /**
     * The range of days ends before it starts, or spans more days than the endpoint counts. | The request does not match what the endpoint takes: `issues` lists what was wrong, each with its place in the request (`path`, `query`, `headers` or `body`, then the field), and `field` names the first. Reading may stop at the first problem. Nothing was done.
     */
    400: InvalidDateRangeEncoded | InvalidRequestEncoded;
    /**
     * Send an API key as a bearer token, or sign in: the request has no valid credentials.
     */
    401: UnauthenticatedEncoded;
    /**
     * The credentials are valid but do not allow this: `permission` names what the caller's role, key or token lacks, or `reason` says why.
     */
    403: ForbiddenEncoded;
    /**
     * No workspace has this id, or you are not a member of it: both are answered alike. Check the `Peal-Workspace` header. | No social account of the workspace has this id.
     */
    404: WorkspaceNotFoundEncoded | SocialAccountNotFoundEncoded;
    /**
     * The social account is turned off, or its platform refused its token: reconnect it in the web app.
     */
    409: SocialAccountCannotPostEncoded;
    /**
     * The key or application sent more requests this minute than it may: wait `retryAfterSeconds` (the `Retry-After` header), then send again. Nothing was done. `RateLimit-Limit`, `RateLimit-Remaining` and `RateLimit-Reset` on every answer say where the caller stands.
     */
    429: RateLimitedEncoded;
    /**
     * The platform did not answer: ask again later.
     */
    502: PlatformUnreachableEncoded;
};
export type AnalyticsLinkedinOrganizationInsightsError = AnalyticsLinkedinOrganizationInsightsErrors[keyof AnalyticsLinkedinOrganizationInsightsErrors];
export type AnalyticsLinkedinOrganizationInsightsResponses = {
    /**
     * Live LinkedIn Organization Page aggregate share and page-view analytics.
     */
    200: LinkedInOrganizationInsights;
};
export type AnalyticsLinkedinOrganizationInsightsResponse = AnalyticsLinkedinOrganizationInsightsResponses[keyof AnalyticsLinkedinOrganizationInsightsResponses];
export type AnalyticsLinkedinFollowerDemographicsData = {
    body?: never;
    headers?: {
        /**
         * The workspace the request acts in. An API key acts in its own workspace, so it may leave this out.
         */
        'peal-workspace'?: string;
    };
    path: {
        /**
         * Connected social account id.
         */
        socialAccountId: string;
    };
    query?: never;
    url: '/api/v1/analytics/platforms/linkedin/{socialAccountId}/demographics';
};
export type AnalyticsLinkedinFollowerDemographicsErrors = {
    /**
     * The request does not match what the endpoint takes: `issues` lists what was wrong, each with its place in the request (`path`, `query`, `headers` or `body`, then the field), and `field` names the first. Reading may stop at the first problem. Nothing was done.
     */
    400: InvalidRequestEncoded;
    /**
     * Send an API key as a bearer token, or sign in: the request has no valid credentials.
     */
    401: UnauthenticatedEncoded;
    /**
     * The credentials are valid but do not allow this: `permission` names what the caller's role, key or token lacks, or `reason` says why.
     */
    403: ForbiddenEncoded;
    /**
     * No workspace has this id, or you are not a member of it: both are answered alike. Check the `Peal-Workspace` header. | No social account of the workspace has this id.
     */
    404: WorkspaceNotFoundEncoded | SocialAccountNotFoundEncoded;
    /**
     * The social account is turned off, or its platform refused its token: reconnect it in the web app.
     */
    409: SocialAccountCannotPostEncoded;
    /**
     * The key or application sent more requests this minute than it may: wait `retryAfterSeconds` (the `Retry-After` header), then send again. Nothing was done. `RateLimit-Limit`, `RateLimit-Remaining` and `RateLimit-Reset` on every answer say where the caller stands.
     */
    429: RateLimitedEncoded;
    /**
     * The platform did not answer: ask again later.
     */
    502: PlatformUnreachableEncoded;
};
export type AnalyticsLinkedinFollowerDemographicsError = AnalyticsLinkedinFollowerDemographicsErrors[keyof AnalyticsLinkedinFollowerDemographicsErrors];
export type AnalyticsLinkedinFollowerDemographicsResponses = {
    /**
     * Live LinkedIn Organization Page lifetime follower demographics across seniority, industry, job function, country, and company size.
     */
    200: LinkedInFollowerDemographics;
};
export type AnalyticsLinkedinFollowerDemographicsResponse = AnalyticsLinkedinFollowerDemographicsResponses[keyof AnalyticsLinkedinFollowerDemographicsResponses];
export type AnalyticsLinkedinPostReactionsData = {
    body?: never;
    headers?: {
        /**
         * The workspace the request acts in. An API key acts in its own workspace, so it may leave this out.
         */
        'peal-workspace'?: string;
    };
    path: {
        /**
         * Connected social account id.
         */
        socialAccountId: string;
        /**
         * Tracked Peal target id or native LinkedIn post URN.
         */
        postId: string;
    };
    query?: never;
    url: '/api/v1/analytics/platforms/linkedin/{socialAccountId}/posts/{postId}/reactions';
};
export type AnalyticsLinkedinPostReactionsErrors = {
    /**
     * The request does not match what the endpoint takes: `issues` lists what was wrong, each with its place in the request (`path`, `query`, `headers` or `body`, then the field), and `field` names the first. Reading may stop at the first problem. Nothing was done.
     */
    400: InvalidRequestEncoded;
    /**
     * Send an API key as a bearer token, or sign in: the request has no valid credentials.
     */
    401: UnauthenticatedEncoded;
    /**
     * The credentials are valid but do not allow this: `permission` names what the caller's role, key or token lacks, or `reason` says why.
     */
    403: ForbiddenEncoded;
    /**
     * No workspace has this id, or you are not a member of it: both are answered alike. Check the `Peal-Workspace` header. | No social account of the workspace has this id. | No post of the workspace has this id.
     */
    404: WorkspaceNotFoundEncoded | SocialAccountNotFoundEncoded | PostNotFoundEncoded;
    /**
     * The social account is turned off, or its platform refused its token: reconnect it in the web app.
     */
    409: SocialAccountCannotPostEncoded;
    /**
     * The key or application sent more requests this minute than it may: wait `retryAfterSeconds` (the `Retry-After` header), then send again. Nothing was done. `RateLimit-Limit`, `RateLimit-Remaining` and `RateLimit-Reset` on every answer say where the caller stands.
     */
    429: RateLimitedEncoded;
    /**
     * The platform did not answer: ask again later.
     */
    502: PlatformUnreachableEncoded;
};
export type AnalyticsLinkedinPostReactionsError = AnalyticsLinkedinPostReactionsErrors[keyof AnalyticsLinkedinPostReactionsErrors];
export type AnalyticsLinkedinPostReactionsResponses = {
    /**
     * Live LinkedIn Organization post reactions breakdown.
     */
    200: LinkedInPostReactions;
};
export type AnalyticsLinkedinPostReactionsResponse = AnalyticsLinkedinPostReactionsResponses[keyof AnalyticsLinkedinPostReactionsResponses];
export type AdsListNetworksData = {
    body?: never;
    headers?: {
        /**
         * The workspace the request acts in. An API key acts in its own workspace, so it may leave this out.
         */
        'peal-workspace'?: string;
    };
    path?: never;
    query?: never;
    url: '/api/v1/ads/networks';
};
export type AdsListNetworksErrors = {
    /**
     * The request does not match what the endpoint takes: `issues` lists what was wrong, each with its place in the request (`path`, `query`, `headers` or `body`, then the field), and `field` names the first. Reading may stop at the first problem. Nothing was done.
     */
    400: InvalidRequestEncoded;
    /**
     * Send an API key as a bearer token, or sign in: the request has no valid credentials.
     */
    401: UnauthenticatedEncoded;
    /**
     * The credentials are valid but do not allow this: `permission` names what the caller's role, key or token lacks, or `reason` says why.
     */
    403: ForbiddenEncoded;
    /**
     * No workspace has this id, or you are not a member of it: both are answered alike. Check the `Peal-Workspace` header.
     */
    404: WorkspaceNotFoundEncoded;
    /**
     * The key or application sent more requests this minute than it may: wait `retryAfterSeconds` (the `Retry-After` header), then send again. Nothing was done. `RateLimit-Limit`, `RateLimit-Remaining` and `RateLimit-Reset` on every answer say where the caller stands.
     */
    429: RateLimitedEncoded;
};
export type AdsListNetworksError = AdsListNetworksErrors[keyof AdsListNetworksErrors];
export type AdsListNetworksResponses = {
    /**
     * Every ad network Peal supports and its mode on this server.
     */
    200: AdNetworkList;
};
export type AdsListNetworksResponse = AdsListNetworksResponses[keyof AdsListNetworksResponses];
export type AdsListAccountsData = {
    body?: never;
    headers?: {
        /**
         * The workspace the request acts in. An API key acts in its own workspace, so it may leave this out.
         */
        'peal-workspace'?: string;
    };
    path?: never;
    query?: {
        /**
         * The `nextCursor` of the page before, as given. Leave it out for the first page.
         */
        cursor?: string;
        limit?: string;
    };
    url: '/api/v1/ads/accounts';
};
export type AdsListAccountsErrors = {
    /**
     * The cursor is not one this list gave. Start again from the first page. | The request does not match what the endpoint takes: `issues` lists what was wrong, each with its place in the request (`path`, `query`, `headers` or `body`, then the field), and `field` names the first. Reading may stop at the first problem. Nothing was done.
     */
    400: InvalidCursorEncoded | InvalidRequestEncoded;
    /**
     * Send an API key as a bearer token, or sign in: the request has no valid credentials.
     */
    401: UnauthenticatedEncoded;
    /**
     * The credentials are valid but do not allow this: `permission` names what the caller's role, key or token lacks, or `reason` says why.
     */
    403: ForbiddenEncoded;
    /**
     * No workspace has this id, or you are not a member of it: both are answered alike. Check the `Peal-Workspace` header.
     */
    404: WorkspaceNotFoundEncoded;
    /**
     * The key or application sent more requests this minute than it may: wait `retryAfterSeconds` (the `Retry-After` header), then send again. Nothing was done. `RateLimit-Limit`, `RateLimit-Remaining` and `RateLimit-Reset` on every answer say where the caller stands.
     */
    429: RateLimitedEncoded;
};
export type AdsListAccountsError = AdsListAccountsErrors[keyof AdsListAccountsErrors];
export type AdsListAccountsResponses = {
    /**
     * AdAccountPage
     */
    200: AdAccountPage;
};
export type AdsListAccountsResponse = AdsListAccountsResponses[keyof AdsListAccountsResponses];
export type AdsDisconnectAccountData = {
    body?: never;
    headers?: {
        /**
         * The workspace the request acts in. An API key acts in its own workspace, so it may leave this out.
         */
        'peal-workspace'?: string;
        /**
         * Any string of 1 to 255 characters the client draws once per change it means to make. Sent again with the same request within 30 days, the change applies once and the first answer comes back; sent with another request, it is refused (`idempotency_key_reused`) where the request creates something. The webhooks routes differ, as their descriptions say: a create under a key that made an endpoint is refused (`webhook_already_created`), with no expiry, since a secret is never shown twice; a rotation draws a new secret each time; a change applies again alike.
         */
        'idempotency-key'?: string;
    };
    path: {
        /**
         * The connected ad account id (`<network>:<id>@<workspaceId>`).
         */
        adAccountId: string;
    };
    query?: never;
    url: '/api/v1/ads/accounts/{adAccountId}';
};
export type AdsDisconnectAccountErrors = {
    /**
     * The request does not match what the endpoint takes: `issues` lists what was wrong, each with its place in the request (`path`, `query`, `headers` or `body`, then the field), and `field` names the first. Reading may stop at the first problem. Nothing was done.
     */
    400: InvalidRequestEncoded;
    /**
     * Send an API key as a bearer token, or sign in: the request has no valid credentials.
     */
    401: UnauthenticatedEncoded;
    /**
     * The credentials are valid but do not allow this: `permission` names what the caller's role, key or token lacks, or `reason` says why.
     */
    403: ForbiddenEncoded;
    /**
     * No workspace has this id, or you are not a member of it: both are answered alike. Check the `Peal-Workspace` header. | The workspace has no connected ad account with this id.
     */
    404: WorkspaceNotFoundEncoded | AdAccountNotFoundEncoded;
    /**
     * A boost on this ad account is still running or may run: stop every running (and, for disconnection, paused) boost first.
     */
    409: BoostsRunningEncoded;
    /**
     * The key or application sent more requests this minute than it may: wait `retryAfterSeconds` (the `Retry-After` header), then send again. Nothing was done. `RateLimit-Limit`, `RateLimit-Remaining` and `RateLimit-Reset` on every answer say where the caller stands.
     */
    429: RateLimitedEncoded;
};
export type AdsDisconnectAccountError = AdsDisconnectAccountErrors[keyof AdsDisconnectAccountErrors];
export type AdsDisconnectAccountResponses = {
    /**
     * <No Content>
     */
    204: void;
};
export type AdsDisconnectAccountResponse = AdsDisconnectAccountResponses[keyof AdsDisconnectAccountResponses];
export type AdsGetAccountData = {
    body?: never;
    headers?: {
        /**
         * The workspace the request acts in. An API key acts in its own workspace, so it may leave this out.
         */
        'peal-workspace'?: string;
    };
    path: {
        /**
         * The connected ad account id (`<network>:<id>@<workspaceId>`).
         */
        adAccountId: string;
    };
    query?: never;
    url: '/api/v1/ads/accounts/{adAccountId}';
};
export type AdsGetAccountErrors = {
    /**
     * The request does not match what the endpoint takes: `issues` lists what was wrong, each with its place in the request (`path`, `query`, `headers` or `body`, then the field), and `field` names the first. Reading may stop at the first problem. Nothing was done.
     */
    400: InvalidRequestEncoded;
    /**
     * Send an API key as a bearer token, or sign in: the request has no valid credentials.
     */
    401: UnauthenticatedEncoded;
    /**
     * The credentials are valid but do not allow this: `permission` names what the caller's role, key or token lacks, or `reason` says why.
     */
    403: ForbiddenEncoded;
    /**
     * No workspace has this id, or you are not a member of it: both are answered alike. Check the `Peal-Workspace` header. | The workspace has no connected ad account with this id.
     */
    404: WorkspaceNotFoundEncoded | AdAccountNotFoundEncoded;
    /**
     * The key or application sent more requests this minute than it may: wait `retryAfterSeconds` (the `Retry-After` header), then send again. Nothing was done. `RateLimit-Limit`, `RateLimit-Remaining` and `RateLimit-Reset` on every answer say where the caller stands.
     */
    429: RateLimitedEncoded;
};
export type AdsGetAccountError = AdsGetAccountErrors[keyof AdsGetAccountErrors];
export type AdsGetAccountResponses = {
    /**
     * A connected ad account with its Peal spending authorization and commitments.
     */
    200: AdAccountDetails;
};
export type AdsGetAccountResponse = AdsGetAccountResponses[keyof AdsGetAccountResponses];
export type AdsStopSpendingData = {
    body?: never;
    headers?: {
        /**
         * The workspace the request acts in. An API key acts in its own workspace, so it may leave this out.
         */
        'peal-workspace'?: string;
        /**
         * Any string of 1 to 255 characters the client draws once per change it means to make. Sent again with the same request within 30 days, the change applies once and the first answer comes back; sent with another request, it is refused (`idempotency_key_reused`) where the request creates something. The webhooks routes differ, as their descriptions say: a create under a key that made an endpoint is refused (`webhook_already_created`), with no expiry, since a secret is never shown twice; a rotation draws a new secret each time; a change applies again alike.
         */
        'idempotency-key'?: string;
    };
    path: {
        /**
         * The connected ad account id (`<network>:<id>@<workspaceId>`).
         */
        adAccountId: string;
    };
    query?: never;
    url: '/api/v1/ads/accounts/{adAccountId}/spending';
};
export type AdsStopSpendingErrors = {
    /**
     * The request does not match what the endpoint takes: `issues` lists what was wrong, each with its place in the request (`path`, `query`, `headers` or `body`, then the field), and `field` names the first. Reading may stop at the first problem. Nothing was done.
     */
    400: InvalidRequestEncoded;
    /**
     * Send an API key as a bearer token, or sign in: the request has no valid credentials.
     */
    401: UnauthenticatedEncoded;
    /**
     * The credentials are valid but do not allow this: `permission` names what the caller's role, key or token lacks, or `reason` says why.
     */
    403: ForbiddenEncoded;
    /**
     * No workspace has this id, or you are not a member of it: both are answered alike. Check the `Peal-Workspace` header. | The workspace has no connected ad account with this id.
     */
    404: WorkspaceNotFoundEncoded | AdAccountNotFoundEncoded;
    /**
     * A boost on this ad account is still running or may run: stop every running (and, for disconnection, paused) boost first.
     */
    409: BoostsRunningEncoded;
    /**
     * The key or application sent more requests this minute than it may: wait `retryAfterSeconds` (the `Retry-After` header), then send again. Nothing was done. `RateLimit-Limit`, `RateLimit-Remaining` and `RateLimit-Reset` on every answer say where the caller stands.
     */
    429: RateLimitedEncoded;
};
export type AdsStopSpendingError = AdsStopSpendingErrors[keyof AdsStopSpendingErrors];
export type AdsStopSpendingResponses = {
    /**
     * <No Content>
     */
    204: void;
};
export type AdsStopSpendingResponse = AdsStopSpendingResponses[keyof AdsStopSpendingResponses];
export type AdsAllowSpendingData = {
    body: AllowSpending;
    headers?: {
        /**
         * The workspace the request acts in. An API key acts in its own workspace, so it may leave this out.
         */
        'peal-workspace'?: string;
        /**
         * Any string of 1 to 255 characters the client draws once per change it means to make. Sent again with the same request within 30 days, the change applies once and the first answer comes back; sent with another request, it is refused (`idempotency_key_reused`) where the request creates something. The webhooks routes differ, as their descriptions say: a create under a key that made an endpoint is refused (`webhook_already_created`), with no expiry, since a secret is never shown twice; a rotation draws a new secret each time; a change applies again alike.
         */
        'idempotency-key'?: string;
    };
    path: {
        /**
         * The connected ad account id (`<network>:<id>@<workspaceId>`).
         */
        adAccountId: string;
    };
    query?: never;
    url: '/api/v1/ads/accounts/{adAccountId}/spending';
};
export type AdsAllowSpendingErrors = {
    /**
     * The request does not match what the endpoint takes: `issues` lists what was wrong, each with its place in the request (`path`, `query`, `headers` or `body`, then the field), and `field` names the first. Reading may stop at the first problem. Nothing was done.
     */
    400: InvalidRequestEncoded;
    /**
     * Send an API key as a bearer token, or sign in: the request has no valid credentials.
     */
    401: UnauthenticatedEncoded;
    /**
     * The credentials are valid but do not allow this: `permission` names what the caller's role, key or token lacks, or `reason` says why.
     */
    403: ForbiddenEncoded;
    /**
     * No workspace has this id, or you are not a member of it: both are answered alike. Check the `Peal-Workspace` header. | The workspace has no connected ad account with this id.
     */
    404: WorkspaceNotFoundEncoded | AdAccountNotFoundEncoded;
    /**
     * This server does not spend on this ad network: its operator has not turned spending on for it, or the network is read only. | Another workspace holds this ad account's spending at the network. Its owner must stop spending there first.
     */
    409: SpendingUnavailableEncoded | HeldElsewhereEncoded;
    /**
     * The amount is not in the ad account's currency (`expected`): amounts of two currencies are never converted. | The monthly spending ceiling must be greater than zero. To spend nothing, stop spending on the account.
     */
    422: CurrencyMismatchEncoded | CeilingEmptyEncoded;
    /**
     * The key or application sent more requests this minute than it may: wait `retryAfterSeconds` (the `Retry-After` header), then send again. Nothing was done. `RateLimit-Limit`, `RateLimit-Remaining` and `RateLimit-Reset` on every answer say where the caller stands.
     */
    429: RateLimitedEncoded;
};
export type AdsAllowSpendingError = AdsAllowSpendingErrors[keyof AdsAllowSpendingErrors];
export type AdsAllowSpendingResponses = {
    /**
     * An ad account's monthly spending ceiling and its boost commitments, when this workspace holds its spending.
     */
    200: AdAccountSpending;
};
export type AdsAllowSpendingResponse = AdsAllowSpendingResponses[keyof AdsAllowSpendingResponses];
export type AdsBoostData = {
    body: NewBoost;
    headers?: {
        /**
         * The workspace the request acts in. An API key acts in its own workspace, so it may leave this out.
         */
        'peal-workspace'?: string;
        /**
         * Any string of 1 to 255 characters the client draws once per change it means to make. Sent again with the same request within 30 days, the change applies once and the first answer comes back; sent with another request, it is refused (`idempotency_key_reused`) where the request creates something. The webhooks routes differ, as their descriptions say: a create under a key that made an endpoint is refused (`webhook_already_created`), with no expiry, since a secret is never shown twice; a rotation draws a new secret each time; a change applies again alike.
         */
        'idempotency-key'?: string;
    };
    path?: never;
    query?: never;
    url: '/api/v1/ads/boost';
};
export type AdsBoostErrors = {
    /**
     * The request does not match what the endpoint takes: `issues` lists what was wrong, each with its place in the request (`path`, `query`, `headers` or `body`, then the field), and `field` names the first. Reading may stop at the first problem. Nothing was done.
     */
    400: InvalidRequestEncoded;
    /**
     * Send an API key as a bearer token, or sign in: the request has no valid credentials.
     */
    401: UnauthenticatedEncoded;
    /**
     * The workspace's managed ads meter is paused for this month: `reason` says why and `resetsAt` says when the month resets. Nothing was reserved.
     */
    402: ManagedAdsLimitReachedEncoded;
    /**
     * The credentials are valid but do not allow this: `permission` names what the caller's role, key or token lacks, or `reason` says why.
     */
    403: ForbiddenEncoded;
    /**
     * No workspace has this id, or you are not a member of it: both are answered alike. Check the `Peal-Workspace` header. | The workspace has no connected ad account with this id.
     */
    404: WorkspaceNotFoundEncoded | AdAccountNotFoundEncoded;
    /**
     * The `Idempotency-Key` was sent before with another request: nothing was made. Send a new request under a new key. | This server does not spend on this ad network: its operator has not turned spending on for it, or the network is read only. | The ad network does not let this ad account run ads now (`status`). Resolve the issue at the network first. | No owner has allowed this ad account to spend through Peal. An owner must set a monthly spending ceiling first. | Another workspace holds this ad account's spending at the network. Its owner must stop spending there first. | The boost would exceed the ad account's monthly spending ceiling in `month`: `committed` is already counted there and `requested` is what this boost asks. | This boost id already names another boost. Use a new boost id.
     */
    409: IdempotencyKeyReusedEncoded | SpendingUnavailableEncoded | AccountUnusableEncoded | SpendingOffEncoded | HeldElsewhereEncoded | CeilingExceededEncoded | BoostExistsEncoded;
    /**
     * The amount is not in the ad account's currency (`expected`): amounts of two currencies are never converted. | The boost breaks Peal's rules: `violations` lists each broken rule. Nothing was committed. | The post target cannot be boosted: `reason` says why (`notFound`, `notPublished`, `platform`, or `notFeedPost`).
     */
    422: CurrencyMismatchEncoded | InvalidBoostEncoded | PostNotPromotableEncoded;
    /**
     * The key or application sent more requests this minute than it may: wait `retryAfterSeconds` (the `Retry-After` header), then send again. Nothing was done. `RateLimit-Limit`, `RateLimit-Remaining` and `RateLimit-Reset` on every answer say where the caller stands.
     */
    429: RateLimitedEncoded;
};
export type AdsBoostError = AdsBoostErrors[keyof AdsBoostErrors];
export type AdsBoostResponses = {
    /**
     * The created boost and its ceiling commitment, or the dry-run validation result.
     */
    200: BoostResult;
};
export type AdsBoostResponse = AdsBoostResponses[keyof AdsBoostResponses];
export type AdsListBoostsData = {
    body?: never;
    headers?: {
        /**
         * The workspace the request acts in. An API key acts in its own workspace, so it may leave this out.
         */
        'peal-workspace'?: string;
    };
    path?: never;
    query?: {
        /**
         * The `nextCursor` of the page before, as given. Leave it out for the first page.
         */
        cursor?: string;
        limit?: string;
        /**
         * Filter boosts to one connected ad account id.
         */
        adAccountId?: string;
        /**
         * Filter boosts to one post id.
         */
        postId?: string;
    };
    url: '/api/v1/ads/boosts';
};
export type AdsListBoostsErrors = {
    /**
     * The cursor is not one this list gave. Start again from the first page. | The request does not match what the endpoint takes: `issues` lists what was wrong, each with its place in the request (`path`, `query`, `headers` or `body`, then the field), and `field` names the first. Reading may stop at the first problem. Nothing was done.
     */
    400: InvalidCursorEncoded | InvalidRequestEncoded;
    /**
     * Send an API key as a bearer token, or sign in: the request has no valid credentials.
     */
    401: UnauthenticatedEncoded;
    /**
     * The credentials are valid but do not allow this: `permission` names what the caller's role, key or token lacks, or `reason` says why.
     */
    403: ForbiddenEncoded;
    /**
     * No workspace has this id, or you are not a member of it: both are answered alike. Check the `Peal-Workspace` header.
     */
    404: WorkspaceNotFoundEncoded;
    /**
     * The key or application sent more requests this minute than it may: wait `retryAfterSeconds` (the `Retry-After` header), then send again. Nothing was done. `RateLimit-Limit`, `RateLimit-Remaining` and `RateLimit-Reset` on every answer say where the caller stands.
     */
    429: RateLimitedEncoded;
};
export type AdsListBoostsError = AdsListBoostsErrors[keyof AdsListBoostsErrors];
export type AdsListBoostsResponses = {
    /**
     * BoostPage
     */
    200: BoostPage;
};
export type AdsListBoostsResponse = AdsListBoostsResponses[keyof AdsListBoostsResponses];
export type AdsGetBoostData = {
    body?: never;
    headers?: {
        /**
         * The workspace the request acts in. An API key acts in its own workspace, so it may leave this out.
         */
        'peal-workspace'?: string;
    };
    path: {
        /**
         * The boost id.
         */
        boostId: string;
    };
    query?: never;
    url: '/api/v1/ads/boosts/{boostId}';
};
export type AdsGetBoostErrors = {
    /**
     * The request does not match what the endpoint takes: `issues` lists what was wrong, each with its place in the request (`path`, `query`, `headers` or `body`, then the field), and `field` names the first. Reading may stop at the first problem. Nothing was done.
     */
    400: InvalidRequestEncoded;
    /**
     * Send an API key as a bearer token, or sign in: the request has no valid credentials.
     */
    401: UnauthenticatedEncoded;
    /**
     * The credentials are valid but do not allow this: `permission` names what the caller's role, key or token lacks, or `reason` says why.
     */
    403: ForbiddenEncoded;
    /**
     * No workspace has this id, or you are not a member of it: both are answered alike. Check the `Peal-Workspace` header. | No boost of the workspace has this id.
     */
    404: WorkspaceNotFoundEncoded | BoostNotFoundEncoded;
    /**
     * The key or application sent more requests this minute than it may: wait `retryAfterSeconds` (the `Retry-After` header), then send again. Nothing was done. `RateLimit-Limit`, `RateLimit-Remaining` and `RateLimit-Reset` on every answer say where the caller stands.
     */
    429: RateLimitedEncoded;
};
export type AdsGetBoostError = AdsGetBoostErrors[keyof AdsGetBoostErrors];
export type AdsGetBoostResponses = {
    /**
     * Full state of a post boost, including its ceiling commitment and network objects.
     */
    200: Boost;
};
export type AdsGetBoostResponse = AdsGetBoostResponses[keyof AdsGetBoostResponses];
export type AdsPauseBoostData = {
    body?: never;
    headers?: {
        /**
         * The workspace the request acts in. An API key acts in its own workspace, so it may leave this out.
         */
        'peal-workspace'?: string;
        /**
         * Any string of 1 to 255 characters the client draws once per change it means to make. Sent again with the same request within 30 days, the change applies once and the first answer comes back; sent with another request, it is refused (`idempotency_key_reused`) where the request creates something. The webhooks routes differ, as their descriptions say: a create under a key that made an endpoint is refused (`webhook_already_created`), with no expiry, since a secret is never shown twice; a rotation draws a new secret each time; a change applies again alike.
         */
        'idempotency-key'?: string;
    };
    path: {
        /**
         * The boost id.
         */
        boostId: string;
    };
    query?: never;
    url: '/api/v1/ads/boosts/{boostId}/pause';
};
export type AdsPauseBoostErrors = {
    /**
     * The request does not match what the endpoint takes: `issues` lists what was wrong, each with its place in the request (`path`, `query`, `headers` or `body`, then the field), and `field` names the first. Reading may stop at the first problem. Nothing was done.
     */
    400: InvalidRequestEncoded;
    /**
     * Send an API key as a bearer token, or sign in: the request has no valid credentials.
     */
    401: UnauthenticatedEncoded;
    /**
     * The credentials are valid but do not allow this: `permission` names what the caller's role, key or token lacks, or `reason` says why.
     */
    403: ForbiddenEncoded;
    /**
     * No workspace has this id, or you are not a member of it: both are answered alike. Check the `Peal-Workspace` header. | No boost of the workspace has this id.
     */
    404: WorkspaceNotFoundEncoded | BoostNotFoundEncoded;
    /**
     * A call to a platform is under way for this post. Try again in a moment.
     */
    409: CallInFlightEncoded;
    /**
     * The key or application sent more requests this minute than it may: wait `retryAfterSeconds` (the `Retry-After` header), then send again. Nothing was done. `RateLimit-Limit`, `RateLimit-Remaining` and `RateLimit-Reset` on every answer say where the caller stands.
     */
    429: RateLimitedEncoded;
};
export type AdsPauseBoostError = AdsPauseBoostErrors[keyof AdsPauseBoostErrors];
export type AdsPauseBoostResponses = {
    /**
     * Full state of a post boost, including its ceiling commitment and network objects.
     */
    200: Boost;
};
export type AdsPauseBoostResponse = AdsPauseBoostResponses[keyof AdsPauseBoostResponses];
export type AdsResumeBoostData = {
    body?: never;
    headers?: {
        /**
         * The workspace the request acts in. An API key acts in its own workspace, so it may leave this out.
         */
        'peal-workspace'?: string;
        /**
         * Any string of 1 to 255 characters the client draws once per change it means to make. Sent again with the same request within 30 days, the change applies once and the first answer comes back; sent with another request, it is refused (`idempotency_key_reused`) where the request creates something. The webhooks routes differ, as their descriptions say: a create under a key that made an endpoint is refused (`webhook_already_created`), with no expiry, since a secret is never shown twice; a rotation draws a new secret each time; a change applies again alike.
         */
        'idempotency-key'?: string;
    };
    path: {
        /**
         * The boost id.
         */
        boostId: string;
    };
    query?: never;
    url: '/api/v1/ads/boosts/{boostId}/resume';
};
export type AdsResumeBoostErrors = {
    /**
     * The request does not match what the endpoint takes: `issues` lists what was wrong, each with its place in the request (`path`, `query`, `headers` or `body`, then the field), and `field` names the first. Reading may stop at the first problem. Nothing was done.
     */
    400: InvalidRequestEncoded;
    /**
     * Send an API key as a bearer token, or sign in: the request has no valid credentials.
     */
    401: UnauthenticatedEncoded;
    /**
     * The credentials are valid but do not allow this: `permission` names what the caller's role, key or token lacks, or `reason` says why.
     */
    403: ForbiddenEncoded;
    /**
     * No workspace has this id, or you are not a member of it: both are answered alike. Check the `Peal-Workspace` header. | No boost of the workspace has this id.
     */
    404: WorkspaceNotFoundEncoded | BoostNotFoundEncoded;
    /**
     * A call to a platform is under way for this post. Try again in a moment.
     */
    409: CallInFlightEncoded;
    /**
     * The key or application sent more requests this minute than it may: wait `retryAfterSeconds` (the `Retry-After` header), then send again. Nothing was done. `RateLimit-Limit`, `RateLimit-Remaining` and `RateLimit-Reset` on every answer say where the caller stands.
     */
    429: RateLimitedEncoded;
};
export type AdsResumeBoostError = AdsResumeBoostErrors[keyof AdsResumeBoostErrors];
export type AdsResumeBoostResponses = {
    /**
     * Full state of a post boost, including its ceiling commitment and network objects.
     */
    200: Boost;
};
export type AdsResumeBoostResponse = AdsResumeBoostResponses[keyof AdsResumeBoostResponses];
export type AdsStopBoostData = {
    body?: never;
    headers?: {
        /**
         * The workspace the request acts in. An API key acts in its own workspace, so it may leave this out.
         */
        'peal-workspace'?: string;
        /**
         * Any string of 1 to 255 characters the client draws once per change it means to make. Sent again with the same request within 30 days, the change applies once and the first answer comes back; sent with another request, it is refused (`idempotency_key_reused`) where the request creates something. The webhooks routes differ, as their descriptions say: a create under a key that made an endpoint is refused (`webhook_already_created`), with no expiry, since a secret is never shown twice; a rotation draws a new secret each time; a change applies again alike.
         */
        'idempotency-key'?: string;
    };
    path: {
        /**
         * The boost id.
         */
        boostId: string;
    };
    query?: never;
    url: '/api/v1/ads/boosts/{boostId}/stop';
};
export type AdsStopBoostErrors = {
    /**
     * The request does not match what the endpoint takes: `issues` lists what was wrong, each with its place in the request (`path`, `query`, `headers` or `body`, then the field), and `field` names the first. Reading may stop at the first problem. Nothing was done.
     */
    400: InvalidRequestEncoded;
    /**
     * Send an API key as a bearer token, or sign in: the request has no valid credentials.
     */
    401: UnauthenticatedEncoded;
    /**
     * The credentials are valid but do not allow this: `permission` names what the caller's role, key or token lacks, or `reason` says why.
     */
    403: ForbiddenEncoded;
    /**
     * No workspace has this id, or you are not a member of it: both are answered alike. Check the `Peal-Workspace` header. | No boost of the workspace has this id.
     */
    404: WorkspaceNotFoundEncoded | BoostNotFoundEncoded;
    /**
     * A call to a platform is under way for this post. Try again in a moment.
     */
    409: CallInFlightEncoded;
    /**
     * The key or application sent more requests this minute than it may: wait `retryAfterSeconds` (the `Retry-After` header), then send again. Nothing was done. `RateLimit-Limit`, `RateLimit-Remaining` and `RateLimit-Reset` on every answer say where the caller stands.
     */
    429: RateLimitedEncoded;
};
export type AdsStopBoostError = AdsStopBoostErrors[keyof AdsStopBoostErrors];
export type AdsStopBoostResponses = {
    /**
     * Full state of a post boost, including its ceiling commitment and network objects.
     */
    200: Boost;
};
export type AdsStopBoostResponse = AdsStopBoostResponses[keyof AdsStopBoostResponses];
export type AdsListCampaignsData = {
    body?: never;
    headers?: {
        /**
         * The workspace the request acts in. An API key acts in its own workspace, so it may leave this out.
         */
        'peal-workspace'?: string;
    };
    path?: never;
    query: {
        /**
         * The connected ad account id (`<network>:<id>@<workspaceId>`).
         */
        adAccountId: string;
        /**
         * The `nextCursor` of the page before, as given. Leave it out for the first page.
         */
        cursor?: string;
        limit?: string;
    };
    url: '/api/v1/ads/campaigns';
};
export type AdsListCampaignsErrors = {
    /**
     * The cursor is not one this list gave. Start again from the first page. | The request does not match what the endpoint takes: `issues` lists what was wrong, each with its place in the request (`path`, `query`, `headers` or `body`, then the field), and `field` names the first. Reading may stop at the first problem. Nothing was done.
     */
    400: InvalidCursorEncoded | InvalidRequestEncoded;
    /**
     * Send an API key as a bearer token, or sign in: the request has no valid credentials.
     */
    401: UnauthenticatedEncoded;
    /**
     * The credentials are valid but do not allow this: `permission` names what the caller's role, key or token lacks, or `reason` says why.
     */
    403: ForbiddenEncoded;
    /**
     * No workspace has this id, or you are not a member of it: both are answered alike. Check the `Peal-Workspace` header. | The workspace has no connected ad account with this id.
     */
    404: WorkspaceNotFoundEncoded | AdAccountNotFoundEncoded;
    /**
     * The key or application sent more requests this minute than it may: wait `retryAfterSeconds` (the `Retry-After` header), then send again. Nothing was done. `RateLimit-Limit`, `RateLimit-Remaining` and `RateLimit-Reset` on every answer say where the caller stands.
     */
    429: RateLimitedEncoded;
};
export type AdsListCampaignsError = AdsListCampaignsErrors[keyof AdsListCampaignsErrors];
export type AdsListCampaignsResponses = {
    /**
     * AdCampaignPage
     */
    200: AdCampaignPage;
};
export type AdsListCampaignsResponse = AdsListCampaignsResponses[keyof AdsListCampaignsResponses];
export type AdsCreateCampaignData = {
    body: CreateCampaign;
    headers?: {
        /**
         * The workspace the request acts in. An API key acts in its own workspace, so it may leave this out.
         */
        'peal-workspace'?: string;
        /**
         * Any string of 1 to 255 characters the client draws once per change it means to make. Sent again with the same request within 30 days, the change applies once and the first answer comes back; sent with another request, it is refused (`idempotency_key_reused`) where the request creates something. The webhooks routes differ, as their descriptions say: a create under a key that made an endpoint is refused (`webhook_already_created`), with no expiry, since a secret is never shown twice; a rotation draws a new secret each time; a change applies again alike.
         */
        'idempotency-key'?: string;
    };
    path?: never;
    query?: never;
    url: '/api/v1/ads/campaigns';
};
export type AdsCreateCampaignErrors = {
    /**
     * The request does not match what the endpoint takes: `issues` lists what was wrong, each with its place in the request (`path`, `query`, `headers` or `body`, then the field), and `field` names the first. Reading may stop at the first problem. Nothing was done.
     */
    400: InvalidRequestEncoded;
    /**
     * Send an API key as a bearer token, or sign in: the request has no valid credentials.
     */
    401: UnauthenticatedEncoded;
    /**
     * The workspace's managed ads meter is paused for this month: `reason` says why and `resetsAt` says when the month resets. Nothing was reserved.
     */
    402: ManagedAdsLimitReachedEncoded;
    /**
     * The credentials are valid but do not allow this: `permission` names what the caller's role, key or token lacks, or `reason` says why.
     */
    403: ForbiddenEncoded;
    /**
     * No workspace has this id, or you are not a member of it: both are answered alike. Check the `Peal-Workspace` header. | The workspace has no connected ad account with this id. | No campaign, ad set, ad, creative, audience, lead form, or alert has this id.
     */
    404: WorkspaceNotFoundEncoded | AdAccountNotFoundEncoded | AdObjectNotFoundEncoded;
    /**
     * The ad account's sign-in token was rejected by its ad network. A member must reconnect the ad account. | The `Idempotency-Key` was sent before with another request: nothing was made. Send a new request under a new key. | This server does not spend on this ad network: its operator has not turned spending on for it, or the network is read only. | The ad network does not let this ad account run ads now (`status`). Resolve the issue at the network first. | No owner has allowed this ad account to spend through Peal. An owner must set a monthly spending ceiling first. | Another workspace holds this ad account's spending at the network. Its owner must stop spending there first. | The boost would exceed the ad account's monthly spending ceiling in `month`: `committed` is already counted there and `requested` is what this boost asks. | This boost id already names another boost. Use a new boost id.
     */
    409: AdReconnectNeededEncoded | IdempotencyKeyReusedEncoded | SpendingUnavailableEncoded | AccountUnusableEncoded | SpendingOffEncoded | HeldElsewhereEncoded | CeilingExceededEncoded | BoostExistsEncoded;
    /**
     * The ad network refused the request with a coded error (`networkCode`). Nothing was spent. | This ad network does not support the requested operation. | The amount is not in the ad account's currency (`expected`): amounts of two currencies are never converted. | The boost breaks Peal's rules: `violations` lists each broken rule. Nothing was committed.
     */
    422: AdNetworkRefusedEncoded | AdOperationUnsupportedEncoded | CurrencyMismatchEncoded | InvalidBoostEncoded;
    /**
     * The key or application sent more requests this minute than it may: wait `retryAfterSeconds` (the `Retry-After` header), then send again. Nothing was done. `RateLimit-Limit`, `RateLimit-Remaining` and `RateLimit-Reset` on every answer say where the caller stands.
     */
    429: RateLimitedEncoded;
    /**
     * The ad network is temporarily unavailable or rate-limited. Retry later under the same Idempotency-Key.
     */
    503: AdNetworkUnavailableEncoded;
};
export type AdsCreateCampaignError = AdsCreateCampaignErrors[keyof AdsCreateCampaignErrors];
export type AdsCreateCampaignResponses = {
    /**
     * Full details of one campaign on a connected ad account.
     */
    200: AdCampaignDetails;
};
export type AdsCreateCampaignResponse = AdsCreateCampaignResponses[keyof AdsCreateCampaignResponses];
export type AdsGetAccountInsightsData = {
    body?: never;
    headers?: {
        /**
         * The workspace the request acts in. An API key acts in its own workspace, so it may leave this out.
         */
        'peal-workspace'?: string;
    };
    path?: never;
    query: {
        /**
         * The connected ad account id (`<network>:<id>@<workspaceId>`).
         */
        adAccountId: string;
        /**
         * First calendar day (`YYYY-MM-DD`, inclusive) in the ad account's time zone.
         */
        since: string;
        /**
         * Last calendar day (`YYYY-MM-DD`, inclusive) in the ad account's time zone.
         */
        until: string;
    };
    url: '/api/v1/ads/insights/accounts';
};
export type AdsGetAccountInsightsErrors = {
    /**
     * The range of days ends before it starts, or spans more days than the endpoint counts. | The request does not match what the endpoint takes: `issues` lists what was wrong, each with its place in the request (`path`, `query`, `headers` or `body`, then the field), and `field` names the first. Reading may stop at the first problem. Nothing was done.
     */
    400: InvalidDateRangeEncoded | InvalidRequestEncoded;
    /**
     * Send an API key as a bearer token, or sign in: the request has no valid credentials.
     */
    401: UnauthenticatedEncoded;
    /**
     * The credentials are valid but do not allow this: `permission` names what the caller's role, key or token lacks, or `reason` says why.
     */
    403: ForbiddenEncoded;
    /**
     * No workspace has this id, or you are not a member of it: both are answered alike. Check the `Peal-Workspace` header. | The workspace has no connected ad account with this id.
     */
    404: WorkspaceNotFoundEncoded | AdAccountNotFoundEncoded;
    /**
     * The key or application sent more requests this minute than it may: wait `retryAfterSeconds` (the `Retry-After` header), then send again. Nothing was done. `RateLimit-Limit`, `RateLimit-Remaining` and `RateLimit-Reset` on every answer say where the caller stands.
     */
    429: RateLimitedEncoded;
};
export type AdsGetAccountInsightsError = AdsGetAccountInsightsErrors[keyof AdsGetAccountInsightsErrors];
export type AdsGetAccountInsightsResponses = {
    /**
     * Daily campaign spend, impressions, clicks and results for one connected ad account, with range totals.
     */
    200: AccountInsights;
};
export type AdsGetAccountInsightsResponse = AdsGetAccountInsightsResponses[keyof AdsGetAccountInsightsResponses];
export type AdsGetCampaignInsightsData = {
    body?: never;
    headers?: {
        /**
         * The workspace the request acts in. An API key acts in its own workspace, so it may leave this out.
         */
        'peal-workspace'?: string;
    };
    path?: never;
    query: {
        /**
         * The connected ad account id (`<network>:<id>@<workspaceId>`).
         */
        adAccountId: string;
        /**
         * First calendar day (`YYYY-MM-DD`, inclusive) in the ad account's time zone.
         */
        since: string;
        /**
         * Last calendar day (`YYYY-MM-DD`, inclusive) in the ad account's time zone.
         */
        until: string;
    };
    url: '/api/v1/ads/insights/campaigns';
};
export type AdsGetCampaignInsightsErrors = {
    /**
     * The range of days ends before it starts, or spans more days than the endpoint counts. | The request does not match what the endpoint takes: `issues` lists what was wrong, each with its place in the request (`path`, `query`, `headers` or `body`, then the field), and `field` names the first. Reading may stop at the first problem. Nothing was done.
     */
    400: InvalidDateRangeEncoded | InvalidRequestEncoded;
    /**
     * Send an API key as a bearer token, or sign in: the request has no valid credentials.
     */
    401: UnauthenticatedEncoded;
    /**
     * The credentials are valid but do not allow this: `permission` names what the caller's role, key or token lacks, or `reason` says why.
     */
    403: ForbiddenEncoded;
    /**
     * No workspace has this id, or you are not a member of it: both are answered alike. Check the `Peal-Workspace` header. | The workspace has no connected ad account with this id.
     */
    404: WorkspaceNotFoundEncoded | AdAccountNotFoundEncoded;
    /**
     * The key or application sent more requests this minute than it may: wait `retryAfterSeconds` (the `Retry-After` header), then send again. Nothing was done. `RateLimit-Limit`, `RateLimit-Remaining` and `RateLimit-Reset` on every answer say where the caller stands.
     */
    429: RateLimitedEncoded;
};
export type AdsGetCampaignInsightsError = AdsGetCampaignInsightsErrors[keyof AdsGetCampaignInsightsErrors];
export type AdsGetCampaignInsightsResponses = {
    /**
     * Per-campaign spend, impressions, clicks and results over a date range.
     */
    200: CampaignInsights;
};
export type AdsGetCampaignInsightsResponse = AdsGetCampaignInsightsResponses[keyof AdsGetCampaignInsightsResponses];
export type AdsGetPostInsightsData = {
    body?: never;
    headers?: {
        /**
         * The workspace the request acts in. An API key acts in its own workspace, so it may leave this out.
         */
        'peal-workspace'?: string;
    };
    path?: never;
    query: {
        /**
         * The workspace's post id.
         */
        postId: string;
    };
    url: '/api/v1/ads/insights/posts';
};
export type AdsGetPostInsightsErrors = {
    /**
     * The request does not match what the endpoint takes: `issues` lists what was wrong, each with its place in the request (`path`, `query`, `headers` or `body`, then the field), and `field` names the first. Reading may stop at the first problem. Nothing was done.
     */
    400: InvalidRequestEncoded;
    /**
     * Send an API key as a bearer token, or sign in: the request has no valid credentials.
     */
    401: UnauthenticatedEncoded;
    /**
     * The credentials are valid but do not allow this: `permission` names what the caller's role, key or token lacks, or `reason` says why.
     */
    403: ForbiddenEncoded;
    /**
     * No workspace has this id, or you are not a member of it: both are answered alike. Check the `Peal-Workspace` header.
     */
    404: WorkspaceNotFoundEncoded;
    /**
     * The key or application sent more requests this minute than it may: wait `retryAfterSeconds` (the `Retry-After` header), then send again. Nothing was done. `RateLimit-Limit`, `RateLimit-Remaining` and `RateLimit-Reset` on every answer say where the caller stands.
     */
    429: RateLimitedEncoded;
};
export type AdsGetPostInsightsError = AdsGetPostInsightsErrors[keyof AdsGetPostInsightsErrors];
export type AdsGetPostInsightsResponses = {
    /**
     * Paid numbers across every boost of one post in the workspace.
     */
    200: PostInsights;
};
export type AdsGetPostInsightsResponse = AdsGetPostInsightsResponses[keyof AdsGetPostInsightsResponses];
export type AdsCreateStandaloneAdData = {
    body: CreateStandaloneAd;
    headers?: {
        /**
         * The workspace the request acts in. An API key acts in its own workspace, so it may leave this out.
         */
        'peal-workspace'?: string;
        /**
         * Any string of 1 to 255 characters the client draws once per change it means to make. Sent again with the same request within 30 days, the change applies once and the first answer comes back; sent with another request, it is refused (`idempotency_key_reused`) where the request creates something. The webhooks routes differ, as their descriptions say: a create under a key that made an endpoint is refused (`webhook_already_created`), with no expiry, since a secret is never shown twice; a rotation draws a new secret each time; a change applies again alike.
         */
        'idempotency-key'?: string;
    };
    path?: never;
    query?: never;
    url: '/api/v1/ads/create';
};
export type AdsCreateStandaloneAdErrors = {
    /**
     * The request does not match what the endpoint takes: `issues` lists what was wrong, each with its place in the request (`path`, `query`, `headers` or `body`, then the field), and `field` names the first. Reading may stop at the first problem. Nothing was done.
     */
    400: InvalidRequestEncoded;
    /**
     * Send an API key as a bearer token, or sign in: the request has no valid credentials.
     */
    401: UnauthenticatedEncoded;
    /**
     * The workspace's managed ads meter is paused for this month: `reason` says why and `resetsAt` says when the month resets. Nothing was reserved.
     */
    402: ManagedAdsLimitReachedEncoded;
    /**
     * The credentials are valid but do not allow this: `permission` names what the caller's role, key or token lacks, or `reason` says why.
     */
    403: ForbiddenEncoded;
    /**
     * No workspace has this id, or you are not a member of it: both are answered alike. Check the `Peal-Workspace` header. | The workspace has no connected ad account with this id. | No campaign, ad set, ad, creative, audience, lead form, or alert has this id.
     */
    404: WorkspaceNotFoundEncoded | AdAccountNotFoundEncoded | AdObjectNotFoundEncoded;
    /**
     * The ad account's sign-in token was rejected by its ad network. A member must reconnect the ad account. | The `Idempotency-Key` was sent before with another request: nothing was made. Send a new request under a new key. | This server does not spend on this ad network: its operator has not turned spending on for it, or the network is read only. | The ad network does not let this ad account run ads now (`status`). Resolve the issue at the network first. | No owner has allowed this ad account to spend through Peal. An owner must set a monthly spending ceiling first. | Another workspace holds this ad account's spending at the network. Its owner must stop spending there first. | The boost would exceed the ad account's monthly spending ceiling in `month`: `committed` is already counted there and `requested` is what this boost asks. | This boost id already names another boost. Use a new boost id.
     */
    409: AdReconnectNeededEncoded | IdempotencyKeyReusedEncoded | SpendingUnavailableEncoded | AccountUnusableEncoded | SpendingOffEncoded | HeldElsewhereEncoded | CeilingExceededEncoded | BoostExistsEncoded;
    /**
     * The ad network refused the request with a coded error (`networkCode`). Nothing was spent. | This ad network does not support the requested operation. | The amount is not in the ad account's currency (`expected`): amounts of two currencies are never converted. | The boost breaks Peal's rules: `violations` lists each broken rule. Nothing was committed.
     */
    422: AdNetworkRefusedEncoded | AdOperationUnsupportedEncoded | CurrencyMismatchEncoded | InvalidBoostEncoded;
    /**
     * The key or application sent more requests this minute than it may: wait `retryAfterSeconds` (the `Retry-After` header), then send again. Nothing was done. `RateLimit-Limit`, `RateLimit-Remaining` and `RateLimit-Reset` on every answer say where the caller stands.
     */
    429: RateLimitedEncoded;
    /**
     * The ad network is temporarily unavailable or rate-limited. Retry later under the same Idempotency-Key.
     */
    503: AdNetworkUnavailableEncoded;
};
export type AdsCreateStandaloneAdError = AdsCreateStandaloneAdErrors[keyof AdsCreateStandaloneAdErrors];
export type AdsCreateStandaloneAdResponses = {
    /**
     * Created hierarchy ids, ceiling commitment, and status (or dry-run validation).
     */
    200: StandaloneAdResult;
};
export type AdsCreateStandaloneAdResponse = AdsCreateStandaloneAdResponses[keyof AdsCreateStandaloneAdResponses];
export type AdsBulkSetCampaignStatusData = {
    body: BulkCampaignStatus;
    headers?: {
        /**
         * The workspace the request acts in. An API key acts in its own workspace, so it may leave this out.
         */
        'peal-workspace'?: string;
        /**
         * Any string of 1 to 255 characters the client draws once per change it means to make. Sent again with the same request within 30 days, the change applies once and the first answer comes back; sent with another request, it is refused (`idempotency_key_reused`) where the request creates something. The webhooks routes differ, as their descriptions say: a create under a key that made an endpoint is refused (`webhook_already_created`), with no expiry, since a secret is never shown twice; a rotation draws a new secret each time; a change applies again alike.
         */
        'idempotency-key'?: string;
    };
    path?: never;
    query?: never;
    url: '/api/v1/ads/campaigns/bulk-status';
};
export type AdsBulkSetCampaignStatusErrors = {
    /**
     * The request does not match what the endpoint takes: `issues` lists what was wrong, each with its place in the request (`path`, `query`, `headers` or `body`, then the field), and `field` names the first. Reading may stop at the first problem. Nothing was done.
     */
    400: InvalidRequestEncoded;
    /**
     * Send an API key as a bearer token, or sign in: the request has no valid credentials.
     */
    401: UnauthenticatedEncoded;
    /**
     * The workspace's managed ads meter is paused for this month: `reason` says why and `resetsAt` says when the month resets. Nothing was reserved.
     */
    402: ManagedAdsLimitReachedEncoded;
    /**
     * The credentials are valid but do not allow this: `permission` names what the caller's role, key or token lacks, or `reason` says why.
     */
    403: ForbiddenEncoded;
    /**
     * No workspace has this id, or you are not a member of it: both are answered alike. Check the `Peal-Workspace` header. | The workspace has no connected ad account with this id. | No campaign, ad set, ad, creative, audience, lead form, or alert has this id.
     */
    404: WorkspaceNotFoundEncoded | AdAccountNotFoundEncoded | AdObjectNotFoundEncoded;
    /**
     * The ad account's sign-in token was rejected by its ad network. A member must reconnect the ad account. | The `Idempotency-Key` was sent before with another request: nothing was made. Send a new request under a new key. | This server does not spend on this ad network: its operator has not turned spending on for it, or the network is read only. | The ad network does not let this ad account run ads now (`status`). Resolve the issue at the network first. | No owner has allowed this ad account to spend through Peal. An owner must set a monthly spending ceiling first. | Another workspace holds this ad account's spending at the network. Its owner must stop spending there first. | The boost would exceed the ad account's monthly spending ceiling in `month`: `committed` is already counted there and `requested` is what this boost asks. | This boost id already names another boost. Use a new boost id.
     */
    409: AdReconnectNeededEncoded | IdempotencyKeyReusedEncoded | SpendingUnavailableEncoded | AccountUnusableEncoded | SpendingOffEncoded | HeldElsewhereEncoded | CeilingExceededEncoded | BoostExistsEncoded;
    /**
     * The ad network refused the request with a coded error (`networkCode`). Nothing was spent. | This ad network does not support the requested operation. | The amount is not in the ad account's currency (`expected`): amounts of two currencies are never converted. | The boost breaks Peal's rules: `violations` lists each broken rule. Nothing was committed.
     */
    422: AdNetworkRefusedEncoded | AdOperationUnsupportedEncoded | CurrencyMismatchEncoded | InvalidBoostEncoded;
    /**
     * The key or application sent more requests this minute than it may: wait `retryAfterSeconds` (the `Retry-After` header), then send again. Nothing was done. `RateLimit-Limit`, `RateLimit-Remaining` and `RateLimit-Reset` on every answer say where the caller stands.
     */
    429: RateLimitedEncoded;
    /**
     * The ad network is temporarily unavailable or rate-limited. Retry later under the same Idempotency-Key.
     */
    503: AdNetworkUnavailableEncoded;
};
export type AdsBulkSetCampaignStatusError = AdsBulkSetCampaignStatusErrors[keyof AdsBulkSetCampaignStatusErrors];
export type AdsBulkSetCampaignStatusResponses = {
    /**
     * Ordered per-campaign outcomes of a bulk status update.
     */
    200: BulkCampaignStatusResult;
};
export type AdsBulkSetCampaignStatusResponse = AdsBulkSetCampaignStatusResponses[keyof AdsBulkSetCampaignStatusResponses];
export type AdsDeleteCampaignData = {
    body?: never;
    headers?: {
        /**
         * The workspace the request acts in. An API key acts in its own workspace, so it may leave this out.
         */
        'peal-workspace'?: string;
        /**
         * Any string of 1 to 255 characters the client draws once per change it means to make. Sent again with the same request within 30 days, the change applies once and the first answer comes back; sent with another request, it is refused (`idempotency_key_reused`) where the request creates something. The webhooks routes differ, as their descriptions say: a create under a key that made an endpoint is refused (`webhook_already_created`), with no expiry, since a secret is never shown twice; a rotation draws a new secret each time; a change applies again alike.
         */
        'idempotency-key'?: string;
    };
    path: {
        /**
         * The campaign id at the ad network.
         */
        campaignId: string;
    };
    query: {
        /**
         * The connected ad account id (`<network>:<id>@<workspaceId>`).
         */
        adAccountId: string;
    };
    url: '/api/v1/ads/campaigns/{campaignId}';
};
export type AdsDeleteCampaignErrors = {
    /**
     * The request does not match what the endpoint takes: `issues` lists what was wrong, each with its place in the request (`path`, `query`, `headers` or `body`, then the field), and `field` names the first. Reading may stop at the first problem. Nothing was done.
     */
    400: InvalidRequestEncoded;
    /**
     * Send an API key as a bearer token, or sign in: the request has no valid credentials.
     */
    401: UnauthenticatedEncoded;
    /**
     * The credentials are valid but do not allow this: `permission` names what the caller's role, key or token lacks, or `reason` says why.
     */
    403: ForbiddenEncoded;
    /**
     * No workspace has this id, or you are not a member of it: both are answered alike. Check the `Peal-Workspace` header. | The workspace has no connected ad account with this id. | No campaign, ad set, ad, creative, audience, lead form, or alert has this id.
     */
    404: WorkspaceNotFoundEncoded | AdAccountNotFoundEncoded | AdObjectNotFoundEncoded;
    /**
     * The ad account's sign-in token was rejected by its ad network. A member must reconnect the ad account.
     */
    409: AdReconnectNeededEncoded;
    /**
     * The ad network refused the request with a coded error (`networkCode`). Nothing was spent. | This ad network does not support the requested operation.
     */
    422: AdNetworkRefusedEncoded | AdOperationUnsupportedEncoded;
    /**
     * The key or application sent more requests this minute than it may: wait `retryAfterSeconds` (the `Retry-After` header), then send again. Nothing was done. `RateLimit-Limit`, `RateLimit-Remaining` and `RateLimit-Reset` on every answer say where the caller stands.
     */
    429: RateLimitedEncoded;
    /**
     * The ad network is temporarily unavailable or rate-limited. Retry later under the same Idempotency-Key.
     */
    503: AdNetworkUnavailableEncoded;
};
export type AdsDeleteCampaignError = AdsDeleteCampaignErrors[keyof AdsDeleteCampaignErrors];
export type AdsDeleteCampaignResponses = {
    /**
     * <No Content>
     */
    204: void;
};
export type AdsDeleteCampaignResponse = AdsDeleteCampaignResponses[keyof AdsDeleteCampaignResponses];
export type AdsGetCampaignData = {
    body?: never;
    headers?: {
        /**
         * The workspace the request acts in. An API key acts in its own workspace, so it may leave this out.
         */
        'peal-workspace'?: string;
    };
    path: {
        /**
         * The campaign id at the ad network.
         */
        campaignId: string;
    };
    query: {
        /**
         * The connected ad account id (`<network>:<id>@<workspaceId>`).
         */
        adAccountId: string;
    };
    url: '/api/v1/ads/campaigns/{campaignId}';
};
export type AdsGetCampaignErrors = {
    /**
     * The request does not match what the endpoint takes: `issues` lists what was wrong, each with its place in the request (`path`, `query`, `headers` or `body`, then the field), and `field` names the first. Reading may stop at the first problem. Nothing was done.
     */
    400: InvalidRequestEncoded;
    /**
     * Send an API key as a bearer token, or sign in: the request has no valid credentials.
     */
    401: UnauthenticatedEncoded;
    /**
     * The credentials are valid but do not allow this: `permission` names what the caller's role, key or token lacks, or `reason` says why.
     */
    403: ForbiddenEncoded;
    /**
     * No workspace has this id, or you are not a member of it: both are answered alike. Check the `Peal-Workspace` header. | The workspace has no connected ad account with this id. | No campaign, ad set, ad, creative, audience, lead form, or alert has this id.
     */
    404: WorkspaceNotFoundEncoded | AdAccountNotFoundEncoded | AdObjectNotFoundEncoded;
    /**
     * The ad account's sign-in token was rejected by its ad network. A member must reconnect the ad account.
     */
    409: AdReconnectNeededEncoded;
    /**
     * The ad network refused the request with a coded error (`networkCode`). Nothing was spent. | This ad network does not support the requested operation.
     */
    422: AdNetworkRefusedEncoded | AdOperationUnsupportedEncoded;
    /**
     * The key or application sent more requests this minute than it may: wait `retryAfterSeconds` (the `Retry-After` header), then send again. Nothing was done. `RateLimit-Limit`, `RateLimit-Remaining` and `RateLimit-Reset` on every answer say where the caller stands.
     */
    429: RateLimitedEncoded;
    /**
     * The ad network is temporarily unavailable or rate-limited. Retry later under the same Idempotency-Key.
     */
    503: AdNetworkUnavailableEncoded;
};
export type AdsGetCampaignError = AdsGetCampaignErrors[keyof AdsGetCampaignErrors];
export type AdsGetCampaignResponses = {
    /**
     * Full details of one campaign on a connected ad account.
     */
    200: AdCampaignDetails;
};
export type AdsGetCampaignResponse = AdsGetCampaignResponses[keyof AdsGetCampaignResponses];
export type AdsUpdateCampaignData = {
    body: UpdateCampaign;
    headers?: {
        /**
         * The workspace the request acts in. An API key acts in its own workspace, so it may leave this out.
         */
        'peal-workspace'?: string;
        /**
         * Any string of 1 to 255 characters the client draws once per change it means to make. Sent again with the same request within 30 days, the change applies once and the first answer comes back; sent with another request, it is refused (`idempotency_key_reused`) where the request creates something. The webhooks routes differ, as their descriptions say: a create under a key that made an endpoint is refused (`webhook_already_created`), with no expiry, since a secret is never shown twice; a rotation draws a new secret each time; a change applies again alike.
         */
        'idempotency-key'?: string;
    };
    path: {
        /**
         * The campaign id at the ad network.
         */
        campaignId: string;
    };
    query?: never;
    url: '/api/v1/ads/campaigns/{campaignId}';
};
export type AdsUpdateCampaignErrors = {
    /**
     * The request does not match what the endpoint takes: `issues` lists what was wrong, each with its place in the request (`path`, `query`, `headers` or `body`, then the field), and `field` names the first. Reading may stop at the first problem. Nothing was done.
     */
    400: InvalidRequestEncoded;
    /**
     * Send an API key as a bearer token, or sign in: the request has no valid credentials.
     */
    401: UnauthenticatedEncoded;
    /**
     * The workspace's managed ads meter is paused for this month: `reason` says why and `resetsAt` says when the month resets. Nothing was reserved.
     */
    402: ManagedAdsLimitReachedEncoded;
    /**
     * The credentials are valid but do not allow this: `permission` names what the caller's role, key or token lacks, or `reason` says why.
     */
    403: ForbiddenEncoded;
    /**
     * No workspace has this id, or you are not a member of it: both are answered alike. Check the `Peal-Workspace` header. | The workspace has no connected ad account with this id. | No campaign, ad set, ad, creative, audience, lead form, or alert has this id.
     */
    404: WorkspaceNotFoundEncoded | AdAccountNotFoundEncoded | AdObjectNotFoundEncoded;
    /**
     * The ad account's sign-in token was rejected by its ad network. A member must reconnect the ad account. | The `Idempotency-Key` was sent before with another request: nothing was made. Send a new request under a new key. | This server does not spend on this ad network: its operator has not turned spending on for it, or the network is read only. | The ad network does not let this ad account run ads now (`status`). Resolve the issue at the network first. | No owner has allowed this ad account to spend through Peal. An owner must set a monthly spending ceiling first. | Another workspace holds this ad account's spending at the network. Its owner must stop spending there first. | The boost would exceed the ad account's monthly spending ceiling in `month`: `committed` is already counted there and `requested` is what this boost asks. | This boost id already names another boost. Use a new boost id.
     */
    409: AdReconnectNeededEncoded | IdempotencyKeyReusedEncoded | SpendingUnavailableEncoded | AccountUnusableEncoded | SpendingOffEncoded | HeldElsewhereEncoded | CeilingExceededEncoded | BoostExistsEncoded;
    /**
     * The ad network refused the request with a coded error (`networkCode`). Nothing was spent. | This ad network does not support the requested operation. | The amount is not in the ad account's currency (`expected`): amounts of two currencies are never converted. | The boost breaks Peal's rules: `violations` lists each broken rule. Nothing was committed.
     */
    422: AdNetworkRefusedEncoded | AdOperationUnsupportedEncoded | CurrencyMismatchEncoded | InvalidBoostEncoded;
    /**
     * The key or application sent more requests this minute than it may: wait `retryAfterSeconds` (the `Retry-After` header), then send again. Nothing was done. `RateLimit-Limit`, `RateLimit-Remaining` and `RateLimit-Reset` on every answer say where the caller stands.
     */
    429: RateLimitedEncoded;
    /**
     * The ad network is temporarily unavailable or rate-limited. Retry later under the same Idempotency-Key.
     */
    503: AdNetworkUnavailableEncoded;
};
export type AdsUpdateCampaignError = AdsUpdateCampaignErrors[keyof AdsUpdateCampaignErrors];
export type AdsUpdateCampaignResponses = {
    /**
     * Full details of one campaign on a connected ad account.
     */
    200: AdCampaignDetails;
};
export type AdsUpdateCampaignResponse = AdsUpdateCampaignResponses[keyof AdsUpdateCampaignResponses];
export type AdsSetCampaignStatusData = {
    body: SetAdStatus;
    headers?: {
        /**
         * The workspace the request acts in. An API key acts in its own workspace, so it may leave this out.
         */
        'peal-workspace'?: string;
        /**
         * Any string of 1 to 255 characters the client draws once per change it means to make. Sent again with the same request within 30 days, the change applies once and the first answer comes back; sent with another request, it is refused (`idempotency_key_reused`) where the request creates something. The webhooks routes differ, as their descriptions say: a create under a key that made an endpoint is refused (`webhook_already_created`), with no expiry, since a secret is never shown twice; a rotation draws a new secret each time; a change applies again alike.
         */
        'idempotency-key'?: string;
    };
    path: {
        /**
         * The campaign id at the ad network.
         */
        campaignId: string;
    };
    query?: never;
    url: '/api/v1/ads/campaigns/{campaignId}/status';
};
export type AdsSetCampaignStatusErrors = {
    /**
     * The request does not match what the endpoint takes: `issues` lists what was wrong, each with its place in the request (`path`, `query`, `headers` or `body`, then the field), and `field` names the first. Reading may stop at the first problem. Nothing was done.
     */
    400: InvalidRequestEncoded;
    /**
     * Send an API key as a bearer token, or sign in: the request has no valid credentials.
     */
    401: UnauthenticatedEncoded;
    /**
     * The workspace's managed ads meter is paused for this month: `reason` says why and `resetsAt` says when the month resets. Nothing was reserved.
     */
    402: ManagedAdsLimitReachedEncoded;
    /**
     * The credentials are valid but do not allow this: `permission` names what the caller's role, key or token lacks, or `reason` says why.
     */
    403: ForbiddenEncoded;
    /**
     * No workspace has this id, or you are not a member of it: both are answered alike. Check the `Peal-Workspace` header. | The workspace has no connected ad account with this id. | No campaign, ad set, ad, creative, audience, lead form, or alert has this id.
     */
    404: WorkspaceNotFoundEncoded | AdAccountNotFoundEncoded | AdObjectNotFoundEncoded;
    /**
     * The ad account's sign-in token was rejected by its ad network. A member must reconnect the ad account. | The `Idempotency-Key` was sent before with another request: nothing was made. Send a new request under a new key. | This server does not spend on this ad network: its operator has not turned spending on for it, or the network is read only. | The ad network does not let this ad account run ads now (`status`). Resolve the issue at the network first. | No owner has allowed this ad account to spend through Peal. An owner must set a monthly spending ceiling first. | Another workspace holds this ad account's spending at the network. Its owner must stop spending there first. | The boost would exceed the ad account's monthly spending ceiling in `month`: `committed` is already counted there and `requested` is what this boost asks. | This boost id already names another boost. Use a new boost id.
     */
    409: AdReconnectNeededEncoded | IdempotencyKeyReusedEncoded | SpendingUnavailableEncoded | AccountUnusableEncoded | SpendingOffEncoded | HeldElsewhereEncoded | CeilingExceededEncoded | BoostExistsEncoded;
    /**
     * The ad network refused the request with a coded error (`networkCode`). Nothing was spent. | This ad network does not support the requested operation. | The amount is not in the ad account's currency (`expected`): amounts of two currencies are never converted. | The boost breaks Peal's rules: `violations` lists each broken rule. Nothing was committed.
     */
    422: AdNetworkRefusedEncoded | AdOperationUnsupportedEncoded | CurrencyMismatchEncoded | InvalidBoostEncoded;
    /**
     * The key or application sent more requests this minute than it may: wait `retryAfterSeconds` (the `Retry-After` header), then send again. Nothing was done. `RateLimit-Limit`, `RateLimit-Remaining` and `RateLimit-Reset` on every answer say where the caller stands.
     */
    429: RateLimitedEncoded;
    /**
     * The ad network is temporarily unavailable or rate-limited. Retry later under the same Idempotency-Key.
     */
    503: AdNetworkUnavailableEncoded;
};
export type AdsSetCampaignStatusError = AdsSetCampaignStatusErrors[keyof AdsSetCampaignStatusErrors];
export type AdsSetCampaignStatusResponses = {
    /**
     * Full details of one campaign on a connected ad account.
     */
    200: AdCampaignDetails;
};
export type AdsSetCampaignStatusResponse = AdsSetCampaignStatusResponses[keyof AdsSetCampaignStatusResponses];
export type AdsDuplicateCampaignData = {
    body: DuplicateAdObject;
    headers?: {
        /**
         * The workspace the request acts in. An API key acts in its own workspace, so it may leave this out.
         */
        'peal-workspace'?: string;
        /**
         * Any string of 1 to 255 characters the client draws once per change it means to make. Sent again with the same request within 30 days, the change applies once and the first answer comes back; sent with another request, it is refused (`idempotency_key_reused`) where the request creates something. The webhooks routes differ, as their descriptions say: a create under a key that made an endpoint is refused (`webhook_already_created`), with no expiry, since a secret is never shown twice; a rotation draws a new secret each time; a change applies again alike.
         */
        'idempotency-key'?: string;
    };
    path: {
        /**
         * The campaign id at the ad network.
         */
        campaignId: string;
    };
    query?: never;
    url: '/api/v1/ads/campaigns/{campaignId}/duplicate';
};
export type AdsDuplicateCampaignErrors = {
    /**
     * The request does not match what the endpoint takes: `issues` lists what was wrong, each with its place in the request (`path`, `query`, `headers` or `body`, then the field), and `field` names the first. Reading may stop at the first problem. Nothing was done.
     */
    400: InvalidRequestEncoded;
    /**
     * Send an API key as a bearer token, or sign in: the request has no valid credentials.
     */
    401: UnauthenticatedEncoded;
    /**
     * The workspace's managed ads meter is paused for this month: `reason` says why and `resetsAt` says when the month resets. Nothing was reserved.
     */
    402: ManagedAdsLimitReachedEncoded;
    /**
     * The credentials are valid but do not allow this: `permission` names what the caller's role, key or token lacks, or `reason` says why.
     */
    403: ForbiddenEncoded;
    /**
     * No workspace has this id, or you are not a member of it: both are answered alike. Check the `Peal-Workspace` header. | The workspace has no connected ad account with this id. | No campaign, ad set, ad, creative, audience, lead form, or alert has this id.
     */
    404: WorkspaceNotFoundEncoded | AdAccountNotFoundEncoded | AdObjectNotFoundEncoded;
    /**
     * The ad account's sign-in token was rejected by its ad network. A member must reconnect the ad account. | The `Idempotency-Key` was sent before with another request: nothing was made. Send a new request under a new key. | This server does not spend on this ad network: its operator has not turned spending on for it, or the network is read only. | The ad network does not let this ad account run ads now (`status`). Resolve the issue at the network first. | No owner has allowed this ad account to spend through Peal. An owner must set a monthly spending ceiling first. | Another workspace holds this ad account's spending at the network. Its owner must stop spending there first. | The boost would exceed the ad account's monthly spending ceiling in `month`: `committed` is already counted there and `requested` is what this boost asks. | This boost id already names another boost. Use a new boost id.
     */
    409: AdReconnectNeededEncoded | IdempotencyKeyReusedEncoded | SpendingUnavailableEncoded | AccountUnusableEncoded | SpendingOffEncoded | HeldElsewhereEncoded | CeilingExceededEncoded | BoostExistsEncoded;
    /**
     * The ad network refused the request with a coded error (`networkCode`). Nothing was spent. | This ad network does not support the requested operation. | The amount is not in the ad account's currency (`expected`): amounts of two currencies are never converted. | The boost breaks Peal's rules: `violations` lists each broken rule. Nothing was committed.
     */
    422: AdNetworkRefusedEncoded | AdOperationUnsupportedEncoded | CurrencyMismatchEncoded | InvalidBoostEncoded;
    /**
     * The key or application sent more requests this minute than it may: wait `retryAfterSeconds` (the `Retry-After` header), then send again. Nothing was done. `RateLimit-Limit`, `RateLimit-Remaining` and `RateLimit-Reset` on every answer say where the caller stands.
     */
    429: RateLimitedEncoded;
    /**
     * The ad network is temporarily unavailable or rate-limited. Retry later under the same Idempotency-Key.
     */
    503: AdNetworkUnavailableEncoded;
};
export type AdsDuplicateCampaignError = AdsDuplicateCampaignErrors[keyof AdsDuplicateCampaignErrors];
export type AdsDuplicateCampaignResponses = {
    /**
     * The original and duplicated object ids and resulting status.
     */
    200: DuplicateAdObjectResult;
};
export type AdsDuplicateCampaignResponse = AdsDuplicateCampaignResponses[keyof AdsDuplicateCampaignResponses];
export type AdsGetAdsTreeData = {
    body?: never;
    headers?: {
        /**
         * The workspace the request acts in. An API key acts in its own workspace, so it may leave this out.
         */
        'peal-workspace'?: string;
    };
    path?: never;
    query: {
        /**
         * The connected ad account id (`<network>:<id>@<workspaceId>`).
         */
        adAccountId: string;
        /**
         * A calendar day (`YYYY-MM-DD`) in the ad account's own time zone.
         */
        since?: string;
        /**
         * A calendar day (`YYYY-MM-DD`) in the ad account's own time zone.
         */
        until?: string;
        /**
         * A calendar day (`YYYY-MM-DD`) in the ad account's own time zone.
         */
        compareSince?: string;
        /**
         * A calendar day (`YYYY-MM-DD`) in the ad account's own time zone.
         */
        compareUntil?: string;
    };
    url: '/api/v1/ads/tree';
};
export type AdsGetAdsTreeErrors = {
    /**
     * The range of days ends before it starts, or spans more days than the endpoint counts. | The request does not match what the endpoint takes: `issues` lists what was wrong, each with its place in the request (`path`, `query`, `headers` or `body`, then the field), and `field` names the first. Reading may stop at the first problem. Nothing was done.
     */
    400: InvalidDateRangeEncoded | InvalidRequestEncoded;
    /**
     * Send an API key as a bearer token, or sign in: the request has no valid credentials.
     */
    401: UnauthenticatedEncoded;
    /**
     * The credentials are valid but do not allow this: `permission` names what the caller's role, key or token lacks, or `reason` says why.
     */
    403: ForbiddenEncoded;
    /**
     * No workspace has this id, or you are not a member of it: both are answered alike. Check the `Peal-Workspace` header. | The workspace has no connected ad account with this id. | No campaign, ad set, ad, creative, audience, lead form, or alert has this id.
     */
    404: WorkspaceNotFoundEncoded | AdAccountNotFoundEncoded | AdObjectNotFoundEncoded;
    /**
     * The ad account's sign-in token was rejected by its ad network. A member must reconnect the ad account.
     */
    409: AdReconnectNeededEncoded;
    /**
     * The ad network refused the request with a coded error (`networkCode`). Nothing was spent. | This ad network does not support the requested operation.
     */
    422: AdNetworkRefusedEncoded | AdOperationUnsupportedEncoded;
    /**
     * The key or application sent more requests this minute than it may: wait `retryAfterSeconds` (the `Retry-After` header), then send again. Nothing was done. `RateLimit-Limit`, `RateLimit-Remaining` and `RateLimit-Reset` on every answer say where the caller stands.
     */
    429: RateLimitedEncoded;
    /**
     * The ad network is temporarily unavailable or rate-limited. Retry later under the same Idempotency-Key.
     */
    503: AdNetworkUnavailableEncoded;
};
export type AdsGetAdsTreeError = AdsGetAdsTreeErrors[keyof AdsGetAdsTreeErrors];
export type AdsGetAdsTreeResponses = {
    /**
     * Unified campaign -> ad set -> ad tree with aggregated metrics and optional period-over-period comparison.
     */
    200: AdTree;
};
export type AdsGetAdsTreeResponse = AdsGetAdsTreeResponses[keyof AdsGetAdsTreeResponses];
export type AdsListAdSetsData = {
    body?: never;
    headers?: {
        /**
         * The workspace the request acts in. An API key acts in its own workspace, so it may leave this out.
         */
        'peal-workspace'?: string;
    };
    path?: never;
    query: {
        /**
         * The connected ad account id (`<network>:<id>@<workspaceId>`).
         */
        adAccountId: string;
        campaignId?: string;
        /**
         * The `nextCursor` of the page before, as given. Leave it out for the first page.
         */
        cursor?: string;
        limit?: string;
    };
    url: '/api/v1/ads/ad-sets';
};
export type AdsListAdSetsErrors = {
    /**
     * The cursor is not one this list gave. Start again from the first page. | The request does not match what the endpoint takes: `issues` lists what was wrong, each with its place in the request (`path`, `query`, `headers` or `body`, then the field), and `field` names the first. Reading may stop at the first problem. Nothing was done.
     */
    400: InvalidCursorEncoded | InvalidRequestEncoded;
    /**
     * Send an API key as a bearer token, or sign in: the request has no valid credentials.
     */
    401: UnauthenticatedEncoded;
    /**
     * The credentials are valid but do not allow this: `permission` names what the caller's role, key or token lacks, or `reason` says why.
     */
    403: ForbiddenEncoded;
    /**
     * No workspace has this id, or you are not a member of it: both are answered alike. Check the `Peal-Workspace` header. | The workspace has no connected ad account with this id. | No campaign, ad set, ad, creative, audience, lead form, or alert has this id.
     */
    404: WorkspaceNotFoundEncoded | AdAccountNotFoundEncoded | AdObjectNotFoundEncoded;
    /**
     * The ad account's sign-in token was rejected by its ad network. A member must reconnect the ad account.
     */
    409: AdReconnectNeededEncoded;
    /**
     * The ad network refused the request with a coded error (`networkCode`). Nothing was spent. | This ad network does not support the requested operation.
     */
    422: AdNetworkRefusedEncoded | AdOperationUnsupportedEncoded;
    /**
     * The key or application sent more requests this minute than it may: wait `retryAfterSeconds` (the `Retry-After` header), then send again. Nothing was done. `RateLimit-Limit`, `RateLimit-Remaining` and `RateLimit-Reset` on every answer say where the caller stands.
     */
    429: RateLimitedEncoded;
    /**
     * The ad network is temporarily unavailable or rate-limited. Retry later under the same Idempotency-Key.
     */
    503: AdNetworkUnavailableEncoded;
};
export type AdsListAdSetsError = AdsListAdSetsErrors[keyof AdsListAdSetsErrors];
export type AdsListAdSetsResponses = {
    /**
     * AdSetPage
     */
    200: AdSetPage;
};
export type AdsListAdSetsResponse = AdsListAdSetsResponses[keyof AdsListAdSetsResponses];
export type AdsCreateAdSetData = {
    body: CreateAdSet;
    headers?: {
        /**
         * The workspace the request acts in. An API key acts in its own workspace, so it may leave this out.
         */
        'peal-workspace'?: string;
        /**
         * Any string of 1 to 255 characters the client draws once per change it means to make. Sent again with the same request within 30 days, the change applies once and the first answer comes back; sent with another request, it is refused (`idempotency_key_reused`) where the request creates something. The webhooks routes differ, as their descriptions say: a create under a key that made an endpoint is refused (`webhook_already_created`), with no expiry, since a secret is never shown twice; a rotation draws a new secret each time; a change applies again alike.
         */
        'idempotency-key'?: string;
    };
    path?: never;
    query?: never;
    url: '/api/v1/ads/ad-sets';
};
export type AdsCreateAdSetErrors = {
    /**
     * The request does not match what the endpoint takes: `issues` lists what was wrong, each with its place in the request (`path`, `query`, `headers` or `body`, then the field), and `field` names the first. Reading may stop at the first problem. Nothing was done.
     */
    400: InvalidRequestEncoded;
    /**
     * Send an API key as a bearer token, or sign in: the request has no valid credentials.
     */
    401: UnauthenticatedEncoded;
    /**
     * The workspace's managed ads meter is paused for this month: `reason` says why and `resetsAt` says when the month resets. Nothing was reserved.
     */
    402: ManagedAdsLimitReachedEncoded;
    /**
     * The credentials are valid but do not allow this: `permission` names what the caller's role, key or token lacks, or `reason` says why.
     */
    403: ForbiddenEncoded;
    /**
     * No workspace has this id, or you are not a member of it: both are answered alike. Check the `Peal-Workspace` header. | The workspace has no connected ad account with this id. | No campaign, ad set, ad, creative, audience, lead form, or alert has this id.
     */
    404: WorkspaceNotFoundEncoded | AdAccountNotFoundEncoded | AdObjectNotFoundEncoded;
    /**
     * The ad account's sign-in token was rejected by its ad network. A member must reconnect the ad account. | The `Idempotency-Key` was sent before with another request: nothing was made. Send a new request under a new key. | This server does not spend on this ad network: its operator has not turned spending on for it, or the network is read only. | The ad network does not let this ad account run ads now (`status`). Resolve the issue at the network first. | No owner has allowed this ad account to spend through Peal. An owner must set a monthly spending ceiling first. | Another workspace holds this ad account's spending at the network. Its owner must stop spending there first. | The boost would exceed the ad account's monthly spending ceiling in `month`: `committed` is already counted there and `requested` is what this boost asks. | This boost id already names another boost. Use a new boost id.
     */
    409: AdReconnectNeededEncoded | IdempotencyKeyReusedEncoded | SpendingUnavailableEncoded | AccountUnusableEncoded | SpendingOffEncoded | HeldElsewhereEncoded | CeilingExceededEncoded | BoostExistsEncoded;
    /**
     * The ad network refused the request with a coded error (`networkCode`). Nothing was spent. | This ad network does not support the requested operation. | The amount is not in the ad account's currency (`expected`): amounts of two currencies are never converted. | The boost breaks Peal's rules: `violations` lists each broken rule. Nothing was committed.
     */
    422: AdNetworkRefusedEncoded | AdOperationUnsupportedEncoded | CurrencyMismatchEncoded | InvalidBoostEncoded;
    /**
     * The key or application sent more requests this minute than it may: wait `retryAfterSeconds` (the `Retry-After` header), then send again. Nothing was done. `RateLimit-Limit`, `RateLimit-Remaining` and `RateLimit-Reset` on every answer say where the caller stands.
     */
    429: RateLimitedEncoded;
    /**
     * The ad network is temporarily unavailable or rate-limited. Retry later under the same Idempotency-Key.
     */
    503: AdNetworkUnavailableEncoded;
};
export type AdsCreateAdSetError = AdsCreateAdSetErrors[keyof AdsCreateAdSetErrors];
export type AdsCreateAdSetResponses = {
    /**
     * An ad set / ad group on a connected ad account.
     */
    200: AdSet;
};
export type AdsCreateAdSetResponse = AdsCreateAdSetResponses[keyof AdsCreateAdSetResponses];
export type AdsDeleteAdSetData = {
    body?: never;
    headers?: {
        /**
         * The workspace the request acts in. An API key acts in its own workspace, so it may leave this out.
         */
        'peal-workspace'?: string;
        /**
         * Any string of 1 to 255 characters the client draws once per change it means to make. Sent again with the same request within 30 days, the change applies once and the first answer comes back; sent with another request, it is refused (`idempotency_key_reused`) where the request creates something. The webhooks routes differ, as their descriptions say: a create under a key that made an endpoint is refused (`webhook_already_created`), with no expiry, since a secret is never shown twice; a rotation draws a new secret each time; a change applies again alike.
         */
        'idempotency-key'?: string;
    };
    path: {
        /**
         * The ad set / ad group id at the ad network.
         */
        adSetId: string;
    };
    query: {
        /**
         * The connected ad account id (`<network>:<id>@<workspaceId>`).
         */
        adAccountId: string;
    };
    url: '/api/v1/ads/ad-sets/{adSetId}';
};
export type AdsDeleteAdSetErrors = {
    /**
     * The request does not match what the endpoint takes: `issues` lists what was wrong, each with its place in the request (`path`, `query`, `headers` or `body`, then the field), and `field` names the first. Reading may stop at the first problem. Nothing was done.
     */
    400: InvalidRequestEncoded;
    /**
     * Send an API key as a bearer token, or sign in: the request has no valid credentials.
     */
    401: UnauthenticatedEncoded;
    /**
     * The credentials are valid but do not allow this: `permission` names what the caller's role, key or token lacks, or `reason` says why.
     */
    403: ForbiddenEncoded;
    /**
     * No workspace has this id, or you are not a member of it: both are answered alike. Check the `Peal-Workspace` header. | The workspace has no connected ad account with this id. | No campaign, ad set, ad, creative, audience, lead form, or alert has this id.
     */
    404: WorkspaceNotFoundEncoded | AdAccountNotFoundEncoded | AdObjectNotFoundEncoded;
    /**
     * The ad account's sign-in token was rejected by its ad network. A member must reconnect the ad account.
     */
    409: AdReconnectNeededEncoded;
    /**
     * The ad network refused the request with a coded error (`networkCode`). Nothing was spent. | This ad network does not support the requested operation.
     */
    422: AdNetworkRefusedEncoded | AdOperationUnsupportedEncoded;
    /**
     * The key or application sent more requests this minute than it may: wait `retryAfterSeconds` (the `Retry-After` header), then send again. Nothing was done. `RateLimit-Limit`, `RateLimit-Remaining` and `RateLimit-Reset` on every answer say where the caller stands.
     */
    429: RateLimitedEncoded;
    /**
     * The ad network is temporarily unavailable or rate-limited. Retry later under the same Idempotency-Key.
     */
    503: AdNetworkUnavailableEncoded;
};
export type AdsDeleteAdSetError = AdsDeleteAdSetErrors[keyof AdsDeleteAdSetErrors];
export type AdsDeleteAdSetResponses = {
    /**
     * <No Content>
     */
    204: void;
};
export type AdsDeleteAdSetResponse = AdsDeleteAdSetResponses[keyof AdsDeleteAdSetResponses];
export type AdsGetAdSetData = {
    body?: never;
    headers?: {
        /**
         * The workspace the request acts in. An API key acts in its own workspace, so it may leave this out.
         */
        'peal-workspace'?: string;
    };
    path: {
        /**
         * The ad set / ad group id at the ad network.
         */
        adSetId: string;
    };
    query: {
        /**
         * The connected ad account id (`<network>:<id>@<workspaceId>`).
         */
        adAccountId: string;
    };
    url: '/api/v1/ads/ad-sets/{adSetId}';
};
export type AdsGetAdSetErrors = {
    /**
     * The request does not match what the endpoint takes: `issues` lists what was wrong, each with its place in the request (`path`, `query`, `headers` or `body`, then the field), and `field` names the first. Reading may stop at the first problem. Nothing was done.
     */
    400: InvalidRequestEncoded;
    /**
     * Send an API key as a bearer token, or sign in: the request has no valid credentials.
     */
    401: UnauthenticatedEncoded;
    /**
     * The credentials are valid but do not allow this: `permission` names what the caller's role, key or token lacks, or `reason` says why.
     */
    403: ForbiddenEncoded;
    /**
     * No workspace has this id, or you are not a member of it: both are answered alike. Check the `Peal-Workspace` header. | The workspace has no connected ad account with this id. | No campaign, ad set, ad, creative, audience, lead form, or alert has this id.
     */
    404: WorkspaceNotFoundEncoded | AdAccountNotFoundEncoded | AdObjectNotFoundEncoded;
    /**
     * The ad account's sign-in token was rejected by its ad network. A member must reconnect the ad account.
     */
    409: AdReconnectNeededEncoded;
    /**
     * The ad network refused the request with a coded error (`networkCode`). Nothing was spent. | This ad network does not support the requested operation.
     */
    422: AdNetworkRefusedEncoded | AdOperationUnsupportedEncoded;
    /**
     * The key or application sent more requests this minute than it may: wait `retryAfterSeconds` (the `Retry-After` header), then send again. Nothing was done. `RateLimit-Limit`, `RateLimit-Remaining` and `RateLimit-Reset` on every answer say where the caller stands.
     */
    429: RateLimitedEncoded;
    /**
     * The ad network is temporarily unavailable or rate-limited. Retry later under the same Idempotency-Key.
     */
    503: AdNetworkUnavailableEncoded;
};
export type AdsGetAdSetError = AdsGetAdSetErrors[keyof AdsGetAdSetErrors];
export type AdsGetAdSetResponses = {
    /**
     * An ad set / ad group on a connected ad account.
     */
    200: AdSet;
};
export type AdsGetAdSetResponse = AdsGetAdSetResponses[keyof AdsGetAdSetResponses];
export type AdsUpdateAdSetData = {
    body: UpdateAdSet;
    headers?: {
        /**
         * The workspace the request acts in. An API key acts in its own workspace, so it may leave this out.
         */
        'peal-workspace'?: string;
        /**
         * Any string of 1 to 255 characters the client draws once per change it means to make. Sent again with the same request within 30 days, the change applies once and the first answer comes back; sent with another request, it is refused (`idempotency_key_reused`) where the request creates something. The webhooks routes differ, as their descriptions say: a create under a key that made an endpoint is refused (`webhook_already_created`), with no expiry, since a secret is never shown twice; a rotation draws a new secret each time; a change applies again alike.
         */
        'idempotency-key'?: string;
    };
    path: {
        /**
         * The ad set / ad group id at the ad network.
         */
        adSetId: string;
    };
    query?: never;
    url: '/api/v1/ads/ad-sets/{adSetId}';
};
export type AdsUpdateAdSetErrors = {
    /**
     * The request does not match what the endpoint takes: `issues` lists what was wrong, each with its place in the request (`path`, `query`, `headers` or `body`, then the field), and `field` names the first. Reading may stop at the first problem. Nothing was done.
     */
    400: InvalidRequestEncoded;
    /**
     * Send an API key as a bearer token, or sign in: the request has no valid credentials.
     */
    401: UnauthenticatedEncoded;
    /**
     * The workspace's managed ads meter is paused for this month: `reason` says why and `resetsAt` says when the month resets. Nothing was reserved.
     */
    402: ManagedAdsLimitReachedEncoded;
    /**
     * The credentials are valid but do not allow this: `permission` names what the caller's role, key or token lacks, or `reason` says why.
     */
    403: ForbiddenEncoded;
    /**
     * No workspace has this id, or you are not a member of it: both are answered alike. Check the `Peal-Workspace` header. | The workspace has no connected ad account with this id. | No campaign, ad set, ad, creative, audience, lead form, or alert has this id.
     */
    404: WorkspaceNotFoundEncoded | AdAccountNotFoundEncoded | AdObjectNotFoundEncoded;
    /**
     * The ad account's sign-in token was rejected by its ad network. A member must reconnect the ad account. | The `Idempotency-Key` was sent before with another request: nothing was made. Send a new request under a new key. | This server does not spend on this ad network: its operator has not turned spending on for it, or the network is read only. | The ad network does not let this ad account run ads now (`status`). Resolve the issue at the network first. | No owner has allowed this ad account to spend through Peal. An owner must set a monthly spending ceiling first. | Another workspace holds this ad account's spending at the network. Its owner must stop spending there first. | The boost would exceed the ad account's monthly spending ceiling in `month`: `committed` is already counted there and `requested` is what this boost asks. | This boost id already names another boost. Use a new boost id.
     */
    409: AdReconnectNeededEncoded | IdempotencyKeyReusedEncoded | SpendingUnavailableEncoded | AccountUnusableEncoded | SpendingOffEncoded | HeldElsewhereEncoded | CeilingExceededEncoded | BoostExistsEncoded;
    /**
     * The ad network refused the request with a coded error (`networkCode`). Nothing was spent. | This ad network does not support the requested operation. | The amount is not in the ad account's currency (`expected`): amounts of two currencies are never converted. | The boost breaks Peal's rules: `violations` lists each broken rule. Nothing was committed.
     */
    422: AdNetworkRefusedEncoded | AdOperationUnsupportedEncoded | CurrencyMismatchEncoded | InvalidBoostEncoded;
    /**
     * The key or application sent more requests this minute than it may: wait `retryAfterSeconds` (the `Retry-After` header), then send again. Nothing was done. `RateLimit-Limit`, `RateLimit-Remaining` and `RateLimit-Reset` on every answer say where the caller stands.
     */
    429: RateLimitedEncoded;
    /**
     * The ad network is temporarily unavailable or rate-limited. Retry later under the same Idempotency-Key.
     */
    503: AdNetworkUnavailableEncoded;
};
export type AdsUpdateAdSetError = AdsUpdateAdSetErrors[keyof AdsUpdateAdSetErrors];
export type AdsUpdateAdSetResponses = {
    /**
     * An ad set / ad group on a connected ad account.
     */
    200: AdSet;
};
export type AdsUpdateAdSetResponse = AdsUpdateAdSetResponses[keyof AdsUpdateAdSetResponses];
export type AdsSetAdSetStatusData = {
    body: SetAdStatus;
    headers?: {
        /**
         * The workspace the request acts in. An API key acts in its own workspace, so it may leave this out.
         */
        'peal-workspace'?: string;
        /**
         * Any string of 1 to 255 characters the client draws once per change it means to make. Sent again with the same request within 30 days, the change applies once and the first answer comes back; sent with another request, it is refused (`idempotency_key_reused`) where the request creates something. The webhooks routes differ, as their descriptions say: a create under a key that made an endpoint is refused (`webhook_already_created`), with no expiry, since a secret is never shown twice; a rotation draws a new secret each time; a change applies again alike.
         */
        'idempotency-key'?: string;
    };
    path: {
        /**
         * The ad set / ad group id at the ad network.
         */
        adSetId: string;
    };
    query?: never;
    url: '/api/v1/ads/ad-sets/{adSetId}/status';
};
export type AdsSetAdSetStatusErrors = {
    /**
     * The request does not match what the endpoint takes: `issues` lists what was wrong, each with its place in the request (`path`, `query`, `headers` or `body`, then the field), and `field` names the first. Reading may stop at the first problem. Nothing was done.
     */
    400: InvalidRequestEncoded;
    /**
     * Send an API key as a bearer token, or sign in: the request has no valid credentials.
     */
    401: UnauthenticatedEncoded;
    /**
     * The workspace's managed ads meter is paused for this month: `reason` says why and `resetsAt` says when the month resets. Nothing was reserved.
     */
    402: ManagedAdsLimitReachedEncoded;
    /**
     * The credentials are valid but do not allow this: `permission` names what the caller's role, key or token lacks, or `reason` says why.
     */
    403: ForbiddenEncoded;
    /**
     * No workspace has this id, or you are not a member of it: both are answered alike. Check the `Peal-Workspace` header. | The workspace has no connected ad account with this id. | No campaign, ad set, ad, creative, audience, lead form, or alert has this id.
     */
    404: WorkspaceNotFoundEncoded | AdAccountNotFoundEncoded | AdObjectNotFoundEncoded;
    /**
     * The ad account's sign-in token was rejected by its ad network. A member must reconnect the ad account. | The `Idempotency-Key` was sent before with another request: nothing was made. Send a new request under a new key. | This server does not spend on this ad network: its operator has not turned spending on for it, or the network is read only. | The ad network does not let this ad account run ads now (`status`). Resolve the issue at the network first. | No owner has allowed this ad account to spend through Peal. An owner must set a monthly spending ceiling first. | Another workspace holds this ad account's spending at the network. Its owner must stop spending there first. | The boost would exceed the ad account's monthly spending ceiling in `month`: `committed` is already counted there and `requested` is what this boost asks. | This boost id already names another boost. Use a new boost id.
     */
    409: AdReconnectNeededEncoded | IdempotencyKeyReusedEncoded | SpendingUnavailableEncoded | AccountUnusableEncoded | SpendingOffEncoded | HeldElsewhereEncoded | CeilingExceededEncoded | BoostExistsEncoded;
    /**
     * The ad network refused the request with a coded error (`networkCode`). Nothing was spent. | This ad network does not support the requested operation. | The amount is not in the ad account's currency (`expected`): amounts of two currencies are never converted. | The boost breaks Peal's rules: `violations` lists each broken rule. Nothing was committed.
     */
    422: AdNetworkRefusedEncoded | AdOperationUnsupportedEncoded | CurrencyMismatchEncoded | InvalidBoostEncoded;
    /**
     * The key or application sent more requests this minute than it may: wait `retryAfterSeconds` (the `Retry-After` header), then send again. Nothing was done. `RateLimit-Limit`, `RateLimit-Remaining` and `RateLimit-Reset` on every answer say where the caller stands.
     */
    429: RateLimitedEncoded;
    /**
     * The ad network is temporarily unavailable or rate-limited. Retry later under the same Idempotency-Key.
     */
    503: AdNetworkUnavailableEncoded;
};
export type AdsSetAdSetStatusError = AdsSetAdSetStatusErrors[keyof AdsSetAdSetStatusErrors];
export type AdsSetAdSetStatusResponses = {
    /**
     * An ad set / ad group on a connected ad account.
     */
    200: AdSet;
};
export type AdsSetAdSetStatusResponse = AdsSetAdSetStatusResponses[keyof AdsSetAdSetStatusResponses];
export type AdsDuplicateAdSetData = {
    body: DuplicateAdObject;
    headers?: {
        /**
         * The workspace the request acts in. An API key acts in its own workspace, so it may leave this out.
         */
        'peal-workspace'?: string;
        /**
         * Any string of 1 to 255 characters the client draws once per change it means to make. Sent again with the same request within 30 days, the change applies once and the first answer comes back; sent with another request, it is refused (`idempotency_key_reused`) where the request creates something. The webhooks routes differ, as their descriptions say: a create under a key that made an endpoint is refused (`webhook_already_created`), with no expiry, since a secret is never shown twice; a rotation draws a new secret each time; a change applies again alike.
         */
        'idempotency-key'?: string;
    };
    path: {
        /**
         * The ad set / ad group id at the ad network.
         */
        adSetId: string;
    };
    query?: never;
    url: '/api/v1/ads/ad-sets/{adSetId}/duplicate';
};
export type AdsDuplicateAdSetErrors = {
    /**
     * The request does not match what the endpoint takes: `issues` lists what was wrong, each with its place in the request (`path`, `query`, `headers` or `body`, then the field), and `field` names the first. Reading may stop at the first problem. Nothing was done.
     */
    400: InvalidRequestEncoded;
    /**
     * Send an API key as a bearer token, or sign in: the request has no valid credentials.
     */
    401: UnauthenticatedEncoded;
    /**
     * The workspace's managed ads meter is paused for this month: `reason` says why and `resetsAt` says when the month resets. Nothing was reserved.
     */
    402: ManagedAdsLimitReachedEncoded;
    /**
     * The credentials are valid but do not allow this: `permission` names what the caller's role, key or token lacks, or `reason` says why.
     */
    403: ForbiddenEncoded;
    /**
     * No workspace has this id, or you are not a member of it: both are answered alike. Check the `Peal-Workspace` header. | The workspace has no connected ad account with this id. | No campaign, ad set, ad, creative, audience, lead form, or alert has this id.
     */
    404: WorkspaceNotFoundEncoded | AdAccountNotFoundEncoded | AdObjectNotFoundEncoded;
    /**
     * The ad account's sign-in token was rejected by its ad network. A member must reconnect the ad account. | The `Idempotency-Key` was sent before with another request: nothing was made. Send a new request under a new key. | This server does not spend on this ad network: its operator has not turned spending on for it, or the network is read only. | The ad network does not let this ad account run ads now (`status`). Resolve the issue at the network first. | No owner has allowed this ad account to spend through Peal. An owner must set a monthly spending ceiling first. | Another workspace holds this ad account's spending at the network. Its owner must stop spending there first. | The boost would exceed the ad account's monthly spending ceiling in `month`: `committed` is already counted there and `requested` is what this boost asks. | This boost id already names another boost. Use a new boost id.
     */
    409: AdReconnectNeededEncoded | IdempotencyKeyReusedEncoded | SpendingUnavailableEncoded | AccountUnusableEncoded | SpendingOffEncoded | HeldElsewhereEncoded | CeilingExceededEncoded | BoostExistsEncoded;
    /**
     * The ad network refused the request with a coded error (`networkCode`). Nothing was spent. | This ad network does not support the requested operation. | The amount is not in the ad account's currency (`expected`): amounts of two currencies are never converted. | The boost breaks Peal's rules: `violations` lists each broken rule. Nothing was committed.
     */
    422: AdNetworkRefusedEncoded | AdOperationUnsupportedEncoded | CurrencyMismatchEncoded | InvalidBoostEncoded;
    /**
     * The key or application sent more requests this minute than it may: wait `retryAfterSeconds` (the `Retry-After` header), then send again. Nothing was done. `RateLimit-Limit`, `RateLimit-Remaining` and `RateLimit-Reset` on every answer say where the caller stands.
     */
    429: RateLimitedEncoded;
    /**
     * The ad network is temporarily unavailable or rate-limited. Retry later under the same Idempotency-Key.
     */
    503: AdNetworkUnavailableEncoded;
};
export type AdsDuplicateAdSetError = AdsDuplicateAdSetErrors[keyof AdsDuplicateAdSetErrors];
export type AdsDuplicateAdSetResponses = {
    /**
     * The original and duplicated object ids and resulting status.
     */
    200: DuplicateAdObjectResult;
};
export type AdsDuplicateAdSetResponse = AdsDuplicateAdSetResponses[keyof AdsDuplicateAdSetResponses];
export type AdsListAlertsData = {
    body?: never;
    headers?: {
        /**
         * The workspace the request acts in. An API key acts in its own workspace, so it may leave this out.
         */
        'peal-workspace'?: string;
    };
    path?: never;
    query?: {
        adAccountId?: string;
        /**
         * Set to `true` to include dismissed alerts.
         */
        includeDismissed?: 'true' | 'false';
    };
    url: '/api/v1/ads/alerts';
};
export type AdsListAlertsErrors = {
    /**
     * The request does not match what the endpoint takes: `issues` lists what was wrong, each with its place in the request (`path`, `query`, `headers` or `body`, then the field), and `field` names the first. Reading may stop at the first problem. Nothing was done.
     */
    400: InvalidRequestEncoded;
    /**
     * Send an API key as a bearer token, or sign in: the request has no valid credentials.
     */
    401: UnauthenticatedEncoded;
    /**
     * The credentials are valid but do not allow this: `permission` names what the caller's role, key or token lacks, or `reason` says why.
     */
    403: ForbiddenEncoded;
    /**
     * No workspace has this id, or you are not a member of it: both are answered alike. Check the `Peal-Workspace` header. | The workspace has no connected ad account with this id.
     */
    404: WorkspaceNotFoundEncoded | AdAccountNotFoundEncoded;
    /**
     * The key or application sent more requests this minute than it may: wait `retryAfterSeconds` (the `Retry-After` header), then send again. Nothing was done. `RateLimit-Limit`, `RateLimit-Remaining` and `RateLimit-Reset` on every answer say where the caller stands.
     */
    429: RateLimitedEncoded;
};
export type AdsListAlertsError = AdsListAlertsErrors[keyof AdsListAlertsErrors];
export type AdsListAlertsResponses = {
    /**
     * Active (and optionally dismissed) ads alerts for the workspace.
     */
    200: AdAlertList;
};
export type AdsListAlertsResponse = AdsListAlertsResponses[keyof AdsListAlertsResponses];
export type AdsDismissAlertData = {
    body?: never;
    headers?: {
        /**
         * The workspace the request acts in. An API key acts in its own workspace, so it may leave this out.
         */
        'peal-workspace'?: string;
        /**
         * Any string of 1 to 255 characters the client draws once per change it means to make. Sent again with the same request within 30 days, the change applies once and the first answer comes back; sent with another request, it is refused (`idempotency_key_reused`) where the request creates something. The webhooks routes differ, as their descriptions say: a create under a key that made an endpoint is refused (`webhook_already_created`), with no expiry, since a secret is never shown twice; a rotation draws a new secret each time; a change applies again alike.
         */
        'idempotency-key'?: string;
    };
    path: {
        /**
         * The ads alert id.
         */
        alertId: string;
    };
    query?: never;
    url: '/api/v1/ads/alerts/{alertId}/dismiss';
};
export type AdsDismissAlertErrors = {
    /**
     * The request does not match what the endpoint takes: `issues` lists what was wrong, each with its place in the request (`path`, `query`, `headers` or `body`, then the field), and `field` names the first. Reading may stop at the first problem. Nothing was done.
     */
    400: InvalidRequestEncoded;
    /**
     * Send an API key as a bearer token, or sign in: the request has no valid credentials.
     */
    401: UnauthenticatedEncoded;
    /**
     * The credentials are valid but do not allow this: `permission` names what the caller's role, key or token lacks, or `reason` says why.
     */
    403: ForbiddenEncoded;
    /**
     * No workspace has this id, or you are not a member of it: both are answered alike. Check the `Peal-Workspace` header. | No campaign, ad set, ad, creative, audience, lead form, or alert has this id.
     */
    404: WorkspaceNotFoundEncoded | AdObjectNotFoundEncoded;
    /**
     * The key or application sent more requests this minute than it may: wait `retryAfterSeconds` (the `Retry-After` header), then send again. Nothing was done. `RateLimit-Limit`, `RateLimit-Remaining` and `RateLimit-Reset` on every answer say where the caller stands.
     */
    429: RateLimitedEncoded;
};
export type AdsDismissAlertError = AdsDismissAlertErrors[keyof AdsDismissAlertErrors];
export type AdsDismissAlertResponses = {
    /**
     * <No Content>
     */
    204: void;
};
export type AdsDismissAlertResponse = AdsDismissAlertResponses[keyof AdsDismissAlertResponses];
export type AdsListAdsData = {
    body?: never;
    headers?: {
        /**
         * The workspace the request acts in. An API key acts in its own workspace, so it may leave this out.
         */
        'peal-workspace'?: string;
    };
    path?: never;
    query: {
        /**
         * The connected ad account id (`<network>:<id>@<workspaceId>`).
         */
        adAccountId: string;
        campaignId?: string;
        adSetId?: string;
        /**
         * The `nextCursor` of the page before, as given. Leave it out for the first page.
         */
        cursor?: string;
        limit?: string;
    };
    url: '/api/v1/ads';
};
export type AdsListAdsErrors = {
    /**
     * The cursor is not one this list gave. Start again from the first page. | The request does not match what the endpoint takes: `issues` lists what was wrong, each with its place in the request (`path`, `query`, `headers` or `body`, then the field), and `field` names the first. Reading may stop at the first problem. Nothing was done.
     */
    400: InvalidCursorEncoded | InvalidRequestEncoded;
    /**
     * Send an API key as a bearer token, or sign in: the request has no valid credentials.
     */
    401: UnauthenticatedEncoded;
    /**
     * The credentials are valid but do not allow this: `permission` names what the caller's role, key or token lacks, or `reason` says why.
     */
    403: ForbiddenEncoded;
    /**
     * No workspace has this id, or you are not a member of it: both are answered alike. Check the `Peal-Workspace` header. | The workspace has no connected ad account with this id. | No campaign, ad set, ad, creative, audience, lead form, or alert has this id.
     */
    404: WorkspaceNotFoundEncoded | AdAccountNotFoundEncoded | AdObjectNotFoundEncoded;
    /**
     * The ad account's sign-in token was rejected by its ad network. A member must reconnect the ad account.
     */
    409: AdReconnectNeededEncoded;
    /**
     * The ad network refused the request with a coded error (`networkCode`). Nothing was spent. | This ad network does not support the requested operation.
     */
    422: AdNetworkRefusedEncoded | AdOperationUnsupportedEncoded;
    /**
     * The key or application sent more requests this minute than it may: wait `retryAfterSeconds` (the `Retry-After` header), then send again. Nothing was done. `RateLimit-Limit`, `RateLimit-Remaining` and `RateLimit-Reset` on every answer say where the caller stands.
     */
    429: RateLimitedEncoded;
    /**
     * The ad network is temporarily unavailable or rate-limited. Retry later under the same Idempotency-Key.
     */
    503: AdNetworkUnavailableEncoded;
};
export type AdsListAdsError = AdsListAdsErrors[keyof AdsListAdsErrors];
export type AdsListAdsResponses = {
    /**
     * AdPage
     */
    200: AdPage;
};
export type AdsListAdsResponse = AdsListAdsResponses[keyof AdsListAdsResponses];
export type AdsDeleteAdData = {
    body?: never;
    headers?: {
        /**
         * The workspace the request acts in. An API key acts in its own workspace, so it may leave this out.
         */
        'peal-workspace'?: string;
        /**
         * Any string of 1 to 255 characters the client draws once per change it means to make. Sent again with the same request within 30 days, the change applies once and the first answer comes back; sent with another request, it is refused (`idempotency_key_reused`) where the request creates something. The webhooks routes differ, as their descriptions say: a create under a key that made an endpoint is refused (`webhook_already_created`), with no expiry, since a secret is never shown twice; a rotation draws a new secret each time; a change applies again alike.
         */
        'idempotency-key'?: string;
    };
    path: {
        /**
         * The ad id at the ad network.
         */
        adId: string;
    };
    query: {
        /**
         * The connected ad account id (`<network>:<id>@<workspaceId>`).
         */
        adAccountId: string;
    };
    url: '/api/v1/ads/{adId}';
};
export type AdsDeleteAdErrors = {
    /**
     * The request does not match what the endpoint takes: `issues` lists what was wrong, each with its place in the request (`path`, `query`, `headers` or `body`, then the field), and `field` names the first. Reading may stop at the first problem. Nothing was done.
     */
    400: InvalidRequestEncoded;
    /**
     * Send an API key as a bearer token, or sign in: the request has no valid credentials.
     */
    401: UnauthenticatedEncoded;
    /**
     * The credentials are valid but do not allow this: `permission` names what the caller's role, key or token lacks, or `reason` says why.
     */
    403: ForbiddenEncoded;
    /**
     * No workspace has this id, or you are not a member of it: both are answered alike. Check the `Peal-Workspace` header. | The workspace has no connected ad account with this id. | No campaign, ad set, ad, creative, audience, lead form, or alert has this id.
     */
    404: WorkspaceNotFoundEncoded | AdAccountNotFoundEncoded | AdObjectNotFoundEncoded;
    /**
     * The ad account's sign-in token was rejected by its ad network. A member must reconnect the ad account.
     */
    409: AdReconnectNeededEncoded;
    /**
     * The ad network refused the request with a coded error (`networkCode`). Nothing was spent. | This ad network does not support the requested operation.
     */
    422: AdNetworkRefusedEncoded | AdOperationUnsupportedEncoded;
    /**
     * The key or application sent more requests this minute than it may: wait `retryAfterSeconds` (the `Retry-After` header), then send again. Nothing was done. `RateLimit-Limit`, `RateLimit-Remaining` and `RateLimit-Reset` on every answer say where the caller stands.
     */
    429: RateLimitedEncoded;
    /**
     * The ad network is temporarily unavailable or rate-limited. Retry later under the same Idempotency-Key.
     */
    503: AdNetworkUnavailableEncoded;
};
export type AdsDeleteAdError = AdsDeleteAdErrors[keyof AdsDeleteAdErrors];
export type AdsDeleteAdResponses = {
    /**
     * <No Content>
     */
    204: void;
};
export type AdsDeleteAdResponse = AdsDeleteAdResponses[keyof AdsDeleteAdResponses];
export type AdsGetAdData = {
    body?: never;
    headers?: {
        /**
         * The workspace the request acts in. An API key acts in its own workspace, so it may leave this out.
         */
        'peal-workspace'?: string;
    };
    path: {
        /**
         * The ad id at the ad network.
         */
        adId: string;
    };
    query: {
        /**
         * The connected ad account id (`<network>:<id>@<workspaceId>`).
         */
        adAccountId: string;
    };
    url: '/api/v1/ads/{adId}';
};
export type AdsGetAdErrors = {
    /**
     * The request does not match what the endpoint takes: `issues` lists what was wrong, each with its place in the request (`path`, `query`, `headers` or `body`, then the field), and `field` names the first. Reading may stop at the first problem. Nothing was done.
     */
    400: InvalidRequestEncoded;
    /**
     * Send an API key as a bearer token, or sign in: the request has no valid credentials.
     */
    401: UnauthenticatedEncoded;
    /**
     * The credentials are valid but do not allow this: `permission` names what the caller's role, key or token lacks, or `reason` says why.
     */
    403: ForbiddenEncoded;
    /**
     * No workspace has this id, or you are not a member of it: both are answered alike. Check the `Peal-Workspace` header. | The workspace has no connected ad account with this id. | No campaign, ad set, ad, creative, audience, lead form, or alert has this id.
     */
    404: WorkspaceNotFoundEncoded | AdAccountNotFoundEncoded | AdObjectNotFoundEncoded;
    /**
     * The ad account's sign-in token was rejected by its ad network. A member must reconnect the ad account.
     */
    409: AdReconnectNeededEncoded;
    /**
     * The ad network refused the request with a coded error (`networkCode`). Nothing was spent. | This ad network does not support the requested operation.
     */
    422: AdNetworkRefusedEncoded | AdOperationUnsupportedEncoded;
    /**
     * The key or application sent more requests this minute than it may: wait `retryAfterSeconds` (the `Retry-After` header), then send again. Nothing was done. `RateLimit-Limit`, `RateLimit-Remaining` and `RateLimit-Reset` on every answer say where the caller stands.
     */
    429: RateLimitedEncoded;
    /**
     * The ad network is temporarily unavailable or rate-limited. Retry later under the same Idempotency-Key.
     */
    503: AdNetworkUnavailableEncoded;
};
export type AdsGetAdError = AdsGetAdErrors[keyof AdsGetAdErrors];
export type AdsGetAdResponses = {
    /**
     * An ad on a connected ad account.
     */
    200: Ad;
};
export type AdsGetAdResponse = AdsGetAdResponses[keyof AdsGetAdResponses];
export type AdsUpdateAdData = {
    body: UpdateAd;
    headers?: {
        /**
         * The workspace the request acts in. An API key acts in its own workspace, so it may leave this out.
         */
        'peal-workspace'?: string;
        /**
         * Any string of 1 to 255 characters the client draws once per change it means to make. Sent again with the same request within 30 days, the change applies once and the first answer comes back; sent with another request, it is refused (`idempotency_key_reused`) where the request creates something. The webhooks routes differ, as their descriptions say: a create under a key that made an endpoint is refused (`webhook_already_created`), with no expiry, since a secret is never shown twice; a rotation draws a new secret each time; a change applies again alike.
         */
        'idempotency-key'?: string;
    };
    path: {
        /**
         * The ad id at the ad network.
         */
        adId: string;
    };
    query?: never;
    url: '/api/v1/ads/{adId}';
};
export type AdsUpdateAdErrors = {
    /**
     * The request does not match what the endpoint takes: `issues` lists what was wrong, each with its place in the request (`path`, `query`, `headers` or `body`, then the field), and `field` names the first. Reading may stop at the first problem. Nothing was done.
     */
    400: InvalidRequestEncoded;
    /**
     * Send an API key as a bearer token, or sign in: the request has no valid credentials.
     */
    401: UnauthenticatedEncoded;
    /**
     * The workspace's managed ads meter is paused for this month: `reason` says why and `resetsAt` says when the month resets. Nothing was reserved.
     */
    402: ManagedAdsLimitReachedEncoded;
    /**
     * The credentials are valid but do not allow this: `permission` names what the caller's role, key or token lacks, or `reason` says why.
     */
    403: ForbiddenEncoded;
    /**
     * No workspace has this id, or you are not a member of it: both are answered alike. Check the `Peal-Workspace` header. | The workspace has no connected ad account with this id. | No campaign, ad set, ad, creative, audience, lead form, or alert has this id.
     */
    404: WorkspaceNotFoundEncoded | AdAccountNotFoundEncoded | AdObjectNotFoundEncoded;
    /**
     * The ad account's sign-in token was rejected by its ad network. A member must reconnect the ad account. | The `Idempotency-Key` was sent before with another request: nothing was made. Send a new request under a new key. | This server does not spend on this ad network: its operator has not turned spending on for it, or the network is read only. | The ad network does not let this ad account run ads now (`status`). Resolve the issue at the network first. | No owner has allowed this ad account to spend through Peal. An owner must set a monthly spending ceiling first. | Another workspace holds this ad account's spending at the network. Its owner must stop spending there first. | The boost would exceed the ad account's monthly spending ceiling in `month`: `committed` is already counted there and `requested` is what this boost asks. | This boost id already names another boost. Use a new boost id.
     */
    409: AdReconnectNeededEncoded | IdempotencyKeyReusedEncoded | SpendingUnavailableEncoded | AccountUnusableEncoded | SpendingOffEncoded | HeldElsewhereEncoded | CeilingExceededEncoded | BoostExistsEncoded;
    /**
     * The ad network refused the request with a coded error (`networkCode`). Nothing was spent. | This ad network does not support the requested operation. | The amount is not in the ad account's currency (`expected`): amounts of two currencies are never converted. | The boost breaks Peal's rules: `violations` lists each broken rule. Nothing was committed.
     */
    422: AdNetworkRefusedEncoded | AdOperationUnsupportedEncoded | CurrencyMismatchEncoded | InvalidBoostEncoded;
    /**
     * The key or application sent more requests this minute than it may: wait `retryAfterSeconds` (the `Retry-After` header), then send again. Nothing was done. `RateLimit-Limit`, `RateLimit-Remaining` and `RateLimit-Reset` on every answer say where the caller stands.
     */
    429: RateLimitedEncoded;
    /**
     * The ad network is temporarily unavailable or rate-limited. Retry later under the same Idempotency-Key.
     */
    503: AdNetworkUnavailableEncoded;
};
export type AdsUpdateAdError = AdsUpdateAdErrors[keyof AdsUpdateAdErrors];
export type AdsUpdateAdResponses = {
    /**
     * An ad on a connected ad account.
     */
    200: Ad;
};
export type AdsUpdateAdResponse = AdsUpdateAdResponses[keyof AdsUpdateAdResponses];
export type AdsSetAdStatusData = {
    body: SetAdStatus;
    headers?: {
        /**
         * The workspace the request acts in. An API key acts in its own workspace, so it may leave this out.
         */
        'peal-workspace'?: string;
        /**
         * Any string of 1 to 255 characters the client draws once per change it means to make. Sent again with the same request within 30 days, the change applies once and the first answer comes back; sent with another request, it is refused (`idempotency_key_reused`) where the request creates something. The webhooks routes differ, as their descriptions say: a create under a key that made an endpoint is refused (`webhook_already_created`), with no expiry, since a secret is never shown twice; a rotation draws a new secret each time; a change applies again alike.
         */
        'idempotency-key'?: string;
    };
    path: {
        /**
         * The ad id at the ad network.
         */
        adId: string;
    };
    query?: never;
    url: '/api/v1/ads/{adId}/status';
};
export type AdsSetAdStatusErrors = {
    /**
     * The request does not match what the endpoint takes: `issues` lists what was wrong, each with its place in the request (`path`, `query`, `headers` or `body`, then the field), and `field` names the first. Reading may stop at the first problem. Nothing was done.
     */
    400: InvalidRequestEncoded;
    /**
     * Send an API key as a bearer token, or sign in: the request has no valid credentials.
     */
    401: UnauthenticatedEncoded;
    /**
     * The workspace's managed ads meter is paused for this month: `reason` says why and `resetsAt` says when the month resets. Nothing was reserved.
     */
    402: ManagedAdsLimitReachedEncoded;
    /**
     * The credentials are valid but do not allow this: `permission` names what the caller's role, key or token lacks, or `reason` says why.
     */
    403: ForbiddenEncoded;
    /**
     * No workspace has this id, or you are not a member of it: both are answered alike. Check the `Peal-Workspace` header. | The workspace has no connected ad account with this id. | No campaign, ad set, ad, creative, audience, lead form, or alert has this id.
     */
    404: WorkspaceNotFoundEncoded | AdAccountNotFoundEncoded | AdObjectNotFoundEncoded;
    /**
     * The ad account's sign-in token was rejected by its ad network. A member must reconnect the ad account. | The `Idempotency-Key` was sent before with another request: nothing was made. Send a new request under a new key. | This server does not spend on this ad network: its operator has not turned spending on for it, or the network is read only. | The ad network does not let this ad account run ads now (`status`). Resolve the issue at the network first. | No owner has allowed this ad account to spend through Peal. An owner must set a monthly spending ceiling first. | Another workspace holds this ad account's spending at the network. Its owner must stop spending there first. | The boost would exceed the ad account's monthly spending ceiling in `month`: `committed` is already counted there and `requested` is what this boost asks. | This boost id already names another boost. Use a new boost id.
     */
    409: AdReconnectNeededEncoded | IdempotencyKeyReusedEncoded | SpendingUnavailableEncoded | AccountUnusableEncoded | SpendingOffEncoded | HeldElsewhereEncoded | CeilingExceededEncoded | BoostExistsEncoded;
    /**
     * The ad network refused the request with a coded error (`networkCode`). Nothing was spent. | This ad network does not support the requested operation. | The amount is not in the ad account's currency (`expected`): amounts of two currencies are never converted. | The boost breaks Peal's rules: `violations` lists each broken rule. Nothing was committed.
     */
    422: AdNetworkRefusedEncoded | AdOperationUnsupportedEncoded | CurrencyMismatchEncoded | InvalidBoostEncoded;
    /**
     * The key or application sent more requests this minute than it may: wait `retryAfterSeconds` (the `Retry-After` header), then send again. Nothing was done. `RateLimit-Limit`, `RateLimit-Remaining` and `RateLimit-Reset` on every answer say where the caller stands.
     */
    429: RateLimitedEncoded;
    /**
     * The ad network is temporarily unavailable or rate-limited. Retry later under the same Idempotency-Key.
     */
    503: AdNetworkUnavailableEncoded;
};
export type AdsSetAdStatusError = AdsSetAdStatusErrors[keyof AdsSetAdStatusErrors];
export type AdsSetAdStatusResponses = {
    /**
     * An ad on a connected ad account.
     */
    200: Ad;
};
export type AdsSetAdStatusResponse = AdsSetAdStatusResponses[keyof AdsSetAdStatusResponses];
export type AdsDuplicateAdData = {
    body: DuplicateAdObject;
    headers?: {
        /**
         * The workspace the request acts in. An API key acts in its own workspace, so it may leave this out.
         */
        'peal-workspace'?: string;
        /**
         * Any string of 1 to 255 characters the client draws once per change it means to make. Sent again with the same request within 30 days, the change applies once and the first answer comes back; sent with another request, it is refused (`idempotency_key_reused`) where the request creates something. The webhooks routes differ, as their descriptions say: a create under a key that made an endpoint is refused (`webhook_already_created`), with no expiry, since a secret is never shown twice; a rotation draws a new secret each time; a change applies again alike.
         */
        'idempotency-key'?: string;
    };
    path: {
        /**
         * The ad id at the ad network.
         */
        adId: string;
    };
    query?: never;
    url: '/api/v1/ads/{adId}/duplicate';
};
export type AdsDuplicateAdErrors = {
    /**
     * The request does not match what the endpoint takes: `issues` lists what was wrong, each with its place in the request (`path`, `query`, `headers` or `body`, then the field), and `field` names the first. Reading may stop at the first problem. Nothing was done.
     */
    400: InvalidRequestEncoded;
    /**
     * Send an API key as a bearer token, or sign in: the request has no valid credentials.
     */
    401: UnauthenticatedEncoded;
    /**
     * The workspace's managed ads meter is paused for this month: `reason` says why and `resetsAt` says when the month resets. Nothing was reserved.
     */
    402: ManagedAdsLimitReachedEncoded;
    /**
     * The credentials are valid but do not allow this: `permission` names what the caller's role, key or token lacks, or `reason` says why.
     */
    403: ForbiddenEncoded;
    /**
     * No workspace has this id, or you are not a member of it: both are answered alike. Check the `Peal-Workspace` header. | The workspace has no connected ad account with this id. | No campaign, ad set, ad, creative, audience, lead form, or alert has this id.
     */
    404: WorkspaceNotFoundEncoded | AdAccountNotFoundEncoded | AdObjectNotFoundEncoded;
    /**
     * The ad account's sign-in token was rejected by its ad network. A member must reconnect the ad account. | The `Idempotency-Key` was sent before with another request: nothing was made. Send a new request under a new key. | This server does not spend on this ad network: its operator has not turned spending on for it, or the network is read only. | The ad network does not let this ad account run ads now (`status`). Resolve the issue at the network first. | No owner has allowed this ad account to spend through Peal. An owner must set a monthly spending ceiling first. | Another workspace holds this ad account's spending at the network. Its owner must stop spending there first. | The boost would exceed the ad account's monthly spending ceiling in `month`: `committed` is already counted there and `requested` is what this boost asks. | This boost id already names another boost. Use a new boost id.
     */
    409: AdReconnectNeededEncoded | IdempotencyKeyReusedEncoded | SpendingUnavailableEncoded | AccountUnusableEncoded | SpendingOffEncoded | HeldElsewhereEncoded | CeilingExceededEncoded | BoostExistsEncoded;
    /**
     * The ad network refused the request with a coded error (`networkCode`). Nothing was spent. | This ad network does not support the requested operation. | The amount is not in the ad account's currency (`expected`): amounts of two currencies are never converted. | The boost breaks Peal's rules: `violations` lists each broken rule. Nothing was committed.
     */
    422: AdNetworkRefusedEncoded | AdOperationUnsupportedEncoded | CurrencyMismatchEncoded | InvalidBoostEncoded;
    /**
     * The key or application sent more requests this minute than it may: wait `retryAfterSeconds` (the `Retry-After` header), then send again. Nothing was done. `RateLimit-Limit`, `RateLimit-Remaining` and `RateLimit-Reset` on every answer say where the caller stands.
     */
    429: RateLimitedEncoded;
    /**
     * The ad network is temporarily unavailable or rate-limited. Retry later under the same Idempotency-Key.
     */
    503: AdNetworkUnavailableEncoded;
};
export type AdsDuplicateAdError = AdsDuplicateAdErrors[keyof AdsDuplicateAdErrors];
export type AdsDuplicateAdResponses = {
    /**
     * The original and duplicated object ids and resulting status.
     */
    200: DuplicateAdObjectResult;
};
export type AdsDuplicateAdResponse = AdsDuplicateAdResponses[keyof AdsDuplicateAdResponses];
export type AdsGetAdReviewData = {
    body?: never;
    headers?: {
        /**
         * The workspace the request acts in. An API key acts in its own workspace, so it may leave this out.
         */
        'peal-workspace'?: string;
    };
    path: {
        /**
         * The ad id at the ad network.
         */
        adId: string;
    };
    query: {
        /**
         * The connected ad account id (`<network>:<id>@<workspaceId>`).
         */
        adAccountId: string;
    };
    url: '/api/v1/ads/{adId}/review';
};
export type AdsGetAdReviewErrors = {
    /**
     * The request does not match what the endpoint takes: `issues` lists what was wrong, each with its place in the request (`path`, `query`, `headers` or `body`, then the field), and `field` names the first. Reading may stop at the first problem. Nothing was done.
     */
    400: InvalidRequestEncoded;
    /**
     * Send an API key as a bearer token, or sign in: the request has no valid credentials.
     */
    401: UnauthenticatedEncoded;
    /**
     * The credentials are valid but do not allow this: `permission` names what the caller's role, key or token lacks, or `reason` says why.
     */
    403: ForbiddenEncoded;
    /**
     * No workspace has this id, or you are not a member of it: both are answered alike. Check the `Peal-Workspace` header. | The workspace has no connected ad account with this id. | No campaign, ad set, ad, creative, audience, lead form, or alert has this id.
     */
    404: WorkspaceNotFoundEncoded | AdAccountNotFoundEncoded | AdObjectNotFoundEncoded;
    /**
     * The ad account's sign-in token was rejected by its ad network. A member must reconnect the ad account.
     */
    409: AdReconnectNeededEncoded;
    /**
     * The ad network refused the request with a coded error (`networkCode`). Nothing was spent. | This ad network does not support the requested operation.
     */
    422: AdNetworkRefusedEncoded | AdOperationUnsupportedEncoded;
    /**
     * The key or application sent more requests this minute than it may: wait `retryAfterSeconds` (the `Retry-After` header), then send again. Nothing was done. `RateLimit-Limit`, `RateLimit-Remaining` and `RateLimit-Reset` on every answer say where the caller stands.
     */
    429: RateLimitedEncoded;
    /**
     * The ad network is temporarily unavailable or rate-limited. Retry later under the same Idempotency-Key.
     */
    503: AdNetworkUnavailableEncoded;
};
export type AdsGetAdReviewError = AdsGetAdReviewErrors[keyof AdsGetAdReviewErrors];
export type AdsGetAdReviewResponses = {
    /**
     * Platform review verdict and coded issues for one ad.
     */
    200: AdReview;
};
export type AdsGetAdReviewResponse = AdsGetAdReviewResponses[keyof AdsGetAdReviewResponses];
export type AdsCreativesGetCampaignAnalyticsData = {
    body?: never;
    headers?: {
        /**
         * The workspace the request acts in. An API key acts in its own workspace, so it may leave this out.
         */
        'peal-workspace'?: string;
    };
    path: {
        /**
         * The campaign id at the ad network.
         */
        campaignId: string;
    };
    query: {
        /**
         * The connected ad account id (`<network>:<id>@<workspaceId>`).
         */
        adAccountId: string;
        /**
         * A calendar day (`YYYY-MM-DD`) in the ad account's own time zone.
         */
        since: string;
        /**
         * A calendar day (`YYYY-MM-DD`) in the ad account's own time zone.
         */
        until: string;
        /**
         * Comma-separated breakdown dimensions (`age,gender,country,publisher_platform,device_platform,region`).
         */
        breakdowns?: string;
        timeIncrement?: '1' | 'all_days' | 'monthly';
    };
    url: '/api/v1/ads/campaigns/{campaignId}/analytics';
};
export type AdsCreativesGetCampaignAnalyticsErrors = {
    /**
     * The range of days ends before it starts, or spans more days than the endpoint counts. | The request does not match what the endpoint takes: `issues` lists what was wrong, each with its place in the request (`path`, `query`, `headers` or `body`, then the field), and `field` names the first. Reading may stop at the first problem. Nothing was done.
     */
    400: InvalidDateRangeEncoded | InvalidRequestEncoded;
    /**
     * Send an API key as a bearer token, or sign in: the request has no valid credentials.
     */
    401: UnauthenticatedEncoded;
    /**
     * The credentials are valid but do not allow this: `permission` names what the caller's role, key or token lacks, or `reason` says why.
     */
    403: ForbiddenEncoded;
    /**
     * No workspace has this id, or you are not a member of it: both are answered alike. Check the `Peal-Workspace` header. | The workspace has no connected ad account with this id. | No campaign, ad set, ad, creative, audience, lead form, or alert has this id.
     */
    404: WorkspaceNotFoundEncoded | AdAccountNotFoundEncoded | AdObjectNotFoundEncoded;
    /**
     * The ad account's sign-in token was rejected by its ad network. A member must reconnect the ad account.
     */
    409: AdReconnectNeededEncoded;
    /**
     * The ad network refused the request with a coded error (`networkCode`). Nothing was spent. | This ad network does not support the requested operation.
     */
    422: AdNetworkRefusedEncoded | AdOperationUnsupportedEncoded;
    /**
     * The key or application sent more requests this minute than it may: wait `retryAfterSeconds` (the `Retry-After` header), then send again. Nothing was done. `RateLimit-Limit`, `RateLimit-Remaining` and `RateLimit-Reset` on every answer say where the caller stands.
     */
    429: RateLimitedEncoded;
    /**
     * The ad network is temporarily unavailable or rate-limited. Retry later under the same Idempotency-Key.
     */
    503: AdNetworkUnavailableEncoded;
};
export type AdsCreativesGetCampaignAnalyticsError = AdsCreativesGetCampaignAnalyticsErrors[keyof AdsCreativesGetCampaignAnalyticsErrors];
export type AdsCreativesGetCampaignAnalyticsResponses = {
    /**
     * Granular analytics with optional demographic or placement breakdowns.
     */
    200: AdAnalytics;
};
export type AdsCreativesGetCampaignAnalyticsResponse = AdsCreativesGetCampaignAnalyticsResponses[keyof AdsCreativesGetCampaignAnalyticsResponses];
export type AdsCreativesListCreativesData = {
    body?: never;
    headers?: {
        /**
         * The workspace the request acts in. An API key acts in its own workspace, so it may leave this out.
         */
        'peal-workspace'?: string;
    };
    path?: never;
    query: {
        /**
         * The connected ad account id (`<network>:<id>@<workspaceId>`).
         */
        adAccountId: string;
        /**
         * The `nextCursor` of the page before, as given. Leave it out for the first page.
         */
        cursor?: string;
        limit?: string;
    };
    url: '/api/v1/ads/creatives';
};
export type AdsCreativesListCreativesErrors = {
    /**
     * The cursor is not one this list gave. Start again from the first page. | The request does not match what the endpoint takes: `issues` lists what was wrong, each with its place in the request (`path`, `query`, `headers` or `body`, then the field), and `field` names the first. Reading may stop at the first problem. Nothing was done.
     */
    400: InvalidCursorEncoded | InvalidRequestEncoded;
    /**
     * Send an API key as a bearer token, or sign in: the request has no valid credentials.
     */
    401: UnauthenticatedEncoded;
    /**
     * The credentials are valid but do not allow this: `permission` names what the caller's role, key or token lacks, or `reason` says why.
     */
    403: ForbiddenEncoded;
    /**
     * No workspace has this id, or you are not a member of it: both are answered alike. Check the `Peal-Workspace` header. | The workspace has no connected ad account with this id. | No campaign, ad set, ad, creative, audience, lead form, or alert has this id.
     */
    404: WorkspaceNotFoundEncoded | AdAccountNotFoundEncoded | AdObjectNotFoundEncoded;
    /**
     * The ad account's sign-in token was rejected by its ad network. A member must reconnect the ad account.
     */
    409: AdReconnectNeededEncoded;
    /**
     * The ad network refused the request with a coded error (`networkCode`). Nothing was spent. | This ad network does not support the requested operation.
     */
    422: AdNetworkRefusedEncoded | AdOperationUnsupportedEncoded;
    /**
     * The key or application sent more requests this minute than it may: wait `retryAfterSeconds` (the `Retry-After` header), then send again. Nothing was done. `RateLimit-Limit`, `RateLimit-Remaining` and `RateLimit-Reset` on every answer say where the caller stands.
     */
    429: RateLimitedEncoded;
    /**
     * The ad network is temporarily unavailable or rate-limited. Retry later under the same Idempotency-Key.
     */
    503: AdNetworkUnavailableEncoded;
};
export type AdsCreativesListCreativesError = AdsCreativesListCreativesErrors[keyof AdsCreativesListCreativesErrors];
export type AdsCreativesListCreativesResponses = {
    /**
     * AdCreativePage
     */
    200: AdCreativePage;
};
export type AdsCreativesListCreativesResponse = AdsCreativesListCreativesResponses[keyof AdsCreativesListCreativesResponses];
export type AdsCreativesCreateCreativeData = {
    body: CreateAdCreative;
    headers?: {
        /**
         * The workspace the request acts in. An API key acts in its own workspace, so it may leave this out.
         */
        'peal-workspace'?: string;
        /**
         * Any string of 1 to 255 characters the client draws once per change it means to make. Sent again with the same request within 30 days, the change applies once and the first answer comes back; sent with another request, it is refused (`idempotency_key_reused`) where the request creates something. The webhooks routes differ, as their descriptions say: a create under a key that made an endpoint is refused (`webhook_already_created`), with no expiry, since a secret is never shown twice; a rotation draws a new secret each time; a change applies again alike.
         */
        'idempotency-key'?: string;
    };
    path?: never;
    query?: never;
    url: '/api/v1/ads/creatives';
};
export type AdsCreativesCreateCreativeErrors = {
    /**
     * The request does not match what the endpoint takes: `issues` lists what was wrong, each with its place in the request (`path`, `query`, `headers` or `body`, then the field), and `field` names the first. Reading may stop at the first problem. Nothing was done.
     */
    400: InvalidRequestEncoded;
    /**
     * Send an API key as a bearer token, or sign in: the request has no valid credentials.
     */
    401: UnauthenticatedEncoded;
    /**
     * The credentials are valid but do not allow this: `permission` names what the caller's role, key or token lacks, or `reason` says why.
     */
    403: ForbiddenEncoded;
    /**
     * No workspace has this id, or you are not a member of it: both are answered alike. Check the `Peal-Workspace` header. | The workspace has no connected ad account with this id. | No campaign, ad set, ad, creative, audience, lead form, or alert has this id.
     */
    404: WorkspaceNotFoundEncoded | AdAccountNotFoundEncoded | AdObjectNotFoundEncoded;
    /**
     * The ad account's sign-in token was rejected by its ad network. A member must reconnect the ad account.
     */
    409: AdReconnectNeededEncoded;
    /**
     * The ad network refused the request with a coded error (`networkCode`). Nothing was spent. | This ad network does not support the requested operation.
     */
    422: AdNetworkRefusedEncoded | AdOperationUnsupportedEncoded;
    /**
     * The key or application sent more requests this minute than it may: wait `retryAfterSeconds` (the `Retry-After` header), then send again. Nothing was done. `RateLimit-Limit`, `RateLimit-Remaining` and `RateLimit-Reset` on every answer say where the caller stands.
     */
    429: RateLimitedEncoded;
    /**
     * The ad network is temporarily unavailable or rate-limited. Retry later under the same Idempotency-Key.
     */
    503: AdNetworkUnavailableEncoded;
};
export type AdsCreativesCreateCreativeError = AdsCreativesCreateCreativeErrors[keyof AdsCreativesCreateCreativeErrors];
export type AdsCreativesCreateCreativeResponses = {
    /**
     * An ad creative on a connected ad account.
     */
    200: AdCreative;
};
export type AdsCreativesCreateCreativeResponse = AdsCreativesCreateCreativeResponses[keyof AdsCreativesCreateCreativeResponses];
export type AdsCreativesDeleteCreativeData = {
    body?: never;
    headers?: {
        /**
         * The workspace the request acts in. An API key acts in its own workspace, so it may leave this out.
         */
        'peal-workspace'?: string;
        /**
         * Any string of 1 to 255 characters the client draws once per change it means to make. Sent again with the same request within 30 days, the change applies once and the first answer comes back; sent with another request, it is refused (`idempotency_key_reused`) where the request creates something. The webhooks routes differ, as their descriptions say: a create under a key that made an endpoint is refused (`webhook_already_created`), with no expiry, since a secret is never shown twice; a rotation draws a new secret each time; a change applies again alike.
         */
        'idempotency-key'?: string;
    };
    path: {
        /**
         * The creative id at the ad network.
         */
        creativeId: string;
    };
    query: {
        /**
         * The connected ad account id (`<network>:<id>@<workspaceId>`).
         */
        adAccountId: string;
    };
    url: '/api/v1/ads/creatives/{creativeId}';
};
export type AdsCreativesDeleteCreativeErrors = {
    /**
     * The request does not match what the endpoint takes: `issues` lists what was wrong, each with its place in the request (`path`, `query`, `headers` or `body`, then the field), and `field` names the first. Reading may stop at the first problem. Nothing was done.
     */
    400: InvalidRequestEncoded;
    /**
     * Send an API key as a bearer token, or sign in: the request has no valid credentials.
     */
    401: UnauthenticatedEncoded;
    /**
     * The credentials are valid but do not allow this: `permission` names what the caller's role, key or token lacks, or `reason` says why.
     */
    403: ForbiddenEncoded;
    /**
     * No workspace has this id, or you are not a member of it: both are answered alike. Check the `Peal-Workspace` header. | The workspace has no connected ad account with this id. | No campaign, ad set, ad, creative, audience, lead form, or alert has this id.
     */
    404: WorkspaceNotFoundEncoded | AdAccountNotFoundEncoded | AdObjectNotFoundEncoded;
    /**
     * The ad account's sign-in token was rejected by its ad network. A member must reconnect the ad account.
     */
    409: AdReconnectNeededEncoded;
    /**
     * The ad network refused the request with a coded error (`networkCode`). Nothing was spent. | This ad network does not support the requested operation.
     */
    422: AdNetworkRefusedEncoded | AdOperationUnsupportedEncoded;
    /**
     * The key or application sent more requests this minute than it may: wait `retryAfterSeconds` (the `Retry-After` header), then send again. Nothing was done. `RateLimit-Limit`, `RateLimit-Remaining` and `RateLimit-Reset` on every answer say where the caller stands.
     */
    429: RateLimitedEncoded;
    /**
     * The ad network is temporarily unavailable or rate-limited. Retry later under the same Idempotency-Key.
     */
    503: AdNetworkUnavailableEncoded;
};
export type AdsCreativesDeleteCreativeError = AdsCreativesDeleteCreativeErrors[keyof AdsCreativesDeleteCreativeErrors];
export type AdsCreativesDeleteCreativeResponses = {
    /**
     * <No Content>
     */
    204: void;
};
export type AdsCreativesDeleteCreativeResponse = AdsCreativesDeleteCreativeResponses[keyof AdsCreativesDeleteCreativeResponses];
export type AdsCreativesGetCreativeData = {
    body?: never;
    headers?: {
        /**
         * The workspace the request acts in. An API key acts in its own workspace, so it may leave this out.
         */
        'peal-workspace'?: string;
    };
    path: {
        /**
         * The creative id at the ad network.
         */
        creativeId: string;
    };
    query: {
        /**
         * The connected ad account id (`<network>:<id>@<workspaceId>`).
         */
        adAccountId: string;
    };
    url: '/api/v1/ads/creatives/{creativeId}';
};
export type AdsCreativesGetCreativeErrors = {
    /**
     * The request does not match what the endpoint takes: `issues` lists what was wrong, each with its place in the request (`path`, `query`, `headers` or `body`, then the field), and `field` names the first. Reading may stop at the first problem. Nothing was done.
     */
    400: InvalidRequestEncoded;
    /**
     * Send an API key as a bearer token, or sign in: the request has no valid credentials.
     */
    401: UnauthenticatedEncoded;
    /**
     * The credentials are valid but do not allow this: `permission` names what the caller's role, key or token lacks, or `reason` says why.
     */
    403: ForbiddenEncoded;
    /**
     * No workspace has this id, or you are not a member of it: both are answered alike. Check the `Peal-Workspace` header. | The workspace has no connected ad account with this id. | No campaign, ad set, ad, creative, audience, lead form, or alert has this id.
     */
    404: WorkspaceNotFoundEncoded | AdAccountNotFoundEncoded | AdObjectNotFoundEncoded;
    /**
     * The ad account's sign-in token was rejected by its ad network. A member must reconnect the ad account.
     */
    409: AdReconnectNeededEncoded;
    /**
     * The ad network refused the request with a coded error (`networkCode`). Nothing was spent. | This ad network does not support the requested operation.
     */
    422: AdNetworkRefusedEncoded | AdOperationUnsupportedEncoded;
    /**
     * The key or application sent more requests this minute than it may: wait `retryAfterSeconds` (the `Retry-After` header), then send again. Nothing was done. `RateLimit-Limit`, `RateLimit-Remaining` and `RateLimit-Reset` on every answer say where the caller stands.
     */
    429: RateLimitedEncoded;
    /**
     * The ad network is temporarily unavailable or rate-limited. Retry later under the same Idempotency-Key.
     */
    503: AdNetworkUnavailableEncoded;
};
export type AdsCreativesGetCreativeError = AdsCreativesGetCreativeErrors[keyof AdsCreativesGetCreativeErrors];
export type AdsCreativesGetCreativeResponses = {
    /**
     * An ad creative on a connected ad account.
     */
    200: AdCreative;
};
export type AdsCreativesGetCreativeResponse = AdsCreativesGetCreativeResponses[keyof AdsCreativesGetCreativeResponses];
export type AdsCreativesUpdateCreativeData = {
    body: UpdateAdCreative;
    headers?: {
        /**
         * The workspace the request acts in. An API key acts in its own workspace, so it may leave this out.
         */
        'peal-workspace'?: string;
        /**
         * Any string of 1 to 255 characters the client draws once per change it means to make. Sent again with the same request within 30 days, the change applies once and the first answer comes back; sent with another request, it is refused (`idempotency_key_reused`) where the request creates something. The webhooks routes differ, as their descriptions say: a create under a key that made an endpoint is refused (`webhook_already_created`), with no expiry, since a secret is never shown twice; a rotation draws a new secret each time; a change applies again alike.
         */
        'idempotency-key'?: string;
    };
    path: {
        /**
         * The creative id at the ad network.
         */
        creativeId: string;
    };
    query?: never;
    url: '/api/v1/ads/creatives/{creativeId}';
};
export type AdsCreativesUpdateCreativeErrors = {
    /**
     * The request does not match what the endpoint takes: `issues` lists what was wrong, each with its place in the request (`path`, `query`, `headers` or `body`, then the field), and `field` names the first. Reading may stop at the first problem. Nothing was done.
     */
    400: InvalidRequestEncoded;
    /**
     * Send an API key as a bearer token, or sign in: the request has no valid credentials.
     */
    401: UnauthenticatedEncoded;
    /**
     * The credentials are valid but do not allow this: `permission` names what the caller's role, key or token lacks, or `reason` says why.
     */
    403: ForbiddenEncoded;
    /**
     * No workspace has this id, or you are not a member of it: both are answered alike. Check the `Peal-Workspace` header. | The workspace has no connected ad account with this id. | No campaign, ad set, ad, creative, audience, lead form, or alert has this id.
     */
    404: WorkspaceNotFoundEncoded | AdAccountNotFoundEncoded | AdObjectNotFoundEncoded;
    /**
     * The ad account's sign-in token was rejected by its ad network. A member must reconnect the ad account.
     */
    409: AdReconnectNeededEncoded;
    /**
     * The ad network refused the request with a coded error (`networkCode`). Nothing was spent. | This ad network does not support the requested operation.
     */
    422: AdNetworkRefusedEncoded | AdOperationUnsupportedEncoded;
    /**
     * The key or application sent more requests this minute than it may: wait `retryAfterSeconds` (the `Retry-After` header), then send again. Nothing was done. `RateLimit-Limit`, `RateLimit-Remaining` and `RateLimit-Reset` on every answer say where the caller stands.
     */
    429: RateLimitedEncoded;
    /**
     * The ad network is temporarily unavailable or rate-limited. Retry later under the same Idempotency-Key.
     */
    503: AdNetworkUnavailableEncoded;
};
export type AdsCreativesUpdateCreativeError = AdsCreativesUpdateCreativeErrors[keyof AdsCreativesUpdateCreativeErrors];
export type AdsCreativesUpdateCreativeResponses = {
    /**
     * An ad creative on a connected ad account.
     */
    200: AdCreative;
};
export type AdsCreativesUpdateCreativeResponse = AdsCreativesUpdateCreativeResponses[keyof AdsCreativesUpdateCreativeResponses];
export type AdsCreativesListAdImagesData = {
    body?: never;
    headers?: {
        /**
         * The workspace the request acts in. An API key acts in its own workspace, so it may leave this out.
         */
        'peal-workspace'?: string;
    };
    path?: never;
    query: {
        /**
         * The connected ad account id (`<network>:<id>@<workspaceId>`).
         */
        adAccountId: string;
        /**
         * The `nextCursor` of the page before, as given. Leave it out for the first page.
         */
        cursor?: string;
        limit?: string;
    };
    url: '/api/v1/ads/images';
};
export type AdsCreativesListAdImagesErrors = {
    /**
     * The cursor is not one this list gave. Start again from the first page. | The request does not match what the endpoint takes: `issues` lists what was wrong, each with its place in the request (`path`, `query`, `headers` or `body`, then the field), and `field` names the first. Reading may stop at the first problem. Nothing was done.
     */
    400: InvalidCursorEncoded | InvalidRequestEncoded;
    /**
     * Send an API key as a bearer token, or sign in: the request has no valid credentials.
     */
    401: UnauthenticatedEncoded;
    /**
     * The credentials are valid but do not allow this: `permission` names what the caller's role, key or token lacks, or `reason` says why.
     */
    403: ForbiddenEncoded;
    /**
     * No workspace has this id, or you are not a member of it: both are answered alike. Check the `Peal-Workspace` header. | The workspace has no connected ad account with this id. | No campaign, ad set, ad, creative, audience, lead form, or alert has this id.
     */
    404: WorkspaceNotFoundEncoded | AdAccountNotFoundEncoded | AdObjectNotFoundEncoded;
    /**
     * The ad account's sign-in token was rejected by its ad network. A member must reconnect the ad account.
     */
    409: AdReconnectNeededEncoded;
    /**
     * The ad network refused the request with a coded error (`networkCode`). Nothing was spent. | This ad network does not support the requested operation.
     */
    422: AdNetworkRefusedEncoded | AdOperationUnsupportedEncoded;
    /**
     * The key or application sent more requests this minute than it may: wait `retryAfterSeconds` (the `Retry-After` header), then send again. Nothing was done. `RateLimit-Limit`, `RateLimit-Remaining` and `RateLimit-Reset` on every answer say where the caller stands.
     */
    429: RateLimitedEncoded;
    /**
     * The ad network is temporarily unavailable or rate-limited. Retry later under the same Idempotency-Key.
     */
    503: AdNetworkUnavailableEncoded;
};
export type AdsCreativesListAdImagesError = AdsCreativesListAdImagesErrors[keyof AdsCreativesListAdImagesErrors];
export type AdsCreativesListAdImagesResponses = {
    /**
     * AdImagePage
     */
    200: AdImagePage;
};
export type AdsCreativesListAdImagesResponse = AdsCreativesListAdImagesResponses[keyof AdsCreativesListAdImagesResponses];
export type AdsCreativesUploadAdImageData = {
    body: UploadAdImage;
    headers?: {
        /**
         * The workspace the request acts in. An API key acts in its own workspace, so it may leave this out.
         */
        'peal-workspace'?: string;
        /**
         * Any string of 1 to 255 characters the client draws once per change it means to make. Sent again with the same request within 30 days, the change applies once and the first answer comes back; sent with another request, it is refused (`idempotency_key_reused`) where the request creates something. The webhooks routes differ, as their descriptions say: a create under a key that made an endpoint is refused (`webhook_already_created`), with no expiry, since a secret is never shown twice; a rotation draws a new secret each time; a change applies again alike.
         */
        'idempotency-key'?: string;
    };
    path?: never;
    query?: never;
    url: '/api/v1/ads/images';
};
export type AdsCreativesUploadAdImageErrors = {
    /**
     * The request does not match what the endpoint takes: `issues` lists what was wrong, each with its place in the request (`path`, `query`, `headers` or `body`, then the field), and `field` names the first. Reading may stop at the first problem. Nothing was done.
     */
    400: InvalidRequestEncoded;
    /**
     * Send an API key as a bearer token, or sign in: the request has no valid credentials.
     */
    401: UnauthenticatedEncoded;
    /**
     * The credentials are valid but do not allow this: `permission` names what the caller's role, key or token lacks, or `reason` says why.
     */
    403: ForbiddenEncoded;
    /**
     * No workspace has this id, or you are not a member of it: both are answered alike. Check the `Peal-Workspace` header. | The workspace has no connected ad account with this id. | No campaign, ad set, ad, creative, audience, lead form, or alert has this id.
     */
    404: WorkspaceNotFoundEncoded | AdAccountNotFoundEncoded | AdObjectNotFoundEncoded;
    /**
     * The ad account's sign-in token was rejected by its ad network. A member must reconnect the ad account.
     */
    409: AdReconnectNeededEncoded;
    /**
     * The ad network refused the request with a coded error (`networkCode`). Nothing was spent. | This ad network does not support the requested operation.
     */
    422: AdNetworkRefusedEncoded | AdOperationUnsupportedEncoded;
    /**
     * The key or application sent more requests this minute than it may: wait `retryAfterSeconds` (the `Retry-After` header), then send again. Nothing was done. `RateLimit-Limit`, `RateLimit-Remaining` and `RateLimit-Reset` on every answer say where the caller stands.
     */
    429: RateLimitedEncoded;
    /**
     * The ad network is temporarily unavailable or rate-limited. Retry later under the same Idempotency-Key.
     */
    503: AdNetworkUnavailableEncoded;
};
export type AdsCreativesUploadAdImageError = AdsCreativesUploadAdImageErrors[keyof AdsCreativesUploadAdImageErrors];
export type AdsCreativesUploadAdImageResponses = {
    /**
     * An uploaded image asset in the ad account's media library.
     */
    200: AdImage;
};
export type AdsCreativesUploadAdImageResponse = AdsCreativesUploadAdImageResponses[keyof AdsCreativesUploadAdImageResponses];
export type AdsCreativesListAdVideosData = {
    body?: never;
    headers?: {
        /**
         * The workspace the request acts in. An API key acts in its own workspace, so it may leave this out.
         */
        'peal-workspace'?: string;
    };
    path?: never;
    query: {
        /**
         * The connected ad account id (`<network>:<id>@<workspaceId>`).
         */
        adAccountId: string;
        /**
         * The `nextCursor` of the page before, as given. Leave it out for the first page.
         */
        cursor?: string;
        limit?: string;
    };
    url: '/api/v1/ads/videos';
};
export type AdsCreativesListAdVideosErrors = {
    /**
     * The cursor is not one this list gave. Start again from the first page. | The request does not match what the endpoint takes: `issues` lists what was wrong, each with its place in the request (`path`, `query`, `headers` or `body`, then the field), and `field` names the first. Reading may stop at the first problem. Nothing was done.
     */
    400: InvalidCursorEncoded | InvalidRequestEncoded;
    /**
     * Send an API key as a bearer token, or sign in: the request has no valid credentials.
     */
    401: UnauthenticatedEncoded;
    /**
     * The credentials are valid but do not allow this: `permission` names what the caller's role, key or token lacks, or `reason` says why.
     */
    403: ForbiddenEncoded;
    /**
     * No workspace has this id, or you are not a member of it: both are answered alike. Check the `Peal-Workspace` header. | The workspace has no connected ad account with this id. | No campaign, ad set, ad, creative, audience, lead form, or alert has this id.
     */
    404: WorkspaceNotFoundEncoded | AdAccountNotFoundEncoded | AdObjectNotFoundEncoded;
    /**
     * The ad account's sign-in token was rejected by its ad network. A member must reconnect the ad account.
     */
    409: AdReconnectNeededEncoded;
    /**
     * The ad network refused the request with a coded error (`networkCode`). Nothing was spent. | This ad network does not support the requested operation.
     */
    422: AdNetworkRefusedEncoded | AdOperationUnsupportedEncoded;
    /**
     * The key or application sent more requests this minute than it may: wait `retryAfterSeconds` (the `Retry-After` header), then send again. Nothing was done. `RateLimit-Limit`, `RateLimit-Remaining` and `RateLimit-Reset` on every answer say where the caller stands.
     */
    429: RateLimitedEncoded;
    /**
     * The ad network is temporarily unavailable or rate-limited. Retry later under the same Idempotency-Key.
     */
    503: AdNetworkUnavailableEncoded;
};
export type AdsCreativesListAdVideosError = AdsCreativesListAdVideosErrors[keyof AdsCreativesListAdVideosErrors];
export type AdsCreativesListAdVideosResponses = {
    /**
     * AdVideoPage
     */
    200: AdVideoPage;
};
export type AdsCreativesListAdVideosResponse = AdsCreativesListAdVideosResponses[keyof AdsCreativesListAdVideosResponses];
export type AdsCreativesUploadAdVideoData = {
    body: UploadAdVideo;
    headers?: {
        /**
         * The workspace the request acts in. An API key acts in its own workspace, so it may leave this out.
         */
        'peal-workspace'?: string;
        /**
         * Any string of 1 to 255 characters the client draws once per change it means to make. Sent again with the same request within 30 days, the change applies once and the first answer comes back; sent with another request, it is refused (`idempotency_key_reused`) where the request creates something. The webhooks routes differ, as their descriptions say: a create under a key that made an endpoint is refused (`webhook_already_created`), with no expiry, since a secret is never shown twice; a rotation draws a new secret each time; a change applies again alike.
         */
        'idempotency-key'?: string;
    };
    path?: never;
    query?: never;
    url: '/api/v1/ads/videos';
};
export type AdsCreativesUploadAdVideoErrors = {
    /**
     * The request does not match what the endpoint takes: `issues` lists what was wrong, each with its place in the request (`path`, `query`, `headers` or `body`, then the field), and `field` names the first. Reading may stop at the first problem. Nothing was done.
     */
    400: InvalidRequestEncoded;
    /**
     * Send an API key as a bearer token, or sign in: the request has no valid credentials.
     */
    401: UnauthenticatedEncoded;
    /**
     * The credentials are valid but do not allow this: `permission` names what the caller's role, key or token lacks, or `reason` says why.
     */
    403: ForbiddenEncoded;
    /**
     * No workspace has this id, or you are not a member of it: both are answered alike. Check the `Peal-Workspace` header. | The workspace has no connected ad account with this id. | No campaign, ad set, ad, creative, audience, lead form, or alert has this id.
     */
    404: WorkspaceNotFoundEncoded | AdAccountNotFoundEncoded | AdObjectNotFoundEncoded;
    /**
     * The ad account's sign-in token was rejected by its ad network. A member must reconnect the ad account.
     */
    409: AdReconnectNeededEncoded;
    /**
     * The ad network refused the request with a coded error (`networkCode`). Nothing was spent. | This ad network does not support the requested operation.
     */
    422: AdNetworkRefusedEncoded | AdOperationUnsupportedEncoded;
    /**
     * The key or application sent more requests this minute than it may: wait `retryAfterSeconds` (the `Retry-After` header), then send again. Nothing was done. `RateLimit-Limit`, `RateLimit-Remaining` and `RateLimit-Reset` on every answer say where the caller stands.
     */
    429: RateLimitedEncoded;
    /**
     * The ad network is temporarily unavailable or rate-limited. Retry later under the same Idempotency-Key.
     */
    503: AdNetworkUnavailableEncoded;
};
export type AdsCreativesUploadAdVideoError = AdsCreativesUploadAdVideoErrors[keyof AdsCreativesUploadAdVideoErrors];
export type AdsCreativesUploadAdVideoResponses = {
    /**
     * An uploaded video asset in the ad account's media library.
     */
    200: AdVideo;
};
export type AdsCreativesUploadAdVideoResponse = AdsCreativesUploadAdVideoResponses[keyof AdsCreativesUploadAdVideoResponses];
export type AdsCreativesDeleteAdVideoData = {
    body?: never;
    headers?: {
        /**
         * The workspace the request acts in. An API key acts in its own workspace, so it may leave this out.
         */
        'peal-workspace'?: string;
        /**
         * Any string of 1 to 255 characters the client draws once per change it means to make. Sent again with the same request within 30 days, the change applies once and the first answer comes back; sent with another request, it is refused (`idempotency_key_reused`) where the request creates something. The webhooks routes differ, as their descriptions say: a create under a key that made an endpoint is refused (`webhook_already_created`), with no expiry, since a secret is never shown twice; a rotation draws a new secret each time; a change applies again alike.
         */
        'idempotency-key'?: string;
    };
    path: {
        /**
         * The video asset id at the ad network.
         */
        videoId: string;
    };
    query: {
        /**
         * The connected ad account id (`<network>:<id>@<workspaceId>`).
         */
        adAccountId: string;
    };
    url: '/api/v1/ads/videos/{videoId}';
};
export type AdsCreativesDeleteAdVideoErrors = {
    /**
     * The request does not match what the endpoint takes: `issues` lists what was wrong, each with its place in the request (`path`, `query`, `headers` or `body`, then the field), and `field` names the first. Reading may stop at the first problem. Nothing was done.
     */
    400: InvalidRequestEncoded;
    /**
     * Send an API key as a bearer token, or sign in: the request has no valid credentials.
     */
    401: UnauthenticatedEncoded;
    /**
     * The credentials are valid but do not allow this: `permission` names what the caller's role, key or token lacks, or `reason` says why.
     */
    403: ForbiddenEncoded;
    /**
     * No workspace has this id, or you are not a member of it: both are answered alike. Check the `Peal-Workspace` header. | The workspace has no connected ad account with this id. | No campaign, ad set, ad, creative, audience, lead form, or alert has this id.
     */
    404: WorkspaceNotFoundEncoded | AdAccountNotFoundEncoded | AdObjectNotFoundEncoded;
    /**
     * The ad account's sign-in token was rejected by its ad network. A member must reconnect the ad account.
     */
    409: AdReconnectNeededEncoded;
    /**
     * The ad network refused the request with a coded error (`networkCode`). Nothing was spent. | This ad network does not support the requested operation.
     */
    422: AdNetworkRefusedEncoded | AdOperationUnsupportedEncoded;
    /**
     * The key or application sent more requests this minute than it may: wait `retryAfterSeconds` (the `Retry-After` header), then send again. Nothing was done. `RateLimit-Limit`, `RateLimit-Remaining` and `RateLimit-Reset` on every answer say where the caller stands.
     */
    429: RateLimitedEncoded;
    /**
     * The ad network is temporarily unavailable or rate-limited. Retry later under the same Idempotency-Key.
     */
    503: AdNetworkUnavailableEncoded;
};
export type AdsCreativesDeleteAdVideoError = AdsCreativesDeleteAdVideoErrors[keyof AdsCreativesDeleteAdVideoErrors];
export type AdsCreativesDeleteAdVideoResponses = {
    /**
     * <No Content>
     */
    204: void;
};
export type AdsCreativesDeleteAdVideoResponse = AdsCreativesDeleteAdVideoResponses[keyof AdsCreativesDeleteAdVideoResponses];
export type AdsCreativesGenerateAdPreviewData = {
    body: GenerateAdPreview;
    headers?: {
        /**
         * The workspace the request acts in. An API key acts in its own workspace, so it may leave this out.
         */
        'peal-workspace'?: string;
        /**
         * Any string of 1 to 255 characters the client draws once per change it means to make. Sent again with the same request within 30 days, the change applies once and the first answer comes back; sent with another request, it is refused (`idempotency_key_reused`) where the request creates something. The webhooks routes differ, as their descriptions say: a create under a key that made an endpoint is refused (`webhook_already_created`), with no expiry, since a secret is never shown twice; a rotation draws a new secret each time; a change applies again alike.
         */
        'idempotency-key'?: string;
    };
    path?: never;
    query?: never;
    url: '/api/v1/ads/preview';
};
export type AdsCreativesGenerateAdPreviewErrors = {
    /**
     * The request does not match what the endpoint takes: `issues` lists what was wrong, each with its place in the request (`path`, `query`, `headers` or `body`, then the field), and `field` names the first. Reading may stop at the first problem. Nothing was done.
     */
    400: InvalidRequestEncoded;
    /**
     * Send an API key as a bearer token, or sign in: the request has no valid credentials.
     */
    401: UnauthenticatedEncoded;
    /**
     * The credentials are valid but do not allow this: `permission` names what the caller's role, key or token lacks, or `reason` says why.
     */
    403: ForbiddenEncoded;
    /**
     * No workspace has this id, or you are not a member of it: both are answered alike. Check the `Peal-Workspace` header. | The workspace has no connected ad account with this id. | No campaign, ad set, ad, creative, audience, lead form, or alert has this id.
     */
    404: WorkspaceNotFoundEncoded | AdAccountNotFoundEncoded | AdObjectNotFoundEncoded;
    /**
     * The ad account's sign-in token was rejected by its ad network. A member must reconnect the ad account.
     */
    409: AdReconnectNeededEncoded;
    /**
     * The ad network refused the request with a coded error (`networkCode`). Nothing was spent. | This ad network does not support the requested operation.
     */
    422: AdNetworkRefusedEncoded | AdOperationUnsupportedEncoded;
    /**
     * The key or application sent more requests this minute than it may: wait `retryAfterSeconds` (the `Retry-After` header), then send again. Nothing was done. `RateLimit-Limit`, `RateLimit-Remaining` and `RateLimit-Reset` on every answer say where the caller stands.
     */
    429: RateLimitedEncoded;
    /**
     * The ad network is temporarily unavailable or rate-limited. Retry later under the same Idempotency-Key.
     */
    503: AdNetworkUnavailableEncoded;
};
export type AdsCreativesGenerateAdPreviewError = AdsCreativesGenerateAdPreviewErrors[keyof AdsCreativesGenerateAdPreviewErrors];
export type AdsCreativesGenerateAdPreviewResponses = {
    /**
     * Rendered ad preview markup or shareable URL for the requested format.
     */
    200: AdPreview;
};
export type AdsCreativesGenerateAdPreviewResponse = AdsCreativesGenerateAdPreviewResponses[keyof AdsCreativesGenerateAdPreviewResponses];
export type AdsCreativesGetAdsPerformanceData = {
    body?: never;
    headers?: {
        /**
         * The workspace the request acts in. An API key acts in its own workspace, so it may leave this out.
         */
        'peal-workspace'?: string;
    };
    path?: never;
    query: {
        /**
         * The connected ad account id (`<network>:<id>@<workspaceId>`).
         */
        adAccountId: string;
        /**
         * A calendar day (`YYYY-MM-DD`) in the ad account's own time zone.
         */
        since: string;
        /**
         * A calendar day (`YYYY-MM-DD`) in the ad account's own time zone.
         */
        until: string;
        /**
         * A calendar day (`YYYY-MM-DD`) in the ad account's own time zone.
         */
        compareSince?: string;
        /**
         * A calendar day (`YYYY-MM-DD`) in the ad account's own time zone.
         */
        compareUntil?: string;
    };
    url: '/api/v1/ads/performance';
};
export type AdsCreativesGetAdsPerformanceErrors = {
    /**
     * The range of days ends before it starts, or spans more days than the endpoint counts. | The request does not match what the endpoint takes: `issues` lists what was wrong, each with its place in the request (`path`, `query`, `headers` or `body`, then the field), and `field` names the first. Reading may stop at the first problem. Nothing was done.
     */
    400: InvalidDateRangeEncoded | InvalidRequestEncoded;
    /**
     * Send an API key as a bearer token, or sign in: the request has no valid credentials.
     */
    401: UnauthenticatedEncoded;
    /**
     * The credentials are valid but do not allow this: `permission` names what the caller's role, key or token lacks, or `reason` says why.
     */
    403: ForbiddenEncoded;
    /**
     * No workspace has this id, or you are not a member of it: both are answered alike. Check the `Peal-Workspace` header. | The workspace has no connected ad account with this id. | No campaign, ad set, ad, creative, audience, lead form, or alert has this id.
     */
    404: WorkspaceNotFoundEncoded | AdAccountNotFoundEncoded | AdObjectNotFoundEncoded;
    /**
     * The ad account's sign-in token was rejected by its ad network. A member must reconnect the ad account.
     */
    409: AdReconnectNeededEncoded;
    /**
     * The ad network refused the request with a coded error (`networkCode`). Nothing was spent. | This ad network does not support the requested operation.
     */
    422: AdNetworkRefusedEncoded | AdOperationUnsupportedEncoded;
    /**
     * The key or application sent more requests this minute than it may: wait `retryAfterSeconds` (the `Retry-After` header), then send again. Nothing was done. `RateLimit-Limit`, `RateLimit-Remaining` and `RateLimit-Reset` on every answer say where the caller stands.
     */
    429: RateLimitedEncoded;
    /**
     * The ad network is temporarily unavailable or rate-limited. Retry later under the same Idempotency-Key.
     */
    503: AdNetworkUnavailableEncoded;
};
export type AdsCreativesGetAdsPerformanceError = AdsCreativesGetAdsPerformanceErrors[keyof AdsCreativesGetAdsPerformanceErrors];
export type AdsCreativesGetAdsPerformanceResponses = {
    /**
     * Account-wide KPI performance summary with top campaigns and optional comparison.
     */
    200: AdsPerformance;
};
export type AdsCreativesGetAdsPerformanceResponse = AdsCreativesGetAdsPerformanceResponses[keyof AdsCreativesGetAdsPerformanceResponses];
export type AdsCreativesGetAdsTimelineData = {
    body?: never;
    headers?: {
        /**
         * The workspace the request acts in. An API key acts in its own workspace, so it may leave this out.
         */
        'peal-workspace'?: string;
    };
    path?: never;
    query: {
        /**
         * The connected ad account id (`<network>:<id>@<workspaceId>`).
         */
        adAccountId: string;
        /**
         * A calendar day (`YYYY-MM-DD`) in the ad account's own time zone.
         */
        since: string;
        /**
         * A calendar day (`YYYY-MM-DD`) in the ad account's own time zone.
         */
        until: string;
        granularity?: 'day' | 'week' | 'month';
        objectId?: string;
    };
    url: '/api/v1/ads/timeline';
};
export type AdsCreativesGetAdsTimelineErrors = {
    /**
     * The range of days ends before it starts, or spans more days than the endpoint counts. | The request does not match what the endpoint takes: `issues` lists what was wrong, each with its place in the request (`path`, `query`, `headers` or `body`, then the field), and `field` names the first. Reading may stop at the first problem. Nothing was done.
     */
    400: InvalidDateRangeEncoded | InvalidRequestEncoded;
    /**
     * Send an API key as a bearer token, or sign in: the request has no valid credentials.
     */
    401: UnauthenticatedEncoded;
    /**
     * The credentials are valid but do not allow this: `permission` names what the caller's role, key or token lacks, or `reason` says why.
     */
    403: ForbiddenEncoded;
    /**
     * No workspace has this id, or you are not a member of it: both are answered alike. Check the `Peal-Workspace` header. | The workspace has no connected ad account with this id. | No campaign, ad set, ad, creative, audience, lead form, or alert has this id.
     */
    404: WorkspaceNotFoundEncoded | AdAccountNotFoundEncoded | AdObjectNotFoundEncoded;
    /**
     * The ad account's sign-in token was rejected by its ad network. A member must reconnect the ad account.
     */
    409: AdReconnectNeededEncoded;
    /**
     * The ad network refused the request with a coded error (`networkCode`). Nothing was spent. | This ad network does not support the requested operation.
     */
    422: AdNetworkRefusedEncoded | AdOperationUnsupportedEncoded;
    /**
     * The key or application sent more requests this minute than it may: wait `retryAfterSeconds` (the `Retry-After` header), then send again. Nothing was done. `RateLimit-Limit`, `RateLimit-Remaining` and `RateLimit-Reset` on every answer say where the caller stands.
     */
    429: RateLimitedEncoded;
    /**
     * The ad network is temporarily unavailable or rate-limited. Retry later under the same Idempotency-Key.
     */
    503: AdNetworkUnavailableEncoded;
};
export type AdsCreativesGetAdsTimelineError = AdsCreativesGetAdsTimelineErrors[keyof AdsCreativesGetAdsTimelineErrors];
export type AdsCreativesGetAdsTimelineResponses = {
    /**
     * Chronological ad spend and performance time series.
     */
    200: AdsTimeline;
};
export type AdsCreativesGetAdsTimelineResponse = AdsCreativesGetAdsTimelineResponses[keyof AdsCreativesGetAdsTimelineResponses];
export type AdsCreativesQueryAdsInsightsData = {
    body?: never;
    headers?: {
        /**
         * The workspace the request acts in. An API key acts in its own workspace, so it may leave this out.
         */
        'peal-workspace'?: string;
    };
    path?: never;
    query: {
        /**
         * The connected ad account id (`<network>:<id>@<workspaceId>`).
         */
        adAccountId: string;
        level?: 'account' | 'campaign' | 'adSet' | 'ad';
        /**
         * A calendar day (`YYYY-MM-DD`) in the ad account's own time zone.
         */
        since: string;
        /**
         * A calendar day (`YYYY-MM-DD`) in the ad account's own time zone.
         */
        until: string;
        breakdowns?: string;
        timeIncrement?: '1' | 'all_days' | 'monthly';
        limit?: string;
    };
    url: '/api/v1/ads/insights';
};
export type AdsCreativesQueryAdsInsightsErrors = {
    /**
     * The range of days ends before it starts, or spans more days than the endpoint counts. | The request does not match what the endpoint takes: `issues` lists what was wrong, each with its place in the request (`path`, `query`, `headers` or `body`, then the field), and `field` names the first. Reading may stop at the first problem. Nothing was done.
     */
    400: InvalidDateRangeEncoded | InvalidRequestEncoded;
    /**
     * Send an API key as a bearer token, or sign in: the request has no valid credentials.
     */
    401: UnauthenticatedEncoded;
    /**
     * The credentials are valid but do not allow this: `permission` names what the caller's role, key or token lacks, or `reason` says why.
     */
    403: ForbiddenEncoded;
    /**
     * No workspace has this id, or you are not a member of it: both are answered alike. Check the `Peal-Workspace` header. | The workspace has no connected ad account with this id. | No campaign, ad set, ad, creative, audience, lead form, or alert has this id.
     */
    404: WorkspaceNotFoundEncoded | AdAccountNotFoundEncoded | AdObjectNotFoundEncoded;
    /**
     * The ad account's sign-in token was rejected by its ad network. A member must reconnect the ad account.
     */
    409: AdReconnectNeededEncoded;
    /**
     * The ad network refused the request with a coded error (`networkCode`). Nothing was spent. | This ad network does not support the requested operation.
     */
    422: AdNetworkRefusedEncoded | AdOperationUnsupportedEncoded;
    /**
     * The key or application sent more requests this minute than it may: wait `retryAfterSeconds` (the `Retry-After` header), then send again. Nothing was done. `RateLimit-Limit`, `RateLimit-Remaining` and `RateLimit-Reset` on every answer say where the caller stands.
     */
    429: RateLimitedEncoded;
    /**
     * The ad network is temporarily unavailable or rate-limited. Retry later under the same Idempotency-Key.
     */
    503: AdNetworkUnavailableEncoded;
};
export type AdsCreativesQueryAdsInsightsError = AdsCreativesQueryAdsInsightsErrors[keyof AdsCreativesQueryAdsInsightsErrors];
export type AdsCreativesQueryAdsInsightsResponses = {
    /**
     * Live insights query answer from the ad network.
     */
    200: AdsInsightsQueryResult;
};
export type AdsCreativesQueryAdsInsightsResponse = AdsCreativesQueryAdsInsightsResponses[keyof AdsCreativesQueryAdsInsightsResponses];
export type AdsCreativesCreateAdsReportData = {
    body: CreateAdsReport;
    headers?: {
        /**
         * The workspace the request acts in. An API key acts in its own workspace, so it may leave this out.
         */
        'peal-workspace'?: string;
        /**
         * Any string of 1 to 255 characters the client draws once per change it means to make. Sent again with the same request within 30 days, the change applies once and the first answer comes back; sent with another request, it is refused (`idempotency_key_reused`) where the request creates something. The webhooks routes differ, as their descriptions say: a create under a key that made an endpoint is refused (`webhook_already_created`), with no expiry, since a secret is never shown twice; a rotation draws a new secret each time; a change applies again alike.
         */
        'idempotency-key'?: string;
    };
    path?: never;
    query?: never;
    url: '/api/v1/ads/reports';
};
export type AdsCreativesCreateAdsReportErrors = {
    /**
     * The range of days ends before it starts, or spans more days than the endpoint counts. | The request does not match what the endpoint takes: `issues` lists what was wrong, each with its place in the request (`path`, `query`, `headers` or `body`, then the field), and `field` names the first. Reading may stop at the first problem. Nothing was done.
     */
    400: InvalidDateRangeEncoded | InvalidRequestEncoded;
    /**
     * Send an API key as a bearer token, or sign in: the request has no valid credentials.
     */
    401: UnauthenticatedEncoded;
    /**
     * The credentials are valid but do not allow this: `permission` names what the caller's role, key or token lacks, or `reason` says why.
     */
    403: ForbiddenEncoded;
    /**
     * No workspace has this id, or you are not a member of it: both are answered alike. Check the `Peal-Workspace` header. | The workspace has no connected ad account with this id. | No campaign, ad set, ad, creative, audience, lead form, or alert has this id.
     */
    404: WorkspaceNotFoundEncoded | AdAccountNotFoundEncoded | AdObjectNotFoundEncoded;
    /**
     * The ad account's sign-in token was rejected by its ad network. A member must reconnect the ad account.
     */
    409: AdReconnectNeededEncoded;
    /**
     * The ad network refused the request with a coded error (`networkCode`). Nothing was spent. | This ad network does not support the requested operation.
     */
    422: AdNetworkRefusedEncoded | AdOperationUnsupportedEncoded;
    /**
     * The key or application sent more requests this minute than it may: wait `retryAfterSeconds` (the `Retry-After` header), then send again. Nothing was done. `RateLimit-Limit`, `RateLimit-Remaining` and `RateLimit-Reset` on every answer say where the caller stands.
     */
    429: RateLimitedEncoded;
    /**
     * The ad network is temporarily unavailable or rate-limited. Retry later under the same Idempotency-Key.
     */
    503: AdNetworkUnavailableEncoded;
};
export type AdsCreativesCreateAdsReportError = AdsCreativesCreateAdsReportErrors[keyof AdsCreativesCreateAdsReportErrors];
export type AdsCreativesCreateAdsReportResponses = {
    /**
     * Status and (when completed) rows of an asynchronous ad insights report.
     */
    200: AdsReport;
};
export type AdsCreativesCreateAdsReportResponse = AdsCreativesCreateAdsReportResponses[keyof AdsCreativesCreateAdsReportResponses];
export type AdsCreativesGetAdsReportData = {
    body?: never;
    headers?: {
        /**
         * The workspace the request acts in. An API key acts in its own workspace, so it may leave this out.
         */
        'peal-workspace'?: string;
    };
    path: {
        /**
         * The asynchronous report job id.
         */
        reportId: string;
    };
    query: {
        /**
         * The connected ad account id (`<network>:<id>@<workspaceId>`).
         */
        adAccountId: string;
    };
    url: '/api/v1/ads/reports/{reportId}';
};
export type AdsCreativesGetAdsReportErrors = {
    /**
     * The request does not match what the endpoint takes: `issues` lists what was wrong, each with its place in the request (`path`, `query`, `headers` or `body`, then the field), and `field` names the first. Reading may stop at the first problem. Nothing was done.
     */
    400: InvalidRequestEncoded;
    /**
     * Send an API key as a bearer token, or sign in: the request has no valid credentials.
     */
    401: UnauthenticatedEncoded;
    /**
     * The credentials are valid but do not allow this: `permission` names what the caller's role, key or token lacks, or `reason` says why.
     */
    403: ForbiddenEncoded;
    /**
     * No workspace has this id, or you are not a member of it: both are answered alike. Check the `Peal-Workspace` header. | The workspace has no connected ad account with this id. | No campaign, ad set, ad, creative, audience, lead form, or alert has this id.
     */
    404: WorkspaceNotFoundEncoded | AdAccountNotFoundEncoded | AdObjectNotFoundEncoded;
    /**
     * The ad account's sign-in token was rejected by its ad network. A member must reconnect the ad account.
     */
    409: AdReconnectNeededEncoded;
    /**
     * The ad network refused the request with a coded error (`networkCode`). Nothing was spent. | This ad network does not support the requested operation.
     */
    422: AdNetworkRefusedEncoded | AdOperationUnsupportedEncoded;
    /**
     * The key or application sent more requests this minute than it may: wait `retryAfterSeconds` (the `Retry-After` header), then send again. Nothing was done. `RateLimit-Limit`, `RateLimit-Remaining` and `RateLimit-Reset` on every answer say where the caller stands.
     */
    429: RateLimitedEncoded;
    /**
     * The ad network is temporarily unavailable or rate-limited. Retry later under the same Idempotency-Key.
     */
    503: AdNetworkUnavailableEncoded;
};
export type AdsCreativesGetAdsReportError = AdsCreativesGetAdsReportErrors[keyof AdsCreativesGetAdsReportErrors];
export type AdsCreativesGetAdsReportResponses = {
    /**
     * Status and (when completed) rows of an asynchronous ad insights report.
     */
    200: AdsReport;
};
export type AdsCreativesGetAdsReportResponse = AdsCreativesGetAdsReportResponses[keyof AdsCreativesGetAdsReportResponses];
export type AdsCreativesListStagedChangesData = {
    body?: never;
    headers?: {
        /**
         * The workspace the request acts in. An API key acts in its own workspace, so it may leave this out.
         */
        'peal-workspace'?: string;
    };
    path?: never;
    query?: {
        adAccountId?: string;
        status?: StagedChangeStatus;
    };
    url: '/api/v1/ads/changes';
};
export type AdsCreativesListStagedChangesErrors = {
    /**
     * The request does not match what the endpoint takes: `issues` lists what was wrong, each with its place in the request (`path`, `query`, `headers` or `body`, then the field), and `field` names the first. Reading may stop at the first problem. Nothing was done.
     */
    400: InvalidRequestEncoded;
    /**
     * Send an API key as a bearer token, or sign in: the request has no valid credentials.
     */
    401: UnauthenticatedEncoded;
    /**
     * The credentials are valid but do not allow this: `permission` names what the caller's role, key or token lacks, or `reason` says why.
     */
    403: ForbiddenEncoded;
    /**
     * No workspace has this id, or you are not a member of it: both are answered alike. Check the `Peal-Workspace` header. | The workspace has no connected ad account with this id.
     */
    404: WorkspaceNotFoundEncoded | AdAccountNotFoundEncoded;
    /**
     * The key or application sent more requests this minute than it may: wait `retryAfterSeconds` (the `Retry-After` header), then send again. Nothing was done. `RateLimit-Limit`, `RateLimit-Remaining` and `RateLimit-Reset` on every answer say where the caller stands.
     */
    429: RateLimitedEncoded;
};
export type AdsCreativesListStagedChangesError = AdsCreativesListStagedChangesErrors[keyof AdsCreativesListStagedChangesErrors];
export type AdsCreativesListStagedChangesResponses = {
    /**
     * Staged ad changes in the workspace.
     */
    200: StagedChangeList;
};
export type AdsCreativesListStagedChangesResponse = AdsCreativesListStagedChangesResponses[keyof AdsCreativesListStagedChangesResponses];
export type AdsCreativesCreateStagedChangeData = {
    body: CreateStagedChange;
    headers?: {
        /**
         * The workspace the request acts in. An API key acts in its own workspace, so it may leave this out.
         */
        'peal-workspace'?: string;
        /**
         * Any string of 1 to 255 characters the client draws once per change it means to make. Sent again with the same request within 30 days, the change applies once and the first answer comes back; sent with another request, it is refused (`idempotency_key_reused`) where the request creates something. The webhooks routes differ, as their descriptions say: a create under a key that made an endpoint is refused (`webhook_already_created`), with no expiry, since a secret is never shown twice; a rotation draws a new secret each time; a change applies again alike.
         */
        'idempotency-key'?: string;
    };
    path?: never;
    query?: never;
    url: '/api/v1/ads/changes';
};
export type AdsCreativesCreateStagedChangeErrors = {
    /**
     * The request does not match what the endpoint takes: `issues` lists what was wrong, each with its place in the request (`path`, `query`, `headers` or `body`, then the field), and `field` names the first. Reading may stop at the first problem. Nothing was done.
     */
    400: InvalidRequestEncoded;
    /**
     * Send an API key as a bearer token, or sign in: the request has no valid credentials.
     */
    401: UnauthenticatedEncoded;
    /**
     * The credentials are valid but do not allow this: `permission` names what the caller's role, key or token lacks, or `reason` says why.
     */
    403: ForbiddenEncoded;
    /**
     * No workspace has this id, or you are not a member of it: both are answered alike. Check the `Peal-Workspace` header. | The workspace has no connected ad account with this id.
     */
    404: WorkspaceNotFoundEncoded | AdAccountNotFoundEncoded;
    /**
     * The key or application sent more requests this minute than it may: wait `retryAfterSeconds` (the `Retry-After` header), then send again. Nothing was done. `RateLimit-Limit`, `RateLimit-Remaining` and `RateLimit-Reset` on every answer say where the caller stands.
     */
    429: RateLimitedEncoded;
};
export type AdsCreativesCreateStagedChangeError = AdsCreativesCreateStagedChangeErrors[keyof AdsCreativesCreateStagedChangeErrors];
export type AdsCreativesCreateStagedChangeResponses = {
    /**
     * A proposed ad mutation staged for human-in-the-loop review before committing spend or touching the ad network.
     */
    200: StagedChange;
};
export type AdsCreativesCreateStagedChangeResponse = AdsCreativesCreateStagedChangeResponses[keyof AdsCreativesCreateStagedChangeResponses];
export type AdsCreativesDeleteStagedChangeData = {
    body?: never;
    headers?: {
        /**
         * The workspace the request acts in. An API key acts in its own workspace, so it may leave this out.
         */
        'peal-workspace'?: string;
        /**
         * Any string of 1 to 255 characters the client draws once per change it means to make. Sent again with the same request within 30 days, the change applies once and the first answer comes back; sent with another request, it is refused (`idempotency_key_reused`) where the request creates something. The webhooks routes differ, as their descriptions say: a create under a key that made an endpoint is refused (`webhook_already_created`), with no expiry, since a secret is never shown twice; a rotation draws a new secret each time; a change applies again alike.
         */
        'idempotency-key'?: string;
    };
    path: {
        /**
         * The staged change id.
         */
        changeId: string;
    };
    query?: never;
    url: '/api/v1/ads/changes/{changeId}';
};
export type AdsCreativesDeleteStagedChangeErrors = {
    /**
     * The request does not match what the endpoint takes: `issues` lists what was wrong, each with its place in the request (`path`, `query`, `headers` or `body`, then the field), and `field` names the first. Reading may stop at the first problem. Nothing was done.
     */
    400: InvalidRequestEncoded;
    /**
     * Send an API key as a bearer token, or sign in: the request has no valid credentials.
     */
    401: UnauthenticatedEncoded;
    /**
     * The credentials are valid but do not allow this: `permission` names what the caller's role, key or token lacks, or `reason` says why.
     */
    403: ForbiddenEncoded;
    /**
     * No workspace has this id, or you are not a member of it: both are answered alike. Check the `Peal-Workspace` header. | No campaign, ad set, ad, creative, audience, lead form, or alert has this id.
     */
    404: WorkspaceNotFoundEncoded | AdObjectNotFoundEncoded;
    /**
     * The key or application sent more requests this minute than it may: wait `retryAfterSeconds` (the `Retry-After` header), then send again. Nothing was done. `RateLimit-Limit`, `RateLimit-Remaining` and `RateLimit-Reset` on every answer say where the caller stands.
     */
    429: RateLimitedEncoded;
};
export type AdsCreativesDeleteStagedChangeError = AdsCreativesDeleteStagedChangeErrors[keyof AdsCreativesDeleteStagedChangeErrors];
export type AdsCreativesDeleteStagedChangeResponses = {
    /**
     * <No Content>
     */
    204: void;
};
export type AdsCreativesDeleteStagedChangeResponse = AdsCreativesDeleteStagedChangeResponses[keyof AdsCreativesDeleteStagedChangeResponses];
export type AdsCreativesGetStagedChangeData = {
    body?: never;
    headers?: {
        /**
         * The workspace the request acts in. An API key acts in its own workspace, so it may leave this out.
         */
        'peal-workspace'?: string;
    };
    path: {
        /**
         * The staged change id.
         */
        changeId: string;
    };
    query?: never;
    url: '/api/v1/ads/changes/{changeId}';
};
export type AdsCreativesGetStagedChangeErrors = {
    /**
     * The request does not match what the endpoint takes: `issues` lists what was wrong, each with its place in the request (`path`, `query`, `headers` or `body`, then the field), and `field` names the first. Reading may stop at the first problem. Nothing was done.
     */
    400: InvalidRequestEncoded;
    /**
     * Send an API key as a bearer token, or sign in: the request has no valid credentials.
     */
    401: UnauthenticatedEncoded;
    /**
     * The credentials are valid but do not allow this: `permission` names what the caller's role, key or token lacks, or `reason` says why.
     */
    403: ForbiddenEncoded;
    /**
     * No workspace has this id, or you are not a member of it: both are answered alike. Check the `Peal-Workspace` header. | No campaign, ad set, ad, creative, audience, lead form, or alert has this id.
     */
    404: WorkspaceNotFoundEncoded | AdObjectNotFoundEncoded;
    /**
     * The key or application sent more requests this minute than it may: wait `retryAfterSeconds` (the `Retry-After` header), then send again. Nothing was done. `RateLimit-Limit`, `RateLimit-Remaining` and `RateLimit-Reset` on every answer say where the caller stands.
     */
    429: RateLimitedEncoded;
};
export type AdsCreativesGetStagedChangeError = AdsCreativesGetStagedChangeErrors[keyof AdsCreativesGetStagedChangeErrors];
export type AdsCreativesGetStagedChangeResponses = {
    /**
     * A proposed ad mutation staged for human-in-the-loop review before committing spend or touching the ad network.
     */
    200: StagedChange;
};
export type AdsCreativesGetStagedChangeResponse = AdsCreativesGetStagedChangeResponses[keyof AdsCreativesGetStagedChangeResponses];
export type AdsCreativesUpdateStagedChangeData = {
    body: UpdateStagedChange;
    headers?: {
        /**
         * The workspace the request acts in. An API key acts in its own workspace, so it may leave this out.
         */
        'peal-workspace'?: string;
        /**
         * Any string of 1 to 255 characters the client draws once per change it means to make. Sent again with the same request within 30 days, the change applies once and the first answer comes back; sent with another request, it is refused (`idempotency_key_reused`) where the request creates something. The webhooks routes differ, as their descriptions say: a create under a key that made an endpoint is refused (`webhook_already_created`), with no expiry, since a secret is never shown twice; a rotation draws a new secret each time; a change applies again alike.
         */
        'idempotency-key'?: string;
    };
    path: {
        /**
         * The staged change id.
         */
        changeId: string;
    };
    query?: never;
    url: '/api/v1/ads/changes/{changeId}';
};
export type AdsCreativesUpdateStagedChangeErrors = {
    /**
     * The request does not match what the endpoint takes: `issues` lists what was wrong, each with its place in the request (`path`, `query`, `headers` or `body`, then the field), and `field` names the first. Reading may stop at the first problem. Nothing was done.
     */
    400: InvalidRequestEncoded;
    /**
     * Send an API key as a bearer token, or sign in: the request has no valid credentials.
     */
    401: UnauthenticatedEncoded;
    /**
     * The credentials are valid but do not allow this: `permission` names what the caller's role, key or token lacks, or `reason` says why.
     */
    403: ForbiddenEncoded;
    /**
     * No workspace has this id, or you are not a member of it: both are answered alike. Check the `Peal-Workspace` header. | No campaign, ad set, ad, creative, audience, lead form, or alert has this id.
     */
    404: WorkspaceNotFoundEncoded | AdObjectNotFoundEncoded;
    /**
     * The key or application sent more requests this minute than it may: wait `retryAfterSeconds` (the `Retry-After` header), then send again. Nothing was done. `RateLimit-Limit`, `RateLimit-Remaining` and `RateLimit-Reset` on every answer say where the caller stands.
     */
    429: RateLimitedEncoded;
};
export type AdsCreativesUpdateStagedChangeError = AdsCreativesUpdateStagedChangeErrors[keyof AdsCreativesUpdateStagedChangeErrors];
export type AdsCreativesUpdateStagedChangeResponses = {
    /**
     * A proposed ad mutation staged for human-in-the-loop review before committing spend or touching the ad network.
     */
    200: StagedChange;
};
export type AdsCreativesUpdateStagedChangeResponse = AdsCreativesUpdateStagedChangeResponses[keyof AdsCreativesUpdateStagedChangeResponses];
export type AdsCreativesConfirmStagedChangeData = {
    body?: never;
    headers?: {
        /**
         * The workspace the request acts in. An API key acts in its own workspace, so it may leave this out.
         */
        'peal-workspace'?: string;
        /**
         * Any string of 1 to 255 characters the client draws once per change it means to make. Sent again with the same request within 30 days, the change applies once and the first answer comes back; sent with another request, it is refused (`idempotency_key_reused`) where the request creates something. The webhooks routes differ, as their descriptions say: a create under a key that made an endpoint is refused (`webhook_already_created`), with no expiry, since a secret is never shown twice; a rotation draws a new secret each time; a change applies again alike.
         */
        'idempotency-key'?: string;
    };
    path: {
        /**
         * The staged change id.
         */
        changeId: string;
    };
    query?: never;
    url: '/api/v1/ads/changes/{changeId}/confirm';
};
export type AdsCreativesConfirmStagedChangeErrors = {
    /**
     * The request does not match what the endpoint takes: `issues` lists what was wrong, each with its place in the request (`path`, `query`, `headers` or `body`, then the field), and `field` names the first. Reading may stop at the first problem. Nothing was done.
     */
    400: InvalidRequestEncoded;
    /**
     * Send an API key as a bearer token, or sign in: the request has no valid credentials.
     */
    401: UnauthenticatedEncoded;
    /**
     * The workspace's managed ads meter is paused for this month: `reason` says why and `resetsAt` says when the month resets. Nothing was reserved.
     */
    402: ManagedAdsLimitReachedEncoded;
    /**
     * The credentials are valid but do not allow this: `permission` names what the caller's role, key or token lacks, or `reason` says why.
     */
    403: ForbiddenEncoded;
    /**
     * No workspace has this id, or you are not a member of it: both are answered alike. Check the `Peal-Workspace` header. | The workspace has no connected ad account with this id. | No campaign, ad set, ad, creative, audience, lead form, or alert has this id.
     */
    404: WorkspaceNotFoundEncoded | AdAccountNotFoundEncoded | AdObjectNotFoundEncoded;
    /**
     * The ad account's sign-in token was rejected by its ad network. A member must reconnect the ad account. | The `Idempotency-Key` was sent before with another request: nothing was made. Send a new request under a new key. | This server does not spend on this ad network: its operator has not turned spending on for it, or the network is read only. | The ad network does not let this ad account run ads now (`status`). Resolve the issue at the network first. | No owner has allowed this ad account to spend through Peal. An owner must set a monthly spending ceiling first. | Another workspace holds this ad account's spending at the network. Its owner must stop spending there first. | The boost would exceed the ad account's monthly spending ceiling in `month`: `committed` is already counted there and `requested` is what this boost asks. | This boost id already names another boost. Use a new boost id.
     */
    409: AdReconnectNeededEncoded | IdempotencyKeyReusedEncoded | SpendingUnavailableEncoded | AccountUnusableEncoded | SpendingOffEncoded | HeldElsewhereEncoded | CeilingExceededEncoded | BoostExistsEncoded;
    /**
     * The ad network refused the request with a coded error (`networkCode`). Nothing was spent. | This ad network does not support the requested operation. | The amount is not in the ad account's currency (`expected`): amounts of two currencies are never converted. | The boost breaks Peal's rules: `violations` lists each broken rule. Nothing was committed.
     */
    422: AdNetworkRefusedEncoded | AdOperationUnsupportedEncoded | CurrencyMismatchEncoded | InvalidBoostEncoded;
    /**
     * The key or application sent more requests this minute than it may: wait `retryAfterSeconds` (the `Retry-After` header), then send again. Nothing was done. `RateLimit-Limit`, `RateLimit-Remaining` and `RateLimit-Reset` on every answer say where the caller stands.
     */
    429: RateLimitedEncoded;
    /**
     * The ad network is temporarily unavailable or rate-limited. Retry later under the same Idempotency-Key.
     */
    503: AdNetworkUnavailableEncoded;
};
export type AdsCreativesConfirmStagedChangeError = AdsCreativesConfirmStagedChangeErrors[keyof AdsCreativesConfirmStagedChangeErrors];
export type AdsCreativesConfirmStagedChangeResponses = {
    /**
     * A proposed ad mutation staged for human-in-the-loop review before committing spend or touching the ad network.
     */
    200: StagedChange;
};
export type AdsCreativesConfirmStagedChangeResponse = AdsCreativesConfirmStagedChangeResponses[keyof AdsCreativesConfirmStagedChangeResponses];
export type AdsCreativesRestageChangeData = {
    body?: never;
    headers?: {
        /**
         * The workspace the request acts in. An API key acts in its own workspace, so it may leave this out.
         */
        'peal-workspace'?: string;
        /**
         * Any string of 1 to 255 characters the client draws once per change it means to make. Sent again with the same request within 30 days, the change applies once and the first answer comes back; sent with another request, it is refused (`idempotency_key_reused`) where the request creates something. The webhooks routes differ, as their descriptions say: a create under a key that made an endpoint is refused (`webhook_already_created`), with no expiry, since a secret is never shown twice; a rotation draws a new secret each time; a change applies again alike.
         */
        'idempotency-key'?: string;
    };
    path: {
        /**
         * The staged change id.
         */
        changeId: string;
    };
    query?: never;
    url: '/api/v1/ads/changes/{changeId}/restage';
};
export type AdsCreativesRestageChangeErrors = {
    /**
     * The request does not match what the endpoint takes: `issues` lists what was wrong, each with its place in the request (`path`, `query`, `headers` or `body`, then the field), and `field` names the first. Reading may stop at the first problem. Nothing was done.
     */
    400: InvalidRequestEncoded;
    /**
     * Send an API key as a bearer token, or sign in: the request has no valid credentials.
     */
    401: UnauthenticatedEncoded;
    /**
     * The credentials are valid but do not allow this: `permission` names what the caller's role, key or token lacks, or `reason` says why.
     */
    403: ForbiddenEncoded;
    /**
     * No workspace has this id, or you are not a member of it: both are answered alike. Check the `Peal-Workspace` header. | No campaign, ad set, ad, creative, audience, lead form, or alert has this id.
     */
    404: WorkspaceNotFoundEncoded | AdObjectNotFoundEncoded;
    /**
     * The key or application sent more requests this minute than it may: wait `retryAfterSeconds` (the `Retry-After` header), then send again. Nothing was done. `RateLimit-Limit`, `RateLimit-Remaining` and `RateLimit-Reset` on every answer say where the caller stands.
     */
    429: RateLimitedEncoded;
};
export type AdsCreativesRestageChangeError = AdsCreativesRestageChangeErrors[keyof AdsCreativesRestageChangeErrors];
export type AdsCreativesRestageChangeResponses = {
    /**
     * A proposed ad mutation staged for human-in-the-loop review before committing spend or touching the ad network.
     */
    200: StagedChange;
};
export type AdsCreativesRestageChangeResponse = AdsCreativesRestageChangeResponses[keyof AdsCreativesRestageChangeResponses];
export type AdsCreativesGetAdPreviewData = {
    body?: never;
    headers?: {
        /**
         * The workspace the request acts in. An API key acts in its own workspace, so it may leave this out.
         */
        'peal-workspace'?: string;
    };
    path: {
        /**
         * The ad id at the ad network.
         */
        adId: string;
    };
    query: {
        /**
         * The connected ad account id (`<network>:<id>@<workspaceId>`).
         */
        adAccountId: string;
        format?: AdPreviewFormat;
    };
    url: '/api/v1/ads/{adId}/preview';
};
export type AdsCreativesGetAdPreviewErrors = {
    /**
     * The request does not match what the endpoint takes: `issues` lists what was wrong, each with its place in the request (`path`, `query`, `headers` or `body`, then the field), and `field` names the first. Reading may stop at the first problem. Nothing was done.
     */
    400: InvalidRequestEncoded;
    /**
     * Send an API key as a bearer token, or sign in: the request has no valid credentials.
     */
    401: UnauthenticatedEncoded;
    /**
     * The credentials are valid but do not allow this: `permission` names what the caller's role, key or token lacks, or `reason` says why.
     */
    403: ForbiddenEncoded;
    /**
     * No workspace has this id, or you are not a member of it: both are answered alike. Check the `Peal-Workspace` header. | The workspace has no connected ad account with this id. | No campaign, ad set, ad, creative, audience, lead form, or alert has this id.
     */
    404: WorkspaceNotFoundEncoded | AdAccountNotFoundEncoded | AdObjectNotFoundEncoded;
    /**
     * The ad account's sign-in token was rejected by its ad network. A member must reconnect the ad account.
     */
    409: AdReconnectNeededEncoded;
    /**
     * The ad network refused the request with a coded error (`networkCode`). Nothing was spent. | This ad network does not support the requested operation.
     */
    422: AdNetworkRefusedEncoded | AdOperationUnsupportedEncoded;
    /**
     * The key or application sent more requests this minute than it may: wait `retryAfterSeconds` (the `Retry-After` header), then send again. Nothing was done. `RateLimit-Limit`, `RateLimit-Remaining` and `RateLimit-Reset` on every answer say where the caller stands.
     */
    429: RateLimitedEncoded;
    /**
     * The ad network is temporarily unavailable or rate-limited. Retry later under the same Idempotency-Key.
     */
    503: AdNetworkUnavailableEncoded;
};
export type AdsCreativesGetAdPreviewError = AdsCreativesGetAdPreviewErrors[keyof AdsCreativesGetAdPreviewErrors];
export type AdsCreativesGetAdPreviewResponses = {
    /**
     * Rendered ad preview markup or shareable URL for the requested format.
     */
    200: AdPreview;
};
export type AdsCreativesGetAdPreviewResponse = AdsCreativesGetAdPreviewResponses[keyof AdsCreativesGetAdPreviewResponses];
export type AdsCreativesGetAdAnalyticsData = {
    body?: never;
    headers?: {
        /**
         * The workspace the request acts in. An API key acts in its own workspace, so it may leave this out.
         */
        'peal-workspace'?: string;
    };
    path: {
        /**
         * The ad id at the ad network.
         */
        adId: string;
    };
    query: {
        /**
         * The connected ad account id (`<network>:<id>@<workspaceId>`).
         */
        adAccountId: string;
        /**
         * A calendar day (`YYYY-MM-DD`) in the ad account's own time zone.
         */
        since: string;
        /**
         * A calendar day (`YYYY-MM-DD`) in the ad account's own time zone.
         */
        until: string;
        /**
         * Comma-separated breakdown dimensions (`age,gender,country,publisher_platform,device_platform,region`).
         */
        breakdowns?: string;
        timeIncrement?: '1' | 'all_days' | 'monthly';
    };
    url: '/api/v1/ads/{adId}/analytics';
};
export type AdsCreativesGetAdAnalyticsErrors = {
    /**
     * The range of days ends before it starts, or spans more days than the endpoint counts. | The request does not match what the endpoint takes: `issues` lists what was wrong, each with its place in the request (`path`, `query`, `headers` or `body`, then the field), and `field` names the first. Reading may stop at the first problem. Nothing was done.
     */
    400: InvalidDateRangeEncoded | InvalidRequestEncoded;
    /**
     * Send an API key as a bearer token, or sign in: the request has no valid credentials.
     */
    401: UnauthenticatedEncoded;
    /**
     * The credentials are valid but do not allow this: `permission` names what the caller's role, key or token lacks, or `reason` says why.
     */
    403: ForbiddenEncoded;
    /**
     * No workspace has this id, or you are not a member of it: both are answered alike. Check the `Peal-Workspace` header. | The workspace has no connected ad account with this id. | No campaign, ad set, ad, creative, audience, lead form, or alert has this id.
     */
    404: WorkspaceNotFoundEncoded | AdAccountNotFoundEncoded | AdObjectNotFoundEncoded;
    /**
     * The ad account's sign-in token was rejected by its ad network. A member must reconnect the ad account.
     */
    409: AdReconnectNeededEncoded;
    /**
     * The ad network refused the request with a coded error (`networkCode`). Nothing was spent. | This ad network does not support the requested operation.
     */
    422: AdNetworkRefusedEncoded | AdOperationUnsupportedEncoded;
    /**
     * The key or application sent more requests this minute than it may: wait `retryAfterSeconds` (the `Retry-After` header), then send again. Nothing was done. `RateLimit-Limit`, `RateLimit-Remaining` and `RateLimit-Reset` on every answer say where the caller stands.
     */
    429: RateLimitedEncoded;
    /**
     * The ad network is temporarily unavailable or rate-limited. Retry later under the same Idempotency-Key.
     */
    503: AdNetworkUnavailableEncoded;
};
export type AdsCreativesGetAdAnalyticsError = AdsCreativesGetAdAnalyticsErrors[keyof AdsCreativesGetAdAnalyticsErrors];
export type AdsCreativesGetAdAnalyticsResponses = {
    /**
     * Granular analytics with optional demographic or placement breakdowns.
     */
    200: AdAnalytics;
};
export type AdsCreativesGetAdAnalyticsResponse = AdsCreativesGetAdAnalyticsResponses[keyof AdsCreativesGetAdAnalyticsResponses];
export type AdsTargetingSearchInterestsData = {
    body?: never;
    headers?: {
        /**
         * The workspace the request acts in. An API key acts in its own workspace, so it may leave this out.
         */
        'peal-workspace'?: string;
    };
    path?: never;
    query: {
        /**
         * The connected ad account id (`<network>:<id>@<workspaceId>`).
         */
        adAccountId: string;
        q: string;
        limit?: string;
    };
    url: '/api/v1/ads/interests';
};
export type AdsTargetingSearchInterestsErrors = {
    /**
     * The request does not match what the endpoint takes: `issues` lists what was wrong, each with its place in the request (`path`, `query`, `headers` or `body`, then the field), and `field` names the first. Reading may stop at the first problem. Nothing was done.
     */
    400: InvalidRequestEncoded;
    /**
     * Send an API key as a bearer token, or sign in: the request has no valid credentials.
     */
    401: UnauthenticatedEncoded;
    /**
     * The credentials are valid but do not allow this: `permission` names what the caller's role, key or token lacks, or `reason` says why.
     */
    403: ForbiddenEncoded;
    /**
     * No workspace has this id, or you are not a member of it: both are answered alike. Check the `Peal-Workspace` header. | The workspace has no connected ad account with this id. | No campaign, ad set, ad, creative, audience, lead form, or alert has this id.
     */
    404: WorkspaceNotFoundEncoded | AdAccountNotFoundEncoded | AdObjectNotFoundEncoded;
    /**
     * The ad account's sign-in token was rejected by its ad network. A member must reconnect the ad account.
     */
    409: AdReconnectNeededEncoded;
    /**
     * The ad network refused the request with a coded error (`networkCode`). Nothing was spent. | This ad network does not support the requested operation.
     */
    422: AdNetworkRefusedEncoded | AdOperationUnsupportedEncoded;
    /**
     * The key or application sent more requests this minute than it may: wait `retryAfterSeconds` (the `Retry-After` header), then send again. Nothing was done. `RateLimit-Limit`, `RateLimit-Remaining` and `RateLimit-Reset` on every answer say where the caller stands.
     */
    429: RateLimitedEncoded;
    /**
     * The ad network is temporarily unavailable or rate-limited. Retry later under the same Idempotency-Key.
     */
    503: AdNetworkUnavailableEncoded;
};
export type AdsTargetingSearchInterestsError = AdsTargetingSearchInterestsErrors[keyof AdsTargetingSearchInterestsErrors];
export type AdsTargetingSearchInterestsResponses = {
    /**
     * Matching targeting options from an ad network.
     */
    200: AdTargetingSearchResult;
};
export type AdsTargetingSearchInterestsResponse = AdsTargetingSearchInterestsResponses[keyof AdsTargetingSearchInterestsResponses];
export type AdsTargetingSearchTargetingData = {
    body?: never;
    headers?: {
        /**
         * The workspace the request acts in. An API key acts in its own workspace, so it may leave this out.
         */
        'peal-workspace'?: string;
    };
    path?: never;
    query: {
        /**
         * The connected ad account id (`<network>:<id>@<workspaceId>`).
         */
        adAccountId: string;
        q: string;
        type?: AdTargetingOptionType;
        limit?: string;
    };
    url: '/api/v1/ads/targeting/search';
};
export type AdsTargetingSearchTargetingErrors = {
    /**
     * The request does not match what the endpoint takes: `issues` lists what was wrong, each with its place in the request (`path`, `query`, `headers` or `body`, then the field), and `field` names the first. Reading may stop at the first problem. Nothing was done.
     */
    400: InvalidRequestEncoded;
    /**
     * Send an API key as a bearer token, or sign in: the request has no valid credentials.
     */
    401: UnauthenticatedEncoded;
    /**
     * The credentials are valid but do not allow this: `permission` names what the caller's role, key or token lacks, or `reason` says why.
     */
    403: ForbiddenEncoded;
    /**
     * No workspace has this id, or you are not a member of it: both are answered alike. Check the `Peal-Workspace` header. | The workspace has no connected ad account with this id. | No campaign, ad set, ad, creative, audience, lead form, or alert has this id.
     */
    404: WorkspaceNotFoundEncoded | AdAccountNotFoundEncoded | AdObjectNotFoundEncoded;
    /**
     * The ad account's sign-in token was rejected by its ad network. A member must reconnect the ad account.
     */
    409: AdReconnectNeededEncoded;
    /**
     * The ad network refused the request with a coded error (`networkCode`). Nothing was spent. | This ad network does not support the requested operation.
     */
    422: AdNetworkRefusedEncoded | AdOperationUnsupportedEncoded;
    /**
     * The key or application sent more requests this minute than it may: wait `retryAfterSeconds` (the `Retry-After` header), then send again. Nothing was done. `RateLimit-Limit`, `RateLimit-Remaining` and `RateLimit-Reset` on every answer say where the caller stands.
     */
    429: RateLimitedEncoded;
    /**
     * The ad network is temporarily unavailable or rate-limited. Retry later under the same Idempotency-Key.
     */
    503: AdNetworkUnavailableEncoded;
};
export type AdsTargetingSearchTargetingError = AdsTargetingSearchTargetingErrors[keyof AdsTargetingSearchTargetingErrors];
export type AdsTargetingSearchTargetingResponses = {
    /**
     * Matching targeting options from an ad network.
     */
    200: AdTargetingSearchResult;
};
export type AdsTargetingSearchTargetingResponse = AdsTargetingSearchTargetingResponses[keyof AdsTargetingSearchTargetingResponses];
export type AdsTargetingBrowseTargetingData = {
    body?: never;
    headers?: {
        /**
         * The workspace the request acts in. An API key acts in its own workspace, so it may leave this out.
         */
        'peal-workspace'?: string;
    };
    path?: never;
    query: {
        /**
         * The connected ad account id (`<network>:<id>@<workspaceId>`).
         */
        adAccountId: string;
        type?: AdTargetingOptionType;
        limit?: string;
    };
    url: '/api/v1/ads/targeting/browse';
};
export type AdsTargetingBrowseTargetingErrors = {
    /**
     * The request does not match what the endpoint takes: `issues` lists what was wrong, each with its place in the request (`path`, `query`, `headers` or `body`, then the field), and `field` names the first. Reading may stop at the first problem. Nothing was done.
     */
    400: InvalidRequestEncoded;
    /**
     * Send an API key as a bearer token, or sign in: the request has no valid credentials.
     */
    401: UnauthenticatedEncoded;
    /**
     * The credentials are valid but do not allow this: `permission` names what the caller's role, key or token lacks, or `reason` says why.
     */
    403: ForbiddenEncoded;
    /**
     * No workspace has this id, or you are not a member of it: both are answered alike. Check the `Peal-Workspace` header. | The workspace has no connected ad account with this id. | No campaign, ad set, ad, creative, audience, lead form, or alert has this id.
     */
    404: WorkspaceNotFoundEncoded | AdAccountNotFoundEncoded | AdObjectNotFoundEncoded;
    /**
     * The ad account's sign-in token was rejected by its ad network. A member must reconnect the ad account.
     */
    409: AdReconnectNeededEncoded;
    /**
     * The ad network refused the request with a coded error (`networkCode`). Nothing was spent. | This ad network does not support the requested operation.
     */
    422: AdNetworkRefusedEncoded | AdOperationUnsupportedEncoded;
    /**
     * The key or application sent more requests this minute than it may: wait `retryAfterSeconds` (the `Retry-After` header), then send again. Nothing was done. `RateLimit-Limit`, `RateLimit-Remaining` and `RateLimit-Reset` on every answer say where the caller stands.
     */
    429: RateLimitedEncoded;
    /**
     * The ad network is temporarily unavailable or rate-limited. Retry later under the same Idempotency-Key.
     */
    503: AdNetworkUnavailableEncoded;
};
export type AdsTargetingBrowseTargetingError = AdsTargetingBrowseTargetingErrors[keyof AdsTargetingBrowseTargetingErrors];
export type AdsTargetingBrowseTargetingResponses = {
    /**
     * Matching targeting options from an ad network.
     */
    200: AdTargetingSearchResult;
};
export type AdsTargetingBrowseTargetingResponse = AdsTargetingBrowseTargetingResponses[keyof AdsTargetingBrowseTargetingResponses];
export type AdsTargetingEstimateReachData = {
    body: EstimateAdReach;
    headers?: {
        /**
         * The workspace the request acts in. An API key acts in its own workspace, so it may leave this out.
         */
        'peal-workspace'?: string;
        /**
         * Any string of 1 to 255 characters the client draws once per change it means to make. Sent again with the same request within 30 days, the change applies once and the first answer comes back; sent with another request, it is refused (`idempotency_key_reused`) where the request creates something. The webhooks routes differ, as their descriptions say: a create under a key that made an endpoint is refused (`webhook_already_created`), with no expiry, since a secret is never shown twice; a rotation draws a new secret each time; a change applies again alike.
         */
        'idempotency-key'?: string;
    };
    path?: never;
    query?: never;
    url: '/api/v1/ads/targeting/reach-estimate';
};
export type AdsTargetingEstimateReachErrors = {
    /**
     * The request does not match what the endpoint takes: `issues` lists what was wrong, each with its place in the request (`path`, `query`, `headers` or `body`, then the field), and `field` names the first. Reading may stop at the first problem. Nothing was done.
     */
    400: InvalidRequestEncoded;
    /**
     * Send an API key as a bearer token, or sign in: the request has no valid credentials.
     */
    401: UnauthenticatedEncoded;
    /**
     * The credentials are valid but do not allow this: `permission` names what the caller's role, key or token lacks, or `reason` says why.
     */
    403: ForbiddenEncoded;
    /**
     * No workspace has this id, or you are not a member of it: both are answered alike. Check the `Peal-Workspace` header. | The workspace has no connected ad account with this id. | No campaign, ad set, ad, creative, audience, lead form, or alert has this id.
     */
    404: WorkspaceNotFoundEncoded | AdAccountNotFoundEncoded | AdObjectNotFoundEncoded;
    /**
     * The ad account's sign-in token was rejected by its ad network. A member must reconnect the ad account.
     */
    409: AdReconnectNeededEncoded;
    /**
     * The ad network refused the request with a coded error (`networkCode`). Nothing was spent. | This ad network does not support the requested operation.
     */
    422: AdNetworkRefusedEncoded | AdOperationUnsupportedEncoded;
    /**
     * The key or application sent more requests this minute than it may: wait `retryAfterSeconds` (the `Retry-After` header), then send again. Nothing was done. `RateLimit-Limit`, `RateLimit-Remaining` and `RateLimit-Reset` on every answer say where the caller stands.
     */
    429: RateLimitedEncoded;
    /**
     * The ad network is temporarily unavailable or rate-limited. Retry later under the same Idempotency-Key.
     */
    503: AdNetworkUnavailableEncoded;
};
export type AdsTargetingEstimateReachError = AdsTargetingEstimateReachErrors[keyof AdsTargetingEstimateReachErrors];
export type AdsTargetingEstimateReachResponses = {
    /**
     * Estimated reachable users for a targeting specification.
     */
    200: AdReachEstimate;
};
export type AdsTargetingEstimateReachResponse = AdsTargetingEstimateReachResponses[keyof AdsTargetingEstimateReachResponses];
export type AdsTargetingEstimateBidPricingData = {
    body: EstimateAdBidPricing;
    headers?: {
        /**
         * The workspace the request acts in. An API key acts in its own workspace, so it may leave this out.
         */
        'peal-workspace'?: string;
        /**
         * Any string of 1 to 255 characters the client draws once per change it means to make. Sent again with the same request within 30 days, the change applies once and the first answer comes back; sent with another request, it is refused (`idempotency_key_reused`) where the request creates something. The webhooks routes differ, as their descriptions say: a create under a key that made an endpoint is refused (`webhook_already_created`), with no expiry, since a secret is never shown twice; a rotation draws a new secret each time; a change applies again alike.
         */
        'idempotency-key'?: string;
    };
    path?: never;
    query?: never;
    url: '/api/v1/ads/targeting/bid-pricing';
};
export type AdsTargetingEstimateBidPricingErrors = {
    /**
     * The request does not match what the endpoint takes: `issues` lists what was wrong, each with its place in the request (`path`, `query`, `headers` or `body`, then the field), and `field` names the first. Reading may stop at the first problem. Nothing was done.
     */
    400: InvalidRequestEncoded;
    /**
     * Send an API key as a bearer token, or sign in: the request has no valid credentials.
     */
    401: UnauthenticatedEncoded;
    /**
     * The credentials are valid but do not allow this: `permission` names what the caller's role, key or token lacks, or `reason` says why.
     */
    403: ForbiddenEncoded;
    /**
     * No workspace has this id, or you are not a member of it: both are answered alike. Check the `Peal-Workspace` header. | The workspace has no connected ad account with this id. | No campaign, ad set, ad, creative, audience, lead form, or alert has this id.
     */
    404: WorkspaceNotFoundEncoded | AdAccountNotFoundEncoded | AdObjectNotFoundEncoded;
    /**
     * The ad account's sign-in token was rejected by its ad network. A member must reconnect the ad account.
     */
    409: AdReconnectNeededEncoded;
    /**
     * The ad network refused the request with a coded error (`networkCode`). Nothing was spent. | This ad network does not support the requested operation.
     */
    422: AdNetworkRefusedEncoded | AdOperationUnsupportedEncoded;
    /**
     * The key or application sent more requests this minute than it may: wait `retryAfterSeconds` (the `Retry-After` header), then send again. Nothing was done. `RateLimit-Limit`, `RateLimit-Remaining` and `RateLimit-Reset` on every answer say where the caller stands.
     */
    429: RateLimitedEncoded;
    /**
     * The ad network is temporarily unavailable or rate-limited. Retry later under the same Idempotency-Key.
     */
    503: AdNetworkUnavailableEncoded;
};
export type AdsTargetingEstimateBidPricingError = AdsTargetingEstimateBidPricingErrors[keyof AdsTargetingEstimateBidPricingErrors];
export type AdsTargetingEstimateBidPricingResponses = {
    /**
     * Suggested bid guidance in integer minor units and estimated reach bounds.
     */
    200: AdBidPricing;
};
export type AdsTargetingEstimateBidPricingResponse = AdsTargetingEstimateBidPricingResponses[keyof AdsTargetingEstimateBidPricingResponses];
export type AdsTargetingListAudiencesData = {
    body?: never;
    headers?: {
        /**
         * The workspace the request acts in. An API key acts in its own workspace, so it may leave this out.
         */
        'peal-workspace'?: string;
    };
    path?: never;
    query: {
        /**
         * The connected ad account id (`<network>:<id>@<workspaceId>`).
         */
        adAccountId: string;
        /**
         * The `nextCursor` of the page before, as given. Leave it out for the first page.
         */
        cursor?: string;
        limit?: string;
    };
    url: '/api/v1/ads/audiences';
};
export type AdsTargetingListAudiencesErrors = {
    /**
     * The cursor is not one this list gave. Start again from the first page. | The request does not match what the endpoint takes: `issues` lists what was wrong, each with its place in the request (`path`, `query`, `headers` or `body`, then the field), and `field` names the first. Reading may stop at the first problem. Nothing was done.
     */
    400: InvalidCursorEncoded | InvalidRequestEncoded;
    /**
     * Send an API key as a bearer token, or sign in: the request has no valid credentials.
     */
    401: UnauthenticatedEncoded;
    /**
     * The credentials are valid but do not allow this: `permission` names what the caller's role, key or token lacks, or `reason` says why.
     */
    403: ForbiddenEncoded;
    /**
     * No workspace has this id, or you are not a member of it: both are answered alike. Check the `Peal-Workspace` header. | The workspace has no connected ad account with this id. | No campaign, ad set, ad, creative, audience, lead form, or alert has this id.
     */
    404: WorkspaceNotFoundEncoded | AdAccountNotFoundEncoded | AdObjectNotFoundEncoded;
    /**
     * The ad account's sign-in token was rejected by its ad network. A member must reconnect the ad account.
     */
    409: AdReconnectNeededEncoded;
    /**
     * The ad network refused the request with a coded error (`networkCode`). Nothing was spent. | This ad network does not support the requested operation.
     */
    422: AdNetworkRefusedEncoded | AdOperationUnsupportedEncoded;
    /**
     * The key or application sent more requests this minute than it may: wait `retryAfterSeconds` (the `Retry-After` header), then send again. Nothing was done. `RateLimit-Limit`, `RateLimit-Remaining` and `RateLimit-Reset` on every answer say where the caller stands.
     */
    429: RateLimitedEncoded;
    /**
     * The ad network is temporarily unavailable or rate-limited. Retry later under the same Idempotency-Key.
     */
    503: AdNetworkUnavailableEncoded;
};
export type AdsTargetingListAudiencesError = AdsTargetingListAudiencesErrors[keyof AdsTargetingListAudiencesErrors];
export type AdsTargetingListAudiencesResponses = {
    /**
     * AdAudiencePage
     */
    200: AdAudiencePage;
};
export type AdsTargetingListAudiencesResponse = AdsTargetingListAudiencesResponses[keyof AdsTargetingListAudiencesResponses];
export type AdsTargetingCreateAudienceData = {
    body: CreateAdAudience;
    headers?: {
        /**
         * The workspace the request acts in. An API key acts in its own workspace, so it may leave this out.
         */
        'peal-workspace'?: string;
        /**
         * Any string of 1 to 255 characters the client draws once per change it means to make. Sent again with the same request within 30 days, the change applies once and the first answer comes back; sent with another request, it is refused (`idempotency_key_reused`) where the request creates something. The webhooks routes differ, as their descriptions say: a create under a key that made an endpoint is refused (`webhook_already_created`), with no expiry, since a secret is never shown twice; a rotation draws a new secret each time; a change applies again alike.
         */
        'idempotency-key'?: string;
    };
    path?: never;
    query?: never;
    url: '/api/v1/ads/audiences';
};
export type AdsTargetingCreateAudienceErrors = {
    /**
     * The request does not match what the endpoint takes: `issues` lists what was wrong, each with its place in the request (`path`, `query`, `headers` or `body`, then the field), and `field` names the first. Reading may stop at the first problem. Nothing was done.
     */
    400: InvalidRequestEncoded;
    /**
     * Send an API key as a bearer token, or sign in: the request has no valid credentials.
     */
    401: UnauthenticatedEncoded;
    /**
     * The credentials are valid but do not allow this: `permission` names what the caller's role, key or token lacks, or `reason` says why.
     */
    403: ForbiddenEncoded;
    /**
     * No workspace has this id, or you are not a member of it: both are answered alike. Check the `Peal-Workspace` header. | The workspace has no connected ad account with this id. | No campaign, ad set, ad, creative, audience, lead form, or alert has this id.
     */
    404: WorkspaceNotFoundEncoded | AdAccountNotFoundEncoded | AdObjectNotFoundEncoded;
    /**
     * The ad account's sign-in token was rejected by its ad network. A member must reconnect the ad account.
     */
    409: AdReconnectNeededEncoded;
    /**
     * The ad network refused the request with a coded error (`networkCode`). Nothing was spent. | This ad network does not support the requested operation.
     */
    422: AdNetworkRefusedEncoded | AdOperationUnsupportedEncoded;
    /**
     * The key or application sent more requests this minute than it may: wait `retryAfterSeconds` (the `Retry-After` header), then send again. Nothing was done. `RateLimit-Limit`, `RateLimit-Remaining` and `RateLimit-Reset` on every answer say where the caller stands.
     */
    429: RateLimitedEncoded;
    /**
     * The ad network is temporarily unavailable or rate-limited. Retry later under the same Idempotency-Key.
     */
    503: AdNetworkUnavailableEncoded;
};
export type AdsTargetingCreateAudienceError = AdsTargetingCreateAudienceErrors[keyof AdsTargetingCreateAudienceErrors];
export type AdsTargetingCreateAudienceResponses = {
    /**
     * A custom audience on a connected ad account.
     */
    200: AdAudience;
};
export type AdsTargetingCreateAudienceResponse = AdsTargetingCreateAudienceResponses[keyof AdsTargetingCreateAudienceResponses];
export type AdsTargetingDeleteAudienceData = {
    body?: never;
    headers?: {
        /**
         * The workspace the request acts in. An API key acts in its own workspace, so it may leave this out.
         */
        'peal-workspace'?: string;
        /**
         * Any string of 1 to 255 characters the client draws once per change it means to make. Sent again with the same request within 30 days, the change applies once and the first answer comes back; sent with another request, it is refused (`idempotency_key_reused`) where the request creates something. The webhooks routes differ, as their descriptions say: a create under a key that made an endpoint is refused (`webhook_already_created`), with no expiry, since a secret is never shown twice; a rotation draws a new secret each time; a change applies again alike.
         */
        'idempotency-key'?: string;
    };
    path: {
        /**
         * The custom audience id at the ad network.
         */
        audienceId: string;
    };
    query: {
        /**
         * The connected ad account id (`<network>:<id>@<workspaceId>`).
         */
        adAccountId: string;
    };
    url: '/api/v1/ads/audiences/{audienceId}';
};
export type AdsTargetingDeleteAudienceErrors = {
    /**
     * The request does not match what the endpoint takes: `issues` lists what was wrong, each with its place in the request (`path`, `query`, `headers` or `body`, then the field), and `field` names the first. Reading may stop at the first problem. Nothing was done.
     */
    400: InvalidRequestEncoded;
    /**
     * Send an API key as a bearer token, or sign in: the request has no valid credentials.
     */
    401: UnauthenticatedEncoded;
    /**
     * The credentials are valid but do not allow this: `permission` names what the caller's role, key or token lacks, or `reason` says why.
     */
    403: ForbiddenEncoded;
    /**
     * No workspace has this id, or you are not a member of it: both are answered alike. Check the `Peal-Workspace` header. | The workspace has no connected ad account with this id. | No campaign, ad set, ad, creative, audience, lead form, or alert has this id.
     */
    404: WorkspaceNotFoundEncoded | AdAccountNotFoundEncoded | AdObjectNotFoundEncoded;
    /**
     * The ad account's sign-in token was rejected by its ad network. A member must reconnect the ad account.
     */
    409: AdReconnectNeededEncoded;
    /**
     * The ad network refused the request with a coded error (`networkCode`). Nothing was spent. | This ad network does not support the requested operation.
     */
    422: AdNetworkRefusedEncoded | AdOperationUnsupportedEncoded;
    /**
     * The key or application sent more requests this minute than it may: wait `retryAfterSeconds` (the `Retry-After` header), then send again. Nothing was done. `RateLimit-Limit`, `RateLimit-Remaining` and `RateLimit-Reset` on every answer say where the caller stands.
     */
    429: RateLimitedEncoded;
    /**
     * The ad network is temporarily unavailable or rate-limited. Retry later under the same Idempotency-Key.
     */
    503: AdNetworkUnavailableEncoded;
};
export type AdsTargetingDeleteAudienceError = AdsTargetingDeleteAudienceErrors[keyof AdsTargetingDeleteAudienceErrors];
export type AdsTargetingDeleteAudienceResponses = {
    /**
     * <No Content>
     */
    204: void;
};
export type AdsTargetingDeleteAudienceResponse = AdsTargetingDeleteAudienceResponses[keyof AdsTargetingDeleteAudienceResponses];
export type AdsTargetingGetAudienceData = {
    body?: never;
    headers?: {
        /**
         * The workspace the request acts in. An API key acts in its own workspace, so it may leave this out.
         */
        'peal-workspace'?: string;
    };
    path: {
        /**
         * The custom audience id at the ad network.
         */
        audienceId: string;
    };
    query: {
        /**
         * The connected ad account id (`<network>:<id>@<workspaceId>`).
         */
        adAccountId: string;
    };
    url: '/api/v1/ads/audiences/{audienceId}';
};
export type AdsTargetingGetAudienceErrors = {
    /**
     * The request does not match what the endpoint takes: `issues` lists what was wrong, each with its place in the request (`path`, `query`, `headers` or `body`, then the field), and `field` names the first. Reading may stop at the first problem. Nothing was done.
     */
    400: InvalidRequestEncoded;
    /**
     * Send an API key as a bearer token, or sign in: the request has no valid credentials.
     */
    401: UnauthenticatedEncoded;
    /**
     * The credentials are valid but do not allow this: `permission` names what the caller's role, key or token lacks, or `reason` says why.
     */
    403: ForbiddenEncoded;
    /**
     * No workspace has this id, or you are not a member of it: both are answered alike. Check the `Peal-Workspace` header. | The workspace has no connected ad account with this id. | No campaign, ad set, ad, creative, audience, lead form, or alert has this id.
     */
    404: WorkspaceNotFoundEncoded | AdAccountNotFoundEncoded | AdObjectNotFoundEncoded;
    /**
     * The ad account's sign-in token was rejected by its ad network. A member must reconnect the ad account.
     */
    409: AdReconnectNeededEncoded;
    /**
     * The ad network refused the request with a coded error (`networkCode`). Nothing was spent. | This ad network does not support the requested operation.
     */
    422: AdNetworkRefusedEncoded | AdOperationUnsupportedEncoded;
    /**
     * The key or application sent more requests this minute than it may: wait `retryAfterSeconds` (the `Retry-After` header), then send again. Nothing was done. `RateLimit-Limit`, `RateLimit-Remaining` and `RateLimit-Reset` on every answer say where the caller stands.
     */
    429: RateLimitedEncoded;
    /**
     * The ad network is temporarily unavailable or rate-limited. Retry later under the same Idempotency-Key.
     */
    503: AdNetworkUnavailableEncoded;
};
export type AdsTargetingGetAudienceError = AdsTargetingGetAudienceErrors[keyof AdsTargetingGetAudienceErrors];
export type AdsTargetingGetAudienceResponses = {
    /**
     * A custom audience on a connected ad account.
     */
    200: AdAudience;
};
export type AdsTargetingGetAudienceResponse = AdsTargetingGetAudienceResponses[keyof AdsTargetingGetAudienceResponses];
export type AdsTargetingUpdateAudienceData = {
    body: UpdateAdAudience;
    headers?: {
        /**
         * The workspace the request acts in. An API key acts in its own workspace, so it may leave this out.
         */
        'peal-workspace'?: string;
        /**
         * Any string of 1 to 255 characters the client draws once per change it means to make. Sent again with the same request within 30 days, the change applies once and the first answer comes back; sent with another request, it is refused (`idempotency_key_reused`) where the request creates something. The webhooks routes differ, as their descriptions say: a create under a key that made an endpoint is refused (`webhook_already_created`), with no expiry, since a secret is never shown twice; a rotation draws a new secret each time; a change applies again alike.
         */
        'idempotency-key'?: string;
    };
    path: {
        /**
         * The custom audience id at the ad network.
         */
        audienceId: string;
    };
    query?: never;
    url: '/api/v1/ads/audiences/{audienceId}';
};
export type AdsTargetingUpdateAudienceErrors = {
    /**
     * The request does not match what the endpoint takes: `issues` lists what was wrong, each with its place in the request (`path`, `query`, `headers` or `body`, then the field), and `field` names the first. Reading may stop at the first problem. Nothing was done.
     */
    400: InvalidRequestEncoded;
    /**
     * Send an API key as a bearer token, or sign in: the request has no valid credentials.
     */
    401: UnauthenticatedEncoded;
    /**
     * The credentials are valid but do not allow this: `permission` names what the caller's role, key or token lacks, or `reason` says why.
     */
    403: ForbiddenEncoded;
    /**
     * No workspace has this id, or you are not a member of it: both are answered alike. Check the `Peal-Workspace` header. | The workspace has no connected ad account with this id. | No campaign, ad set, ad, creative, audience, lead form, or alert has this id.
     */
    404: WorkspaceNotFoundEncoded | AdAccountNotFoundEncoded | AdObjectNotFoundEncoded;
    /**
     * The ad account's sign-in token was rejected by its ad network. A member must reconnect the ad account.
     */
    409: AdReconnectNeededEncoded;
    /**
     * The ad network refused the request with a coded error (`networkCode`). Nothing was spent. | This ad network does not support the requested operation.
     */
    422: AdNetworkRefusedEncoded | AdOperationUnsupportedEncoded;
    /**
     * The key or application sent more requests this minute than it may: wait `retryAfterSeconds` (the `Retry-After` header), then send again. Nothing was done. `RateLimit-Limit`, `RateLimit-Remaining` and `RateLimit-Reset` on every answer say where the caller stands.
     */
    429: RateLimitedEncoded;
    /**
     * The ad network is temporarily unavailable or rate-limited. Retry later under the same Idempotency-Key.
     */
    503: AdNetworkUnavailableEncoded;
};
export type AdsTargetingUpdateAudienceError = AdsTargetingUpdateAudienceErrors[keyof AdsTargetingUpdateAudienceErrors];
export type AdsTargetingUpdateAudienceResponses = {
    /**
     * A custom audience on a connected ad account.
     */
    200: AdAudience;
};
export type AdsTargetingUpdateAudienceResponse = AdsTargetingUpdateAudienceResponses[keyof AdsTargetingUpdateAudienceResponses];
export type AdsTargetingRemoveAudienceUsersData = {
    body: ModifyAdAudienceUsers;
    headers?: {
        /**
         * The workspace the request acts in. An API key acts in its own workspace, so it may leave this out.
         */
        'peal-workspace'?: string;
        /**
         * Any string of 1 to 255 characters the client draws once per change it means to make. Sent again with the same request within 30 days, the change applies once and the first answer comes back; sent with another request, it is refused (`idempotency_key_reused`) where the request creates something. The webhooks routes differ, as their descriptions say: a create under a key that made an endpoint is refused (`webhook_already_created`), with no expiry, since a secret is never shown twice; a rotation draws a new secret each time; a change applies again alike.
         */
        'idempotency-key'?: string;
    };
    path: {
        /**
         * The custom audience id at the ad network.
         */
        audienceId: string;
    };
    query?: never;
    url: '/api/v1/ads/audiences/{audienceId}/users';
};
export type AdsTargetingRemoveAudienceUsersErrors = {
    /**
     * The request does not match what the endpoint takes: `issues` lists what was wrong, each with its place in the request (`path`, `query`, `headers` or `body`, then the field), and `field` names the first. Reading may stop at the first problem. Nothing was done.
     */
    400: InvalidRequestEncoded;
    /**
     * Send an API key as a bearer token, or sign in: the request has no valid credentials.
     */
    401: UnauthenticatedEncoded;
    /**
     * The credentials are valid but do not allow this: `permission` names what the caller's role, key or token lacks, or `reason` says why.
     */
    403: ForbiddenEncoded;
    /**
     * No workspace has this id, or you are not a member of it: both are answered alike. Check the `Peal-Workspace` header. | The workspace has no connected ad account with this id. | No campaign, ad set, ad, creative, audience, lead form, or alert has this id.
     */
    404: WorkspaceNotFoundEncoded | AdAccountNotFoundEncoded | AdObjectNotFoundEncoded;
    /**
     * The ad account's sign-in token was rejected by its ad network. A member must reconnect the ad account.
     */
    409: AdReconnectNeededEncoded;
    /**
     * The ad network refused the request with a coded error (`networkCode`). Nothing was spent. | This ad network does not support the requested operation.
     */
    422: AdNetworkRefusedEncoded | AdOperationUnsupportedEncoded;
    /**
     * The key or application sent more requests this minute than it may: wait `retryAfterSeconds` (the `Retry-After` header), then send again. Nothing was done. `RateLimit-Limit`, `RateLimit-Remaining` and `RateLimit-Reset` on every answer say where the caller stands.
     */
    429: RateLimitedEncoded;
    /**
     * The ad network is temporarily unavailable or rate-limited. Retry later under the same Idempotency-Key.
     */
    503: AdNetworkUnavailableEncoded;
};
export type AdsTargetingRemoveAudienceUsersError = AdsTargetingRemoveAudienceUsersErrors[keyof AdsTargetingRemoveAudienceUsersErrors];
export type AdsTargetingRemoveAudienceUsersResponses = {
    /**
     * Summary of a SHA-256 hashed custom audience user upload or removal (contains no PII).
     */
    200: AdAudienceUsersResult;
};
export type AdsTargetingRemoveAudienceUsersResponse = AdsTargetingRemoveAudienceUsersResponses[keyof AdsTargetingRemoveAudienceUsersResponses];
export type AdsTargetingAddAudienceUsersData = {
    body: ModifyAdAudienceUsers;
    headers?: {
        /**
         * The workspace the request acts in. An API key acts in its own workspace, so it may leave this out.
         */
        'peal-workspace'?: string;
        /**
         * Any string of 1 to 255 characters the client draws once per change it means to make. Sent again with the same request within 30 days, the change applies once and the first answer comes back; sent with another request, it is refused (`idempotency_key_reused`) where the request creates something. The webhooks routes differ, as their descriptions say: a create under a key that made an endpoint is refused (`webhook_already_created`), with no expiry, since a secret is never shown twice; a rotation draws a new secret each time; a change applies again alike.
         */
        'idempotency-key'?: string;
    };
    path: {
        /**
         * The custom audience id at the ad network.
         */
        audienceId: string;
    };
    query?: never;
    url: '/api/v1/ads/audiences/{audienceId}/users';
};
export type AdsTargetingAddAudienceUsersErrors = {
    /**
     * The request does not match what the endpoint takes: `issues` lists what was wrong, each with its place in the request (`path`, `query`, `headers` or `body`, then the field), and `field` names the first. Reading may stop at the first problem. Nothing was done.
     */
    400: InvalidRequestEncoded;
    /**
     * Send an API key as a bearer token, or sign in: the request has no valid credentials.
     */
    401: UnauthenticatedEncoded;
    /**
     * The credentials are valid but do not allow this: `permission` names what the caller's role, key or token lacks, or `reason` says why.
     */
    403: ForbiddenEncoded;
    /**
     * No workspace has this id, or you are not a member of it: both are answered alike. Check the `Peal-Workspace` header. | The workspace has no connected ad account with this id. | No campaign, ad set, ad, creative, audience, lead form, or alert has this id.
     */
    404: WorkspaceNotFoundEncoded | AdAccountNotFoundEncoded | AdObjectNotFoundEncoded;
    /**
     * The ad account's sign-in token was rejected by its ad network. A member must reconnect the ad account.
     */
    409: AdReconnectNeededEncoded;
    /**
     * The ad network refused the request with a coded error (`networkCode`). Nothing was spent. | This ad network does not support the requested operation.
     */
    422: AdNetworkRefusedEncoded | AdOperationUnsupportedEncoded;
    /**
     * The key or application sent more requests this minute than it may: wait `retryAfterSeconds` (the `Retry-After` header), then send again. Nothing was done. `RateLimit-Limit`, `RateLimit-Remaining` and `RateLimit-Reset` on every answer say where the caller stands.
     */
    429: RateLimitedEncoded;
    /**
     * The ad network is temporarily unavailable or rate-limited. Retry later under the same Idempotency-Key.
     */
    503: AdNetworkUnavailableEncoded;
};
export type AdsTargetingAddAudienceUsersError = AdsTargetingAddAudienceUsersErrors[keyof AdsTargetingAddAudienceUsersErrors];
export type AdsTargetingAddAudienceUsersResponses = {
    /**
     * Summary of a SHA-256 hashed custom audience user upload or removal (contains no PII).
     */
    200: AdAudienceUsersResult;
};
export type AdsTargetingAddAudienceUsersResponse = AdsTargetingAddAudienceUsersResponses[keyof AdsTargetingAddAudienceUsersResponses];
export type AdsTargetingAddAudienceCompaniesData = {
    body: UploadAdAudienceCompanies;
    headers?: {
        /**
         * The workspace the request acts in. An API key acts in its own workspace, so it may leave this out.
         */
        'peal-workspace'?: string;
        /**
         * Any string of 1 to 255 characters the client draws once per change it means to make. Sent again with the same request within 30 days, the change applies once and the first answer comes back; sent with another request, it is refused (`idempotency_key_reused`) where the request creates something. The webhooks routes differ, as their descriptions say: a create under a key that made an endpoint is refused (`webhook_already_created`), with no expiry, since a secret is never shown twice; a rotation draws a new secret each time; a change applies again alike.
         */
        'idempotency-key'?: string;
    };
    path: {
        /**
         * The custom audience id at the ad network.
         */
        audienceId: string;
    };
    query?: never;
    url: '/api/v1/ads/audiences/{audienceId}/companies';
};
export type AdsTargetingAddAudienceCompaniesErrors = {
    /**
     * The request does not match what the endpoint takes: `issues` lists what was wrong, each with its place in the request (`path`, `query`, `headers` or `body`, then the field), and `field` names the first. Reading may stop at the first problem. Nothing was done.
     */
    400: InvalidRequestEncoded;
    /**
     * Send an API key as a bearer token, or sign in: the request has no valid credentials.
     */
    401: UnauthenticatedEncoded;
    /**
     * The credentials are valid but do not allow this: `permission` names what the caller's role, key or token lacks, or `reason` says why.
     */
    403: ForbiddenEncoded;
    /**
     * No workspace has this id, or you are not a member of it: both are answered alike. Check the `Peal-Workspace` header. | The workspace has no connected ad account with this id. | No campaign, ad set, ad, creative, audience, lead form, or alert has this id.
     */
    404: WorkspaceNotFoundEncoded | AdAccountNotFoundEncoded | AdObjectNotFoundEncoded;
    /**
     * The ad account's sign-in token was rejected by its ad network. A member must reconnect the ad account.
     */
    409: AdReconnectNeededEncoded;
    /**
     * The ad network refused the request with a coded error (`networkCode`). Nothing was spent. | This ad network does not support the requested operation.
     */
    422: AdNetworkRefusedEncoded | AdOperationUnsupportedEncoded;
    /**
     * The key or application sent more requests this minute than it may: wait `retryAfterSeconds` (the `Retry-After` header), then send again. Nothing was done. `RateLimit-Limit`, `RateLimit-Remaining` and `RateLimit-Reset` on every answer say where the caller stands.
     */
    429: RateLimitedEncoded;
    /**
     * The ad network is temporarily unavailable or rate-limited. Retry later under the same Idempotency-Key.
     */
    503: AdNetworkUnavailableEncoded;
};
export type AdsTargetingAddAudienceCompaniesError = AdsTargetingAddAudienceCompaniesErrors[keyof AdsTargetingAddAudienceCompaniesErrors];
export type AdsTargetingAddAudienceCompaniesResponses = {
    /**
     * Summary of a company audience upload.
     */
    200: AdAudienceCompaniesResult;
};
export type AdsTargetingAddAudienceCompaniesResponse = AdsTargetingAddAudienceCompaniesResponses[keyof AdsTargetingAddAudienceCompaniesResponses];
export type AdsTargetingListSavedAudiencesData = {
    body?: never;
    headers?: {
        /**
         * The workspace the request acts in. An API key acts in its own workspace, so it may leave this out.
         */
        'peal-workspace'?: string;
    };
    path?: never;
    query: {
        /**
         * The connected ad account id (`<network>:<id>@<workspaceId>`).
         */
        adAccountId: string;
        /**
         * The `nextCursor` of the page before, as given. Leave it out for the first page.
         */
        cursor?: string;
        limit?: string;
    };
    url: '/api/v1/ads/saved-audiences';
};
export type AdsTargetingListSavedAudiencesErrors = {
    /**
     * The cursor is not one this list gave. Start again from the first page. | The request does not match what the endpoint takes: `issues` lists what was wrong, each with its place in the request (`path`, `query`, `headers` or `body`, then the field), and `field` names the first. Reading may stop at the first problem. Nothing was done.
     */
    400: InvalidCursorEncoded | InvalidRequestEncoded;
    /**
     * Send an API key as a bearer token, or sign in: the request has no valid credentials.
     */
    401: UnauthenticatedEncoded;
    /**
     * The credentials are valid but do not allow this: `permission` names what the caller's role, key or token lacks, or `reason` says why.
     */
    403: ForbiddenEncoded;
    /**
     * No workspace has this id, or you are not a member of it: both are answered alike. Check the `Peal-Workspace` header. | The workspace has no connected ad account with this id. | No campaign, ad set, ad, creative, audience, lead form, or alert has this id.
     */
    404: WorkspaceNotFoundEncoded | AdAccountNotFoundEncoded | AdObjectNotFoundEncoded;
    /**
     * The ad account's sign-in token was rejected by its ad network. A member must reconnect the ad account.
     */
    409: AdReconnectNeededEncoded;
    /**
     * The ad network refused the request with a coded error (`networkCode`). Nothing was spent. | This ad network does not support the requested operation.
     */
    422: AdNetworkRefusedEncoded | AdOperationUnsupportedEncoded;
    /**
     * The key or application sent more requests this minute than it may: wait `retryAfterSeconds` (the `Retry-After` header), then send again. Nothing was done. `RateLimit-Limit`, `RateLimit-Remaining` and `RateLimit-Reset` on every answer say where the caller stands.
     */
    429: RateLimitedEncoded;
    /**
     * The ad network is temporarily unavailable or rate-limited. Retry later under the same Idempotency-Key.
     */
    503: AdNetworkUnavailableEncoded;
};
export type AdsTargetingListSavedAudiencesError = AdsTargetingListSavedAudiencesErrors[keyof AdsTargetingListSavedAudiencesErrors];
export type AdsTargetingListSavedAudiencesResponses = {
    /**
     * AdSavedAudiencePage
     */
    200: AdSavedAudiencePage;
};
export type AdsTargetingListSavedAudiencesResponse = AdsTargetingListSavedAudiencesResponses[keyof AdsTargetingListSavedAudiencesResponses];
export type CommentsListData = {
    body?: never;
    headers?: {
        /**
         * The workspace the request acts in. An API key acts in its own workspace, so it may leave this out.
         */
        'peal-workspace'?: string;
    };
    path?: never;
    query?: {
        /**
         * The `nextCursor` of the page before, as given. Leave it out for the first page.
         */
        cursor?: string;
        limit?: string;
        /**
         * Filter threads to one connected social account.
         */
        socialAccountId?: string;
        platform?: Platform & unknown;
        minComments?: string;
        since?: string;
        status?: InboxThreadStatus & unknown;
        /**
         * Filter to paid ad threads (`true`) or organic post threads (`false`).
         */
        isAd?: 'true' | 'false';
    };
    url: '/api/v1/inbox/comments';
};
export type CommentsListErrors = {
    /**
     * The cursor is not one this list gave. Start again from the first page. | The request does not match what the endpoint takes: `issues` lists what was wrong, each with its place in the request (`path`, `query`, `headers` or `body`, then the field), and `field` names the first. Reading may stop at the first problem. Nothing was done.
     */
    400: InvalidCursorEncoded | InvalidRequestEncoded;
    /**
     * Send an API key as a bearer token, or sign in: the request has no valid credentials.
     */
    401: UnauthenticatedEncoded;
    /**
     * The credentials are valid but do not allow this: `permission` names what the caller's role, key or token lacks, or `reason` says why.
     */
    403: ForbiddenEncoded;
    /**
     * No workspace has this id, or you are not a member of it: both are answered alike. Check the `Peal-Workspace` header.
     */
    404: WorkspaceNotFoundEncoded;
    /**
     * The key or application sent more requests this minute than it may: wait `retryAfterSeconds` (the `Retry-After` header), then send again. Nothing was done. `RateLimit-Limit`, `RateLimit-Remaining` and `RateLimit-Reset` on every answer say where the caller stands.
     */
    429: RateLimitedEncoded;
};
export type CommentsListError = CommentsListErrors[keyof CommentsListErrors];
export type CommentsListResponses = {
    /**
     * One page of commented posts, plus partial-failure metadata for accounts needing reconnect.
     */
    200: CommentThreadPage;
};
export type CommentsListResponse = CommentsListResponses[keyof CommentsListResponses];
export type CommentsGetData = {
    body?: never;
    headers?: {
        /**
         * The workspace the request acts in. An API key acts in its own workspace, so it may leave this out.
         */
        'peal-workspace'?: string;
    };
    path: {
        /**
         * A thread id (`id` from list comments), Peal post id, platform post id (with `socialAccountId`), or `external` when `platformPostId` is passed in the query/body.
         */
        postId: string;
    };
    query?: {
        /**
         * The `nextCursor` of the page before, as given. Leave it out for the first page.
         */
        cursor?: string;
        limit?: string;
        /**
         * Disambiguates a multi-channel Peal post, or names the connected social account when reading/acting on an external post published outside Peal.
         */
        socialAccountId?: string;
        /**
         * Optional platform post identifier for posts published outside Peal (use with `socialAccountId`, e.g. with `{postId}=external` for slash-bearing ids like Bluesky AT-URIs).
         */
        platformPostId?: string;
    };
    url: '/api/v1/inbox/comments/{postId}';
};
export type CommentsGetErrors = {
    /**
     * The cursor is not one this list gave. Start again from the first page. | The request does not match what the endpoint takes: `issues` lists what was wrong, each with its place in the request (`path`, `query`, `headers` or `body`, then the field), and `field` names the first. Reading may stop at the first problem. Nothing was done.
     */
    400: InvalidCursorEncoded | InvalidRequestEncoded;
    /**
     * Send an API key as a bearer token, or sign in: the request has no valid credentials.
     */
    401: UnauthenticatedEncoded;
    /**
     * The credentials are valid but do not allow this: `permission` names what the caller's role, key or token lacks, or `reason` says why.
     */
    403: ForbiddenEncoded;
    /**
     * No workspace has this id, or you are not a member of it: both are answered alike. Check the `Peal-Workspace` header. | No comment thread of the workspace matches this post.
     */
    404: WorkspaceNotFoundEncoded | ThreadNotFoundEncoded;
    /**
     * The key or application sent more requests this minute than it may: wait `retryAfterSeconds` (the `Retry-After` header), then send again. Nothing was done. `RateLimit-Limit`, `RateLimit-Remaining` and `RateLimit-Reset` on every answer say where the caller stands.
     */
    429: RateLimitedEncoded;
};
export type CommentsGetError = CommentsGetErrors[keyof CommentsGetErrors];
export type CommentsGetResponses = {
    /**
     * One page of comments and nested replies for a post.
     */
    200: PostCommentsPage;
};
export type CommentsGetResponse = CommentsGetResponses[keyof CommentsGetResponses];
export type CommentsReplyData = {
    body: CreateCommentReply;
    headers?: {
        /**
         * The workspace the request acts in. An API key acts in its own workspace, so it may leave this out.
         */
        'peal-workspace'?: string;
        /**
         * Any string of 1 to 255 characters the client draws once per change it means to make. Sent again with the same request within 30 days, the change applies once and the first answer comes back; sent with another request, it is refused (`idempotency_key_reused`) where the request creates something. The webhooks routes differ, as their descriptions say: a create under a key that made an endpoint is refused (`webhook_already_created`), with no expiry, since a secret is never shown twice; a rotation draws a new secret each time; a change applies again alike.
         */
        'idempotency-key'?: string;
    };
    path: {
        /**
         * A thread id (`id` from list comments), Peal post id, platform post id (with `socialAccountId`), or `external` when `platformPostId` is passed in the query/body.
         */
        postId: string;
    };
    query?: never;
    url: '/api/v1/inbox/comments/{postId}';
};
export type CommentsReplyErrors = {
    /**
     * Photo attachments on comment replies require an HTTPS URL and are only supported on Facebook. | The request does not match what the endpoint takes: `issues` lists what was wrong, each with its place in the request (`path`, `query`, `headers` or `body`, then the field), and `field` names the first. Reading may stop at the first problem. Nothing was done.
     */
    400: AttachmentNotSupportedEncoded | InvalidRequestEncoded;
    /**
     * Send an API key as a bearer token, or sign in: the request has no valid credentials.
     */
    401: UnauthenticatedEncoded;
    /**
     * The credentials are valid but do not allow this: `permission` names what the caller's role, key or token lacks, or `reason` says why.
     */
    403: ForbiddenEncoded;
    /**
     * No workspace has this id, or you are not a member of it: both are answered alike. Check the `Peal-Workspace` header. | No comment thread of the workspace matches this post. | No comment of the workspace has this id.
     */
    404: WorkspaceNotFoundEncoded | ThreadNotFoundEncoded | CommentNotFoundEncoded;
    /**
     * The platform no longer shows this comment. | A reply to this comment is already on its way or waiting to be confirmed. | The social account cannot reply on this platform now: reconnect it, or this platform is not supported. | The `Idempotency-Key` was sent before with another request: nothing was made. Send a new request under a new key.
     */
    409: CommentGoneEncoded | ReplyPendingEncoded | ReplyUnavailableEncoded | IdempotencyKeyReusedEncoded;
    /**
     * The reply has no text. | The reply is longer than this platform allows (`maximum`).
     */
    422: ReplyEmptyEncoded | ReplyTooLongEncoded;
    /**
     * The key or application sent more requests this minute than it may: wait `retryAfterSeconds` (the `Retry-After` header), then send again. Nothing was done. `RateLimit-Limit`, `RateLimit-Remaining` and `RateLimit-Reset` on every answer say where the caller stands.
     */
    429: RateLimitedEncoded;
};
export type CommentsReplyError = CommentsReplyErrors[keyof CommentsReplyErrors];
export type CommentsReplyResponses = {
    /**
     * Receipt for a public comment reply or top-level comment queued for at-most-once delivery.
     */
    200: CommentReplyAccepted;
};
export type CommentsReplyResponse = CommentsReplyResponses[keyof CommentsReplyResponses];
export type CommentsUnhideData = {
    body?: never;
    headers?: {
        /**
         * The workspace the request acts in. An API key acts in its own workspace, so it may leave this out.
         */
        'peal-workspace'?: string;
        /**
         * Any string of 1 to 255 characters the client draws once per change it means to make. Sent again with the same request within 30 days, the change applies once and the first answer comes back; sent with another request, it is refused (`idempotency_key_reused`) where the request creates something. The webhooks routes differ, as their descriptions say: a create under a key that made an endpoint is refused (`webhook_already_created`), with no expiry, since a secret is never shown twice; a rotation draws a new secret each time; a change applies again alike.
         */
        'idempotency-key'?: string;
    };
    path: {
        /**
         * A thread id (`id` from list comments), Peal post id, platform post id (with `socialAccountId`), or `external` when `platformPostId` is passed in the query/body.
         */
        postId: string;
        /**
         * The URL-safe comment id (`id` from list post comments) or platform comment id.
         */
        commentId: string;
    };
    query?: {
        /**
         * Disambiguates a multi-channel Peal post, or names the connected social account when reading/acting on an external post published outside Peal.
         */
        socialAccountId?: string;
        /**
         * Optional platform post identifier for posts published outside Peal (use with `socialAccountId`, e.g. with `{postId}=external` for slash-bearing ids like Bluesky AT-URIs).
         */
        platformPostId?: string;
    };
    url: '/api/v1/inbox/comments/{postId}/{commentId}/hide';
};
export type CommentsUnhideErrors = {
    /**
     * The request does not match what the endpoint takes: `issues` lists what was wrong, each with its place in the request (`path`, `query`, `headers` or `body`, then the field), and `field` names the first. Reading may stop at the first problem. Nothing was done.
     */
    400: InvalidRequestEncoded;
    /**
     * Send an API key as a bearer token, or sign in: the request has no valid credentials.
     */
    401: UnauthenticatedEncoded;
    /**
     * The credentials are valid but do not allow this: `permission` names what the caller's role, key or token lacks, or `reason` says why.
     */
    403: ForbiddenEncoded;
    /**
     * No workspace has this id, or you are not a member of it: both are answered alike. Check the `Peal-Workspace` header. | No comment thread of the workspace matches this post. | No comment of the workspace has this id.
     */
    404: WorkspaceNotFoundEncoded | ThreadNotFoundEncoded | CommentNotFoundEncoded;
    /**
     * The platform no longer shows this comment. | The social account cannot hide, unhide or delete this comment now. | Another moderation action on this comment is already on its way. | The `Idempotency-Key` was sent before with another request: nothing was made. Send a new request under a new key.
     */
    409: CommentGoneEncoded | ModerationUnavailableEncoded | ModerationPendingEncoded | IdempotencyKeyReusedEncoded;
    /**
     * The key or application sent more requests this minute than it may: wait `retryAfterSeconds` (the `Retry-After` header), then send again. Nothing was done. `RateLimit-Limit`, `RateLimit-Remaining` and `RateLimit-Reset` on every answer say where the caller stands.
     */
    429: RateLimitedEncoded;
};
export type CommentsUnhideError = CommentsUnhideErrors[keyof CommentsUnhideErrors];
export type CommentsUnhideResponses = {
    /**
     * Result of hiding, unhiding, or deleting a comment.
     */
    200: CommentModerationResult;
};
export type CommentsUnhideResponse = CommentsUnhideResponses[keyof CommentsUnhideResponses];
export type CommentsHideData = {
    body?: never;
    headers?: {
        /**
         * The workspace the request acts in. An API key acts in its own workspace, so it may leave this out.
         */
        'peal-workspace'?: string;
        /**
         * Any string of 1 to 255 characters the client draws once per change it means to make. Sent again with the same request within 30 days, the change applies once and the first answer comes back; sent with another request, it is refused (`idempotency_key_reused`) where the request creates something. The webhooks routes differ, as their descriptions say: a create under a key that made an endpoint is refused (`webhook_already_created`), with no expiry, since a secret is never shown twice; a rotation draws a new secret each time; a change applies again alike.
         */
        'idempotency-key'?: string;
    };
    path: {
        /**
         * A thread id (`id` from list comments), Peal post id, platform post id (with `socialAccountId`), or `external` when `platformPostId` is passed in the query/body.
         */
        postId: string;
        /**
         * The URL-safe comment id (`id` from list post comments) or platform comment id.
         */
        commentId: string;
    };
    query?: {
        /**
         * Disambiguates a multi-channel Peal post, or names the connected social account when reading/acting on an external post published outside Peal.
         */
        socialAccountId?: string;
        /**
         * Optional platform post identifier for posts published outside Peal (use with `socialAccountId`, e.g. with `{postId}=external` for slash-bearing ids like Bluesky AT-URIs).
         */
        platformPostId?: string;
    };
    url: '/api/v1/inbox/comments/{postId}/{commentId}/hide';
};
export type CommentsHideErrors = {
    /**
     * The request does not match what the endpoint takes: `issues` lists what was wrong, each with its place in the request (`path`, `query`, `headers` or `body`, then the field), and `field` names the first. Reading may stop at the first problem. Nothing was done.
     */
    400: InvalidRequestEncoded;
    /**
     * Send an API key as a bearer token, or sign in: the request has no valid credentials.
     */
    401: UnauthenticatedEncoded;
    /**
     * The credentials are valid but do not allow this: `permission` names what the caller's role, key or token lacks, or `reason` says why.
     */
    403: ForbiddenEncoded;
    /**
     * No workspace has this id, or you are not a member of it: both are answered alike. Check the `Peal-Workspace` header. | No comment thread of the workspace matches this post. | No comment of the workspace has this id.
     */
    404: WorkspaceNotFoundEncoded | ThreadNotFoundEncoded | CommentNotFoundEncoded;
    /**
     * The platform no longer shows this comment. | The social account cannot hide, unhide or delete this comment now. | Another moderation action on this comment is already on its way. | The `Idempotency-Key` was sent before with another request: nothing was made. Send a new request under a new key.
     */
    409: CommentGoneEncoded | ModerationUnavailableEncoded | ModerationPendingEncoded | IdempotencyKeyReusedEncoded;
    /**
     * The key or application sent more requests this minute than it may: wait `retryAfterSeconds` (the `Retry-After` header), then send again. Nothing was done. `RateLimit-Limit`, `RateLimit-Remaining` and `RateLimit-Reset` on every answer say where the caller stands.
     */
    429: RateLimitedEncoded;
};
export type CommentsHideError = CommentsHideErrors[keyof CommentsHideErrors];
export type CommentsHideResponses = {
    /**
     * Result of hiding, unhiding, or deleting a comment.
     */
    200: CommentModerationResult;
};
export type CommentsHideResponse = CommentsHideResponses[keyof CommentsHideResponses];
export type CommentsRemoveData = {
    body?: never;
    headers?: {
        /**
         * The workspace the request acts in. An API key acts in its own workspace, so it may leave this out.
         */
        'peal-workspace'?: string;
        /**
         * Any string of 1 to 255 characters the client draws once per change it means to make. Sent again with the same request within 30 days, the change applies once and the first answer comes back; sent with another request, it is refused (`idempotency_key_reused`) where the request creates something. The webhooks routes differ, as their descriptions say: a create under a key that made an endpoint is refused (`webhook_already_created`), with no expiry, since a secret is never shown twice; a rotation draws a new secret each time; a change applies again alike.
         */
        'idempotency-key'?: string;
    };
    path: {
        /**
         * A thread id (`id` from list comments), Peal post id, platform post id (with `socialAccountId`), or `external` when `platformPostId` is passed in the query/body.
         */
        postId: string;
        /**
         * The URL-safe comment id (`id` from list post comments) or platform comment id.
         */
        commentId: string;
    };
    query?: {
        /**
         * Disambiguates a multi-channel Peal post, or names the connected social account when reading/acting on an external post published outside Peal.
         */
        socialAccountId?: string;
        /**
         * Optional platform post identifier for posts published outside Peal (use with `socialAccountId`, e.g. with `{postId}=external` for slash-bearing ids like Bluesky AT-URIs).
         */
        platformPostId?: string;
    };
    url: '/api/v1/inbox/comments/{postId}/{commentId}';
};
export type CommentsRemoveErrors = {
    /**
     * The request does not match what the endpoint takes: `issues` lists what was wrong, each with its place in the request (`path`, `query`, `headers` or `body`, then the field), and `field` names the first. Reading may stop at the first problem. Nothing was done.
     */
    400: InvalidRequestEncoded;
    /**
     * Send an API key as a bearer token, or sign in: the request has no valid credentials.
     */
    401: UnauthenticatedEncoded;
    /**
     * The credentials are valid but do not allow this: `permission` names what the caller's role, key or token lacks, or `reason` says why.
     */
    403: ForbiddenEncoded;
    /**
     * No workspace has this id, or you are not a member of it: both are answered alike. Check the `Peal-Workspace` header. | No comment thread of the workspace matches this post. | No comment of the workspace has this id.
     */
    404: WorkspaceNotFoundEncoded | ThreadNotFoundEncoded | CommentNotFoundEncoded;
    /**
     * The platform no longer shows this comment. | The social account cannot hide, unhide or delete this comment now. | Another moderation action on this comment is already on its way. | The `Idempotency-Key` was sent before with another request: nothing was made. Send a new request under a new key.
     */
    409: CommentGoneEncoded | ModerationUnavailableEncoded | ModerationPendingEncoded | IdempotencyKeyReusedEncoded;
    /**
     * The key or application sent more requests this minute than it may: wait `retryAfterSeconds` (the `Retry-After` header), then send again. Nothing was done. `RateLimit-Limit`, `RateLimit-Remaining` and `RateLimit-Reset` on every answer say where the caller stands.
     */
    429: RateLimitedEncoded;
};
export type CommentsRemoveError = CommentsRemoveErrors[keyof CommentsRemoveErrors];
export type CommentsRemoveResponses = {
    /**
     * Result of hiding, unhiding, or deleting a comment.
     */
    200: CommentModerationResult;
};
export type CommentsRemoveResponse = CommentsRemoveResponses[keyof CommentsRemoveResponses];
export type CommentsUnlikeData = {
    body?: never;
    headers?: {
        /**
         * The workspace the request acts in. An API key acts in its own workspace, so it may leave this out.
         */
        'peal-workspace'?: string;
        /**
         * Any string of 1 to 255 characters the client draws once per change it means to make. Sent again with the same request within 30 days, the change applies once and the first answer comes back; sent with another request, it is refused (`idempotency_key_reused`) where the request creates something. The webhooks routes differ, as their descriptions say: a create under a key that made an endpoint is refused (`webhook_already_created`), with no expiry, since a secret is never shown twice; a rotation draws a new secret each time; a change applies again alike.
         */
        'idempotency-key'?: string;
    };
    path: {
        /**
         * A thread id (`id` from list comments), Peal post id, platform post id (with `socialAccountId`), or `external` when `platformPostId` is passed in the query/body.
         */
        postId: string;
        /**
         * The URL-safe comment id (`id` from list post comments) or platform comment id.
         */
        commentId: string;
    };
    query?: {
        /**
         * Disambiguates a multi-channel Peal post, or names the connected social account when reading/acting on an external post published outside Peal.
         */
        socialAccountId?: string;
        /**
         * Optional platform post identifier for posts published outside Peal (use with `socialAccountId`, e.g. with `{postId}=external` for slash-bearing ids like Bluesky AT-URIs).
         */
        platformPostId?: string;
    };
    url: '/api/v1/inbox/comments/{postId}/{commentId}/like';
};
export type CommentsUnlikeErrors = {
    /**
     * The request does not match what the endpoint takes: `issues` lists what was wrong, each with its place in the request (`path`, `query`, `headers` or `body`, then the field), and `field` names the first. Reading may stop at the first problem. Nothing was done.
     */
    400: InvalidRequestEncoded;
    /**
     * Send an API key as a bearer token, or sign in: the request has no valid credentials.
     */
    401: UnauthenticatedEncoded;
    /**
     * The credentials are valid but do not allow this: `permission` names what the caller's role, key or token lacks, or `reason` says why.
     */
    403: ForbiddenEncoded;
    /**
     * No workspace has this id, or you are not a member of it: both are answered alike. Check the `Peal-Workspace` header. | No comment thread of the workspace matches this post. | No comment of the workspace has this id.
     */
    404: WorkspaceNotFoundEncoded | ThreadNotFoundEncoded | CommentNotFoundEncoded;
    /**
     * The platform no longer shows this comment. | The social account cannot like or unlike comments or posts on this platform now (reconnect it, or the platform/login does not support likes). | Another like or unlike action on this target is already in progress. | The `Idempotency-Key` was sent before with another request: nothing was made. Send a new request under a new key.
     */
    409: CommentGoneEncoded | ReactionUnavailableEncoded | ReactionPendingEncoded | IdempotencyKeyReusedEncoded;
    /**
     * The key or application sent more requests this minute than it may: wait `retryAfterSeconds` (the `Retry-After` header), then send again. Nothing was done. `RateLimit-Limit`, `RateLimit-Remaining` and `RateLimit-Reset` on every answer say where the caller stands.
     */
    429: RateLimitedEncoded;
};
export type CommentsUnlikeError = CommentsUnlikeErrors[keyof CommentsUnlikeErrors];
export type CommentsUnlikeResponses = {
    /**
     * Result of liking or unliking a comment.
     */
    200: CommentReactionResult;
};
export type CommentsUnlikeResponse = CommentsUnlikeResponses[keyof CommentsUnlikeResponses];
export type CommentsLikeData = {
    body?: never;
    headers?: {
        /**
         * The workspace the request acts in. An API key acts in its own workspace, so it may leave this out.
         */
        'peal-workspace'?: string;
        /**
         * Any string of 1 to 255 characters the client draws once per change it means to make. Sent again with the same request within 30 days, the change applies once and the first answer comes back; sent with another request, it is refused (`idempotency_key_reused`) where the request creates something. The webhooks routes differ, as their descriptions say: a create under a key that made an endpoint is refused (`webhook_already_created`), with no expiry, since a secret is never shown twice; a rotation draws a new secret each time; a change applies again alike.
         */
        'idempotency-key'?: string;
    };
    path: {
        /**
         * A thread id (`id` from list comments), Peal post id, platform post id (with `socialAccountId`), or `external` when `platformPostId` is passed in the query/body.
         */
        postId: string;
        /**
         * The URL-safe comment id (`id` from list post comments) or platform comment id.
         */
        commentId: string;
    };
    query?: {
        /**
         * Disambiguates a multi-channel Peal post, or names the connected social account when reading/acting on an external post published outside Peal.
         */
        socialAccountId?: string;
        /**
         * Optional platform post identifier for posts published outside Peal (use with `socialAccountId`, e.g. with `{postId}=external` for slash-bearing ids like Bluesky AT-URIs).
         */
        platformPostId?: string;
    };
    url: '/api/v1/inbox/comments/{postId}/{commentId}/like';
};
export type CommentsLikeErrors = {
    /**
     * The request does not match what the endpoint takes: `issues` lists what was wrong, each with its place in the request (`path`, `query`, `headers` or `body`, then the field), and `field` names the first. Reading may stop at the first problem. Nothing was done.
     */
    400: InvalidRequestEncoded;
    /**
     * Send an API key as a bearer token, or sign in: the request has no valid credentials.
     */
    401: UnauthenticatedEncoded;
    /**
     * The credentials are valid but do not allow this: `permission` names what the caller's role, key or token lacks, or `reason` says why.
     */
    403: ForbiddenEncoded;
    /**
     * No workspace has this id, or you are not a member of it: both are answered alike. Check the `Peal-Workspace` header. | No comment thread of the workspace matches this post. | No comment of the workspace has this id.
     */
    404: WorkspaceNotFoundEncoded | ThreadNotFoundEncoded | CommentNotFoundEncoded;
    /**
     * The platform no longer shows this comment. | The social account cannot like or unlike comments or posts on this platform now (reconnect it, or the platform/login does not support likes). | Another like or unlike action on this target is already in progress. | The `Idempotency-Key` was sent before with another request: nothing was made. Send a new request under a new key.
     */
    409: CommentGoneEncoded | ReactionUnavailableEncoded | ReactionPendingEncoded | IdempotencyKeyReusedEncoded;
    /**
     * The key or application sent more requests this minute than it may: wait `retryAfterSeconds` (the `Retry-After` header), then send again. Nothing was done. `RateLimit-Limit`, `RateLimit-Remaining` and `RateLimit-Reset` on every answer say where the caller stands.
     */
    429: RateLimitedEncoded;
};
export type CommentsLikeError = CommentsLikeErrors[keyof CommentsLikeErrors];
export type CommentsLikeResponses = {
    /**
     * Result of liking or unliking a comment.
     */
    200: CommentReactionResult;
};
export type CommentsLikeResponse = CommentsLikeResponses[keyof CommentsLikeResponses];
export type CommentsUnpinData = {
    body?: never;
    headers?: {
        /**
         * The workspace the request acts in. An API key acts in its own workspace, so it may leave this out.
         */
        'peal-workspace'?: string;
        /**
         * Any string of 1 to 255 characters the client draws once per change it means to make. Sent again with the same request within 30 days, the change applies once and the first answer comes back; sent with another request, it is refused (`idempotency_key_reused`) where the request creates something. The webhooks routes differ, as their descriptions say: a create under a key that made an endpoint is refused (`webhook_already_created`), with no expiry, since a secret is never shown twice; a rotation draws a new secret each time; a change applies again alike.
         */
        'idempotency-key'?: string;
    };
    path: {
        /**
         * A thread id (`id` from list comments), Peal post id, platform post id (with `socialAccountId`), or `external` when `platformPostId` is passed in the query/body.
         */
        postId: string;
        /**
         * The URL-safe comment id (`id` from list post comments) or platform comment id.
         */
        commentId: string;
    };
    query?: {
        /**
         * Disambiguates a multi-channel Peal post, or names the connected social account when reading/acting on an external post published outside Peal.
         */
        socialAccountId?: string;
        /**
         * Optional platform post identifier for posts published outside Peal (use with `socialAccountId`, e.g. with `{postId}=external` for slash-bearing ids like Bluesky AT-URIs).
         */
        platformPostId?: string;
    };
    url: '/api/v1/inbox/comments/{postId}/{commentId}/pin';
};
export type CommentsUnpinErrors = {
    /**
     * The request does not match what the endpoint takes: `issues` lists what was wrong, each with its place in the request (`path`, `query`, `headers` or `body`, then the field), and `field` names the first. Reading may stop at the first problem. Nothing was done.
     */
    400: InvalidRequestEncoded;
    /**
     * Send an API key as a bearer token, or sign in: the request has no valid credentials.
     */
    401: UnauthenticatedEncoded;
    /**
     * The credentials are valid but do not allow this: `permission` names what the caller's role, key or token lacks, or `reason` says why.
     */
    403: ForbiddenEncoded;
    /**
     * No workspace has this id, or you are not a member of it: both are answered alike. Check the `Peal-Workspace` header. | No comment thread of the workspace matches this post. | No comment of the workspace has this id.
     */
    404: WorkspaceNotFoundEncoded | ThreadNotFoundEncoded | CommentNotFoundEncoded;
    /**
     * The platform no longer shows this comment. | The social account cannot pin or unpin comments on this platform now (reconnect it, or only TikTok Business supports pinning). | Another pin or unpin action on this comment is already in progress. | The `Idempotency-Key` was sent before with another request: nothing was made. Send a new request under a new key.
     */
    409: CommentGoneEncoded | PinUnavailableEncoded | PinPendingEncoded | IdempotencyKeyReusedEncoded;
    /**
     * The key or application sent more requests this minute than it may: wait `retryAfterSeconds` (the `Retry-After` header), then send again. Nothing was done. `RateLimit-Limit`, `RateLimit-Remaining` and `RateLimit-Reset` on every answer say where the caller stands.
     */
    429: RateLimitedEncoded;
};
export type CommentsUnpinError = CommentsUnpinErrors[keyof CommentsUnpinErrors];
export type CommentsUnpinResponses = {
    /**
     * Result of pinning or unpinning a comment.
     */
    200: CommentPinResult;
};
export type CommentsUnpinResponse = CommentsUnpinResponses[keyof CommentsUnpinResponses];
export type CommentsPinData = {
    body?: never;
    headers?: {
        /**
         * The workspace the request acts in. An API key acts in its own workspace, so it may leave this out.
         */
        'peal-workspace'?: string;
        /**
         * Any string of 1 to 255 characters the client draws once per change it means to make. Sent again with the same request within 30 days, the change applies once and the first answer comes back; sent with another request, it is refused (`idempotency_key_reused`) where the request creates something. The webhooks routes differ, as their descriptions say: a create under a key that made an endpoint is refused (`webhook_already_created`), with no expiry, since a secret is never shown twice; a rotation draws a new secret each time; a change applies again alike.
         */
        'idempotency-key'?: string;
    };
    path: {
        /**
         * A thread id (`id` from list comments), Peal post id, platform post id (with `socialAccountId`), or `external` when `platformPostId` is passed in the query/body.
         */
        postId: string;
        /**
         * The URL-safe comment id (`id` from list post comments) or platform comment id.
         */
        commentId: string;
    };
    query?: {
        /**
         * Disambiguates a multi-channel Peal post, or names the connected social account when reading/acting on an external post published outside Peal.
         */
        socialAccountId?: string;
        /**
         * Optional platform post identifier for posts published outside Peal (use with `socialAccountId`, e.g. with `{postId}=external` for slash-bearing ids like Bluesky AT-URIs).
         */
        platformPostId?: string;
    };
    url: '/api/v1/inbox/comments/{postId}/{commentId}/pin';
};
export type CommentsPinErrors = {
    /**
     * The request does not match what the endpoint takes: `issues` lists what was wrong, each with its place in the request (`path`, `query`, `headers` or `body`, then the field), and `field` names the first. Reading may stop at the first problem. Nothing was done.
     */
    400: InvalidRequestEncoded;
    /**
     * Send an API key as a bearer token, or sign in: the request has no valid credentials.
     */
    401: UnauthenticatedEncoded;
    /**
     * The credentials are valid but do not allow this: `permission` names what the caller's role, key or token lacks, or `reason` says why.
     */
    403: ForbiddenEncoded;
    /**
     * No workspace has this id, or you are not a member of it: both are answered alike. Check the `Peal-Workspace` header. | No comment thread of the workspace matches this post. | No comment of the workspace has this id.
     */
    404: WorkspaceNotFoundEncoded | ThreadNotFoundEncoded | CommentNotFoundEncoded;
    /**
     * The platform no longer shows this comment. | The social account cannot pin or unpin comments on this platform now (reconnect it, or only TikTok Business supports pinning). | Another pin or unpin action on this comment is already in progress. | The `Idempotency-Key` was sent before with another request: nothing was made. Send a new request under a new key.
     */
    409: CommentGoneEncoded | PinUnavailableEncoded | PinPendingEncoded | IdempotencyKeyReusedEncoded;
    /**
     * The key or application sent more requests this minute than it may: wait `retryAfterSeconds` (the `Retry-After` header), then send again. Nothing was done. `RateLimit-Limit`, `RateLimit-Remaining` and `RateLimit-Reset` on every answer say where the caller stands.
     */
    429: RateLimitedEncoded;
};
export type CommentsPinError = CommentsPinErrors[keyof CommentsPinErrors];
export type CommentsPinResponses = {
    /**
     * Result of pinning or unpinning a comment.
     */
    200: CommentPinResult;
};
export type CommentsPinResponse = CommentsPinResponses[keyof CommentsPinResponses];
export type CommentsSetModerationStatusData = {
    body: SetCommentModerationStatus;
    headers?: {
        /**
         * The workspace the request acts in. An API key acts in its own workspace, so it may leave this out.
         */
        'peal-workspace'?: string;
        /**
         * Any string of 1 to 255 characters the client draws once per change it means to make. Sent again with the same request within 30 days, the change applies once and the first answer comes back; sent with another request, it is refused (`idempotency_key_reused`) where the request creates something. The webhooks routes differ, as their descriptions say: a create under a key that made an endpoint is refused (`webhook_already_created`), with no expiry, since a secret is never shown twice; a rotation draws a new secret each time; a change applies again alike.
         */
        'idempotency-key'?: string;
    };
    path: {
        /**
         * A thread id (`id` from list comments), Peal post id, platform post id (with `socialAccountId`), or `external` when `platformPostId` is passed in the query/body.
         */
        postId: string;
        /**
         * The URL-safe comment id (`id` from list post comments) or platform comment id.
         */
        commentId: string;
    };
    query?: never;
    url: '/api/v1/inbox/comments/{postId}/{commentId}/moderation';
};
export type CommentsSetModerationStatusErrors = {
    /**
     * The request does not match what the endpoint takes: `issues` lists what was wrong, each with its place in the request (`path`, `query`, `headers` or `body`, then the field), and `field` names the first. Reading may stop at the first problem. Nothing was done.
     */
    400: InvalidRequestEncoded;
    /**
     * Send an API key as a bearer token, or sign in: the request has no valid credentials.
     */
    401: UnauthenticatedEncoded;
    /**
     * The credentials are valid but do not allow this: `permission` names what the caller's role, key or token lacks, or `reason` says why.
     */
    403: ForbiddenEncoded;
    /**
     * No workspace has this id, or you are not a member of it: both are answered alike. Check the `Peal-Workspace` header. | No comment thread of the workspace matches this post. | No comment of the workspace has this id.
     */
    404: WorkspaceNotFoundEncoded | ThreadNotFoundEncoded | CommentNotFoundEncoded;
    /**
     * The platform no longer shows this comment. | The social account cannot hide, unhide or delete this comment now. | Another moderation action on this comment is already on its way. | The `Idempotency-Key` was sent before with another request: nothing was made. Send a new request under a new key.
     */
    409: CommentGoneEncoded | ModerationUnavailableEncoded | ModerationPendingEncoded | IdempotencyKeyReusedEncoded;
    /**
     * The key or application sent more requests this minute than it may: wait `retryAfterSeconds` (the `Retry-After` header), then send again. Nothing was done. `RateLimit-Limit`, `RateLimit-Remaining` and `RateLimit-Reset` on every answer say where the caller stands.
     */
    429: RateLimitedEncoded;
};
export type CommentsSetModerationStatusError = CommentsSetModerationStatusErrors[keyof CommentsSetModerationStatusErrors];
export type CommentsSetModerationStatusResponses = {
    /**
     * Result of setting a YouTube comment's explicit moderation status.
     */
    200: CommentModerationStatusResult;
};
export type CommentsSetModerationStatusResponse = CommentsSetModerationStatusResponses[keyof CommentsSetModerationStatusResponses];
export type CommentsPrivateReplyData = {
    body: CreatePrivateReply;
    headers?: {
        /**
         * The workspace the request acts in. An API key acts in its own workspace, so it may leave this out.
         */
        'peal-workspace'?: string;
        /**
         * Any string of 1 to 255 characters the client draws once per change it means to make. Sent again with the same request within 30 days, the change applies once and the first answer comes back; sent with another request, it is refused (`idempotency_key_reused`) where the request creates something. The webhooks routes differ, as their descriptions say: a create under a key that made an endpoint is refused (`webhook_already_created`), with no expiry, since a secret is never shown twice; a rotation draws a new secret each time; a change applies again alike.
         */
        'idempotency-key'?: string;
    };
    path: {
        /**
         * A thread id (`id` from list comments), Peal post id, platform post id (with `socialAccountId`), or `external` when `platformPostId` is passed in the query/body.
         */
        postId: string;
        /**
         * The URL-safe comment id (`id` from list post comments) or platform comment id.
         */
        commentId: string;
    };
    query?: never;
    url: '/api/v1/inbox/comments/{postId}/{commentId}/private-reply';
};
export type CommentsPrivateReplyErrors = {
    /**
     * The request does not match what the endpoint takes: `issues` lists what was wrong, each with its place in the request (`path`, `query`, `headers` or `body`, then the field), and `field` names the first. Reading may stop at the first problem. Nothing was done.
     */
    400: InvalidRequestEncoded;
    /**
     * Send an API key as a bearer token, or sign in: the request has no valid credentials.
     */
    401: UnauthenticatedEncoded;
    /**
     * The credentials are valid but do not allow this: `permission` names what the caller's role, key or token lacks, or `reason` says why. | The workspace has not allowed this application to send messages.
     */
    403: ForbiddenEncoded | ConsentNeededEncoded;
    /**
     * No workspace has this id, or you are not a member of it: both are answered alike. Check the `Peal-Workspace` header. | No comment thread of the workspace matches this post. | No comment of the workspace has this id.
     */
    404: WorkspaceNotFoundEncoded | ThreadNotFoundEncoded | CommentNotFoundEncoded;
    /**
     * This comment cannot receive a private reply: it is the account's own comment, gone, or older than the 7-day window. | Direct messages are turned off for this social account: turn them on first. | The social account cannot send a private reply now: reconnect it, or this platform does not support private replies. | A private reply for this comment has already been sent or is on its way. | The `Idempotency-Key` was sent before with another request: nothing was made. Send a new request under a new key.
     */
    409: PrivateReplyNotPossibleEncoded | MessagesOffEncoded | PrivateReplyUnavailableEncoded | PrivateReplyExistsEncoded | IdempotencyKeyReusedEncoded;
    /**
     * The reply has no text. | The reply is longer than this platform allows (`maximum`).
     */
    422: ReplyEmptyEncoded | ReplyTooLongEncoded;
    /**
     * The key or application sent more requests this minute than it may: wait `retryAfterSeconds` (the `Retry-After` header), then send again. Nothing was done. `RateLimit-Limit`, `RateLimit-Remaining` and `RateLimit-Reset` on every answer say where the caller stands.
     */
    429: RateLimitedEncoded;
};
export type CommentsPrivateReplyError = CommentsPrivateReplyErrors[keyof CommentsPrivateReplyErrors];
export type CommentsPrivateReplyResponses = {
    /**
     * Receipt for a one-time private reply queued for at-most-once delivery.
     */
    200: PrivateReplyAccepted;
};
export type CommentsPrivateReplyResponse = CommentsPrivateReplyResponses[keyof CommentsPrivateReplyResponses];
export type CommentsReopenData = {
    body?: never;
    headers?: {
        /**
         * The workspace the request acts in. An API key acts in its own workspace, so it may leave this out.
         */
        'peal-workspace'?: string;
        /**
         * Any string of 1 to 255 characters the client draws once per change it means to make. Sent again with the same request within 30 days, the change applies once and the first answer comes back; sent with another request, it is refused (`idempotency_key_reused`) where the request creates something. The webhooks routes differ, as their descriptions say: a create under a key that made an endpoint is refused (`webhook_already_created`), with no expiry, since a secret is never shown twice; a rotation draws a new secret each time; a change applies again alike.
         */
        'idempotency-key'?: string;
    };
    path: {
        /**
         * A thread id (`id` from list comments), Peal post id, platform post id (with `socialAccountId`), or `external` when `platformPostId` is passed in the query/body.
         */
        postId: string;
        /**
         * The URL-safe comment id (`id` from list post comments) or platform comment id.
         */
        commentId: string;
    };
    query?: {
        /**
         * Disambiguates a multi-channel Peal post, or names the connected social account when reading/acting on an external post published outside Peal.
         */
        socialAccountId?: string;
        /**
         * Optional platform post identifier for posts published outside Peal (use with `socialAccountId`, e.g. with `{postId}=external` for slash-bearing ids like Bluesky AT-URIs).
         */
        platformPostId?: string;
    };
    url: '/api/v1/inbox/comments/{postId}/{commentId}/archive';
};
export type CommentsReopenErrors = {
    /**
     * The request does not match what the endpoint takes: `issues` lists what was wrong, each with its place in the request (`path`, `query`, `headers` or `body`, then the field), and `field` names the first. Reading may stop at the first problem. Nothing was done.
     */
    400: InvalidRequestEncoded;
    /**
     * Send an API key as a bearer token, or sign in: the request has no valid credentials.
     */
    401: UnauthenticatedEncoded;
    /**
     * The credentials are valid but do not allow this: `permission` names what the caller's role, key or token lacks, or `reason` says why.
     */
    403: ForbiddenEncoded;
    /**
     * No workspace has this id, or you are not a member of it: both are answered alike. Check the `Peal-Workspace` header. | No comment thread of the workspace matches this post. | No comment of the workspace has this id.
     */
    404: WorkspaceNotFoundEncoded | ThreadNotFoundEncoded | CommentNotFoundEncoded;
    /**
     * The `Idempotency-Key` was sent before with another request: nothing was made. Send a new request under a new key.
     */
    409: IdempotencyKeyReusedEncoded;
    /**
     * The key or application sent more requests this minute than it may: wait `retryAfterSeconds` (the `Retry-After` header), then send again. Nothing was done. `RateLimit-Limit`, `RateLimit-Remaining` and `RateLimit-Reset` on every answer say where the caller stands.
     */
    429: RateLimitedEncoded;
};
export type CommentsReopenError = CommentsReopenErrors[keyof CommentsReopenErrors];
export type CommentsReopenResponses = {
    /**
     * Result of archiving or reopening a comment.
     */
    200: CommentArchiveResult;
};
export type CommentsReopenResponse = CommentsReopenResponses[keyof CommentsReopenResponses];
export type CommentsArchiveData = {
    body?: never;
    headers?: {
        /**
         * The workspace the request acts in. An API key acts in its own workspace, so it may leave this out.
         */
        'peal-workspace'?: string;
        /**
         * Any string of 1 to 255 characters the client draws once per change it means to make. Sent again with the same request within 30 days, the change applies once and the first answer comes back; sent with another request, it is refused (`idempotency_key_reused`) where the request creates something. The webhooks routes differ, as their descriptions say: a create under a key that made an endpoint is refused (`webhook_already_created`), with no expiry, since a secret is never shown twice; a rotation draws a new secret each time; a change applies again alike.
         */
        'idempotency-key'?: string;
    };
    path: {
        /**
         * A thread id (`id` from list comments), Peal post id, platform post id (with `socialAccountId`), or `external` when `platformPostId` is passed in the query/body.
         */
        postId: string;
        /**
         * The URL-safe comment id (`id` from list post comments) or platform comment id.
         */
        commentId: string;
    };
    query?: {
        /**
         * Disambiguates a multi-channel Peal post, or names the connected social account when reading/acting on an external post published outside Peal.
         */
        socialAccountId?: string;
        /**
         * Optional platform post identifier for posts published outside Peal (use with `socialAccountId`, e.g. with `{postId}=external` for slash-bearing ids like Bluesky AT-URIs).
         */
        platformPostId?: string;
    };
    url: '/api/v1/inbox/comments/{postId}/{commentId}/archive';
};
export type CommentsArchiveErrors = {
    /**
     * The request does not match what the endpoint takes: `issues` lists what was wrong, each with its place in the request (`path`, `query`, `headers` or `body`, then the field), and `field` names the first. Reading may stop at the first problem. Nothing was done.
     */
    400: InvalidRequestEncoded;
    /**
     * Send an API key as a bearer token, or sign in: the request has no valid credentials.
     */
    401: UnauthenticatedEncoded;
    /**
     * The credentials are valid but do not allow this: `permission` names what the caller's role, key or token lacks, or `reason` says why.
     */
    403: ForbiddenEncoded;
    /**
     * No workspace has this id, or you are not a member of it: both are answered alike. Check the `Peal-Workspace` header. | No comment thread of the workspace matches this post. | No comment of the workspace has this id.
     */
    404: WorkspaceNotFoundEncoded | ThreadNotFoundEncoded | CommentNotFoundEncoded;
    /**
     * The `Idempotency-Key` was sent before with another request: nothing was made. Send a new request under a new key.
     */
    409: IdempotencyKeyReusedEncoded;
    /**
     * The key or application sent more requests this minute than it may: wait `retryAfterSeconds` (the `Retry-After` header), then send again. Nothing was done. `RateLimit-Limit`, `RateLimit-Remaining` and `RateLimit-Reset` on every answer say where the caller stands.
     */
    429: RateLimitedEncoded;
};
export type CommentsArchiveError = CommentsArchiveErrors[keyof CommentsArchiveErrors];
export type CommentsArchiveResponses = {
    /**
     * Result of archiving or reopening a comment.
     */
    200: CommentArchiveResult;
};
export type CommentsArchiveResponse = CommentsArchiveResponses[keyof CommentsArchiveResponses];
export type CommentsConfirmData = {
    body: ConfirmCommentReply;
    headers?: {
        /**
         * The workspace the request acts in. An API key acts in its own workspace, so it may leave this out.
         */
        'peal-workspace'?: string;
        /**
         * Any string of 1 to 255 characters the client draws once per change it means to make. Sent again with the same request within 30 days, the change applies once and the first answer comes back; sent with another request, it is refused (`idempotency_key_reused`) where the request creates something. The webhooks routes differ, as their descriptions say: a create under a key that made an endpoint is refused (`webhook_already_created`), with no expiry, since a secret is never shown twice; a rotation draws a new secret each time; a change applies again alike.
         */
        'idempotency-key'?: string;
    };
    path: {
        /**
         * A thread id (`id` from list comments), Peal post id, platform post id (with `socialAccountId`), or `external` when `platformPostId` is passed in the query/body.
         */
        postId: string;
        /**
         * The URL-safe comment id (`id` from list post comments) or platform comment id.
         */
        commentId: string;
    };
    query?: never;
    url: '/api/v1/inbox/comments/{postId}/{commentId}/confirm';
};
export type CommentsConfirmErrors = {
    /**
     * The request does not match what the endpoint takes: `issues` lists what was wrong, each with its place in the request (`path`, `query`, `headers` or `body`, then the field), and `field` names the first. Reading may stop at the first problem. Nothing was done.
     */
    400: InvalidRequestEncoded;
    /**
     * Send an API key as a bearer token, or sign in: the request has no valid credentials.
     */
    401: UnauthenticatedEncoded;
    /**
     * The credentials are valid but do not allow this: `permission` names what the caller's role, key or token lacks, or `reason` says why. | The workspace has not allowed this application to send messages.
     */
    403: ForbiddenEncoded | ConsentNeededEncoded;
    /**
     * No workspace has this id, or you are not a member of it: both are answered alike. Check the `Peal-Workspace` header. | No comment thread of the workspace matches this post. | No comment of the workspace has this id. | This comment has no reply with this id.
     */
    404: WorkspaceNotFoundEncoded | ThreadNotFoundEncoded | CommentNotFoundEncoded | ReplyNotFoundEncoded;
    /**
     * Only an unconfirmed reply can be confirmed. | The `Idempotency-Key` was sent before with another request: nothing was made. Send a new request under a new key.
     */
    409: NotUnconfirmedEncoded | IdempotencyKeyReusedEncoded;
    /**
     * The key or application sent more requests this minute than it may: wait `retryAfterSeconds` (the `Retry-After` header), then send again. Nothing was done. `RateLimit-Limit`, `RateLimit-Remaining` and `RateLimit-Reset` on every answer say where the caller stands.
     */
    429: RateLimitedEncoded;
};
export type CommentsConfirmError = CommentsConfirmErrors[keyof CommentsConfirmErrors];
export type CommentsConfirmResponses = {
    /**
     * Result of confirming an unconfirmed reply.
     */
    200: ConfirmReplyResult;
};
export type CommentsConfirmResponse = CommentsConfirmResponses[keyof CommentsConfirmResponses];
export type CommentAutomationsListData = {
    body?: never;
    headers?: {
        /**
         * The workspace the request acts in. An API key acts in its own workspace, so it may leave this out.
         */
        'peal-workspace'?: string;
    };
    path?: never;
    query?: {
        /**
         * Limit to automations scoped to this social account (account-wide or external platform posts).
         */
        socialAccountId?: string;
        /**
         * Limit to automations scoped to this external platform post identifier.
         */
        platformPostId?: string;
        /**
         * Limit to automations scoped to this Peal post.
         */
        postId?: string;
        /**
         * Filter by current status: `active` or `paused`.
         */
        status?: 'active' | 'paused';
    };
    url: '/api/v1/comment-automations';
};
export type CommentAutomationsListErrors = {
    /**
     * The request does not match what the endpoint takes: `issues` lists what was wrong, each with its place in the request (`path`, `query`, `headers` or `body`, then the field), and `field` names the first. Reading may stop at the first problem. Nothing was done.
     */
    400: InvalidRequestEncoded;
    /**
     * Send an API key as a bearer token, or sign in: the request has no valid credentials.
     */
    401: UnauthenticatedEncoded;
    /**
     * The credentials are valid but do not allow this: `permission` names what the caller's role, key or token lacks, or `reason` says why.
     */
    403: ForbiddenEncoded;
    /**
     * No workspace has this id, or you are not a member of it: both are answered alike. Check the `Peal-Workspace` header.
     */
    404: WorkspaceNotFoundEncoded;
    /**
     * The key or application sent more requests this minute than it may: wait `retryAfterSeconds` (the `Retry-After` header), then send again. Nothing was done. `RateLimit-Limit`, `RateLimit-Remaining` and `RateLimit-Reset` on every answer say where the caller stands.
     */
    429: RateLimitedEncoded;
};
export type CommentAutomationsListError = CommentAutomationsListErrors[keyof CommentAutomationsListErrors];
export type CommentAutomationsListResponses = {
    /**
     * The workspace's active and paused comment automations.
     */
    200: CommentAutomationList;
};
export type CommentAutomationsListResponse = CommentAutomationsListResponses[keyof CommentAutomationsListResponses];
export type CommentAutomationsCreateData = {
    body: CreateCommentAutomation;
    headers?: {
        /**
         * The workspace the request acts in. An API key acts in its own workspace, so it may leave this out.
         */
        'peal-workspace'?: string;
        /**
         * Any string of 1 to 255 characters the client draws once per change it means to make. Sent again with the same request within 30 days, the change applies once and the first answer comes back; sent with another request, it is refused (`idempotency_key_reused`) where the request creates something. The webhooks routes differ, as their descriptions say: a create under a key that made an endpoint is refused (`webhook_already_created`), with no expiry, since a secret is never shown twice; a rotation draws a new secret each time; a change applies again alike.
         */
        'idempotency-key'?: string;
    };
    path?: never;
    query?: never;
    url: '/api/v1/comment-automations';
};
export type CommentAutomationsCreateErrors = {
    /**
     * This platform does not allow automated replies to comments. | Provide zero to ten keywords of at most 60 characters each (no blank-only lists). | Automated direct messages are only supported on Instagram and Facebook; remove DM fields on reply-only platforms. | The automation's DM, comment reply variations, and publicReplyPolicy settings are incompatible. | The request does not match what the endpoint takes: `issues` lists what was wrong, each with its place in the request (`path`, `query`, `headers` or `body`, then the field), and `field` names the first. Reading may stop at the first problem. Nothing was done.
     */
    400: AutomationNotPossibleEncoded | InvalidKeywordsEncoded | DmNotSupportedEncoded | InvalidAutomationActionEncoded | InvalidRequestEncoded;
    /**
     * Send an API key as a bearer token, or sign in: the request has no valid credentials.
     */
    401: UnauthenticatedEncoded;
    /**
     * The credentials are valid but do not allow this: `permission` names what the caller's role, key or token lacks, or `reason` says why.
     */
    403: ForbiddenEncoded;
    /**
     * No workspace has this id, or you are not a member of it: both are answered alike. Check the `Peal-Workspace` header. | No social account of the workspace has this id.
     */
    404: WorkspaceNotFoundEncoded | SocialAccountNotFoundEncoded;
    /**
     * A comment automation with this id already exists with different settings. | This workspace already has the maximum number of active or paused comment automations; delete one first. | The `Idempotency-Key` was sent before with another request: nothing was made. Send a new request under a new key.
     */
    409: AutomationExistsEncoded | TooManyAutomationsEncoded | IdempotencyKeyReusedEncoded;
    /**
     * The reply has no text. | The reply is longer than this platform allows (`maximum`).
     */
    422: ReplyEmptyEncoded | ReplyTooLongEncoded;
    /**
     * The key or application sent more requests this minute than it may: wait `retryAfterSeconds` (the `Retry-After` header), then send again. Nothing was done. `RateLimit-Limit`, `RateLimit-Remaining` and `RateLimit-Reset` on every answer say where the caller stands.
     */
    429: RateLimitedEncoded;
};
export type CommentAutomationsCreateError = CommentAutomationsCreateErrors[keyof CommentAutomationsCreateErrors];
export type CommentAutomationsCreateResponses = {
    /**
     * A keyword-driven comment automation rule and its current runtime state.
     */
    201: CommentAutomation;
};
export type CommentAutomationsCreateResponse = CommentAutomationsCreateResponses[keyof CommentAutomationsCreateResponses];
export type CommentAutomationsDeleteData = {
    body?: never;
    headers?: {
        /**
         * The workspace the request acts in. An API key acts in its own workspace, so it may leave this out.
         */
        'peal-workspace'?: string;
        /**
         * Any string of 1 to 255 characters the client draws once per change it means to make. Sent again with the same request within 30 days, the change applies once and the first answer comes back; sent with another request, it is refused (`idempotency_key_reused`) where the request creates something. The webhooks routes differ, as their descriptions say: a create under a key that made an endpoint is refused (`webhook_already_created`), with no expiry, since a secret is never shown twice; a rotation draws a new secret each time; a change applies again alike.
         */
        'idempotency-key'?: string;
    };
    path: {
        /**
         * The comment automation's identifier.
         */
        automationId: string;
    };
    query?: never;
    url: '/api/v1/comment-automations/{automationId}';
};
export type CommentAutomationsDeleteErrors = {
    /**
     * The request does not match what the endpoint takes: `issues` lists what was wrong, each with its place in the request (`path`, `query`, `headers` or `body`, then the field), and `field` names the first. Reading may stop at the first problem. Nothing was done.
     */
    400: InvalidRequestEncoded;
    /**
     * Send an API key as a bearer token, or sign in: the request has no valid credentials.
     */
    401: UnauthenticatedEncoded;
    /**
     * The credentials are valid but do not allow this: `permission` names what the caller's role, key or token lacks, or `reason` says why.
     */
    403: ForbiddenEncoded;
    /**
     * No workspace has this id, or you are not a member of it: both are answered alike. Check the `Peal-Workspace` header. | No comment automation with this id exists in this workspace.
     */
    404: WorkspaceNotFoundEncoded | AutomationNotFoundEncoded;
    /**
     * The `Idempotency-Key` was sent before with another request: nothing was made. Send a new request under a new key.
     */
    409: IdempotencyKeyReusedEncoded;
    /**
     * The key or application sent more requests this minute than it may: wait `retryAfterSeconds` (the `Retry-After` header), then send again. Nothing was done. `RateLimit-Limit`, `RateLimit-Remaining` and `RateLimit-Reset` on every answer say where the caller stands.
     */
    429: RateLimitedEncoded;
};
export type CommentAutomationsDeleteError = CommentAutomationsDeleteErrors[keyof CommentAutomationsDeleteErrors];
export type CommentAutomationsDeleteResponses = {
    /**
     * <No Content>
     */
    204: void;
};
export type CommentAutomationsDeleteResponse = CommentAutomationsDeleteResponses[keyof CommentAutomationsDeleteResponses];
export type CommentAutomationsGetData = {
    body?: never;
    headers?: {
        /**
         * The workspace the request acts in. An API key acts in its own workspace, so it may leave this out.
         */
        'peal-workspace'?: string;
    };
    path: {
        /**
         * The comment automation's identifier.
         */
        automationId: string;
    };
    query?: never;
    url: '/api/v1/comment-automations/{automationId}';
};
export type CommentAutomationsGetErrors = {
    /**
     * The request does not match what the endpoint takes: `issues` lists what was wrong, each with its place in the request (`path`, `query`, `headers` or `body`, then the field), and `field` names the first. Reading may stop at the first problem. Nothing was done.
     */
    400: InvalidRequestEncoded;
    /**
     * Send an API key as a bearer token, or sign in: the request has no valid credentials.
     */
    401: UnauthenticatedEncoded;
    /**
     * The credentials are valid but do not allow this: `permission` names what the caller's role, key or token lacks, or `reason` says why.
     */
    403: ForbiddenEncoded;
    /**
     * No workspace has this id, or you are not a member of it: both are answered alike. Check the `Peal-Workspace` header. | No comment automation with this id exists in this workspace.
     */
    404: WorkspaceNotFoundEncoded | AutomationNotFoundEncoded;
    /**
     * The key or application sent more requests this minute than it may: wait `retryAfterSeconds` (the `Retry-After` header), then send again. Nothing was done. `RateLimit-Limit`, `RateLimit-Remaining` and `RateLimit-Reset` on every answer say where the caller stands.
     */
    429: RateLimitedEncoded;
};
export type CommentAutomationsGetError = CommentAutomationsGetErrors[keyof CommentAutomationsGetErrors];
export type CommentAutomationsGetResponses = {
    /**
     * A keyword-driven comment automation rule and its current runtime state.
     */
    200: CommentAutomation;
};
export type CommentAutomationsGetResponse = CommentAutomationsGetResponses[keyof CommentAutomationsGetResponses];
export type CommentAutomationsUpdateData = {
    body: UpdateCommentAutomation;
    headers?: {
        /**
         * The workspace the request acts in. An API key acts in its own workspace, so it may leave this out.
         */
        'peal-workspace'?: string;
        /**
         * Any string of 1 to 255 characters the client draws once per change it means to make. Sent again with the same request within 30 days, the change applies once and the first answer comes back; sent with another request, it is refused (`idempotency_key_reused`) where the request creates something. The webhooks routes differ, as their descriptions say: a create under a key that made an endpoint is refused (`webhook_already_created`), with no expiry, since a secret is never shown twice; a rotation draws a new secret each time; a change applies again alike.
         */
        'idempotency-key'?: string;
    };
    path: {
        /**
         * The comment automation's identifier.
         */
        automationId: string;
    };
    query?: never;
    url: '/api/v1/comment-automations/{automationId}';
};
export type CommentAutomationsUpdateErrors = {
    /**
     * Provide zero to ten keywords of at most 60 characters each (no blank-only lists). | Automated direct messages are only supported on Instagram and Facebook; remove DM fields on reply-only platforms. | The automation's DM, comment reply variations, and publicReplyPolicy settings are incompatible. | The request does not match what the endpoint takes: `issues` lists what was wrong, each with its place in the request (`path`, `query`, `headers` or `body`, then the field), and `field` names the first. Reading may stop at the first problem. Nothing was done.
     */
    400: InvalidKeywordsEncoded | DmNotSupportedEncoded | InvalidAutomationActionEncoded | InvalidRequestEncoded;
    /**
     * Send an API key as a bearer token, or sign in: the request has no valid credentials.
     */
    401: UnauthenticatedEncoded;
    /**
     * The credentials are valid but do not allow this: `permission` names what the caller's role, key or token lacks, or `reason` says why.
     */
    403: ForbiddenEncoded;
    /**
     * No workspace has this id, or you are not a member of it: both are answered alike. Check the `Peal-Workspace` header. | No comment automation with this id exists in this workspace.
     */
    404: WorkspaceNotFoundEncoded | AutomationNotFoundEncoded;
    /**
     * This comment automation has already ended and can no longer be changed. | The `Idempotency-Key` was sent before with another request: nothing was made. Send a new request under a new key.
     */
    409: AutomationOverEncoded | IdempotencyKeyReusedEncoded;
    /**
     * The reply has no text. | The reply is longer than this platform allows (`maximum`).
     */
    422: ReplyEmptyEncoded | ReplyTooLongEncoded;
    /**
     * The key or application sent more requests this minute than it may: wait `retryAfterSeconds` (the `Retry-After` header), then send again. Nothing was done. `RateLimit-Limit`, `RateLimit-Remaining` and `RateLimit-Reset` on every answer say where the caller stands.
     */
    429: RateLimitedEncoded;
};
export type CommentAutomationsUpdateError = CommentAutomationsUpdateErrors[keyof CommentAutomationsUpdateErrors];
export type CommentAutomationsUpdateResponses = {
    /**
     * A keyword-driven comment automation rule and its current runtime state.
     */
    200: CommentAutomation;
};
export type CommentAutomationsUpdateResponse = CommentAutomationsUpdateResponses[keyof CommentAutomationsUpdateResponses];
export type CommentAutomationsPauseData = {
    body?: never;
    headers?: {
        /**
         * The workspace the request acts in. An API key acts in its own workspace, so it may leave this out.
         */
        'peal-workspace'?: string;
        /**
         * Any string of 1 to 255 characters the client draws once per change it means to make. Sent again with the same request within 30 days, the change applies once and the first answer comes back; sent with another request, it is refused (`idempotency_key_reused`) where the request creates something. The webhooks routes differ, as their descriptions say: a create under a key that made an endpoint is refused (`webhook_already_created`), with no expiry, since a secret is never shown twice; a rotation draws a new secret each time; a change applies again alike.
         */
        'idempotency-key'?: string;
    };
    path: {
        /**
         * The comment automation's identifier.
         */
        automationId: string;
    };
    query?: never;
    url: '/api/v1/comment-automations/{automationId}/pause';
};
export type CommentAutomationsPauseErrors = {
    /**
     * The request does not match what the endpoint takes: `issues` lists what was wrong, each with its place in the request (`path`, `query`, `headers` or `body`, then the field), and `field` names the first. Reading may stop at the first problem. Nothing was done.
     */
    400: InvalidRequestEncoded;
    /**
     * Send an API key as a bearer token, or sign in: the request has no valid credentials.
     */
    401: UnauthenticatedEncoded;
    /**
     * The credentials are valid but do not allow this: `permission` names what the caller's role, key or token lacks, or `reason` says why.
     */
    403: ForbiddenEncoded;
    /**
     * No workspace has this id, or you are not a member of it: both are answered alike. Check the `Peal-Workspace` header. | No comment automation with this id exists in this workspace.
     */
    404: WorkspaceNotFoundEncoded | AutomationNotFoundEncoded;
    /**
     * This comment automation has already ended and can no longer be changed. | The `Idempotency-Key` was sent before with another request: nothing was made. Send a new request under a new key.
     */
    409: AutomationOverEncoded | IdempotencyKeyReusedEncoded;
    /**
     * The key or application sent more requests this minute than it may: wait `retryAfterSeconds` (the `Retry-After` header), then send again. Nothing was done. `RateLimit-Limit`, `RateLimit-Remaining` and `RateLimit-Reset` on every answer say where the caller stands.
     */
    429: RateLimitedEncoded;
};
export type CommentAutomationsPauseError = CommentAutomationsPauseErrors[keyof CommentAutomationsPauseErrors];
export type CommentAutomationsPauseResponses = {
    /**
     * A keyword-driven comment automation rule and its current runtime state.
     */
    200: CommentAutomation;
};
export type CommentAutomationsPauseResponse = CommentAutomationsPauseResponses[keyof CommentAutomationsPauseResponses];
export type CommentAutomationsResumeData = {
    body?: never;
    headers?: {
        /**
         * The workspace the request acts in. An API key acts in its own workspace, so it may leave this out.
         */
        'peal-workspace'?: string;
        /**
         * Any string of 1 to 255 characters the client draws once per change it means to make. Sent again with the same request within 30 days, the change applies once and the first answer comes back; sent with another request, it is refused (`idempotency_key_reused`) where the request creates something. The webhooks routes differ, as their descriptions say: a create under a key that made an endpoint is refused (`webhook_already_created`), with no expiry, since a secret is never shown twice; a rotation draws a new secret each time; a change applies again alike.
         */
        'idempotency-key'?: string;
    };
    path: {
        /**
         * The comment automation's identifier.
         */
        automationId: string;
    };
    query?: never;
    url: '/api/v1/comment-automations/{automationId}/resume';
};
export type CommentAutomationsResumeErrors = {
    /**
     * The request does not match what the endpoint takes: `issues` lists what was wrong, each with its place in the request (`path`, `query`, `headers` or `body`, then the field), and `field` names the first. Reading may stop at the first problem. Nothing was done.
     */
    400: InvalidRequestEncoded;
    /**
     * Send an API key as a bearer token, or sign in: the request has no valid credentials.
     */
    401: UnauthenticatedEncoded;
    /**
     * The credentials are valid but do not allow this: `permission` names what the caller's role, key or token lacks, or `reason` says why.
     */
    403: ForbiddenEncoded;
    /**
     * No workspace has this id, or you are not a member of it: both are answered alike. Check the `Peal-Workspace` header. | No comment automation with this id exists in this workspace.
     */
    404: WorkspaceNotFoundEncoded | AutomationNotFoundEncoded;
    /**
     * This comment automation has already ended and can no longer be changed. | The `Idempotency-Key` was sent before with another request: nothing was made. Send a new request under a new key.
     */
    409: AutomationOverEncoded | IdempotencyKeyReusedEncoded;
    /**
     * The key or application sent more requests this minute than it may: wait `retryAfterSeconds` (the `Retry-After` header), then send again. Nothing was done. `RateLimit-Limit`, `RateLimit-Remaining` and `RateLimit-Reset` on every answer say where the caller stands.
     */
    429: RateLimitedEncoded;
};
export type CommentAutomationsResumeError = CommentAutomationsResumeErrors[keyof CommentAutomationsResumeErrors];
export type CommentAutomationsResumeResponses = {
    /**
     * A keyword-driven comment automation rule and its current runtime state.
     */
    200: CommentAutomation;
};
export type CommentAutomationsResumeResponse = CommentAutomationsResumeResponses[keyof CommentAutomationsResumeResponses];
export type CommentAutomationsLogsData = {
    body?: never;
    headers?: {
        /**
         * The workspace the request acts in. An API key acts in its own workspace, so it may leave this out.
         */
        'peal-workspace'?: string;
    };
    path: {
        /**
         * The comment automation's identifier.
         */
        automationId: string;
    };
    query?: {
        status?: CommentAutomationExecutionStatus;
        limit?: string;
        missesLimit?: string;
    };
    url: '/api/v1/comment-automations/{automationId}/logs';
};
export type CommentAutomationsLogsErrors = {
    /**
     * The request does not match what the endpoint takes: `issues` lists what was wrong, each with its place in the request (`path`, `query`, `headers` or `body`, then the field), and `field` names the first. Reading may stop at the first problem. Nothing was done.
     */
    400: InvalidRequestEncoded;
    /**
     * Send an API key as a bearer token, or sign in: the request has no valid credentials.
     */
    401: UnauthenticatedEncoded;
    /**
     * The credentials are valid but do not allow this: `permission` names what the caller's role, key or token lacks, or `reason` says why.
     */
    403: ForbiddenEncoded;
    /**
     * No workspace has this id, or you are not a member of it: both are answered alike. Check the `Peal-Workspace` header. | No comment automation with this id exists in this workspace.
     */
    404: WorkspaceNotFoundEncoded | AutomationNotFoundEncoded;
    /**
     * The key or application sent more requests this minute than it may: wait `retryAfterSeconds` (the `Retry-After` header), then send again. Nothing was done. `RateLimit-Limit`, `RateLimit-Remaining` and `RateLimit-Reset` on every answer say where the caller stands.
     */
    429: RateLimitedEncoded;
};
export type CommentAutomationsLogsError = CommentAutomationsLogsErrors[keyof CommentAutomationsLogsErrors];
export type CommentAutomationsLogsResponses = {
    /**
     * Execution logs, non-matching keyword debug samples, and short-link click totals for a comment automation.
     */
    200: CommentAutomationLogs;
};
export type CommentAutomationsLogsResponse = CommentAutomationsLogsResponses[keyof CommentAutomationsLogsResponses];
export type InboxPostsUnlikeData = {
    body?: never;
    headers?: {
        /**
         * The workspace the request acts in. An API key acts in its own workspace, so it may leave this out.
         */
        'peal-workspace'?: string;
        /**
         * Any string of 1 to 255 characters the client draws once per change it means to make. Sent again with the same request within 30 days, the change applies once and the first answer comes back; sent with another request, it is refused (`idempotency_key_reused`) where the request creates something. The webhooks routes differ, as their descriptions say: a create under a key that made an endpoint is refused (`webhook_already_created`), with no expiry, since a secret is never shown twice; a rotation draws a new secret each time; a change applies again alike.
         */
        'idempotency-key'?: string;
    };
    path: {
        /**
         * A thread id (`id` from list comments), Peal post id, platform post id (with `socialAccountId`), or `external` when `platformPostId` is passed in the query/body.
         */
        postId: string;
    };
    query?: {
        /**
         * Disambiguates a multi-channel Peal post, or names the connected social account when reading/acting on an external post published outside Peal.
         */
        socialAccountId?: string;
        /**
         * Optional platform post identifier for posts published outside Peal (use with `socialAccountId`, e.g. with `{postId}=external` for slash-bearing ids like Bluesky AT-URIs).
         */
        platformPostId?: string;
    };
    url: '/api/v1/inbox/posts/{postId}/like';
};
export type InboxPostsUnlikeErrors = {
    /**
     * The request does not match what the endpoint takes: `issues` lists what was wrong, each with its place in the request (`path`, `query`, `headers` or `body`, then the field), and `field` names the first. Reading may stop at the first problem. Nothing was done.
     */
    400: InvalidRequestEncoded;
    /**
     * Send an API key as a bearer token, or sign in: the request has no valid credentials.
     */
    401: UnauthenticatedEncoded;
    /**
     * The credentials are valid but do not allow this: `permission` names what the caller's role, key or token lacks, or `reason` says why.
     */
    403: ForbiddenEncoded;
    /**
     * No workspace has this id, or you are not a member of it: both are answered alike. Check the `Peal-Workspace` header. | No comment thread of the workspace matches this post.
     */
    404: WorkspaceNotFoundEncoded | ThreadNotFoundEncoded;
    /**
     * The social account cannot like or unlike comments or posts on this platform now (reconnect it, or the platform/login does not support likes). | Another like or unlike action on this target is already in progress. | The `Idempotency-Key` was sent before with another request: nothing was made. Send a new request under a new key.
     */
    409: ReactionUnavailableEncoded | ReactionPendingEncoded | IdempotencyKeyReusedEncoded;
    /**
     * The key or application sent more requests this minute than it may: wait `retryAfterSeconds` (the `Retry-After` header), then send again. Nothing was done. `RateLimit-Limit`, `RateLimit-Remaining` and `RateLimit-Reset` on every answer say where the caller stands.
     */
    429: RateLimitedEncoded;
};
export type InboxPostsUnlikeError = InboxPostsUnlikeErrors[keyof InboxPostsUnlikeErrors];
export type InboxPostsUnlikeResponses = {
    /**
     * Result of liking or unliking a post.
     */
    200: PostReactionResult;
};
export type InboxPostsUnlikeResponse = InboxPostsUnlikeResponses[keyof InboxPostsUnlikeResponses];
export type InboxPostsLikeData = {
    body?: never;
    headers?: {
        /**
         * The workspace the request acts in. An API key acts in its own workspace, so it may leave this out.
         */
        'peal-workspace'?: string;
        /**
         * Any string of 1 to 255 characters the client draws once per change it means to make. Sent again with the same request within 30 days, the change applies once and the first answer comes back; sent with another request, it is refused (`idempotency_key_reused`) where the request creates something. The webhooks routes differ, as their descriptions say: a create under a key that made an endpoint is refused (`webhook_already_created`), with no expiry, since a secret is never shown twice; a rotation draws a new secret each time; a change applies again alike.
         */
        'idempotency-key'?: string;
    };
    path: {
        /**
         * A thread id (`id` from list comments), Peal post id, platform post id (with `socialAccountId`), or `external` when `platformPostId` is passed in the query/body.
         */
        postId: string;
    };
    query?: {
        /**
         * Disambiguates a multi-channel Peal post, or names the connected social account when reading/acting on an external post published outside Peal.
         */
        socialAccountId?: string;
        /**
         * Optional platform post identifier for posts published outside Peal (use with `socialAccountId`, e.g. with `{postId}=external` for slash-bearing ids like Bluesky AT-URIs).
         */
        platformPostId?: string;
    };
    url: '/api/v1/inbox/posts/{postId}/like';
};
export type InboxPostsLikeErrors = {
    /**
     * The request does not match what the endpoint takes: `issues` lists what was wrong, each with its place in the request (`path`, `query`, `headers` or `body`, then the field), and `field` names the first. Reading may stop at the first problem. Nothing was done.
     */
    400: InvalidRequestEncoded;
    /**
     * Send an API key as a bearer token, or sign in: the request has no valid credentials.
     */
    401: UnauthenticatedEncoded;
    /**
     * The credentials are valid but do not allow this: `permission` names what the caller's role, key or token lacks, or `reason` says why.
     */
    403: ForbiddenEncoded;
    /**
     * No workspace has this id, or you are not a member of it: both are answered alike. Check the `Peal-Workspace` header. | No comment thread of the workspace matches this post.
     */
    404: WorkspaceNotFoundEncoded | ThreadNotFoundEncoded;
    /**
     * The social account cannot like or unlike comments or posts on this platform now (reconnect it, or the platform/login does not support likes). | Another like or unlike action on this target is already in progress. | The `Idempotency-Key` was sent before with another request: nothing was made. Send a new request under a new key.
     */
    409: ReactionUnavailableEncoded | ReactionPendingEncoded | IdempotencyKeyReusedEncoded;
    /**
     * The key or application sent more requests this minute than it may: wait `retryAfterSeconds` (the `Retry-After` header), then send again. Nothing was done. `RateLimit-Limit`, `RateLimit-Remaining` and `RateLimit-Reset` on every answer say where the caller stands.
     */
    429: RateLimitedEncoded;
};
export type InboxPostsLikeError = InboxPostsLikeErrors[keyof InboxPostsLikeErrors];
export type InboxPostsLikeResponses = {
    /**
     * Result of liking or unliking a post.
     */
    200: PostReactionResult;
};
export type InboxPostsLikeResponse = InboxPostsLikeResponses[keyof InboxPostsLikeResponses];
export type AdCommentsListData = {
    body?: never;
    headers?: {
        /**
         * The workspace the request acts in. An API key acts in its own workspace, so it may leave this out.
         */
        'peal-workspace'?: string;
    };
    path: {
        /**
         * The platform ad identifier (for example, a Meta ad id).
         */
        adId: string;
    };
    query?: {
        /**
         * The `nextCursor` of the page before, as given. Leave it out for the first page.
         */
        cursor?: string;
        limit?: string;
        /**
         * Optional connected social account id to associate with the ad creative when multiple accounts share the platform.
         */
        socialAccountId?: string;
    };
    url: '/api/v1/ads/{adId}/comments';
};
export type AdCommentsListErrors = {
    /**
     * The cursor is not one this list gave. Start again from the first page. | The request does not match what the endpoint takes: `issues` lists what was wrong, each with its place in the request (`path`, `query`, `headers` or `body`, then the field), and `field` names the first. Reading may stop at the first problem. Nothing was done.
     */
    400: InvalidCursorEncoded | InvalidRequestEncoded;
    /**
     * Send an API key as a bearer token, or sign in: the request has no valid credentials.
     */
    401: UnauthenticatedEncoded;
    /**
     * The credentials are valid but do not allow this: `permission` names what the caller's role, key or token lacks, or `reason` says why.
     */
    403: ForbiddenEncoded;
    /**
     * No workspace has this id, or you are not a member of it: both are answered alike. Check the `Peal-Workspace` header. | No comment thread of the workspace matches this post.
     */
    404: WorkspaceNotFoundEncoded | ThreadNotFoundEncoded;
    /**
     * The key or application sent more requests this minute than it may: wait `retryAfterSeconds` (the `Retry-After` header), then send again. Nothing was done. `RateLimit-Limit`, `RateLimit-Remaining` and `RateLimit-Reset` on every answer say where the caller stands.
     */
    429: RateLimitedEncoded;
};
export type AdCommentsListError = AdCommentsListErrors[keyof AdCommentsListErrors];
export type AdCommentsListResponses = {
    /**
     * One page of comments and nested replies for a post.
     */
    200: PostCommentsPage;
};
export type AdCommentsListResponse = AdCommentsListResponses[keyof AdCommentsListResponses];
export type AdCommentsReplyData = {
    body: CreateCommentReply;
    headers?: {
        /**
         * The workspace the request acts in. An API key acts in its own workspace, so it may leave this out.
         */
        'peal-workspace'?: string;
        /**
         * Any string of 1 to 255 characters the client draws once per change it means to make. Sent again with the same request within 30 days, the change applies once and the first answer comes back; sent with another request, it is refused (`idempotency_key_reused`) where the request creates something. The webhooks routes differ, as their descriptions say: a create under a key that made an endpoint is refused (`webhook_already_created`), with no expiry, since a secret is never shown twice; a rotation draws a new secret each time; a change applies again alike.
         */
        'idempotency-key'?: string;
    };
    path: {
        /**
         * The platform ad identifier (for example, a Meta ad id).
         */
        adId: string;
    };
    query?: never;
    url: '/api/v1/ads/{adId}/comments';
};
export type AdCommentsReplyErrors = {
    /**
     * Photo attachments on comment replies require an HTTPS URL and are only supported on Facebook. | The request does not match what the endpoint takes: `issues` lists what was wrong, each with its place in the request (`path`, `query`, `headers` or `body`, then the field), and `field` names the first. Reading may stop at the first problem. Nothing was done.
     */
    400: AttachmentNotSupportedEncoded | InvalidRequestEncoded;
    /**
     * Send an API key as a bearer token, or sign in: the request has no valid credentials.
     */
    401: UnauthenticatedEncoded;
    /**
     * The credentials are valid but do not allow this: `permission` names what the caller's role, key or token lacks, or `reason` says why.
     */
    403: ForbiddenEncoded;
    /**
     * No workspace has this id, or you are not a member of it: both are answered alike. Check the `Peal-Workspace` header. | No comment thread of the workspace matches this post. | No comment of the workspace has this id.
     */
    404: WorkspaceNotFoundEncoded | ThreadNotFoundEncoded | CommentNotFoundEncoded;
    /**
     * The platform no longer shows this comment. | A reply to this comment is already on its way or waiting to be confirmed. | The social account cannot reply on this platform now: reconnect it, or this platform is not supported. | The `Idempotency-Key` was sent before with another request: nothing was made. Send a new request under a new key.
     */
    409: CommentGoneEncoded | ReplyPendingEncoded | ReplyUnavailableEncoded | IdempotencyKeyReusedEncoded;
    /**
     * The reply has no text. | The reply is longer than this platform allows (`maximum`).
     */
    422: ReplyEmptyEncoded | ReplyTooLongEncoded;
    /**
     * The key or application sent more requests this minute than it may: wait `retryAfterSeconds` (the `Retry-After` header), then send again. Nothing was done. `RateLimit-Limit`, `RateLimit-Remaining` and `RateLimit-Reset` on every answer say where the caller stands.
     */
    429: RateLimitedEncoded;
};
export type AdCommentsReplyError = AdCommentsReplyErrors[keyof AdCommentsReplyErrors];
export type AdCommentsReplyResponses = {
    /**
     * Receipt for a public comment reply or top-level comment queued for at-most-once delivery.
     */
    200: CommentReplyAccepted;
};
export type AdCommentsReplyResponse = AdCommentsReplyResponses[keyof AdCommentsReplyResponses];
export type AdCommentsDeleteData = {
    body?: never;
    headers?: {
        /**
         * The workspace the request acts in. An API key acts in its own workspace, so it may leave this out.
         */
        'peal-workspace'?: string;
        /**
         * Any string of 1 to 255 characters the client draws once per change it means to make. Sent again with the same request within 30 days, the change applies once and the first answer comes back; sent with another request, it is refused (`idempotency_key_reused`) where the request creates something. The webhooks routes differ, as their descriptions say: a create under a key that made an endpoint is refused (`webhook_already_created`), with no expiry, since a secret is never shown twice; a rotation draws a new secret each time; a change applies again alike.
         */
        'idempotency-key'?: string;
    };
    path: {
        /**
         * The platform ad identifier (for example, a Meta ad id).
         */
        adId: string;
        /**
         * The URL-safe comment id (`id` from list ad comments) or platform comment id.
         */
        commentId: string;
    };
    query?: {
        /**
         * Optional connected social account id to associate with the ad creative when multiple accounts share the platform.
         */
        socialAccountId?: string;
    };
    url: '/api/v1/ads/{adId}/comments/{commentId}';
};
export type AdCommentsDeleteErrors = {
    /**
     * The request does not match what the endpoint takes: `issues` lists what was wrong, each with its place in the request (`path`, `query`, `headers` or `body`, then the field), and `field` names the first. Reading may stop at the first problem. Nothing was done.
     */
    400: InvalidRequestEncoded;
    /**
     * Send an API key as a bearer token, or sign in: the request has no valid credentials.
     */
    401: UnauthenticatedEncoded;
    /**
     * The credentials are valid but do not allow this: `permission` names what the caller's role, key or token lacks, or `reason` says why.
     */
    403: ForbiddenEncoded;
    /**
     * No workspace has this id, or you are not a member of it: both are answered alike. Check the `Peal-Workspace` header. | No comment thread of the workspace matches this post. | No comment of the workspace has this id.
     */
    404: WorkspaceNotFoundEncoded | ThreadNotFoundEncoded | CommentNotFoundEncoded;
    /**
     * The platform no longer shows this comment. | Another moderation action on this comment is already on its way. | The social account cannot hide, unhide or delete this comment now. | The `Idempotency-Key` was sent before with another request: nothing was made. Send a new request under a new key.
     */
    409: CommentGoneEncoded | ModerationPendingEncoded | ModerationUnavailableEncoded | IdempotencyKeyReusedEncoded;
    /**
     * The key or application sent more requests this minute than it may: wait `retryAfterSeconds` (the `Retry-After` header), then send again. Nothing was done. `RateLimit-Limit`, `RateLimit-Remaining` and `RateLimit-Reset` on every answer say where the caller stands.
     */
    429: RateLimitedEncoded;
};
export type AdCommentsDeleteError = AdCommentsDeleteErrors[keyof AdCommentsDeleteErrors];
export type AdCommentsDeleteResponses = {
    /**
     * Result of hiding, unhiding, or deleting a comment.
     */
    200: CommentModerationResult;
};
export type AdCommentsDeleteResponse = AdCommentsDeleteResponses[keyof AdCommentsDeleteResponses];
export type MessagesListData = {
    body?: never;
    headers?: {
        /**
         * The workspace the request acts in. An API key acts in its own workspace, so it may leave this out.
         */
        'peal-workspace'?: string;
    };
    path?: never;
    query?: {
        /**
         * The `nextCursor` of the page before, as given. Leave it out for the first page.
         */
        cursor?: string;
        limit?: string;
        /**
         * Filter conversations to one connected social account.
         */
        socialAccountId?: string;
        platform?: InboxPlatform & unknown;
        status?: ConversationStatus & unknown;
        /**
         * Filter to unread (`true`) or read (`false`) conversations.
         */
        unread?: 'true' | 'false';
        updatedSince?: string;
        folder?: ConversationFolder & unknown;
    };
    url: '/api/v1/inbox/conversations';
};
export type MessagesListErrors = {
    /**
     * The cursor is not one this list gave. Start again from the first page. | The request does not match what the endpoint takes: `issues` lists what was wrong, each with its place in the request (`path`, `query`, `headers` or `body`, then the field), and `field` names the first. Reading may stop at the first problem. Nothing was done.
     */
    400: InvalidCursorEncoded | InvalidRequestEncoded;
    /**
     * Send an API key as a bearer token, or sign in: the request has no valid credentials.
     */
    401: UnauthenticatedEncoded;
    /**
     * The credentials are valid but do not allow this: `permission` names what the caller's role, key or token lacks, or `reason` says why. | The workspace has not allowed this application to send messages.
     */
    403: ForbiddenEncoded | ConsentNeededEncoded;
    /**
     * No workspace has this id, or you are not a member of it: both are answered alike. Check the `Peal-Workspace` header.
     */
    404: WorkspaceNotFoundEncoded;
    /**
     * The key or application sent more requests this minute than it may: wait `retryAfterSeconds` (the `Retry-After` header), then send again. Nothing was done. `RateLimit-Limit`, `RateLimit-Remaining` and `RateLimit-Reset` on every answer say where the caller stands.
     */
    429: RateLimitedEncoded;
};
export type MessagesListError = MessagesListErrors[keyof MessagesListErrors];
export type MessagesListResponses = {
    /**
     * One page of direct conversations plus partial-failure metadata.
     */
    200: ConversationPage;
};
export type MessagesListResponse = MessagesListResponses[keyof MessagesListResponses];
export type MessagesCreateData = {
    body: CreateConversationRequest;
    headers?: {
        /**
         * The workspace the request acts in. An API key acts in its own workspace, so it may leave this out.
         */
        'peal-workspace'?: string;
        /**
         * Any string of 1 to 255 characters the client draws once per change it means to make. Sent again with the same request within 30 days, the change applies once and the first answer comes back; sent with another request, it is refused (`idempotency_key_reused`) where the request creates something. The webhooks routes differ, as their descriptions say: a create under a key that made an endpoint is refused (`webhook_already_created`), with no expiry, since a secret is never shown twice; a rotation draws a new secret each time; a change applies again alike.
         */
        'idempotency-key'?: string;
    };
    path?: never;
    query?: never;
    url: '/api/v1/inbox/conversations';
};
export type MessagesCreateErrors = {
    /**
     * The direct message payload (attachments, buttons, quick replies, or cards) is not supported or violates platform limits (`reason`). | The request does not match what the endpoint takes: `issues` lists what was wrong, each with its place in the request (`path`, `query`, `headers` or `body`, then the field), and `field` names the first. Reading may stop at the first problem. Nothing was done.
     */
    400: PayloadNotSupportedEncoded | InvalidRequestEncoded;
    /**
     * Send an API key as a bearer token, or sign in: the request has no valid credentials.
     */
    401: UnauthenticatedEncoded;
    /**
     * The credentials are valid but do not allow this: `permission` names what the caller's role, key or token lacks, or `reason` says why. | The workspace has not allowed this application to send messages.
     */
    403: ForbiddenEncoded | ConsentNeededEncoded;
    /**
     * No workspace has this id, or you are not a member of it: both are answered alike. Check the `Peal-Workspace` header. | No social account of the workspace has this id.
     */
    404: WorkspaceNotFoundEncoded | SocialAccountNotFoundEncoded;
    /**
     * Direct messages are turned off for this social account: turn them on first. | Direct messages are unavailable for this social account: reconnect it with messaging permissions, or this platform does not support direct messages on this server. | The platform's reply window for this conversation is closed, or nobody else has written in it yet. | A message in this conversation is already on its way or waiting to be confirmed. | The `Idempotency-Key` was sent before with another request: nothing was made. Send a new request under a new key.
     */
    409: MessagesOffEncoded | MessagesUnavailableEncoded | WindowClosedEncoded | MessagePendingEncoded | IdempotencyKeyReusedEncoded;
    /**
     * The reply has no text. | The reply is longer than this platform allows (`maximum`).
     */
    422: ReplyEmptyEncoded | ReplyTooLongEncoded;
    /**
     * The key or application sent more requests this minute than it may: wait `retryAfterSeconds` (the `Retry-After` header), then send again. Nothing was done. `RateLimit-Limit`, `RateLimit-Remaining` and `RateLimit-Reset` on every answer say where the caller stands.
     */
    429: RateLimitedEncoded;
};
export type MessagesCreateError = MessagesCreateErrors[keyof MessagesCreateErrors];
export type MessagesCreateResponses = {
    /**
     * Result of starting a new outbound direct conversation and queueing its opening message.
     */
    200: ConversationCreated;
};
export type MessagesCreateResponse = MessagesCreateResponses[keyof MessagesCreateResponses];
export type MessagesSearchData = {
    body?: never;
    headers?: {
        /**
         * The workspace the request acts in. An API key acts in its own workspace, so it may leave this out.
         */
        'peal-workspace'?: string;
    };
    path?: never;
    query: {
        /**
         * The `nextCursor` of the page before, as given. Leave it out for the first page.
         */
        cursor?: string;
        limit?: string;
        /**
         * Filter conversations to one connected social account.
         */
        socialAccountId?: string;
        platform?: InboxPlatform & unknown;
        status?: ConversationStatus & unknown;
        /**
         * Filter to unread (`true`) or read (`false`) conversations.
         */
        unread?: 'true' | 'false';
        updatedSince?: string;
        folder?: ConversationFolder & unknown;
        /**
         * Case-insensitive search query matched against participant handles, display names, and message text.
         */
        q: string;
    };
    url: '/api/v1/inbox/conversations/search';
};
export type MessagesSearchErrors = {
    /**
     * The cursor is not one this list gave. Start again from the first page. | The request does not match what the endpoint takes: `issues` lists what was wrong, each with its place in the request (`path`, `query`, `headers` or `body`, then the field), and `field` names the first. Reading may stop at the first problem. Nothing was done.
     */
    400: InvalidCursorEncoded | InvalidRequestEncoded;
    /**
     * Send an API key as a bearer token, or sign in: the request has no valid credentials.
     */
    401: UnauthenticatedEncoded;
    /**
     * The credentials are valid but do not allow this: `permission` names what the caller's role, key or token lacks, or `reason` says why. | The workspace has not allowed this application to send messages.
     */
    403: ForbiddenEncoded | ConsentNeededEncoded;
    /**
     * No workspace has this id, or you are not a member of it: both are answered alike. Check the `Peal-Workspace` header.
     */
    404: WorkspaceNotFoundEncoded;
    /**
     * The key or application sent more requests this minute than it may: wait `retryAfterSeconds` (the `Retry-After` header), then send again. Nothing was done. `RateLimit-Limit`, `RateLimit-Remaining` and `RateLimit-Reset` on every answer say where the caller stands.
     */
    429: RateLimitedEncoded;
};
export type MessagesSearchError = MessagesSearchErrors[keyof MessagesSearchErrors];
export type MessagesSearchResponses = {
    /**
     * One page of direct conversations plus partial-failure metadata.
     */
    200: ConversationPage;
};
export type MessagesSearchResponse = MessagesSearchResponses[keyof MessagesSearchResponses];
export type MessagesUnreadCountData = {
    body?: never;
    headers?: {
        /**
         * The workspace the request acts in. An API key acts in its own workspace, so it may leave this out.
         */
        'peal-workspace'?: string;
    };
    path?: never;
    query?: {
        /**
         * Filter unread counts to one connected social account.
         */
        socialAccountId?: string;
        platform?: InboxPlatform & unknown;
    };
    url: '/api/v1/inbox/unread-count';
};
export type MessagesUnreadCountErrors = {
    /**
     * The request does not match what the endpoint takes: `issues` lists what was wrong, each with its place in the request (`path`, `query`, `headers` or `body`, then the field), and `field` names the first. Reading may stop at the first problem. Nothing was done.
     */
    400: InvalidRequestEncoded;
    /**
     * Send an API key as a bearer token, or sign in: the request has no valid credentials.
     */
    401: UnauthenticatedEncoded;
    /**
     * The credentials are valid but do not allow this: `permission` names what the caller's role, key or token lacks, or `reason` says why. | The workspace has not allowed this application to send messages.
     */
    403: ForbiddenEncoded | ConsentNeededEncoded;
    /**
     * No workspace has this id, or you are not a member of it: both are answered alike. Check the `Peal-Workspace` header.
     */
    404: WorkspaceNotFoundEncoded;
    /**
     * The key or application sent more requests this minute than it may: wait `retryAfterSeconds` (the `Retry-After` header), then send again. Nothing was done. `RateLimit-Limit`, `RateLimit-Remaining` and `RateLimit-Reset` on every answer say where the caller stands.
     */
    429: RateLimitedEncoded;
};
export type MessagesUnreadCountError = MessagesUnreadCountErrors[keyof MessagesUnreadCountErrors];
export type MessagesUnreadCountResponses = {
    /**
     * Unread direct conversation counts for the workspace.
     */
    200: UnreadCount;
};
export type MessagesUnreadCountResponse = MessagesUnreadCountResponses[keyof MessagesUnreadCountResponses];
export type MessagesDeleteData = {
    body?: never;
    headers?: {
        /**
         * The workspace the request acts in. An API key acts in its own workspace, so it may leave this out.
         */
        'peal-workspace'?: string;
        /**
         * Any string of 1 to 255 characters the client draws once per change it means to make. Sent again with the same request within 30 days, the change applies once and the first answer comes back; sent with another request, it is refused (`idempotency_key_reused`) where the request creates something. The webhooks routes differ, as their descriptions say: a create under a key that made an endpoint is refused (`webhook_already_created`), with no expiry, since a secret is never shown twice; a rotation draws a new secret each time; a change applies again alike.
         */
        'idempotency-key'?: string;
    };
    path: {
        /**
         * The URL-safe conversation identifier (`id` from list conversations).
         */
        conversationId: string;
    };
    query?: never;
    url: '/api/v1/inbox/conversations/{conversationId}';
};
export type MessagesDeleteErrors = {
    /**
     * The request does not match what the endpoint takes: `issues` lists what was wrong, each with its place in the request (`path`, `query`, `headers` or `body`, then the field), and `field` names the first. Reading may stop at the first problem. Nothing was done.
     */
    400: InvalidRequestEncoded;
    /**
     * Send an API key as a bearer token, or sign in: the request has no valid credentials.
     */
    401: UnauthenticatedEncoded;
    /**
     * The credentials are valid but do not allow this: `permission` names what the caller's role, key or token lacks, or `reason` says why. | The workspace has not allowed this application to send messages.
     */
    403: ForbiddenEncoded | ConsentNeededEncoded;
    /**
     * No workspace has this id, or you are not a member of it: both are answered alike. Check the `Peal-Workspace` header. | No direct conversation of the workspace has this id.
     */
    404: WorkspaceNotFoundEncoded | ConversationNotFoundEncoded;
    /**
     * The `Idempotency-Key` was sent before with another request: nothing was made. Send a new request under a new key.
     */
    409: IdempotencyKeyReusedEncoded;
    /**
     * The key or application sent more requests this minute than it may: wait `retryAfterSeconds` (the `Retry-After` header), then send again. Nothing was done. `RateLimit-Limit`, `RateLimit-Remaining` and `RateLimit-Reset` on every answer say where the caller stands.
     */
    429: RateLimitedEncoded;
};
export type MessagesDeleteError = MessagesDeleteErrors[keyof MessagesDeleteErrors];
export type MessagesDeleteResponses = {
    /**
     * <No Content>
     */
    204: void;
};
export type MessagesDeleteResponse = MessagesDeleteResponses[keyof MessagesDeleteResponses];
export type MessagesGetData = {
    body?: never;
    headers?: {
        /**
         * The workspace the request acts in. An API key acts in its own workspace, so it may leave this out.
         */
        'peal-workspace'?: string;
    };
    path: {
        /**
         * The URL-safe conversation identifier (`id` from list conversations).
         */
        conversationId: string;
    };
    query?: never;
    url: '/api/v1/inbox/conversations/{conversationId}';
};
export type MessagesGetErrors = {
    /**
     * The request does not match what the endpoint takes: `issues` lists what was wrong, each with its place in the request (`path`, `query`, `headers` or `body`, then the field), and `field` names the first. Reading may stop at the first problem. Nothing was done.
     */
    400: InvalidRequestEncoded;
    /**
     * Send an API key as a bearer token, or sign in: the request has no valid credentials.
     */
    401: UnauthenticatedEncoded;
    /**
     * The credentials are valid but do not allow this: `permission` names what the caller's role, key or token lacks, or `reason` says why. | The workspace has not allowed this application to send messages.
     */
    403: ForbiddenEncoded | ConsentNeededEncoded;
    /**
     * No workspace has this id, or you are not a member of it: both are answered alike. Check the `Peal-Workspace` header. | No direct conversation of the workspace has this id.
     */
    404: WorkspaceNotFoundEncoded | ConversationNotFoundEncoded;
    /**
     * The key or application sent more requests this minute than it may: wait `retryAfterSeconds` (the `Retry-After` header), then send again. Nothing was done. `RateLimit-Limit`, `RateLimit-Remaining` and `RateLimit-Reset` on every answer say where the caller stands.
     */
    429: RateLimitedEncoded;
};
export type MessagesGetError = MessagesGetErrors[keyof MessagesGetErrors];
export type MessagesGetResponses = {
    /**
     * A direct conversation with its reply window and Peal outgoing delivery statuses.
     */
    200: ConversationDetails;
};
export type MessagesGetResponse = MessagesGetResponses[keyof MessagesGetResponses];
export type MessagesUpdateData = {
    body: UpdateConversationRequest;
    headers?: {
        /**
         * The workspace the request acts in. An API key acts in its own workspace, so it may leave this out.
         */
        'peal-workspace'?: string;
        /**
         * Any string of 1 to 255 characters the client draws once per change it means to make. Sent again with the same request within 30 days, the change applies once and the first answer comes back; sent with another request, it is refused (`idempotency_key_reused`) where the request creates something. The webhooks routes differ, as their descriptions say: a create under a key that made an endpoint is refused (`webhook_already_created`), with no expiry, since a secret is never shown twice; a rotation draws a new secret each time; a change applies again alike.
         */
        'idempotency-key'?: string;
    };
    path: {
        /**
         * The URL-safe conversation identifier (`id` from list conversations).
         */
        conversationId: string;
    };
    query?: never;
    url: '/api/v1/inbox/conversations/{conversationId}';
};
export type MessagesUpdateErrors = {
    /**
     * The request does not match what the endpoint takes: `issues` lists what was wrong, each with its place in the request (`path`, `query`, `headers` or `body`, then the field), and `field` names the first. Reading may stop at the first problem. Nothing was done.
     */
    400: InvalidRequestEncoded;
    /**
     * Send an API key as a bearer token, or sign in: the request has no valid credentials.
     */
    401: UnauthenticatedEncoded;
    /**
     * The credentials are valid but do not allow this: `permission` names what the caller's role, key or token lacks, or `reason` says why. | The workspace has not allowed this application to send messages.
     */
    403: ForbiddenEncoded | ConsentNeededEncoded;
    /**
     * No workspace has this id, or you are not a member of it: both are answered alike. Check the `Peal-Workspace` header. | No direct conversation of the workspace has this id.
     */
    404: WorkspaceNotFoundEncoded | ConversationNotFoundEncoded;
    /**
     * The `Idempotency-Key` was sent before with another request: nothing was made. Send a new request under a new key.
     */
    409: IdempotencyKeyReusedEncoded;
    /**
     * The key or application sent more requests this minute than it may: wait `retryAfterSeconds` (the `Retry-After` header), then send again. Nothing was done. `RateLimit-Limit`, `RateLimit-Remaining` and `RateLimit-Reset` on every answer say where the caller stands.
     */
    429: RateLimitedEncoded;
};
export type MessagesUpdateError = MessagesUpdateErrors[keyof MessagesUpdateErrors];
export type MessagesUpdateResponses = {
    /**
     * A direct message conversation on one connected social account.
     */
    200: Conversation;
};
export type MessagesUpdateResponse = MessagesUpdateResponses[keyof MessagesUpdateResponses];
export type MessagesAcceptData = {
    body?: never;
    headers?: {
        /**
         * The workspace the request acts in. An API key acts in its own workspace, so it may leave this out.
         */
        'peal-workspace'?: string;
        /**
         * Any string of 1 to 255 characters the client draws once per change it means to make. Sent again with the same request within 30 days, the change applies once and the first answer comes back; sent with another request, it is refused (`idempotency_key_reused`) where the request creates something. The webhooks routes differ, as their descriptions say: a create under a key that made an endpoint is refused (`webhook_already_created`), with no expiry, since a secret is never shown twice; a rotation draws a new secret each time; a change applies again alike.
         */
        'idempotency-key'?: string;
    };
    path: {
        /**
         * The URL-safe conversation identifier (`id` from list conversations).
         */
        conversationId: string;
    };
    query?: never;
    url: '/api/v1/inbox/conversations/{conversationId}/accept';
};
export type MessagesAcceptErrors = {
    /**
     * The request does not match what the endpoint takes: `issues` lists what was wrong, each with its place in the request (`path`, `query`, `headers` or `body`, then the field), and `field` names the first. Reading may stop at the first problem. Nothing was done.
     */
    400: InvalidRequestEncoded;
    /**
     * Send an API key as a bearer token, or sign in: the request has no valid credentials.
     */
    401: UnauthenticatedEncoded;
    /**
     * The credentials are valid but do not allow this: `permission` names what the caller's role, key or token lacks, or `reason` says why. | The workspace has not allowed this application to send messages.
     */
    403: ForbiddenEncoded | ConsentNeededEncoded;
    /**
     * No workspace has this id, or you are not a member of it: both are answered alike. Check the `Peal-Workspace` header. | No direct conversation of the workspace has this id.
     */
    404: WorkspaceNotFoundEncoded | ConversationNotFoundEncoded;
    /**
     * Direct messages are unavailable for this social account: reconnect it with messaging permissions, or this platform does not support direct messages on this server. | The `Idempotency-Key` was sent before with another request: nothing was made. Send a new request under a new key.
     */
    409: MessagesUnavailableEncoded | IdempotencyKeyReusedEncoded;
    /**
     * The key or application sent more requests this minute than it may: wait `retryAfterSeconds` (the `Retry-After` header), then send again. Nothing was done. `RateLimit-Limit`, `RateLimit-Remaining` and `RateLimit-Reset` on every answer say where the caller stands.
     */
    429: RateLimitedEncoded;
};
export type MessagesAcceptError = MessagesAcceptErrors[keyof MessagesAcceptErrors];
export type MessagesAcceptResponses = {
    /**
     * A direct message conversation on one connected social account.
     */
    200: Conversation;
};
export type MessagesAcceptResponse = MessagesAcceptResponses[keyof MessagesAcceptResponses];
export type MessagesTypingData = {
    body: TypingIndicatorRequest;
    headers?: {
        /**
         * The workspace the request acts in. An API key acts in its own workspace, so it may leave this out.
         */
        'peal-workspace'?: string;
        /**
         * Any string of 1 to 255 characters the client draws once per change it means to make. Sent again with the same request within 30 days, the change applies once and the first answer comes back; sent with another request, it is refused (`idempotency_key_reused`) where the request creates something. The webhooks routes differ, as their descriptions say: a create under a key that made an endpoint is refused (`webhook_already_created`), with no expiry, since a secret is never shown twice; a rotation draws a new secret each time; a change applies again alike.
         */
        'idempotency-key'?: string;
    };
    path: {
        /**
         * The URL-safe conversation identifier (`id` from list conversations).
         */
        conversationId: string;
    };
    query?: never;
    url: '/api/v1/inbox/conversations/{conversationId}/typing';
};
export type MessagesTypingErrors = {
    /**
     * The direct message payload (attachments, buttons, quick replies, or cards) is not supported or violates platform limits (`reason`). | The request does not match what the endpoint takes: `issues` lists what was wrong, each with its place in the request (`path`, `query`, `headers` or `body`, then the field), and `field` names the first. Reading may stop at the first problem. Nothing was done.
     */
    400: PayloadNotSupportedEncoded | InvalidRequestEncoded;
    /**
     * Send an API key as a bearer token, or sign in: the request has no valid credentials.
     */
    401: UnauthenticatedEncoded;
    /**
     * The credentials are valid but do not allow this: `permission` names what the caller's role, key or token lacks, or `reason` says why. | The workspace has not allowed this application to send messages.
     */
    403: ForbiddenEncoded | ConsentNeededEncoded;
    /**
     * No workspace has this id, or you are not a member of it: both are answered alike. Check the `Peal-Workspace` header. | No direct conversation of the workspace has this id.
     */
    404: WorkspaceNotFoundEncoded | ConversationNotFoundEncoded;
    /**
     * Direct messages are unavailable for this social account: reconnect it with messaging permissions, or this platform does not support direct messages on this server.
     */
    409: MessagesUnavailableEncoded;
    /**
     * The key or application sent more requests this minute than it may: wait `retryAfterSeconds` (the `Retry-After` header), then send again. Nothing was done. `RateLimit-Limit`, `RateLimit-Remaining` and `RateLimit-Reset` on every answer say where the caller stands.
     */
    429: RateLimitedEncoded;
};
export type MessagesTypingError = MessagesTypingErrors[keyof MessagesTypingErrors];
export type MessagesTypingResponses = {
    /**
     * Result of sending a typing indicator.
     */
    200: TypingIndicatorResult;
};
export type MessagesTypingResponse = MessagesTypingResponses[keyof MessagesTypingResponses];
export type MessagesThreadControlData = {
    body: ThreadControlRequest;
    headers?: {
        /**
         * The workspace the request acts in. An API key acts in its own workspace, so it may leave this out.
         */
        'peal-workspace'?: string;
        /**
         * Any string of 1 to 255 characters the client draws once per change it means to make. Sent again with the same request within 30 days, the change applies once and the first answer comes back; sent with another request, it is refused (`idempotency_key_reused`) where the request creates something. The webhooks routes differ, as their descriptions say: a create under a key that made an endpoint is refused (`webhook_already_created`), with no expiry, since a secret is never shown twice; a rotation draws a new secret each time; a change applies again alike.
         */
        'idempotency-key'?: string;
    };
    path: {
        /**
         * The URL-safe conversation identifier (`id` from list conversations).
         */
        conversationId: string;
    };
    query?: never;
    url: '/api/v1/inbox/conversations/{conversationId}/thread-control';
};
export type MessagesThreadControlErrors = {
    /**
     * The direct message payload (attachments, buttons, quick replies, or cards) is not supported or violates platform limits (`reason`). | The request does not match what the endpoint takes: `issues` lists what was wrong, each with its place in the request (`path`, `query`, `headers` or `body`, then the field), and `field` names the first. Reading may stop at the first problem. Nothing was done.
     */
    400: PayloadNotSupportedEncoded | InvalidRequestEncoded;
    /**
     * Send an API key as a bearer token, or sign in: the request has no valid credentials.
     */
    401: UnauthenticatedEncoded;
    /**
     * The credentials are valid but do not allow this: `permission` names what the caller's role, key or token lacks, or `reason` says why. | The workspace has not allowed this application to send messages.
     */
    403: ForbiddenEncoded | ConsentNeededEncoded;
    /**
     * No workspace has this id, or you are not a member of it: both are answered alike. Check the `Peal-Workspace` header. | No direct conversation of the workspace has this id.
     */
    404: WorkspaceNotFoundEncoded | ConversationNotFoundEncoded;
    /**
     * Direct messages are unavailable for this social account: reconnect it with messaging permissions, or this platform does not support direct messages on this server.
     */
    409: MessagesUnavailableEncoded;
    /**
     * The key or application sent more requests this minute than it may: wait `retryAfterSeconds` (the `Retry-After` header), then send again. Nothing was done. `RateLimit-Limit`, `RateLimit-Remaining` and `RateLimit-Reset` on every answer say where the caller stands.
     */
    429: RateLimitedEncoded;
};
export type MessagesThreadControlError = MessagesThreadControlErrors[keyof MessagesThreadControlErrors];
export type MessagesThreadControlResponses = {
    /**
     * Result of a Meta Handover Protocol pass/take thread control action.
     */
    200: ThreadControlResult;
};
export type MessagesThreadControlResponse = MessagesThreadControlResponses[keyof MessagesThreadControlResponses];
export type MessagesListMessagesData = {
    body?: never;
    headers?: {
        /**
         * The workspace the request acts in. An API key acts in its own workspace, so it may leave this out.
         */
        'peal-workspace'?: string;
    };
    path: {
        /**
         * The URL-safe conversation identifier (`id` from list conversations).
         */
        conversationId: string;
    };
    query?: {
        /**
         * The `nextCursor` of the page before, as given. Leave it out for the first page.
         */
        cursor?: string;
        limit?: string;
    };
    url: '/api/v1/inbox/conversations/{conversationId}/messages';
};
export type MessagesListMessagesErrors = {
    /**
     * The cursor is not one this list gave. Start again from the first page. | The request does not match what the endpoint takes: `issues` lists what was wrong, each with its place in the request (`path`, `query`, `headers` or `body`, then the field), and `field` names the first. Reading may stop at the first problem. Nothing was done.
     */
    400: InvalidCursorEncoded | InvalidRequestEncoded;
    /**
     * Send an API key as a bearer token, or sign in: the request has no valid credentials.
     */
    401: UnauthenticatedEncoded;
    /**
     * The credentials are valid but do not allow this: `permission` names what the caller's role, key or token lacks, or `reason` says why. | The workspace has not allowed this application to send messages.
     */
    403: ForbiddenEncoded | ConsentNeededEncoded;
    /**
     * No workspace has this id, or you are not a member of it: both are answered alike. Check the `Peal-Workspace` header. | No direct conversation of the workspace has this id.
     */
    404: WorkspaceNotFoundEncoded | ConversationNotFoundEncoded;
    /**
     * The key or application sent more requests this minute than it may: wait `retryAfterSeconds` (the `Retry-After` header), then send again. Nothing was done. `RateLimit-Limit`, `RateLimit-Remaining` and `RateLimit-Reset` on every answer say where the caller stands.
     */
    429: RateLimitedEncoded;
};
export type MessagesListMessagesError = MessagesListMessagesErrors[keyof MessagesListMessagesErrors];
export type MessagesListMessagesResponses = {
    /**
     * One page of messages in a direct conversation.
     */
    200: ConversationMessagesPage;
};
export type MessagesListMessagesResponse = MessagesListMessagesResponses[keyof MessagesListMessagesResponses];
export type MessagesSendData = {
    body: SendMessageRequest;
    headers?: {
        /**
         * The workspace the request acts in. An API key acts in its own workspace, so it may leave this out.
         */
        'peal-workspace'?: string;
        /**
         * Any string of 1 to 255 characters the client draws once per change it means to make. Sent again with the same request within 30 days, the change applies once and the first answer comes back; sent with another request, it is refused (`idempotency_key_reused`) where the request creates something. The webhooks routes differ, as their descriptions say: a create under a key that made an endpoint is refused (`webhook_already_created`), with no expiry, since a secret is never shown twice; a rotation draws a new secret each time; a change applies again alike.
         */
        'idempotency-key'?: string;
    };
    path: {
        /**
         * The URL-safe conversation identifier (`id` from list conversations).
         */
        conversationId: string;
    };
    query?: never;
    url: '/api/v1/inbox/conversations/{conversationId}/messages';
};
export type MessagesSendErrors = {
    /**
     * The direct message payload (attachments, buttons, quick replies, or cards) is not supported or violates platform limits (`reason`). | The request does not match what the endpoint takes: `issues` lists what was wrong, each with its place in the request (`path`, `query`, `headers` or `body`, then the field), and `field` names the first. Reading may stop at the first problem. Nothing was done.
     */
    400: PayloadNotSupportedEncoded | InvalidRequestEncoded;
    /**
     * Send an API key as a bearer token, or sign in: the request has no valid credentials.
     */
    401: UnauthenticatedEncoded;
    /**
     * The credentials are valid but do not allow this: `permission` names what the caller's role, key or token lacks, or `reason` says why. | The workspace has not allowed this application to send messages.
     */
    403: ForbiddenEncoded | ConsentNeededEncoded;
    /**
     * No workspace has this id, or you are not a member of it: both are answered alike. Check the `Peal-Workspace` header. | No direct conversation of the workspace has this id.
     */
    404: WorkspaceNotFoundEncoded | ConversationNotFoundEncoded;
    /**
     * Direct messages are turned off for this social account: turn them on first. | Direct messages are unavailable for this social account: reconnect it with messaging permissions, or this platform does not support direct messages on this server. | The platform's reply window for this conversation is closed, or nobody else has written in it yet. | A message in this conversation is already on its way or waiting to be confirmed. | The `Idempotency-Key` was sent before with another request: nothing was made. Send a new request under a new key.
     */
    409: MessagesOffEncoded | MessagesUnavailableEncoded | WindowClosedEncoded | MessagePendingEncoded | IdempotencyKeyReusedEncoded;
    /**
     * The reply has no text. | The reply is longer than this platform allows (`maximum`).
     */
    422: ReplyEmptyEncoded | ReplyTooLongEncoded;
    /**
     * The key or application sent more requests this minute than it may: wait `retryAfterSeconds` (the `Retry-After` header), then send again. Nothing was done. `RateLimit-Limit`, `RateLimit-Remaining` and `RateLimit-Reset` on every answer say where the caller stands.
     */
    429: RateLimitedEncoded;
};
export type MessagesSendError = MessagesSendErrors[keyof MessagesSendErrors];
export type MessagesSendResponses = {
    /**
     * Receipt for a direct message queued for at-most-once delivery.
     */
    200: MessageAccepted;
};
export type MessagesSendResponse = MessagesSendResponses[keyof MessagesSendResponses];
export type MessagesGetAttachmentData = {
    body?: never;
    headers?: {
        /**
         * The workspace the request acts in. An API key acts in its own workspace, so it may leave this out.
         */
        'peal-workspace'?: string;
    };
    path: {
        /**
         * The URL-safe conversation identifier (`id` from list conversations).
         */
        conversationId: string;
        /**
         * The platform message id (`platformMessageId` from list messages).
         */
        messageId: string;
        index: string;
    };
    query?: never;
    url: '/api/v1/inbox/conversations/{conversationId}/messages/{messageId}/attachments/{index}';
};
export type MessagesGetAttachmentErrors = {
    /**
     * The request does not match what the endpoint takes: `issues` lists what was wrong, each with its place in the request (`path`, `query`, `headers` or `body`, then the field), and `field` names the first. Reading may stop at the first problem. Nothing was done.
     */
    400: InvalidRequestEncoded;
    /**
     * Send an API key as a bearer token, or sign in: the request has no valid credentials.
     */
    401: UnauthenticatedEncoded;
    /**
     * The credentials are valid but do not allow this: `permission` names what the caller's role, key or token lacks, or `reason` says why. | The workspace has not allowed this application to send messages.
     */
    403: ForbiddenEncoded | ConsentNeededEncoded;
    /**
     * No workspace has this id, or you are not a member of it: both are answered alike. Check the `Peal-Workspace` header. | No direct conversation of the workspace has this id. | This message has no attachment at the requested index.
     */
    404: WorkspaceNotFoundEncoded | ConversationNotFoundEncoded | AttachmentNotFoundEncoded;
    /**
     * The key or application sent more requests this minute than it may: wait `retryAfterSeconds` (the `Retry-After` header), then send again. Nothing was done. `RateLimit-Limit`, `RateLimit-Remaining` and `RateLimit-Reset` on every answer say where the caller stands.
     */
    429: RateLimitedEncoded;
};
export type MessagesGetAttachmentError = MessagesGetAttachmentErrors[keyof MessagesGetAttachmentErrors];
export type MessagesGetAttachmentResponses = {
    /**
     * Resolved download URL and metadata for a direct message attachment.
     */
    200: ResolvedAttachment;
};
export type MessagesGetAttachmentResponse = MessagesGetAttachmentResponses[keyof MessagesGetAttachmentResponses];
export type MessagesConfirmData = {
    body: ConfirmMessageRequest;
    headers?: {
        /**
         * The workspace the request acts in. An API key acts in its own workspace, so it may leave this out.
         */
        'peal-workspace'?: string;
        /**
         * Any string of 1 to 255 characters the client draws once per change it means to make. Sent again with the same request within 30 days, the change applies once and the first answer comes back; sent with another request, it is refused (`idempotency_key_reused`) where the request creates something. The webhooks routes differ, as their descriptions say: a create under a key that made an endpoint is refused (`webhook_already_created`), with no expiry, since a secret is never shown twice; a rotation draws a new secret each time; a change applies again alike.
         */
        'idempotency-key'?: string;
    };
    path: {
        /**
         * The URL-safe conversation identifier (`id` from list conversations).
         */
        conversationId: string;
        /**
         * The URL-safe outgoing message identifier (`id` or `messageId`).
         */
        messageId: string;
    };
    query?: never;
    url: '/api/v1/inbox/conversations/{conversationId}/messages/{messageId}/confirm';
};
export type MessagesConfirmErrors = {
    /**
     * The request does not match what the endpoint takes: `issues` lists what was wrong, each with its place in the request (`path`, `query`, `headers` or `body`, then the field), and `field` names the first. Reading may stop at the first problem. Nothing was done.
     */
    400: InvalidRequestEncoded;
    /**
     * Send an API key as a bearer token, or sign in: the request has no valid credentials.
     */
    401: UnauthenticatedEncoded;
    /**
     * The credentials are valid but do not allow this: `permission` names what the caller's role, key or token lacks, or `reason` says why. | The workspace has not allowed this application to send messages.
     */
    403: ForbiddenEncoded | ConsentNeededEncoded;
    /**
     * No workspace has this id, or you are not a member of it: both are answered alike. Check the `Peal-Workspace` header. | No direct conversation of the workspace has this id. | This conversation has no message sent from Peal with this id.
     */
    404: WorkspaceNotFoundEncoded | ConversationNotFoundEncoded | MessageNotFoundEncoded;
    /**
     * Only an unconfirmed reply can be confirmed. | The `Idempotency-Key` was sent before with another request: nothing was made. Send a new request under a new key.
     */
    409: NotUnconfirmedEncoded | IdempotencyKeyReusedEncoded;
    /**
     * The key or application sent more requests this minute than it may: wait `retryAfterSeconds` (the `Retry-After` header), then send again. Nothing was done. `RateLimit-Limit`, `RateLimit-Remaining` and `RateLimit-Reset` on every answer say where the caller stands.
     */
    429: RateLimitedEncoded;
};
export type MessagesConfirmError = MessagesConfirmErrors[keyof MessagesConfirmErrors];
export type MessagesConfirmResponses = {
    /**
     * Result of confirming an unconfirmed direct message.
     */
    200: ConfirmMessageResult;
};
export type MessagesConfirmResponse = MessagesConfirmResponses[keyof MessagesConfirmResponses];
export type MessagesMarkReadData = {
    body?: never;
    headers?: {
        /**
         * The workspace the request acts in. An API key acts in its own workspace, so it may leave this out.
         */
        'peal-workspace'?: string;
        /**
         * Any string of 1 to 255 characters the client draws once per change it means to make. Sent again with the same request within 30 days, the change applies once and the first answer comes back; sent with another request, it is refused (`idempotency_key_reused`) where the request creates something. The webhooks routes differ, as their descriptions say: a create under a key that made an endpoint is refused (`webhook_already_created`), with no expiry, since a secret is never shown twice; a rotation draws a new secret each time; a change applies again alike.
         */
        'idempotency-key'?: string;
    };
    path: {
        /**
         * The URL-safe conversation identifier (`id` from list conversations).
         */
        conversationId: string;
    };
    query?: never;
    url: '/api/v1/inbox/conversations/{conversationId}/read';
};
export type MessagesMarkReadErrors = {
    /**
     * The request does not match what the endpoint takes: `issues` lists what was wrong, each with its place in the request (`path`, `query`, `headers` or `body`, then the field), and `field` names the first. Reading may stop at the first problem. Nothing was done.
     */
    400: InvalidRequestEncoded;
    /**
     * Send an API key as a bearer token, or sign in: the request has no valid credentials.
     */
    401: UnauthenticatedEncoded;
    /**
     * The credentials are valid but do not allow this: `permission` names what the caller's role, key or token lacks, or `reason` says why. | The workspace has not allowed this application to send messages.
     */
    403: ForbiddenEncoded | ConsentNeededEncoded;
    /**
     * No workspace has this id, or you are not a member of it: both are answered alike. Check the `Peal-Workspace` header. | No direct conversation of the workspace has this id.
     */
    404: WorkspaceNotFoundEncoded | ConversationNotFoundEncoded;
    /**
     * The `Idempotency-Key` was sent before with another request: nothing was made. Send a new request under a new key.
     */
    409: IdempotencyKeyReusedEncoded;
    /**
     * The key or application sent more requests this minute than it may: wait `retryAfterSeconds` (the `Retry-After` header), then send again. Nothing was done. `RateLimit-Limit`, `RateLimit-Remaining` and `RateLimit-Reset` on every answer say where the caller stands.
     */
    429: RateLimitedEncoded;
};
export type MessagesMarkReadError = MessagesMarkReadErrors[keyof MessagesMarkReadErrors];
export type MessagesMarkReadResponses = {
    /**
     * Result of marking a direct conversation read in Peal.
     */
    200: MarkConversationReadResult;
};
export type MessagesMarkReadResponse = MessagesMarkReadResponses[keyof MessagesMarkReadResponses];
export type MessagesRemoveReactionData = {
    body?: never;
    headers?: {
        /**
         * The workspace the request acts in. An API key acts in its own workspace, so it may leave this out.
         */
        'peal-workspace'?: string;
        /**
         * Any string of 1 to 255 characters the client draws once per change it means to make. Sent again with the same request within 30 days, the change applies once and the first answer comes back; sent with another request, it is refused (`idempotency_key_reused`) where the request creates something. The webhooks routes differ, as their descriptions say: a create under a key that made an endpoint is refused (`webhook_already_created`), with no expiry, since a secret is never shown twice; a rotation draws a new secret each time; a change applies again alike.
         */
        'idempotency-key'?: string;
    };
    path: {
        /**
         * The URL-safe conversation identifier (`id` from list conversations).
         */
        conversationId: string;
        /**
         * The platform message id (`platformMessageId` from list messages).
         */
        messageId: string;
    };
    query?: {
        /**
         * Optional emoji to remove on platforms supporting multiple reactions per message.
         */
        emoji?: string;
    };
    url: '/api/v1/inbox/conversations/{conversationId}/messages/{messageId}/reactions';
};
export type MessagesRemoveReactionErrors = {
    /**
     * The direct message payload (attachments, buttons, quick replies, or cards) is not supported or violates platform limits (`reason`). | The request does not match what the endpoint takes: `issues` lists what was wrong, each with its place in the request (`path`, `query`, `headers` or `body`, then the field), and `field` names the first. Reading may stop at the first problem. Nothing was done.
     */
    400: PayloadNotSupportedEncoded | InvalidRequestEncoded;
    /**
     * Send an API key as a bearer token, or sign in: the request has no valid credentials.
     */
    401: UnauthenticatedEncoded;
    /**
     * The credentials are valid but do not allow this: `permission` names what the caller's role, key or token lacks, or `reason` says why. | The workspace has not allowed this application to send messages.
     */
    403: ForbiddenEncoded | ConsentNeededEncoded;
    /**
     * No workspace has this id, or you are not a member of it: both are answered alike. Check the `Peal-Workspace` header. | No direct conversation of the workspace has this id.
     */
    404: WorkspaceNotFoundEncoded | ConversationNotFoundEncoded;
    /**
     * Direct messages are unavailable for this social account: reconnect it with messaging permissions, or this platform does not support direct messages on this server.
     */
    409: MessagesUnavailableEncoded;
    /**
     * The key or application sent more requests this minute than it may: wait `retryAfterSeconds` (the `Retry-After` header), then send again. Nothing was done. `RateLimit-Limit`, `RateLimit-Remaining` and `RateLimit-Reset` on every answer say where the caller stands.
     */
    429: RateLimitedEncoded;
};
export type MessagesRemoveReactionError = MessagesRemoveReactionErrors[keyof MessagesRemoveReactionErrors];
export type MessagesRemoveReactionResponses = {
    /**
     * <No Content>
     */
    204: void;
};
export type MessagesRemoveReactionResponse = MessagesRemoveReactionResponses[keyof MessagesRemoveReactionResponses];
export type MessagesAddReactionData = {
    body: MessageReactionRequest;
    headers?: {
        /**
         * The workspace the request acts in. An API key acts in its own workspace, so it may leave this out.
         */
        'peal-workspace'?: string;
        /**
         * Any string of 1 to 255 characters the client draws once per change it means to make. Sent again with the same request within 30 days, the change applies once and the first answer comes back; sent with another request, it is refused (`idempotency_key_reused`) where the request creates something. The webhooks routes differ, as their descriptions say: a create under a key that made an endpoint is refused (`webhook_already_created`), with no expiry, since a secret is never shown twice; a rotation draws a new secret each time; a change applies again alike.
         */
        'idempotency-key'?: string;
    };
    path: {
        /**
         * The URL-safe conversation identifier (`id` from list conversations).
         */
        conversationId: string;
        /**
         * The platform message id (`platformMessageId` from list messages).
         */
        messageId: string;
    };
    query?: never;
    url: '/api/v1/inbox/conversations/{conversationId}/messages/{messageId}/reactions';
};
export type MessagesAddReactionErrors = {
    /**
     * The direct message payload (attachments, buttons, quick replies, or cards) is not supported or violates platform limits (`reason`). | The request does not match what the endpoint takes: `issues` lists what was wrong, each with its place in the request (`path`, `query`, `headers` or `body`, then the field), and `field` names the first. Reading may stop at the first problem. Nothing was done.
     */
    400: PayloadNotSupportedEncoded | InvalidRequestEncoded;
    /**
     * Send an API key as a bearer token, or sign in: the request has no valid credentials.
     */
    401: UnauthenticatedEncoded;
    /**
     * The credentials are valid but do not allow this: `permission` names what the caller's role, key or token lacks, or `reason` says why. | The workspace has not allowed this application to send messages.
     */
    403: ForbiddenEncoded | ConsentNeededEncoded;
    /**
     * No workspace has this id, or you are not a member of it: both are answered alike. Check the `Peal-Workspace` header. | No direct conversation of the workspace has this id.
     */
    404: WorkspaceNotFoundEncoded | ConversationNotFoundEncoded;
    /**
     * Direct messages are unavailable for this social account: reconnect it with messaging permissions, or this platform does not support direct messages on this server.
     */
    409: MessagesUnavailableEncoded;
    /**
     * The key or application sent more requests this minute than it may: wait `retryAfterSeconds` (the `Retry-After` header), then send again. Nothing was done. `RateLimit-Limit`, `RateLimit-Remaining` and `RateLimit-Reset` on every answer say where the caller stands.
     */
    429: RateLimitedEncoded;
};
export type MessagesAddReactionError = MessagesAddReactionErrors[keyof MessagesAddReactionErrors];
export type MessagesAddReactionResponses = {
    /**
     * Result of adding a reaction to a direct message.
     */
    200: MessageReactionResult;
};
export type MessagesAddReactionResponse = MessagesAddReactionResponses[keyof MessagesAddReactionResponses];
export type MessagesDeleteMessageData = {
    body?: never;
    headers?: {
        /**
         * The workspace the request acts in. An API key acts in its own workspace, so it may leave this out.
         */
        'peal-workspace'?: string;
        /**
         * Any string of 1 to 255 characters the client draws once per change it means to make. Sent again with the same request within 30 days, the change applies once and the first answer comes back; sent with another request, it is refused (`idempotency_key_reused`) where the request creates something. The webhooks routes differ, as their descriptions say: a create under a key that made an endpoint is refused (`webhook_already_created`), with no expiry, since a secret is never shown twice; a rotation draws a new secret each time; a change applies again alike.
         */
        'idempotency-key'?: string;
    };
    path: {
        /**
         * The URL-safe conversation identifier (`id` from list conversations).
         */
        conversationId: string;
        /**
         * The platform message id (`platformMessageId` from list messages).
         */
        messageId: string;
    };
    query?: never;
    url: '/api/v1/inbox/conversations/{conversationId}/messages/{messageId}';
};
export type MessagesDeleteMessageErrors = {
    /**
     * The direct message payload (attachments, buttons, quick replies, or cards) is not supported or violates platform limits (`reason`). | The request does not match what the endpoint takes: `issues` lists what was wrong, each with its place in the request (`path`, `query`, `headers` or `body`, then the field), and `field` names the first. Reading may stop at the first problem. Nothing was done.
     */
    400: PayloadNotSupportedEncoded | InvalidRequestEncoded;
    /**
     * Send an API key as a bearer token, or sign in: the request has no valid credentials.
     */
    401: UnauthenticatedEncoded;
    /**
     * The credentials are valid but do not allow this: `permission` names what the caller's role, key or token lacks, or `reason` says why. | The workspace has not allowed this application to send messages.
     */
    403: ForbiddenEncoded | ConsentNeededEncoded;
    /**
     * No workspace has this id, or you are not a member of it: both are answered alike. Check the `Peal-Workspace` header. | No direct conversation of the workspace has this id.
     */
    404: WorkspaceNotFoundEncoded | ConversationNotFoundEncoded;
    /**
     * Direct messages are unavailable for this social account: reconnect it with messaging permissions, or this platform does not support direct messages on this server.
     */
    409: MessagesUnavailableEncoded;
    /**
     * The key or application sent more requests this minute than it may: wait `retryAfterSeconds` (the `Retry-After` header), then send again. Nothing was done. `RateLimit-Limit`, `RateLimit-Remaining` and `RateLimit-Reset` on every answer say where the caller stands.
     */
    429: RateLimitedEncoded;
};
export type MessagesDeleteMessageError = MessagesDeleteMessageErrors[keyof MessagesDeleteMessageErrors];
export type MessagesDeleteMessageResponses = {
    /**
     * <No Content>
     */
    204: void;
};
export type MessagesDeleteMessageResponse = MessagesDeleteMessageResponses[keyof MessagesDeleteMessageResponses];
export type MessagesEditMessageData = {
    body: EditMessageRequest;
    headers?: {
        /**
         * The workspace the request acts in. An API key acts in its own workspace, so it may leave this out.
         */
        'peal-workspace'?: string;
        /**
         * Any string of 1 to 255 characters the client draws once per change it means to make. Sent again with the same request within 30 days, the change applies once and the first answer comes back; sent with another request, it is refused (`idempotency_key_reused`) where the request creates something. The webhooks routes differ, as their descriptions say: a create under a key that made an endpoint is refused (`webhook_already_created`), with no expiry, since a secret is never shown twice; a rotation draws a new secret each time; a change applies again alike.
         */
        'idempotency-key'?: string;
    };
    path: {
        /**
         * The URL-safe conversation identifier (`id` from list conversations).
         */
        conversationId: string;
        /**
         * The platform message id (`platformMessageId` from list messages).
         */
        messageId: string;
    };
    query?: never;
    url: '/api/v1/inbox/conversations/{conversationId}/messages/{messageId}';
};
export type MessagesEditMessageErrors = {
    /**
     * The direct message payload (attachments, buttons, quick replies, or cards) is not supported or violates platform limits (`reason`). | The request does not match what the endpoint takes: `issues` lists what was wrong, each with its place in the request (`path`, `query`, `headers` or `body`, then the field), and `field` names the first. Reading may stop at the first problem. Nothing was done.
     */
    400: PayloadNotSupportedEncoded | InvalidRequestEncoded;
    /**
     * Send an API key as a bearer token, or sign in: the request has no valid credentials.
     */
    401: UnauthenticatedEncoded;
    /**
     * The credentials are valid but do not allow this: `permission` names what the caller's role, key or token lacks, or `reason` says why. | The workspace has not allowed this application to send messages.
     */
    403: ForbiddenEncoded | ConsentNeededEncoded;
    /**
     * No workspace has this id, or you are not a member of it: both are answered alike. Check the `Peal-Workspace` header. | No direct conversation of the workspace has this id.
     */
    404: WorkspaceNotFoundEncoded | ConversationNotFoundEncoded;
    /**
     * Direct messages are unavailable for this social account: reconnect it with messaging permissions, or this platform does not support direct messages on this server.
     */
    409: MessagesUnavailableEncoded;
    /**
     * The key or application sent more requests this minute than it may: wait `retryAfterSeconds` (the `Retry-After` header), then send again. Nothing was done. `RateLimit-Limit`, `RateLimit-Remaining` and `RateLimit-Reset` on every answer say where the caller stands.
     */
    429: RateLimitedEncoded;
};
export type MessagesEditMessageError = MessagesEditMessageErrors[keyof MessagesEditMessageErrors];
export type MessagesEditMessageResponses = {
    /**
     * Result of editing a direct message in place.
     */
    200: EditMessageResult;
};
export type MessagesEditMessageResponse = MessagesEditMessageResponses[keyof MessagesEditMessageResponses];
export type AuditLogsListData = {
    body?: never;
    headers?: {
        /**
         * The workspace the request acts in. An API key acts in its own workspace, so it may leave this out.
         */
        'peal-workspace'?: string;
    };
    path?: never;
    query?: {
        actor?: string;
        cursor?: string;
        limit?: string;
        action?: string;
    };
    url: '/api/v1/audit-logs';
};
export type AuditLogsListErrors = {
    /**
     * The cursor is not one this list gave. Start again from the first page. | The request does not match what the endpoint takes: `issues` lists what was wrong, each with its place in the request (`path`, `query`, `headers` or `body`, then the field), and `field` names the first. Reading may stop at the first problem. Nothing was done.
     */
    400: InvalidCursorEncoded | InvalidRequestEncoded;
    /**
     * Send an API key as a bearer token, or sign in: the request has no valid credentials.
     */
    401: UnauthenticatedEncoded;
    /**
     * The credentials are valid but do not allow this: `permission` names what the caller's role, key or token lacks, or `reason` says why.
     */
    403: ForbiddenEncoded;
    /**
     * No workspace has this id, or you are not a member of it: both are answered alike. Check the `Peal-Workspace` header.
     */
    404: WorkspaceNotFoundEncoded;
    /**
     * The key or application sent more requests this minute than it may: wait `retryAfterSeconds` (the `Retry-After` header), then send again. Nothing was done. `RateLimit-Limit`, `RateLimit-Remaining` and `RateLimit-Reset` on every answer say where the caller stands.
     */
    429: RateLimitedEncoded;
};
export type AuditLogsListError = AuditLogsListErrors[keyof AuditLogsListErrors];
export type AuditLogsListResponses = {
    /**
     * AuditLogPage
     */
    200: AuditLogPage;
};
export type AuditLogsListResponse = AuditLogsListResponses[keyof AuditLogsListResponses];
export type WebhooksEventTypesData = {
    body?: never;
    headers?: {
        /**
         * The workspace the request acts in. An API key acts in its own workspace, so it may leave this out.
         */
        'peal-workspace'?: string;
    };
    path?: never;
    query?: never;
    url: '/api/v1/webhooks/event-types';
};
export type WebhooksEventTypesErrors = {
    /**
     * The request does not match what the endpoint takes: `issues` lists what was wrong, each with its place in the request (`path`, `query`, `headers` or `body`, then the field), and `field` names the first. Reading may stop at the first problem. Nothing was done.
     */
    400: InvalidRequestEncoded;
    /**
     * Send an API key as a bearer token, or sign in: the request has no valid credentials.
     */
    401: UnauthenticatedEncoded;
    /**
     * The credentials are valid but do not allow this: `permission` names what the caller's role, key or token lacks, or `reason` says why.
     */
    403: ForbiddenEncoded;
    /**
     * No workspace has this id, or you are not a member of it: both are answered alike. Check the `Peal-Workspace` header.
     */
    404: WorkspaceNotFoundEncoded;
    /**
     * The key or application sent more requests this minute than it may: wait `retryAfterSeconds` (the `Retry-After` header), then send again. Nothing was done. `RateLimit-Limit`, `RateLimit-Remaining` and `RateLimit-Reset` on every answer say where the caller stands.
     */
    429: RateLimitedEncoded;
};
export type WebhooksEventTypesError = WebhooksEventTypesErrors[keyof WebhooksEventTypesErrors];
export type WebhooksEventTypesResponses = {
    /**
     * WebhookEventTypeList
     */
    200: WebhookEventTypeList;
};
export type WebhooksEventTypesResponse = WebhooksEventTypesResponses[keyof WebhooksEventTypesResponses];
export type WebhooksListData = {
    body?: never;
    headers?: {
        /**
         * The workspace the request acts in. An API key acts in its own workspace, so it may leave this out.
         */
        'peal-workspace'?: string;
    };
    path?: never;
    query?: {
        /**
         * The `nextCursor` of the page before, as given. Leave it out for the first page.
         */
        cursor?: string;
        limit?: string;
    };
    url: '/api/v1/webhooks';
};
export type WebhooksListErrors = {
    /**
     * The cursor is not one this list gave. Start again from the first page. | The request does not match what the endpoint takes: `issues` lists what was wrong, each with its place in the request (`path`, `query`, `headers` or `body`, then the field), and `field` names the first. Reading may stop at the first problem. Nothing was done.
     */
    400: InvalidCursorEncoded | InvalidRequestEncoded;
    /**
     * Send an API key as a bearer token, or sign in: the request has no valid credentials.
     */
    401: UnauthenticatedEncoded;
    /**
     * The credentials are valid but do not allow this: `permission` names what the caller's role, key or token lacks, or `reason` says why.
     */
    403: ForbiddenEncoded;
    /**
     * No workspace has this id, or you are not a member of it: both are answered alike. Check the `Peal-Workspace` header.
     */
    404: WorkspaceNotFoundEncoded;
    /**
     * The key or application sent more requests this minute than it may: wait `retryAfterSeconds` (the `Retry-After` header), then send again. Nothing was done. `RateLimit-Limit`, `RateLimit-Remaining` and `RateLimit-Reset` on every answer say where the caller stands.
     */
    429: RateLimitedEncoded;
};
export type WebhooksListError = WebhooksListErrors[keyof WebhooksListErrors];
export type WebhooksListResponses = {
    /**
     * WebhookPage
     */
    200: WebhookPage;
};
export type WebhooksListResponse = WebhooksListResponses[keyof WebhooksListResponses];
export type WebhooksCreateData = {
    body: NewWebhook;
    headers?: {
        /**
         * The workspace the request acts in. An API key acts in its own workspace, so it may leave this out.
         */
        'peal-workspace'?: string;
        /**
         * Any string of 1 to 255 characters the client draws once per change it means to make. Sent again with the same request within 30 days, the change applies once and the first answer comes back; sent with another request, it is refused (`idempotency_key_reused`) where the request creates something. The webhooks routes differ, as their descriptions say: a create under a key that made an endpoint is refused (`webhook_already_created`), with no expiry, since a secret is never shown twice; a rotation draws a new secret each time; a change applies again alike.
         */
        'idempotency-key'?: string;
    };
    path?: never;
    query?: never;
    url: '/api/v1/webhooks';
};
export type WebhooksCreateErrors = {
    /**
     * The request does not match what the endpoint takes: `issues` lists what was wrong, each with its place in the request (`path`, `query`, `headers` or `body`, then the field), and `field` names the first. Reading may stop at the first problem. Nothing was done.
     */
    400: InvalidRequestEncoded;
    /**
     * Send an API key as a bearer token, or sign in: the request has no valid credentials.
     */
    401: UnauthenticatedEncoded;
    /**
     * The credentials are valid but do not allow this: `permission` names what the caller's role, key or token lacks, or `reason` says why.
     */
    403: ForbiddenEncoded;
    /**
     * No workspace has this id, or you are not a member of it: both are answered alike. Check the `Peal-Workspace` header.
     */
    404: WorkspaceNotFoundEncoded;
    /**
     * The workspace keeps as many of these as it may (`maximum`): remove one first. | A webhook endpoint was created under this `Idempotency-Key` already (`webhookId`), and nothing was made. Its secret was shown in that first answer only: read the endpoint, and rotate its secret if that answer was lost. | The `Idempotency-Key` was sent before with another request: nothing was made. Send a new request under a new key.
     */
    409: LimitReachedEncoded | WebhookAlreadyCreatedEncoded | IdempotencyKeyReusedEncoded;
    /**
     * The address must be an HTTPS URL on the default port, without credentials, of 2,048 characters at most: `problem` says what is wrong. | Peal does not deliver to this address: it leads inside a private network, does not resolve, or is Peal itself (`reason`). | Up to five headers, each named once with an HTTP token that Peal does not set itself; a header kept with a null value must be one the endpoint has.
     */
    422: InvalidWebhookUrlEncoded | WebhookUrlNotDeliverableEncoded | WebhookHeadersRefusedEncoded;
    /**
     * The key or application sent more requests this minute than it may: wait `retryAfterSeconds` (the `Retry-After` header), then send again. Nothing was done. `RateLimit-Limit`, `RateLimit-Remaining` and `RateLimit-Reset` on every answer say where the caller stands.
     */
    429: RateLimitedEncoded;
};
export type WebhooksCreateError = WebhooksCreateErrors[keyof WebhooksCreateErrors];
export type WebhooksCreateResponses = {
    /**
     * WebhookWithSecret
     */
    200: WebhookWithSecret;
};
export type WebhooksCreateResponse = WebhooksCreateResponses[keyof WebhooksCreateResponses];
export type WebhooksDeleteData = {
    body?: never;
    headers?: {
        /**
         * The workspace the request acts in. An API key acts in its own workspace, so it may leave this out.
         */
        'peal-workspace'?: string;
        /**
         * Any string of 1 to 255 characters the client draws once per change it means to make. Sent again with the same request within 30 days, the change applies once and the first answer comes back; sent with another request, it is refused (`idempotency_key_reused`) where the request creates something. The webhooks routes differ, as their descriptions say: a create under a key that made an endpoint is refused (`webhook_already_created`), with no expiry, since a secret is never shown twice; a rotation draws a new secret each time; a change applies again alike.
         */
        'idempotency-key'?: string;
    };
    path: {
        webhookId: string;
    };
    query?: never;
    url: '/api/v1/webhooks/{webhookId}';
};
export type WebhooksDeleteErrors = {
    /**
     * The request does not match what the endpoint takes: `issues` lists what was wrong, each with its place in the request (`path`, `query`, `headers` or `body`, then the field), and `field` names the first. Reading may stop at the first problem. Nothing was done.
     */
    400: InvalidRequestEncoded;
    /**
     * Send an API key as a bearer token, or sign in: the request has no valid credentials.
     */
    401: UnauthenticatedEncoded;
    /**
     * The credentials are valid but do not allow this: `permission` names what the caller's role, key or token lacks, or `reason` says why.
     */
    403: ForbiddenEncoded;
    /**
     * No workspace has this id, or you are not a member of it: both are answered alike. Check the `Peal-Workspace` header. | No webhook endpoint of the workspace has this id.
     */
    404: WorkspaceNotFoundEncoded | WebhookNotFoundEncoded;
    /**
     * The key or application sent more requests this minute than it may: wait `retryAfterSeconds` (the `Retry-After` header), then send again. Nothing was done. `RateLimit-Limit`, `RateLimit-Remaining` and `RateLimit-Reset` on every answer say where the caller stands.
     */
    429: RateLimitedEncoded;
};
export type WebhooksDeleteError = WebhooksDeleteErrors[keyof WebhooksDeleteErrors];
export type WebhooksDeleteResponses = {
    /**
     * <No Content>
     */
    204: void;
};
export type WebhooksDeleteResponse = WebhooksDeleteResponses[keyof WebhooksDeleteResponses];
export type WebhooksGetData = {
    body?: never;
    headers?: {
        /**
         * The workspace the request acts in. An API key acts in its own workspace, so it may leave this out.
         */
        'peal-workspace'?: string;
    };
    path: {
        webhookId: string;
    };
    query?: never;
    url: '/api/v1/webhooks/{webhookId}';
};
export type WebhooksGetErrors = {
    /**
     * The request does not match what the endpoint takes: `issues` lists what was wrong, each with its place in the request (`path`, `query`, `headers` or `body`, then the field), and `field` names the first. Reading may stop at the first problem. Nothing was done.
     */
    400: InvalidRequestEncoded;
    /**
     * Send an API key as a bearer token, or sign in: the request has no valid credentials.
     */
    401: UnauthenticatedEncoded;
    /**
     * The credentials are valid but do not allow this: `permission` names what the caller's role, key or token lacks, or `reason` says why.
     */
    403: ForbiddenEncoded;
    /**
     * No workspace has this id, or you are not a member of it: both are answered alike. Check the `Peal-Workspace` header. | No webhook endpoint of the workspace has this id.
     */
    404: WorkspaceNotFoundEncoded | WebhookNotFoundEncoded;
    /**
     * The key or application sent more requests this minute than it may: wait `retryAfterSeconds` (the `Retry-After` header), then send again. Nothing was done. `RateLimit-Limit`, `RateLimit-Remaining` and `RateLimit-Reset` on every answer say where the caller stands.
     */
    429: RateLimitedEncoded;
};
export type WebhooksGetError = WebhooksGetErrors[keyof WebhooksGetErrors];
export type WebhooksGetResponses = {
    /**
     * Webhook
     */
    200: Webhook;
};
export type WebhooksGetResponse = WebhooksGetResponses[keyof WebhooksGetResponses];
export type WebhooksUpdateData = {
    body: WebhookChange;
    headers?: {
        /**
         * The workspace the request acts in. An API key acts in its own workspace, so it may leave this out.
         */
        'peal-workspace'?: string;
        /**
         * Any string of 1 to 255 characters the client draws once per change it means to make. Sent again with the same request within 30 days, the change applies once and the first answer comes back; sent with another request, it is refused (`idempotency_key_reused`) where the request creates something. The webhooks routes differ, as their descriptions say: a create under a key that made an endpoint is refused (`webhook_already_created`), with no expiry, since a secret is never shown twice; a rotation draws a new secret each time; a change applies again alike.
         */
        'idempotency-key'?: string;
    };
    path: {
        webhookId: string;
    };
    query?: never;
    url: '/api/v1/webhooks/{webhookId}';
};
export type WebhooksUpdateErrors = {
    /**
     * The request does not match what the endpoint takes: `issues` lists what was wrong, each with its place in the request (`path`, `query`, `headers` or `body`, then the field), and `field` names the first. Reading may stop at the first problem. Nothing was done.
     */
    400: InvalidRequestEncoded;
    /**
     * Send an API key as a bearer token, or sign in: the request has no valid credentials.
     */
    401: UnauthenticatedEncoded;
    /**
     * The credentials are valid but do not allow this: `permission` names what the caller's role, key or token lacks, or `reason` says why.
     */
    403: ForbiddenEncoded;
    /**
     * No workspace has this id, or you are not a member of it: both are answered alike. Check the `Peal-Workspace` header. | No webhook endpoint of the workspace has this id.
     */
    404: WorkspaceNotFoundEncoded | WebhookNotFoundEncoded;
    /**
     * The address must be an HTTPS URL on the default port, without credentials, of 2,048 characters at most: `problem` says what is wrong. | Peal does not deliver to this address: it leads inside a private network, does not resolve, or is Peal itself (`reason`). | Up to five headers, each named once with an HTTP token that Peal does not set itself; a header kept with a null value must be one the endpoint has. | Give every header again with its value, or `headers: []`. Either the address moves to another origin, or a value sent as null couldn't be kept. Nothing was changed.
     */
    422: InvalidWebhookUrlEncoded | WebhookUrlNotDeliverableEncoded | WebhookHeadersRefusedEncoded | WebhookHeaderValuesRequiredEncoded;
    /**
     * The key or application sent more requests this minute than it may: wait `retryAfterSeconds` (the `Retry-After` header), then send again. Nothing was done. `RateLimit-Limit`, `RateLimit-Remaining` and `RateLimit-Reset` on every answer say where the caller stands.
     */
    429: RateLimitedEncoded;
};
export type WebhooksUpdateError = WebhooksUpdateErrors[keyof WebhooksUpdateErrors];
export type WebhooksUpdateResponses = {
    /**
     * Webhook
     */
    200: Webhook;
};
export type WebhooksUpdateResponse = WebhooksUpdateResponses[keyof WebhooksUpdateResponses];
export type WebhooksTestData = {
    body?: never;
    headers?: {
        /**
         * The workspace the request acts in. An API key acts in its own workspace, so it may leave this out.
         */
        'peal-workspace'?: string;
        /**
         * Any string of 1 to 255 characters the client draws once per change it means to make. Sent again with the same request within 30 days, the change applies once and the first answer comes back; sent with another request, it is refused (`idempotency_key_reused`) where the request creates something. The webhooks routes differ, as their descriptions say: a create under a key that made an endpoint is refused (`webhook_already_created`), with no expiry, since a secret is never shown twice; a rotation draws a new secret each time; a change applies again alike.
         */
        'idempotency-key'?: string;
    };
    path: {
        webhookId: string;
    };
    query?: {
        /**
         * An event type to send a made-up event of, marked `sample: true`; `webhook.test` when left out.
         */
        type?: string;
    };
    url: '/api/v1/webhooks/{webhookId}/test';
};
export type WebhooksTestErrors = {
    /**
     * The request does not match what the endpoint takes: `issues` lists what was wrong, each with its place in the request (`path`, `query`, `headers` or `body`, then the field), and `field` names the first. Reading may stop at the first problem. Nothing was done.
     */
    400: InvalidRequestEncoded;
    /**
     * Send an API key as a bearer token, or sign in: the request has no valid credentials.
     */
    401: UnauthenticatedEncoded;
    /**
     * The credentials are valid but do not allow this: `permission` names what the caller's role, key or token lacks, or `reason` says why.
     */
    403: ForbiddenEncoded;
    /**
     * No workspace has this id, or you are not a member of it: both are answered alike. Check the `Peal-Workspace` header. | No webhook endpoint of the workspace has this id.
     */
    404: WorkspaceNotFoundEncoded | WebhookNotFoundEncoded;
    /**
     * The webhook endpoint is disabled: enable it first. | The `Idempotency-Key` was sent before with another request: nothing was made. Send a new request under a new key.
     */
    409: WebhookNotEnabledEncoded | IdempotencyKeyReusedEncoded;
    /**
     * The workspace sent all the test events and resends it may this hour. Try again after `retryAfterSeconds`. | The key or application sent more requests this minute than it may: wait `retryAfterSeconds` (the `Retry-After` header), then send again. Nothing was done. `RateLimit-Limit`, `RateLimit-Remaining` and `RateLimit-Reset` on every answer say where the caller stands.
     */
    429: TooManyWebhookTestsEncoded | RateLimitedEncoded;
};
export type WebhooksTestError = WebhooksTestErrors[keyof WebhooksTestErrors];
export type WebhooksTestResponses = {
    /**
     * SentWebhookTest
     */
    200: SentWebhookTest;
};
export type WebhooksTestResponse = WebhooksTestResponses[keyof WebhooksTestResponses];
export type WebhooksRotateSecretData = {
    body?: never;
    headers?: {
        /**
         * The workspace the request acts in. An API key acts in its own workspace, so it may leave this out.
         */
        'peal-workspace'?: string;
        /**
         * Any string of 1 to 255 characters the client draws once per change it means to make. Sent again with the same request within 30 days, the change applies once and the first answer comes back; sent with another request, it is refused (`idempotency_key_reused`) where the request creates something. The webhooks routes differ, as their descriptions say: a create under a key that made an endpoint is refused (`webhook_already_created`), with no expiry, since a secret is never shown twice; a rotation draws a new secret each time; a change applies again alike.
         */
        'idempotency-key'?: string;
    };
    path: {
        webhookId: string;
    };
    query?: never;
    url: '/api/v1/webhooks/{webhookId}/rotate-secret';
};
export type WebhooksRotateSecretErrors = {
    /**
     * The request does not match what the endpoint takes: `issues` lists what was wrong, each with its place in the request (`path`, `query`, `headers` or `body`, then the field), and `field` names the first. Reading may stop at the first problem. Nothing was done.
     */
    400: InvalidRequestEncoded;
    /**
     * Send an API key as a bearer token, or sign in: the request has no valid credentials.
     */
    401: UnauthenticatedEncoded;
    /**
     * The credentials are valid but do not allow this: `permission` names what the caller's role, key or token lacks, or `reason` says why.
     */
    403: ForbiddenEncoded;
    /**
     * No workspace has this id, or you are not a member of it: both are answered alike. Check the `Peal-Workspace` header. | No webhook endpoint of the workspace has this id.
     */
    404: WorkspaceNotFoundEncoded | WebhookNotFoundEncoded;
    /**
     * The key or application sent more requests this minute than it may: wait `retryAfterSeconds` (the `Retry-After` header), then send again. Nothing was done. `RateLimit-Limit`, `RateLimit-Remaining` and `RateLimit-Reset` on every answer say where the caller stands.
     */
    429: RateLimitedEncoded;
};
export type WebhooksRotateSecretError = WebhooksRotateSecretErrors[keyof WebhooksRotateSecretErrors];
export type WebhooksRotateSecretResponses = {
    /**
     * WebhookWithSecret
     */
    200: WebhookWithSecret;
};
export type WebhooksRotateSecretResponse = WebhooksRotateSecretResponses[keyof WebhooksRotateSecretResponses];
