import { sql } from "drizzle-orm";
import {
  boolean,
  index,
  integer,
  jsonb,
  pgSchema,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
} from "drizzle-orm/pg-core";

// The inbox's stores, in a Postgres schema of their own: what the
// platforms gave (comments, reviews, conversations, messages), kept outside
// the event log, and the indexes its projections write (when threads and
// mailboxes are due, how comments were dealt with, automations' matches).
// Other people's text lives here and nowhere else: never in a log, a
// trace, an event or the cluster's tables.
export const inboxSchema = pgSchema("inbox");

const at = (name: string) => timestamp(name, { withTimezone: true, mode: "date" });

/** Each followed thread: its post, and when it is due (null once it ended). */
export const threads = inboxSchema.table(
  "threads",
  {
    threadId: text("thread_id").primaryKey(),
    workspaceId: text("workspace_id").notNull(),
    socialAccountId: text("social_account_id").notNull(),
    platform: text("platform").notNull(),
    postId: text("post_id"),
    platformPostId: text("platform_post_id").notNull(),
    isAd: boolean("is_ad").notNull().default(false),
    adId: text("ad_id"),
    publishedAt: at("published_at").notNull(),
    nextReadAt: at("next_read_at"),
  },
  (table) => [
    index("threads_due")
      .on(table.nextReadAt)
      .where(sql`${table.nextReadAt} is not null`),
    index("threads_workspace_newest").on(
      table.workspaceId,
      table.publishedAt.desc().nullsFirst(),
      table.threadId.desc().nullsFirst(),
    ),
    index("threads_account_platform_post").on(table.socialAccountId, table.platformPostId),
    index("threads_workspace_ad").on(table.workspaceId, table.adId),
    index("threads_workspace_post")
      .on(table.workspaceId, table.postId)
      .where(sql`${table.postId} is not null`),
  ],
);

/** Each comment as its platform gave it; its text and author erased once gone or forgotten. */
export const comments = inboxSchema.table(
  "comments",
  {
    commentId: text("comment_id").primaryKey(),
    threadId: text("thread_id").notNull(),
    workspaceId: text("workspace_id").notNull(),
    socialAccountId: text("social_account_id").notNull(),
    platformCommentId: text("platform_comment_id").notNull(),
    parentId: text("parent_id"),
    author: jsonb("author").$type<{
      platformId: string;
      handle: string;
      displayName: string | null;
    }>(),
    authorKey: text("author_key"),
    fromSocialAccount: boolean("from_social_account").notNull(),
    text: text("text").notNull(),
    permalink: text("permalink"),
    writtenAt: at("written_at").notNull(),
    receivedAt: at("received_at").notNull(),
    shown: boolean("shown").notNull(),
    expiredAt: at("expired_at"),
  },
  (table) => [
    index("comments_thread_newest").on(
      table.threadId,
      table.writtenAt.desc().nullsFirst(),
      table.commentId.desc().nullsFirst(),
    ),
    index("comments_thread_own_parent")
      .on(table.threadId, table.parentId)
      .where(sql`${table.fromSocialAccount} = true`),
    index("comments_workspace_written").on(table.workspaceId, table.writtenAt),
    index("comments_social_account").on(table.socialAccountId),
  ],
);

/** How the workspace dealt with each comment, as the `Marking` projection writes it. */
export const commentMarks = inboxSchema.table("comment_marks", {
  commentId: text("comment_id").primaryKey(),
  answered: boolean("answered").notNull(),
  archived: boolean("archived").notNull(),
});

/** Each review as Google Business Profile or Facebook Pages gave it, kept 29 days from its `updatedAt`. */
export const reviews = inboxSchema.table(
  "reviews",
  {
    reviewId: text("review_id").primaryKey(),
    workspaceId: text("workspace_id").notNull(),
    socialAccountId: text("social_account_id").notNull(),
    platform: text("platform").notNull().default("googleBusiness"),
    platformReviewId: text("platform_review_id").notNull(),
    reviewer: text("reviewer"),
    stars: integer("stars"),
    recommendationType: text("recommendation_type"),
    text: text("text").notNull(),
    photos: integer("photos").notNull(),
    updatedAt: at("updated_at").notNull(),
    locationReply: text("location_reply"),
    archived: boolean("archived").notNull().default(false),
    replied: boolean("replied").notNull().default(false),
  },
  (table) => [
    index("reviews_workspace_newest").on(
      table.workspaceId,
      table.updatedAt.desc().nullsFirst(),
      table.reviewId.desc().nullsFirst(),
    ),
    index("reviews_social_account").on(table.socialAccountId),
    index("reviews_updated").on(table.updatedAt),
  ],
);

