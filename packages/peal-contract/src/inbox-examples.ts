import { DateTime } from "effect";

import {
  CommentRuleChangeSchema,
  CommentRulePageSchema,
  CommentRuleSchema,
  NewCommentRuleSchema,
  PlatformCommentRuleSchema,
} from "./comment-rule.ts";
import type { CommentRule } from "./comment-rule.ts";
import { example } from "./component-example.ts";
import type { ComponentExample } from "./component-example.ts";
import {
  InboxConversationDetailSchema,
  InboxConversationPageSchema,
  InboxConversationSchema,
  InboxMessageSettingsSchema,
  InboxOutgoingMessageSchema,
  NewInboxMessageSchema,
  NewInboxPrivateReplySchema,
} from "./inbox-messages.ts";
import type {
  InboxConversation,
  InboxOutgoingMessage,
} from "./inbox-messages.ts";
import {
  InboxReviewReplySchema,
  InboxReviewSchema,
  InboxReviewThreadDetailSchema,
  InboxReviewThreadPageSchema,
  InboxReviewThreadSchema,
  NewInboxReviewReplySchema,
} from "./inbox-reviews.ts";
import type {
  InboxReview,
  InboxReviewReply,
  InboxReviewThread,
} from "./inbox-reviews.ts";
import {
  InboxAbilitiesSchema,
  InboxCommentSchema,
  InboxModerationActionSchema,
  InboxPrivateReplySchema,
  InboxReplySchema,
  InboxThreadDetailSchema,
  InboxThreadPageSchema,
  InboxThreadSchema,
  NewInboxReplySchema,
} from "./inbox.ts";
import type {
  InboxAbilities,
  InboxComment,
  InboxPrivateReply,
  InboxReply,
  InboxThread,
} from "./inbox.ts";
import { ReviewLinkAccessSchema } from "./review-link-access.ts";
import {
  ApprovalDecisionSchema,
  ApprovalOutcomeSchema,
  ApprovalRequestSchema,
  ChangesOutcomeSchema,
  ChangesRequestSchema,
  CreatedReviewLinkSchema,
  NewCommentSchema,
  NewReviewLinkSchema,
  PostReviewSchema,
  ReviewCommentSchema,
  ReviewLinkSchema,
  ReviewSettingsSchema,
} from "./review.ts";
import type {
  ApprovalRequest,
  ReviewComment,
  ReviewedChannel,
  ReviewLink,
} from "./review.ts";

const at = (instant: string) => DateTime.makeUnsafe(instant);

// Ids shared by the examples, so they point at each other.
const workspaceChannel = "019a4c20-3d1e-7a42-8b6f-2c9d4e7a1b05";
const post = "019a4c21-5e8f-7b13-9a2c-6d1e3f8b4c07";
const target = "019a4c21-6a0b-7c24-8d3e-7f2a4b9c5d18";
const member = "019a4c1f-2b7c-7d35-9e4f-8a3b5c0d6e29";
const thread = "019a4c30-1c2d-7e46-8f5a-9b4c6d1e7f3a";
const comment = "019a4c30-4e5f-7a57-9b6c-0d5e7f2a8b4c";
const conversation = "019a4c40-2d3e-7b68-8c7d-1e6f8a3b9c5d";
const reviewThread = "019a4c50-3e4f-7c79-9d8e-2f7a9b4c0d6e";
const review = "019a4c50-5a6b-7d8a-8e9f-3a8b0c5d1e7f";
const approval = "019a4c60-6b7c-7e9b-9f0a-4b9c1d6e2f8a";
const link = "019a4c60-8d9e-7fac-8a1b-5c0d2e7f3a9b";

const abilities: InboxAbilities = {
  delete: "unsupported",
  hide: "unsupported",
  like: "available",
  privateReply: "unsupported",
  read: "available",
  reply: "available",
  withdraw: "available",
};

const inboxThread: InboxThread = {
  channelId: workspaceChannel,
  collectionEnded: null,
  comments: 3,
  id: thread,
  lastCollectedAt: at("2026-11-03T10:12:00Z"),
  lastCommentAt: at("2026-11-03T09:48:00Z"),
  permalink: "https://social.example.com/@harbourcoffee/113456789012345678",
  postId: post,
  publishedAt: at("2026-11-02T09:15:00Z"),
  targetId: target,
  unanswered: 1,
};

