import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import type { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import type { WorkspaceId } from "peal-domain-shared/Workspace.id";
import type { CommentFact } from "../Comment/CommentStore.ts";
import type { ConversationId } from "../Conversation/Conversation.id.ts";
import type { ConversationRows, ConversationStatus } from "../Conversation/ConversationStore.ts";
import type { MentionFact } from "../Mention/MentionStore.ts";
import type { Platform } from "../Platform.ts";
import type { ReviewFact } from "../Review/ReviewStore.ts";
import type { DueRow } from "../Thread/ThreadIndex.ts";

/** Non-PII activity event type across every unified inbox channel. */
export type InboxActivityKind = "dm_inbound" | "dm_outbound" | "comment" | "review" | "mention";

/** Non-PII timestamped activity fact used for volume, heatmap, source breakdown, and top-account analytics. */
export interface InboxActivityEvent {
  readonly kind: InboxActivityKind;
  readonly socialAccountId: SocialAccountId;
  readonly platform: Platform;
  readonly at: DateTime.Utc;
}

/** Non-PII message direction & timestamp tuple for response-time and resolution calculations. */
export interface MessageTiming {
  readonly fromSocialAccount: boolean;
  readonly sentAt: DateTime.Utc;
}

/** Non-PII per-conversation analytics source record. */
export interface ConversationAnalyticsRecord {
  readonly conversationId: ConversationId;
  readonly workspaceId: WorkspaceId;
  readonly socialAccountId: SocialAccountId;
  readonly platform: Platform;
  readonly status: ConversationStatus;
  readonly lastMessageAt: DateTime.Utc;
  readonly messages: ReadonlyArray<MessageTiming>;
}

export interface InboxAnalyticsFilter {
  readonly fromUtc: DateTime.Utc;
  readonly toUtcExclusive: DateTime.Utc;
  readonly socialAccountId?: SocialAccountId;
  readonly platform?: Platform;
}

export interface ConversationAnalyticsFilter extends InboxAnalyticsFilter {
  readonly status?: ConversationStatus;
}

/**
 * Read-only analytics store over the inbox's persisted tables (conversations,
 * messages, comments, reviews, mentions). Returns strictly non-PII metadata
 * (ids, platforms, directions, timestamps) — never message text or author info.
 */
export class InboxAnalyticsStore extends Context.Service<
  InboxAnalyticsStore,
  {
    readonly events: (
      workspaceId: WorkspaceId,
      filter: InboxAnalyticsFilter,
    ) => Effect.Effect<ReadonlyArray<InboxActivityEvent>>;
    readonly conversations: (
      workspaceId: WorkspaceId,
      filter: ConversationAnalyticsFilter,
    ) => Effect.Effect<ReadonlyArray<ConversationAnalyticsRecord>>;
    readonly conversation: (
      workspaceId: WorkspaceId,
      conversationId: ConversationId,
    ) => Effect.Effect<Option.Option<ConversationAnalyticsRecord>>;
  }
>()("Peal/Inbox/InboxAnalyticsStore") {}

const inWindow = (
  at: DateTime.Utc,
  fromUtc: DateTime.Utc,
  toUtcExclusive: DateTime.Utc,
): boolean => {
  const ms = DateTime.toEpochMillis(at);
  return ms >= DateTime.toEpochMillis(fromUtc) && ms < DateTime.toEpochMillis(toUtcExclusive);
};

/** In-memory `InboxAnalyticsStore` reading directly from the shared `memoryInbox` maps. */
export const memoryInboxAnalyticsStore = (sources: {
  readonly conversations: ConversationRows;
  readonly comments: ReadonlyMap<string, CommentFact>;
  readonly threads: ReadonlyMap<string, DueRow>;
  readonly reviews: ReadonlyMap<string, ReviewFact>;
  readonly mentions: ReadonlyMap<string, MentionFact>;
}) => {
  const messagesOf = (conversationId: string): ReadonlyArray<MessageTiming> => {
    const rows: Array<MessageTiming> = [];
    for (const msg of sources.conversations.messages.values()) {
      if (msg.conversationId !== conversationId) continue;
      rows.push({ fromSocialAccount: msg.fromSocialAccount, sentAt: msg.sentAt });
    }
    rows.sort((a, b) => DateTime.toEpochMillis(a.sentAt) - DateTime.toEpochMillis(b.sentAt));
    return rows;
  };

  return Layer.succeed(InboxAnalyticsStore, {
    events: (workspaceId, filter) =>
      Effect.sync(() => {
        const out: Array<InboxActivityEvent> = [];
        const matchScope = (socialAccountId: SocialAccountId, platform: Platform) =>
          (filter.socialAccountId === undefined || socialAccountId === filter.socialAccountId) &&
          (filter.platform === undefined || platform === filter.platform);

        for (const msg of sources.conversations.messages.values()) {
          const conv = sources.conversations.conversations.get(msg.conversationId);
          if (conv === undefined || conv.workspaceId !== workspaceId) continue;
          if (!matchScope(conv.socialAccountId, conv.platform)) continue;
          if (!inWindow(msg.sentAt, filter.fromUtc, filter.toUtcExclusive)) continue;
          out.push({
            kind: msg.fromSocialAccount ? "dm_outbound" : "dm_inbound",
            socialAccountId: conv.socialAccountId,
            platform: conv.platform,
            at: msg.sentAt,
          });
        }

        for (const comment of sources.comments.values()) {
          if (comment.workspaceId !== workspaceId || !comment.shown) continue;
          const thread = sources.threads.get(comment.threadId);
          const platform: Platform = thread?.platform ?? "facebook";
          if (!matchScope(comment.socialAccountId, platform)) continue;
          if (!inWindow(comment.writtenAt, filter.fromUtc, filter.toUtcExclusive)) continue;
          out.push({
            kind: "comment",
            socialAccountId: comment.socialAccountId,
            platform,
            at: comment.writtenAt,
          });
        }

        for (const review of sources.reviews.values()) {
          if (review.workspaceId !== workspaceId) continue;
          const platform: Platform = review.platform ?? "googleBusiness";
          if (!matchScope(review.socialAccountId, platform)) continue;
          if (!inWindow(review.updatedAt, filter.fromUtc, filter.toUtcExclusive)) continue;
          out.push({
            kind: "review",
            socialAccountId: review.socialAccountId,
            platform,
            at: review.updatedAt,
          });
        }

        for (const mention of sources.mentions.values()) {
          if (mention.workspaceId !== workspaceId) continue;
          if (!matchScope(mention.socialAccountId, mention.platform)) continue;
          if (!inWindow(mention.mentionedAt, filter.fromUtc, filter.toUtcExclusive)) continue;
          out.push({
            kind: "mention",
            socialAccountId: mention.socialAccountId,
            platform: mention.platform,
            at: mention.mentionedAt,
          });
        }

        return out;
      }),

    conversations: (workspaceId, filter) =>
      Effect.sync(() => {
        const out: Array<ConversationAnalyticsRecord> = [];
        for (const conv of sources.conversations.conversations.values()) {
          if (conv.workspaceId !== workspaceId) continue;
          if (
            filter.socialAccountId !== undefined &&
            conv.socialAccountId !== filter.socialAccountId
          )
            continue;
          if (filter.platform !== undefined && conv.platform !== filter.platform) continue;
          const status: ConversationStatus = conv.status ?? "active";
          if (filter.status !== undefined && status !== filter.status) continue;
          const msgs = messagesOf(conv.conversationId);
          const hasActivityInRange =
            inWindow(conv.lastMessageAt, filter.fromUtc, filter.toUtcExclusive) ||
            msgs.some((m) => inWindow(m.sentAt, filter.fromUtc, filter.toUtcExclusive));
          if (!hasActivityInRange) continue;
          out.push({
            conversationId: conv.conversationId,
            workspaceId: conv.workspaceId,
            socialAccountId: conv.socialAccountId,
            platform: conv.platform,
            status,
            lastMessageAt: conv.lastMessageAt,
            messages: msgs,
          });
        }
        out.sort((a, b) => {
          const diff =
            DateTime.toEpochMillis(b.lastMessageAt) - DateTime.toEpochMillis(a.lastMessageAt);
          if (diff !== 0) return diff;
          return a.conversationId < b.conversationId ? 1 : -1;
        });
        return out;
      }),

    conversation: (workspaceId, conversationId) =>
      Effect.sync(() => {
        const conv = sources.conversations.conversations.get(conversationId);
        if (conv === undefined || conv.workspaceId !== workspaceId) return Option.none();
        return Option.some({
          conversationId: conv.conversationId,
          workspaceId: conv.workspaceId,
          socialAccountId: conv.socialAccountId,
          platform: conv.platform,
          status: conv.status ?? "active",
          lastMessageAt: conv.lastMessageAt,
          messages: messagesOf(conv.conversationId),
        });
      }),
  });
};