/** The replies to reviews in doubt, with their text, as the `ReviewDoubts` projection writes them. */
export const reviewDoubts = inboxSchema.table(
  "review_doubts",
  {
    replyId: text("reply_id").primaryKey(),
    reviewId: text("review_id").notNull(),
    socialAccountId: text("social_account_id").notNull(),
    text: text("text").notNull(),
    since: at("since").notNull(),
  },
  (table) => [
    index("review_doubts_social_account").on(table.socialAccountId),
    index("review_doubts_review").on(table.reviewId),
  ],
);

/** The business locations whose reviews are read, and when next. */
export const reviewLocations = inboxSchema.table(
  "review_locations",
  {
    socialAccountId: text("social_account_id").primaryKey(),
    workspaceId: text("workspace_id").notNull(),
    nextReadAt: at("next_read_at").notNull(),
  },
  (table) => [index("review_locations_due").on(table.nextReadAt)],
);

/** Public brand mentions and tags across Instagram, Facebook Pages, and LinkedIn Organization Pages. */
export const mentions = inboxSchema.table(
  "mentions",
  {
    mentionId: text("mention_id").primaryKey(),
    workspaceId: text("workspace_id").notNull(),
    socialAccountId: text("social_account_id").notNull(),
    platform: text("platform").notNull(),
    platformMentionId: text("platform_mention_id").notNull(),
    kind: text("kind").notNull(),
    mediaId: text("media_id"),
    commentId: text("comment_id"),
    author: jsonb("author").$type<{
      platformId: string;
      handle: string;
      displayName: string | null;
    }>(),
    text: text("text").notNull(),
    permalink: text("permalink"),
    mentionedAt: at("mentioned_at").notNull(),
    receivedAt: at("received_at").notNull(),
    repliedAt: at("replied_at"),
    lastReplyId: text("last_reply_id"),
  },
  (table) => [
    index("mentions_workspace_newest").on(
      table.workspaceId,
      table.mentionedAt.desc().nullsFirst(),
      table.mentionId.desc().nullsFirst(),
    ),
    index("mentions_social_account").on(table.socialAccountId),
  ],
);

/** Each conversation of a social account whose messages are on, and when a member last read it. */
export const conversations = inboxSchema.table(
  "conversations",
  {
    conversationId: text("conversation_id").primaryKey(),
    workspaceId: text("workspace_id").notNull(),
    socialAccountId: text("social_account_id").notNull(),
    platform: text("platform").notNull(),
    platformConversationId: text("platform_conversation_id").notNull(),
    participants: jsonb("participants")
      .$type<ReadonlyArray<{ platformId: string; handle: string; displayName: string | null }>>()
      .notNull(),
    status: text("status").notNull().default("active"),
    request: boolean("request").notNull(),
    revision: text("revision"),
    lastMessageAt: at("last_message_at").notNull(),
    lastFromOthersAt: at("last_from_others_at"),
    unlistedAt: at("unlisted_at"),
    readAt: at("read_at"),
  },
  (table) => [
    index("conversations_workspace_latest").on(
      table.workspaceId,
      table.lastMessageAt.desc().nullsFirst(),
      table.conversationId.desc().nullsFirst(),
    ),
    index("conversations_workspace_unread")
      .on(
        table.workspaceId,
        table.lastMessageAt.desc().nullsFirst(),
        table.conversationId.desc().nullsFirst(),
      )
      .where(
        sql`${table.status} = 'active' and ${table.lastFromOthersAt} is not null and (${table.readAt} is null or ${table.readAt} < ${table.lastFromOthersAt})`,
      ),
    index("conversations_social_account").on(table.socialAccountId),
    index("conversations_last_message_at").on(table.lastMessageAt),
  ],
);

/** Each message of a conversation, kept 30 days from when it was sent. */
export const messages = inboxSchema.table(
  "messages",
  {
    conversationId: text("conversation_id").notNull(),
    platformMessageId: text("platform_message_id").notNull(),
    fromSocialAccount: boolean("from_social_account").notNull(),
    senderId: text("sender_id"),
    text: text("text").notNull(),
    sentAt: at("sent_at").notNull(),
    files: integer("files").notNull(),
    attachments: jsonb("attachments").$type<
      ReadonlyArray<{
        index: number;
        type: "image" | "video" | "audio" | "file";
        platformAttachmentId: string | null;
        url: string | null;
        mimeType: string | null;
        filename: string | null;
        size: number | null;
      }>
    >(),
  },
  (table) => [
    primaryKey({ columns: [table.conversationId, table.platformMessageId] }),
    index("messages_latest").on(
      table.conversationId,
      table.sentAt.desc().nullsFirst(),
      table.platformMessageId.desc().nullsFirst(),
    ),
    index("messages_sent").on(table.sentAt),
  ],
);