const inboxComment: InboxComment = {
  author: {
    displayName: "Sam Rivers",
    handle: "@samrivers@social.example.com",
    platformId: "109876543210987654",
  },
  id: comment,
  liked: false,
  parentId: null,
  permalink: "https://social.example.com/@samrivers/113456790123456789",
  privateReply: null,
  privateReplyUntil: null,
  receivedAt: at("2026-11-03T09:52:00Z"),
  state: "new",
  text: "Is the winter blend back in the shop this week?",
  threadId: thread,
  writtenAt: at("2026-11-03T09:48:00Z"),
};

const inboxReply: InboxReply = {
  authorId: member,
  commentId: comment,
  createdAt: at("2026-11-03T10:05:00Z"),
  id: "019a4c30-7a8b-7b68-8c7d-1e6f9a3b0c5d",
  permalink: null,
  reason: null,
  settledAt: null,
  status: "sending",
  text: "@samrivers@social.example.com Yes, from Thursday morning.",
  threadId: thread,
};

const privateReply: InboxPrivateReply = {
  authorId: member,
  commentId: "019a4c31-1b2c-7c79-9d8e-2f7a0b4c1d6e",
  createdAt: at("2026-11-04T14:20:00Z"),
  id: "019a4c31-3d4e-7d8a-8e9f-3a8b1c5d2e7f",
  reason: null,
  ruleId: null,
  settledAt: at("2026-11-04T14:20:04Z"),
  status: "sent",
  text: "Thanks for asking. Here is the link to the tasting sign-up: https://example.com/tasting",
};

const inboxConversation: InboxConversation = {
  channelId: workspaceChannel,
  id: conversation,
  lastIncomingAt: at("2026-11-05T08:31:00Z"),
  lastMessageAt: at("2026-11-05T08:31:00Z"),
  messages: 2,
  participants: [
    {
      displayName: "Alex Moreau",
      handle: "alexmoreau.example.com",
      platformId: "did:plc:synthetic4x7k2m9q",
    },
  ],
  readAt: null,
  request: false,
  unread: true,
};

const outgoingMessage: InboxOutgoingMessage = {
  authorId: member,
  conversationId: conversation,
  createdAt: at("2026-11-05T09:02:00Z"),
  id: "019a4c41-4e5f-7e9b-9f0a-4b9c2d6e3f8a",
  platformMessageId: null,
  reason: null,
  settledAt: null,
  status: "sending",
  text: "Hi Alex, the order ships tomorrow. We'll send the tracking link.",
};

const reviewThreadValue: InboxReviewThread = {
  averageRating: 4.6,
  channelId: "019a4c22-7b8c-7fac-8a1b-5c0d3e7f4a9b",
  id: reviewThread,
  kind: "reviews",
  lastCollectedAt: at("2026-11-06T11:27:00Z"),
  lastReviewAt: at("2026-11-06T07:40:00Z"),
  reviews: 12,
  totalReviewCount: 87,
  unanswered: 2,
};

const reviewValue: InboxReview = {
  id: review,
  markedAnswered: false,
  photos: 1,
  rating: 5,
  receivedAt: at("2026-11-06T08:27:00Z"),
  reply: null,
  reviewerName: "Jordan Lee",
  state: "new",
  text: "Friendly staff and the best flat white in town.",
  threadId: reviewThread,
  updatedAt: at("2026-11-06T07:40:00Z"),
  writtenAt: at("2026-11-06T07:40:00Z"),
};

const reviewReply: InboxReviewReply = {
  authorId: member,
  createdAt: at("2026-11-06T12:10:00Z"),
  id: "019a4c51-8c9d-7abd-9b2c-6d1e4f8a5b0c",
  reason: null,
  reviewId: review,
  settledAt: null,
  status: "sending",
  text: "Thank you, Jordan. See you soon!",
  threadId: reviewThread,
};

const commentRule: CommentRule = {
  channelId: null,
  channels: [
    {
      channelId: workspaceChannel,
      platform: "instagram",
      privateReply: "available",
      reply: "available",
    },
  ],
  createdAt: at("2026-11-02T09:30:00Z"),
  endedReason: null,
  holdsPrivateReply: true,
  id: "019a4c70-9d0e-7bce-8c3d-7e2f5a9b6c1d",
  keywords: ["menu", "price"],
  matches: [
    {
      code: null,
      commentId: comment,
      lookedAt: at("2026-11-03T10:02:00Z"),
      outcome: "replied",
      privateCode: null,
      privateReplyId: "019a4c31-3d4e-7d8a-8e9f-3a8b1c5d2e7f",
      privateStatus: "sent",
      replyId: "019a4c30-7a8b-7b68-8c7d-1e6f9a3b0c5d",
    },
  ],
  postId: post,
  privateReply: "Here is our full menu: https://example.com/menu",
  reply: "Thanks! We sent you the menu in a private message.",
  startedBy: member,
  status: "active",
};

