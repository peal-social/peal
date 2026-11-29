import { DateTime } from "effect";

import { ChannelSetDetailsSchema, ChannelSetSchema } from "./channel-sets.ts";
import { example } from "./component-example.ts";
import type { ComponentExample } from "./component-example.ts";
import {
  LivePostChangeSchema,
  LivePostChangesSchema,
  LivePostEditSchema,
  PostUnpublishSchema,
} from "./live-post-changes.ts";
import { PostValidationSchema } from "./post-validation.ts";
import {
  BulkPostsSchema,
  BulkResultSchema,
  DraftPageSchema,
  ImportResultSchema,
  NewPostSchema,
  PostDraftSchema,
  PostImportSchema,
  PostPageSchema,
  PostScheduleSchema,
  PostSchema,
  PostTagsSchema,
  PostToValidateSchema,
  PublicationAttemptSchema,
  QueuePostSchema,
  SchedulePostSchema,
  TargetConfirmationSchema,
} from "./posts.ts";
import type { Post } from "./posts.ts";
import {
  QueueDetailsSchema,
  QueuePreviewSchema,
  QueueReshuffleSchema,
  QueueSchema,
} from "./queues.ts";
import { ScheduleInPast } from "./schedule-in-past.ts";
import { SignatureDetailsSchema, SignatureSchema } from "./signatures.ts";
import {
  EditRenderRequestSchema,
  SlideshowRequestSchema,
  SlideshowSchema,
  SlideshowsSchema,
} from "./slideshows.ts";
import { TagDetailsSchema, TagSchema } from "./tags.ts";

const at = (instant: string) => DateTime.makeUnsafe(instant);

// Synthetic ids, all made up.
const ids = {
  bluesky: "019a3b80-6e1f-7a22-9b7c-6d0e1f2a3b45",
  blueskyTarget: "019a6d2e-4c1d-7c51-a04f-3d1e6b9c4032",
  change: "019a7e45-6e7f-7a81-bc92-0d1e2f3a4b5c",
  channelSet: "019a5c34-5d6e-7f70-ab81-9c0d1e2f3a4b",
  draft: "019a6e3f-5d2c-7b4a-9f3e-2c1d0b9a8f76",
  image: "019a6c90-1a2b-7c3d-8e4f-5a6b7c8d9e01",
  image2: "019a6c91-2b3c-7d4e-9f50-6b7c8d9e0f12",
  mastodon: "019a3b7f-2d4e-7f10-8a6b-5c9d0e1f2a34",
  mastodonTarget: "019a6d2e-4c1c-7b40-9f3e-2c0d5a8b3f21",
  post: "019a6d2e-4c1b-7a3f-8e2d-1b9c4f7a2e10",
  queue: "019a5a12-3b4c-7d5e-8f60-7a8b9c0d1e2f",
  signature: "019a5b23-4c5d-7e6f-9a70-8b9c0d1e2f3a",
  slideshow: "019a7f56-7f80-7b92-8da3-1e2f3a4b5c6d",
  tag: "019a4c1e-7b2d-7e31-9c4f-5d8a2b6e1f03",
  user: "4b8e2c1d-7f3a-4e9b-a6d5-2c1f8e7b3a90",
  video: "019a7f57-8091-7ca3-9eb4-2f3a4b5c6d7e",
  voiceover: "019a6c92-3c4d-7e5f-a061-7c8d9e0f1a23",
};

const text =
  "Our winter blend is back on Friday. Come early for a free tasting! #coffee";

const content = {
  followUps: [],
  media: [
    { altText: "A cup of coffee on a wooden counter", mediaId: ids.image },
  ],
  overrides: [],
  text,
};

const schedule = {
  at: at("2026-11-20T09:00:00Z"),
  timeZone: "Europe/London",
};

const viaWeb = { id: null, name: null, via: "web" } as const;

const post: Post = {
  authorId: ids.user,
  content,
  createdVia: viaWeb,
  id: ids.post,
  occurrence: null,
  outcome: "published",
  queueId: null,
  recyclingId: null,
  schedule,
  scheduledBy: ids.user,
  scheduledVia: viaWeb,
  shortenLinks: false,
  status: "finished",
  tagIds: [ids.tag],
  targets: [
    {
      channelId: ids.mastodon,
      editedAt: null,
      failureReason: null,
      id: ids.mastodonTarget,
      options: { language: "en", platform: "mastodon", visibility: "public" },
      parts: {
        count: 1,
        live: [
          {
            index: 0,
            permalink:
              "https://social.example.com/@harbourcoffee/113501234567890123",
            platformPostId: "113501234567890123",
            publishedAt: at("2026-11-20T09:00:04Z"),
          },
        ],
      },
      permalink: "https://social.example.com/@harbourcoffee/113501234567890123",
      publishedAt: at("2026-11-20T09:00:04Z"),
      removedAt: null,
      round: 1,
      status: "published",
      unconfirmedReason: null,
    },
    {
      channelId: ids.bluesky,
      editedAt: null,
      failureReason: null,
      id: ids.blueskyTarget,
      options: null,
      parts: {
        count: 1,
        live: [
          {
            index: 0,
            permalink:
              "https://bsky.example.com/profile/harbourcoffee.example.com/post/3lexampl2bq2a",
            platformPostId:
              "at://did:plc:examplehandle0001/app.bsky.feed.post/3lexampl2bq2a",
            publishedAt: at("2026-11-20T09:00:06Z"),
          },
        ],
      },
      permalink:
        "https://bsky.example.com/profile/harbourcoffee.example.com/post/3lexampl2bq2a",
      publishedAt: at("2026-11-20T09:00:06Z"),
      removedAt: null,
      round: 1,
      status: "published",
      unconfirmedReason: null,
    },
  ],
};

