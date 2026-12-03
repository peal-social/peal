import { DateTime } from "effect";
import { CommentId } from "peal-domain-inbox/Comment/Comment.id";
import type { CommentRow } from "peal-domain-inbox/Comment/CommentStore";
import type { Reply } from "peal-domain-inbox/Comment/Reply";
import { ReplyId } from "peal-domain-inbox/Comment/Reply.id";
import { ConversationId } from "peal-domain-inbox/Conversation/Conversation.id";
import type { ConversationRow } from "peal-domain-inbox/Conversation/ConversationStore";
import { ThreadId } from "peal-domain-inbox/Thread/Thread.id";
import type { ThreadRow } from "peal-domain-inbox/Thread/ThreadIndex";
import { PostId } from "peal-domain-shared/Post.id";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";

export interface InboxAccount {
  readonly avatarUrl: string | null;
  readonly displayName: string;
  readonly handle: string | null;
  readonly label?: string | null;
  readonly platform: string;
  readonly [key: string]: unknown;
}

// Synthetic rows as the inbox model answers them, for the inbox's tests.

export const at = (iso: string) => DateTime.makeUnsafe(iso);

export const threadId = "00000000-0000-7000-8000-0000000000a1";

export const socialAccountId = "00000000-0000-7000-8000-0000000000c1";

export const account: InboxAccount = {
  avatarUrl: null,
  displayName: "Peal example",
  handle: "@peal@social.example",
  label: null,
  login: null,
  platform: "mastodon",
  status: "active",
  reconnectNeeded: false,
  tokenExpiresAt: null,
  tokenRenews: false,
  connectedAt: null,
};

export const thread: ThreadRow = {
  adId: null,
  comments: 12,
  isAd: false,
  lastCommentAt: at("2026-11-10T08:30:00Z"),
  openComments: 3,
  platform: "mastodon",
  platformPostId: "platform-post-1",
  postId: PostId.make("00000000-0000-7000-8000-0000000000b1"),
  publishedAt: at("2026-11-08T10:00:00Z"),
  socialAccountId: SocialAccountId.make(socialAccountId),
  status: "reading",
  threadId: ThreadId.make(threadId),
  unanswered: 3,
};

/** A comment of the thread, waiting, written by Ada unless told otherwise. */
export const commentOf = (id: string, changes: Partial<CommentRow> = {}): CommentRow => ({
  answered: false,
  archived: false,
  author: {
    displayName: "Ada Example",
    handle: "ada@social.example",
    platformId: `author-${id}`,
  },
  commentId: CommentId.make(`${threadId}/${id}`),
  expired: false,
  fromSocialAccount: false,
  parentId: null,
  permalink: `https://social.example/@ada/${id}`,
  platformCommentId: id,
  shown: true,
  text: "Synthetic comment.",
  writtenAt: at("2026-11-10T08:30:00Z"),
  ...changes,
});

/** A reply sent from Peal, in the status given. */
export const replyOf = (status: Reply["status"], text = "Thank you!"): Reply => ({
  authorId: null,
  automationId: null,
  replyId: ReplyId.make(`${threadId}/c1#1`),
  status,
  text,
  writtenAt: at("2026-11-10T09:00:00Z"),
});

export const conversation: ConversationRow = {
  conversationId: ConversationId.make(`${socialAccountId}/conversation-1`),
  lastFromOthersAt: at("2026-11-10T08:00:00Z"),
  lastMessageAt: at("2026-11-10T08:30:00Z"),
  participants: [
    {
      displayName: "Grace Example",
      handle: "grace@social.example",
      platformId: "grace-1",
    },
  ],
  platform: "mastodon",
  readAt: null,
  request: false,
  socialAccountId: SocialAccountId.make(socialAccountId),
  unread: true,
};