const reviewer = {
  kind: "member" as const,
  linkId: null,
  name: "Robin Clarke",
  userId: member,
};

const approvalRequest: ApprovalRequest = {
  decision: null,
  id: approval,
  postId: post,
  requestedAt: at("2026-11-07T15:00:00Z"),
  requestedBy: "019a4c1f-4d9e-7f57-9b6c-0d5e7f2a8b4d",
  requestedByName: "Casey Martin",
  requestedVia: "member",
  schedule: {
    at: at("2026-11-10T08:00:00Z"),
    timeZone: "Europe/Paris",
  },
  status: "pending",
  subjectHash:
    "9f2c4e6a8b0d1f3e5a7c9b1d3f5e7a9c0b2d4f6e8a1c3b5d7f9e0a2c4b6d8f1e",
};

const reviewComment: ReviewComment = {
  anchor: {
    channelId: workspaceChannel,
    selection: {
      located: { end: 20, start: 8 },
      quote: "winter blend",
      start: 8,
    },
  },
  author: reviewer,
  createdAt: at("2026-11-07T16:20:00Z"),
  id: "019a4c61-1a2b-7cdf-9d4e-8f3a6b0c7d2e",
  parentId: null,
  postId: post,
  resolved: null,
  text: "Can we say which days it is on sale?",
};

const reviewedChannel: ReviewedChannel = {
  channelId: workspaceChannel,
  followUps: [],
  handle: "harbourcoffee",
  options: null,
  platform: "instagram",
  text: "Our new winter blend lands on Thursday.",
};

const reviewLink: ReviewLink = {
  access: "comment",
  createdAt: at("2026-11-07T15:05:00Z"),
  createdBy: member,
  expiresAt: at("2026-11-21T15:05:00Z"),
  id: link,
  postId: post,
  revokedAt: null,
  status: "active",
};

