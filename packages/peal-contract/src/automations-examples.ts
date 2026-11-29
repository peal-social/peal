import { DateTime } from "effect";

import { example } from "./component-example.ts";
import type { ComponentExample } from "./component-example.ts";
import {
  CreatedFeedSchema,
  FeedChangeSchema,
  FeedItemSchema,
  FeedItemsSchema,
  FeedPreviewItemSchema,
  FeedPreviewRequestSchema,
  FeedPreviewSchema,
  FeedSchema,
  NewFeedSchema,
} from "./feeds.ts";
import type { Feed, FeedItem, FeedPreviewItem } from "./feeds.ts";
import {
  ChannelFollowUpsSchema,
  FollowUpRuleChangeSchema,
  FollowUpRuleSchema,
  FollowUpSchema,
  NewFollowUpRuleSchema,
  PlatformFollowUpsSchema,
} from "./follow-up-rule.ts";
import type { FollowUp, FollowUpRule } from "./follow-up-rule.ts";
import {
  NewRecyclingRuleSchema,
  RecyclingComingSchema,
  RecyclingIntervalSchema,
  RecyclingResumeSchema,
  RecyclingRuleChangeSchema,
  RecyclingRuleSchema,
  RecyclingVariantSchema,
} from "./recycling.ts";
import type { RecyclingRule } from "./recycling.ts";

const blueskyChannelId = "019a3f10-2c4b-7a61-8e2d-4b7c9a1d3e01";
const mastodonChannelId = "019a3f10-2c4b-7a61-8e2d-4b7c9a1d3e02";
const memberId = "5b8e2c1a-7d4f-4e9b-a3c6-1f2e8d7b9a40";

const feed: Feed = {
  attachPicture: true,
  channelIds: [blueskyChannelId, mastodonChannelId],
  channelSetId: null,
  createdAt: DateTime.makeUnsafe("2026-10-05T08:30:00Z"),
  failingSince: null,
  id: "019a5b21-8c3d-7f42-9d5e-6e9b3c7f2a14",
  lastCheckedAt: DateTime.makeUnsafe("2026-11-20T14:04:00Z"),
  lastFailure: null,
  mode: "draft",
  nextCheckAt: DateTime.makeUnsafe("2026-11-20T15:04:00Z"),
  queueId: null,
  since: DateTime.makeUnsafe("2026-10-05T08:30:00Z"),
  startedBy: memberId,
  startedVia: { id: null, name: null, via: "web" },
  status: "active",
  statusAt: null,
  stopReason: null,
  template: "New on the blog: {title}\n\n{link}",
  title: "Harbour Coffee journal",
  updatedAt: DateTime.makeUnsafe("2026-11-20T14:04:00Z"),
  url: "https://blog.example.com/feed.xml",
};

const feedItem: FeedItem = {
  digest: "159951a48e87a3eb68276d974bca21b441377661a48bac67db4b1fc9f4a7eddc",
  itemAt: DateTime.makeUnsafe("2026-11-20T13:45:00Z"),
  outcome: "made",
  pictureSkipped: null,
  postId: "019a8e47-1b2c-7d53-a4e6-3c9d5b8f0e27",
  reason: null,
  seenAt: DateTime.makeUnsafe("2026-11-20T14:04:00Z"),
};

const previewItem: FeedPreviewItem = {
  link: "https://blog.example.com/posts/winter-blend",
  picture: "https://blog.example.com/images/winter-blend.jpg",
  publishedAt: DateTime.makeUnsafe("2026-11-20T13:45:00Z"),
  summary: "Our winter blend is back, roasted a little darker this year.",
  text: "New on the blog: Our winter blend is back\n\nhttps://blog.example.com/posts/winter-blend",
  title: "Our winter blend is back",
};

const sentFollowUp: FollowUp = {
  armedAt: DateTime.makeUnsafe("2026-11-18T09:00:00Z"),
  channelId: blueskyChannelId,
  id: "019a9c03-4e5f-7a68-b1c2-7d3e9f4a6b31",
  kind: "comment",
  likes: 57,
  notBefore: null,
  permalink: "https://bsky.example.com/post/3kxample",
  platformPostId: "at://did:plc:synthetic/app.bsky.feed.post/3kxample",
  postId: "019a8e47-1b2c-7d53-a4e6-3c9d5b8f0e27",
  reason: null,
  sentAt: DateTime.makeUnsafe("2026-11-18T15:10:00Z"),
  status: "sent",
  targetId: "019a8e47-1b2c-7d53-a4e6-3c9d5b8f0e41",
  triggeredAt: DateTime.makeUnsafe("2026-11-18T15:00:00Z"),
  until: null,
};

const followUpRule: FollowUpRule = {
  approval: "notNeeded",
  approvedAt: null,
  approvedBy: null,
  channels: [
    {
      channelId: blueskyChannelId,
      comment: "available",
      platform: "bluesky",
      repost: "notAsked",
    },
  ],
  channelId: null,
  comment: "Thank you all for reading! The winter blend is in shops this week.",
  createdAt: DateTime.makeUnsafe("2026-11-17T16:20:00Z"),
  endedReason: null,
  followUps: [sentFollowUp],
  id: "019a9a12-6d7e-7b89-c2d3-8e4f0a5b7c52",
  likes: 50,
  postId: "019a8e47-1b2c-7d53-a4e6-3c9d5b8f0e27",
  repost: false,
  startedBy: memberId,
  startedVia: { id: null, name: null, via: "web" },
  status: "active",
};