/** The social accounts whose messages are on, and when they are due. */
export const mailboxes = inboxSchema.table(
  "mailboxes",
  {
    socialAccountId: text("social_account_id").primaryKey(),
    workspaceId: text("workspace_id").notNull(),
    platform: text("platform").notNull(),
    since: at("since").notNull(),
    nextReadAt: at("next_read_at").notNull(),
  },
  (table) => [index("mailboxes_due").on(table.nextReadAt)],
);

/** What each automation did with the comments that matched it, plus delivery status & failure codes. */
export const matches = inboxSchema.table(
  "matches",
  {
    automationId: text("automation_id").notNull(),
    commentId: text("comment_id").notNull(),
    outcome: jsonb("outcome")
      .$type<{ _tag: "Replied"; replyId: string } | { _tag: "Skipped"; reason: string }>()
      .notNull(),
    status: text("status").notNull().default("pending"),
    dmReplyId: text("dm_reply_id"),
    publicReplyId: text("public_reply_id"),
    dmStatus: text("dm_status"),
    publicReplyStatus: text("public_reply_status"),
    failureCode: text("failure_code"),
    at: at("at").notNull(),
    updatedAt: at("updated_at"),
  },
  (table) => [
    primaryKey({ columns: [table.automationId, table.commentId] }),
    index("matches_latest").on(
      table.automationId,
      table.at.desc().nullsFirst(),
      table.commentId.desc().nullsFirst(),
    ),
    index("matches_status").on(
      table.automationId,
      table.status,
      table.at.desc().nullsFirst(),
      table.commentId.desc().nullsFirst(),
    ),
    index("matches_dm_reply").on(table.dmReplyId),
    index("matches_public_reply").on(table.publicReplyId),
  ],
);

/** Recent non-matching comment samples kept outside the event log for keyword debugging (no author PII). */
export const automationMisses = inboxSchema.table(
  "automation_misses",
  {
    automationId: text("automation_id").notNull(),
    commentId: text("comment_id").notNull(),
    textSnippet: text("text_snippet").notNull(),
    writtenAt: at("written_at").notNull(),
    at: at("at").notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.automationId, table.commentId] }),
    index("automation_misses_latest").on(
      table.automationId,
      table.at.desc().nullsFirst(),
      table.commentId.desc().nullsFirst(),
    ),
  ],
);

/** Non-PII trigger classification hints (`story_reply`, `story_mention`) keyed by `(social_account_id, platform_message_id)`. */
export const automationTriggerHints = inboxSchema.table(
  "automation_trigger_hints",
  {
    socialAccountId: text("social_account_id").notNull(),
    platformMessageId: text("platform_message_id").notNull(),
    kind: text("kind").notNull(),
    at: at("at").notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.socialAccountId, table.platformMessageId] }),
    index("automation_trigger_hints_at").on(table.at),
  ],
);

/** Cross-channel CRM contacts in a workspace (outside the event log; wiped by EraseWorkspace). */
export const contacts = inboxSchema.table(
  "contacts",
  {
    contactId: text("contact_id").primaryKey(),
    workspaceId: text("workspace_id").notNull(),
    displayName: text("display_name"),
    email: text("email"),
    phone: text("phone"),
    notes: text("notes"),
    tags: jsonb("tags").$type<ReadonlyArray<string>>().notNull(),
    isSubscribed: boolean("is_subscribed").notNull().default(true),
    lastInteractionAt: at("last_interaction_at"),
    createdAt: at("created_at").notNull(),
    updatedAt: at("updated_at").notNull(),
  },
  (table) => [
    index("contacts_workspace_activity").on(
      table.workspaceId,
      sql`coalesce(${table.lastInteractionAt}, ${table.createdAt}) desc`,
      table.contactId.desc().nullsFirst(),
    ),
    index("contacts_tags_gin").using("gin", table.tags),
  ],
);