const draft: Post = {
  ...post,
  content: {
    ...content,
    media: [],
    text: "Draft: our opening hours over the holidays.",
  },
  id: ids.draft,
  outcome: null,
  schedule: null,
  scheduledBy: null,
  scheduledVia: null,
  status: "draft",
  tagIds: [],
  targets: [
    {
      channelId: ids.mastodon,
      editedAt: null,
      failureReason: null,
      id: "019a6e3f-5d2d-7c5b-8a4f-3d2e1c0b9a87",
      options: null,
      parts: { count: 1, live: [] },
      permalink: null,
      publishedAt: null,
      removedAt: null,
      round: 1,
      status: "pending",
      unconfirmedReason: null,
    },
  ],
};

const newPost = {
  channelIds: [ids.mastodon, ids.bluesky],
  content,
  tagIds: [ids.tag],
  when: { _tag: "at", ...schedule },
} as const;

const textCount = { length: 74, maximum: 500, unit: "codePoints" } as const;

const slideshow = {
  aspect: "portrait",
  createdAt: at("2026-11-18T14:02:00Z"),
  durationSeconds: 8,
  finishedAt: at("2026-11-18T14:03:10Z"),
  id: ids.slideshow,
  imageMediaIds: [ids.image, ids.image2],
  mediaId: ids.video,
  reason: null,
  sandbox: false,
  startedAt: at("2026-11-18T14:02:05Z"),
  status: "succeeded",
  voiceoverMediaId: ids.voiceover,
} as const;

const change = {
  code: null,
  finishedAt: at("2026-11-21T10:15:09Z"),
  id: ids.change,
  kind: "unpublish",
  partsLeft: 0,
  postId: ids.post,
  requestedAt: at("2026-11-21T10:15:02Z"),
  status: "done",
  targetId: ids.mastodonTarget,
} as const;

const queue = {
  channelIds: [ids.mastodon, ids.bluesky],
  channelSetId: null,
  createdAt: at("2026-11-03T08:30:00Z"),
  id: ids.queue,
  isDefault: true,
  name: "Weekday mornings",
  slots: [
    { day: "monday", time: "09:30" },
    { day: "wednesday", time: "09:30" },
    { day: "friday", time: "11:00" },
  ],
  timeZone: "Europe/London",
  unavailableChannelIds: [],
} as const;

const signature = {
  createdAt: at("2026-11-04T16:20:00Z"),
  id: ids.signature,
  isDefault: true,
  name: "Shop footer",
  scope: { _tag: "workspace" },
  text: "Harbour Coffee, 12 Quay Street. Open daily from 7am.",
} as const;

const channelSet = {
  channelIds: [ids.mastodon, ids.bluesky],
  createdAt: at("2026-11-05T11:45:00Z"),
  id: ids.channelSet,
  name: "Social",
  options: [
    {
      channelId: ids.mastodon,
      options: { language: "en", platform: "mastodon" },
    },
  ],
  unavailableChannelIds: [],
} as const;