/** Examples of the components of the inbox and of approvals. */
export const inboxExamples: readonly ComponentExample[] = [
  example("InboxAbilities", InboxAbilitiesSchema, abilities),
  example("InboxThread", InboxThreadSchema, inboxThread),
  example("InboxThreadPage", InboxThreadPageSchema, {
    items: [inboxThread],
    nextCursor: null,
  }),
  example("InboxComment", InboxCommentSchema, inboxComment),
  example("InboxReply", InboxReplySchema, inboxReply),
  example("InboxThreadDetail", InboxThreadDetailSchema, {
    abilities,
    comments: [inboxComment],
    platform: "mastodon",
    replies: [inboxReply],
    thread: inboxThread,
  }),
  example("NewInboxReply", NewInboxReplySchema, {
    text: "Yes, from Thursday morning.",
  }),
  example("InboxModerationAction", InboxModerationActionSchema, "hide"),
  example("InboxPrivateReply", InboxPrivateReplySchema, privateReply),
  example("InboxConversation", InboxConversationSchema, inboxConversation),
  example("InboxConversationPage", InboxConversationPageSchema, {
    items: [inboxConversation],
    nextCursor: null,
  }),
  example("InboxOutgoingMessage", InboxOutgoingMessageSchema, outgoingMessage),
  example("InboxConversationDetail", InboxConversationDetailSchema, {
    abilities: { read: "available", send: "available" },
    conversation: inboxConversation,
    messages: [
      {
        attachments: 0,
        conversationId: conversation,
        fromAccount: false,
        id: "019a4c40-5f6a-7c79-9d8e-2f7a9b4c1d6e",
        senderPlatformId: "did:plc:synthetic4x7k2m9q",
        sentAt: at("2026-11-05T08:31:00Z"),
        text: "Hello! When will my order ship?",
      },
    ],
    nextCursor: null,
    platform: "bluesky",
    sent: [],
    window: { closesAt: null, open: true, personClosesAt: null },
  }),
  example("NewInboxMessage", NewInboxMessageSchema, {
    text: "Hi Alex, the order ships tomorrow.",
  }),
  example("NewInboxPrivateReply", NewInboxPrivateReplySchema, {
    commentId: comment,
    text: "Thanks for asking. Here is the link: https://example.com/tasting",
  }),
  example("InboxMessageSettings", InboxMessageSettingsSchema, {
    applications: [
      {
        clientId: "example-assistant",
        grantedAt: at("2026-11-01T10:00:00Z"),
        grantedBy: member,
      },
    ],
    channels: [
      {
        channelId: workspaceChannel,
        enabledAt: at("2026-11-01T09:45:00Z"),
        enabledBy: member,
      },
    ],
  }),
  example("InboxReviewThread", InboxReviewThreadSchema, reviewThreadValue),
  example("InboxReviewThreadPage", InboxReviewThreadPageSchema, {
    items: [reviewThreadValue],
    nextCursor: null,
  }),
  example("InboxReview", InboxReviewSchema, reviewValue),
  example("InboxReviewReply", InboxReviewReplySchema, reviewReply),
  example("InboxReviewThreadDetail", InboxReviewThreadDetailSchema, {
    abilities: {
      read: "available",
      reply: "available",
      withdraw: "available",
    },
    platform: "googleBusiness",
    replies: [reviewReply],
    reviews: [reviewValue],
    thread: reviewThreadValue,
  }),
  example("NewInboxReviewReply", NewInboxReviewReplySchema, {
    text: "Thank you, Jordan. See you soon!",
  }),
  example("CommentRule", CommentRuleSchema, commentRule),
  example("CommentRulePage", CommentRulePageSchema, {
    items: [commentRule],
    nextCursor: null,
  }),
  example("PlatformCommentRule", PlatformCommentRuleSchema, {
    platform: "instagram",
    privateReply: "available",
    reply: "available",
  }),
  example("NewCommentRule", NewCommentRuleSchema, {
    keywords: ["menu", "price"],
    postId: post,
    privateReply: "Here is our full menu: https://example.com/menu",
    reply: "Thanks! We sent you the menu in a private message.",
  }),
  example("CommentRuleChange", CommentRuleChangeSchema, { paused: true }),
  example("ReviewSettings", ReviewSettingsSchema, {
    approvalPolicy: "contributorsAndApplications",
  }),
  example("ApprovalRequest", ApprovalRequestSchema, approvalRequest),
  example("ReviewComment", ReviewCommentSchema, reviewComment),
  example("PostReview", PostReviewSchema, {
    approvals: [approvalRequest],
    channels: [reviewedChannel],
    comments: [reviewComment],
    media: [
      {
        altText: "A bag of coffee beans on a wooden counter.",
        kind: "image",
        mediaId: "019a4c23-2c3d-7def-8e5f-9a4b7c1d8e3f",
        url: "https://media.example.com/019a4c23-2c3d-7def-8e5f-9a4b7c1d8e3f.jpg",
      },
    ],
  }),
  example("NewComment", NewCommentSchema, {
    anchor: {
      channelId: workspaceChannel,
      selection: { quote: "winter blend", start: 8 },
    },
    text: "Can we say which days it is on sale?",
  }),
  example("ApprovalDecision", ApprovalDecisionSchema, {
    approvalId: approval,
    subjectHash: approvalRequest.subjectHash,
  }),
  example("ApprovalOutcome", ApprovalOutcomeSchema, {
    approval: {
      ...approvalRequest,
      decision: { at: at("2026-11-08T09:00:00Z"), by: reviewer },
      status: "approved",
    },
    late: false,
  }),
  example("ChangesRequest", ChangesRequestSchema, {
    approvalId: approval,
    comment: "Please add the opening hours to the last line.",
    subjectHash: approvalRequest.subjectHash,
  }),
  example("ChangesOutcome", ChangesOutcomeSchema, {
    approval: {
      ...approvalRequest,
      decision: { at: at("2026-11-08T09:00:00Z"), by: reviewer },
      status: "changesRequested",
    },
    comment: {
      ...reviewComment,
      anchor: null,
      createdAt: at("2026-11-08T09:00:00Z"),
      id: "019a4c61-3c4d-7e0a-9f6a-0b5c8d2e9f4a",
      text: "Please add the opening hours to the last line.",
    },
  }),
  example("ReviewLinkAccess", ReviewLinkAccessSchema, "comment"),
  example("ReviewLink", ReviewLinkSchema, reviewLink),
  example("NewReviewLink", NewReviewLinkSchema, {
    access: "comment",
    expiresInHours: 336,
  }),
  example("CreatedReviewLink", CreatedReviewLinkSchema, {
    link: reviewLink,
    token: "synthetic-review-token-4f8a2c6e",
    url: "https://app.example.com/review#synthetic-review-token-4f8a2c6e",
  }),
];