/** Cross-channel identities linked to a Contact record (`(workspace_id, platform, platform_user_id)`). */
export const contactChannels = inboxSchema.table(
  "contact_channels",
  {
    workspaceId: text("workspace_id").notNull(),
    platform: text("platform").notNull(),
    platformUserId: text("platform_user_id").notNull(),
    contactId: text("contact_id").notNull(),
    socialAccountId: text("social_account_id"),
    handle: text("handle").notNull(),
    displayName: text("display_name"),
    linkedAt: at("linked_at").notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.workspaceId, table.platform, table.platformUserId] }),
    index("contact_channels_contact").on(table.contactId),
    index("contact_channels_social_account").on(table.socialAccountId),
  ],
);

/** Workspace custom field schema definitions for CRM contacts. */
export const customFieldDefinitions = inboxSchema.table(
  "custom_field_definitions",
  {
    fieldId: text("field_id").primaryKey(),
    workspaceId: text("workspace_id").notNull(),
    name: text("name").notNull(),
    slug: text("slug").notNull(),
    type: text("type").notNull(),
    description: text("description"),
    options: jsonb("options").$type<ReadonlyArray<string>>().notNull(),
    createdAt: at("created_at").notNull(),
    updatedAt: at("updated_at").notNull(),
  },
  (table) => [
    uniqueIndex("custom_field_definitions_workspace_slug").on(table.workspaceId, table.slug),
  ],
);

/** Per-contact values for workspace custom fields. */
export const contactFieldValues = inboxSchema.table(
  "contact_field_values",
  {
    contactId: text("contact_id").notNull(),
    slug: text("slug").notNull(),
    workspaceId: text("workspace_id").notNull(),
    value: jsonb("value").$type<string | number | boolean>().notNull(),
    updatedAt: at("updated_at").notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.contactId, table.slug] }),
    index("contact_field_values_workspace_slug").on(table.workspaceId, table.slug),
  ],
);

/** Multi-recipient messaging broadcast campaigns in a workspace. */
export const broadcasts = inboxSchema.table(
  "broadcasts",
  {
    broadcastId: text("broadcast_id").primaryKey(),
    workspaceId: text("workspace_id").notNull(),
    socialAccountId: text("social_account_id").notNull(),
    platform: text("platform").notNull(),
    name: text("name").notNull(),
    text: text("text").notNull(),
    template: jsonb("template").$type<{
      name: string;
      language: string;
      components?: ReadonlyArray<unknown>;
    }>(),
    tags: jsonb("tags").$type<ReadonlyArray<string>>().notNull(),
    status: text("status").notNull().default("draft"),
    scheduledAt: at("scheduled_at"),
    startedAt: at("started_at"),
    completedAt: at("completed_at"),
    createdAt: at("created_at").notNull(),
    updatedAt: at("updated_at").notNull(),
  },
  (table) => [
    index("broadcasts_workspace_newest").on(
      table.workspaceId,
      table.createdAt.desc().nullsFirst(),
      table.broadcastId.desc().nullsFirst(),
    ),
    index("broadcasts_scheduled")
      .on(table.scheduledAt)
      .where(sql`${table.status} = 'scheduled'`),
    index("broadcasts_sending_stale")
      .on(table.updatedAt)
      .where(sql`${table.status} = 'sending'`),
    index("broadcasts_social_account").on(table.socialAccountId),
  ],
);

/** Per-recipient idempotent delivery state for each broadcast (`(broadcast_id, contact_id)`). */
export const broadcastRecipients = inboxSchema.table(
  "broadcast_recipients",
  {
    broadcastId: text("broadcast_id").notNull(),
    contactId: text("contact_id").notNull(),
    workspaceId: text("workspace_id").notNull(),
    platformUserId: text("platform_user_id").notNull(),
    status: text("status").notNull().default("pending"),
    platformMessageId: text("platform_message_id"),
    failureReason: text("failure_reason"),
    sentAt: at("sent_at"),
    createdAt: at("created_at").notNull(),
    updatedAt: at("updated_at").notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.broadcastId, table.contactId] }),
    index("broadcast_recipients_broadcast_newest").on(
      table.workspaceId,
      table.broadcastId,
      table.createdAt.desc().nullsFirst(),
      table.contactId.desc().nullsFirst(),
    ),
    index("broadcast_recipients_broadcast_status_newest").on(
      table.broadcastId,
      table.status,
      table.createdAt.desc().nullsFirst(),
      table.contactId.desc().nullsFirst(),
    ),
    index("broadcast_recipients_sending_stale")
      .on(table.updatedAt)
      .where(sql`${table.status} = 'sending'`),
  ],
);