/** Examples of the components of the `posts` namespace. */
export const postsExamples: readonly ComponentExample[] = [
  example("Tag", TagSchema, {
    colour: "teal",
    createdAt: DateTime.makeUnsafe("2026-11-02T09:15:00Z"),
    id: "019a4c1e-7b2d-7e31-9c4f-5d8a2b6e1f03",
    name: "Product launch",
  }),
  example("TagDetails", TagDetailsSchema, {
    colour: "teal",
    name: "Product launch",
  }),
  example("Post", PostSchema, post),
  example("PostPage", PostPageSchema, {
    channels: [
      { channelId: ids.mastodon, platform: "mastodon" },
      { channelId: ids.bluesky, platform: "bluesky" },
    ],
    items: [post],
    nextCursor: "eyJpZCI6IjAxOWE2ZDJlIn0",
  }),
  example("DraftPage", DraftPageSchema, { items: [draft], nextCursor: null }),
  example("NewPost", NewPostSchema, newPost),
  example("PostDraft", PostDraftSchema, {
    channelIds: [ids.mastodon],
    content: {
      ...content,
      media: [],
      text: "Draft: our opening hours over the holidays.",
    },
  }),
  example("PostToValidate", PostToValidateSchema, newPost),
  example("PostValidation", PostValidationSchema, {
    awaitsApproval: false,
    channels: [
      {
        channelId: ids.mastodon,
        hashtags: { count: 1, maximum: null },
        links: { count: 0, maximum: null },
        media: { count: 1, maximum: 4 },
        mentions: { count: 0, maximum: null },
        parts: [],
        platform: "mastodon",
        text,
        textCounts: [textCount],
        violations: [],
      },
    ],
    duplicates: [],
    planLimit: null,
    schedule: "ok",
    unknownChannels: [],
    unknownMedia: [],
    valid: true,
    violations: [],
  }),
  example("BulkPosts", BulkPostsSchema, {
    posts: [
      { ...newPost, idempotencyKey: "winter-blend-friday" },
      {
        ...newPost,
        idempotencyKey: "winter-blend-saturday",
        when: {
          _tag: "at",
          at: at("2026-11-21T09:00:00Z"),
          timeZone: "Europe/London",
        },
      },
    ],
  }),
  example("BulkResult", BulkResultSchema, {
    created: 1,
    items: [
      { _tag: "created", index: 0, post, replayed: false },
      {
        _tag: "refused",
        index: 1,
        refusal: new ScheduleInPast({
          code: "schedule_in_past",
          message: "The time asked for has passed.",
          requestId: "019a6d2e-0000-7000-8000-00000000a001",
        }),
      },
    ],
    refused: 1,
  }),
  example("PostImport", PostImportSchema, {
    csv: `text,channels,at,time_zone\n"Winter blend is back, come early!",${ids.mastodon},2026-11-20 09:00,Europe/London\n`,
    dryRun: true,
  }),
  example("ImportResult", ImportResultSchema, {
    created: 0,
    dryRun: true,
    rows: [{ _tag: "valid", row: 1 }],
  }),
  example("SchedulePost", SchedulePostSchema, {
    ...schedule,
    channelIds: [ids.mastodon, ids.bluesky],
  }),
  example("PostSchedule", PostScheduleSchema, schedule),
  example("QueuePost", QueuePostSchema, { queueId: ids.queue }),
  example("PostTags", PostTagsSchema, { tagIds: [ids.tag] }),
  example("TargetConfirmation", TargetConfirmationSchema, {
    _tag: "published",
    permalink: "https://social.example.com/@harbourcoffee/113501234567890123",
  }),
  example("PublicationAttempt", PublicationAttemptSchema, {
    attempt: 1,
    finishedAt: at("2026-11-20T09:00:04Z"),
    part: 0,
    refusalCode: null,
    result: "published",
    retryAt: null,
    round: 1,
    startedAt: at("2026-11-20T09:00:01Z"),
    targetId: ids.mastodonTarget,
  }),
  example("LivePostChange", LivePostChangeSchema, change),
  example("LivePostChanges", LivePostChangesSchema, { items: [change] }),
  example("PostUnpublish", PostUnpublishSchema, {
    changes: [{ ...change, finishedAt: null, partsLeft: 1, status: "pending" }],
    refused: [{ reason: "notSupported", targetId: ids.blueskyTarget }],
  }),
  example("LivePostEdit", LivePostEditSchema, {
    part: 0,
    text: "Our winter blend is back on Friday. Free tasting from 8am! #coffee",
  }),
  example("Queue", QueueSchema, queue),
  example("QueueDetails", QueueDetailsSchema, {
    channelIds: queue.channelIds,
    isDefault: true,
    name: queue.name,
    slots: queue.slots,
    timeZone: queue.timeZone,
  }),
  example("QueuePreview", QueuePreviewSchema, {
    nextFree: at("2026-11-25T09:30:00Z"),
    noRoom: null,
    slots: [
      { at: at("2026-11-23T09:30:00Z"), postId: ids.post },
      { at: at("2026-11-25T09:30:00Z"), postId: null },
    ],
  }),
  example("QueueReshuffle", QueueReshuffleSchema, {
    moved: 3,
    remaining: 0,
    stoppedBy: null,
    unchanged: 1,
  }),
  example("Signature", SignatureSchema, signature),
  example("SignatureDetails", SignatureDetailsSchema, {
    isDefault: true,
    name: signature.name,
    scope: { _tag: "workspace" },
    text: signature.text,
  }),
  example("ChannelSet", ChannelSetSchema, channelSet),
  example("ChannelSetDetails", ChannelSetDetailsSchema, {
    channelIds: [ids.mastodon, ids.bluesky],
    name: channelSet.name,
    options: channelSet.options,
  }),
  example("Slideshow", SlideshowSchema, slideshow),
  example("Slideshows", SlideshowsSchema, { slideshows: [slideshow] }),
  example("SlideshowRequest", SlideshowRequestSchema, {
    aspect: "portrait",
    secondsPerSlide: 4,
    slides: [
      { caption: "Winter blend", mediaId: ids.image, motion: "zoomIn" },
      { caption: "Back on Friday", mediaId: ids.image2, motion: "slide" },
    ],
    transition: "fade",
    voiceoverMediaId: ids.voiceover,
  }),
  example("EditRenderRequest", EditRenderRequestSchema, {
    edit: {
      output: { format: "mp4", resolution: "hd" },
      timeline: {
        tracks: [
          {
            clips: [
              {
                asset: { src: `peal:media/${ids.image}`, type: "image" },
                length: 5,
                start: 0,
              },
            ],
          },
        ],
      },
    },
  }),
];