const recyclingRule: RecyclingRule = {
  anchorAt: DateTime.makeUnsafe("2026-11-02T09:00:00Z"),
  coming: [
    {
      at: DateTime.makeUnsafe("2026-11-30T09:00:00Z"),
      occurrence: 3,
      variant: null,
    },
    {
      at: DateTime.makeUnsafe("2026-12-14T09:00:00Z"),
      occurrence: 4,
      variant: 1,
    },
    {
      at: DateTime.makeUnsafe("2026-12-28T09:00:00Z"),
      occurrence: 5,
      variant: null,
    },
  ],
  count: 6,
  createdAt: DateTime.makeUnsafe("2026-10-30T11:15:00Z"),
  endedReason: null,
  every: { count: 2, unit: "weeks" },
  id: "019a6d34-9e0f-7c1a-d3e4-9f5a1b6c8d63",
  lastDueAt: DateTime.makeUnsafe("2026-11-16T09:00:00Z"),
  made: 2,
  nextDueAt: DateTime.makeUnsafe("2026-11-30T09:00:00Z"),
  queueId: null,
  sourcePostId: "019a6c55-0f1a-7d2b-e4f5-0a6b2c7d9e74",
  startedBy: memberId,
  startedVia: { id: null, name: null, via: "web" },
  status: "active",
  timeZone: "Europe/Paris",
  until: null,
  variants: [{ overrides: [], text: "Open all summer, as before." }],
};

/** Examples of the automations components. */
export const automationsExamples: readonly ComponentExample[] = [
  example("Feed", FeedSchema, feed),
  example("CreatedFeed", CreatedFeedSchema, { feed, seen: 12 }),
  example("NewFeed", NewFeedSchema, {
    attachPicture: true,
    channelIds: [blueskyChannelId, mastodonChannelId],
    template: "New on the blog: {title}\n\n{link}",
    url: "https://blog.example.com/feed.xml",
  }),
  example("FeedChange", FeedChangeSchema, { status: "paused" }),
  example("FeedPreviewRequest", FeedPreviewRequestSchema, {
    template: "New on the blog: {title}\n\n{link}",
    url: "https://blog.example.com/feed.xml",
  }),
  example("FeedPreviewItem", FeedPreviewItemSchema, previewItem),
  example("FeedPreview", FeedPreviewSchema, {
    items: [previewItem],
    title: "Harbour Coffee journal",
  }),
  example("FeedItem", FeedItemSchema, feedItem),
  example("FeedItems", FeedItemsSchema, {
    items: [
      feedItem,
      {
        digest:
          "b5dc66e9fbded5ac5ea392cadf1c9c4328254bf213fd7a4fa6a312e4bc15d7f3",
        itemAt: DateTime.makeUnsafe("2026-10-01T07:00:00Z"),
        outcome: "skipped",
        pictureSkipped: null,
        postId: null,
        reason: "existing",
        seenAt: DateTime.makeUnsafe("2026-10-05T08:30:00Z"),
      },
    ],
  }),
  example("FollowUp", FollowUpSchema, sentFollowUp),
  example("FollowUpRule", FollowUpRuleSchema, followUpRule),
  example("ChannelFollowUps", ChannelFollowUpsSchema, {
    channelId: mastodonChannelId,
    comment: "available",
    platform: "mastodon",
    repost: "available",
  }),
  example("PlatformFollowUps", PlatformFollowUpsSchema, {
    comment: "available",
    platform: "bluesky",
    repost: "available",
  }),
  example("NewFollowUpRule", NewFollowUpRuleSchema, {
    comment:
      "Thank you all for reading! The winter blend is in shops this week.",
    likes: 50,
    postId: "019a8e47-1b2c-7d53-a4e6-3c9d5b8f0e27",
    repost: true,
  }),
  example("FollowUpRuleChange", FollowUpRuleChangeSchema, {
    likes: 100,
    paused: false,
  }),
  example("RecyclingRule", RecyclingRuleSchema, recyclingRule),
  example("RecyclingComing", RecyclingComingSchema, {
    at: DateTime.makeUnsafe("2026-11-30T09:00:00Z"),
    occurrence: 3,
    variant: null,
  }),
  example("RecyclingInterval", RecyclingIntervalSchema, {
    count: 2,
    unit: "weeks",
  }),
  example("RecyclingVariant", RecyclingVariantSchema, {
    text: "Open all summer, as before.",
  }),
  example("NewRecyclingRule", NewRecyclingRuleSchema, {
    count: 6,
    every: { count: 2, unit: "weeks" },
    postId: "019a6c55-0f1a-7d2b-e4f5-0a6b2c7d9e74",
    variants: [{ text: "Open all summer, as before." }],
  }),
  example("RecyclingRuleChange", RecyclingRuleChangeSchema, {
    until: "2027-03-31",
  }),
  example("RecyclingResume", RecyclingResumeSchema, {
    variants: [{ text: "Back for the spring, at the same address." }],
  }),
];
