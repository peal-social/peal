import { DateTime } from "effect";

import type { Article, ArticleBody } from "./articles.ts";
import {
  ArticleInputSchema,
  ArticlePageSchema,
  ArticleSchema,
  ArticleTimeSchema,
  NewArticleSchema,
} from "./articles.ts";
import {
  AiCapabilityModelChangeSchema,
  AiCapabilityModelSchema,
  AiCapabilityModelsSchema,
  AiProviderConnectionChangeSchema,
  AiProviderConnectionSchema,
  AiProviderConnectionsSchema,
  AiProviderTestSchema,
  AssistantStatusSchema,
  ImageProviderChangeSchema,
  ImageProviderSchema,
  ImageProviderSettingSchema,
  ImageRequestSchema,
  SuggestionRequestSchema,
  SuggestionSchema,
  TextProviderChangeSchema,
  TextProviderSchema,
  TextProviderSettingSchema,
} from "./assistant.ts";
import { example } from "./component-example.ts";
import type { ComponentExample } from "./component-example.ts";
import {
  TranscriptionRequestSchema,
  TranscriptSchema,
  VoiceoverRequestSchema,
} from "./media-audio.ts";
import type { Media } from "./media.ts";
import {
  MediaDescriptionSchema,
  MediaImportSchema,
  MediaPageSchema,
  MediaSchema,
  MediaUsageSchema,
  NewUploadSchema,
  PreparedUploadSchema,
} from "./media.ts";
import type { VideoGeneration } from "./video-generations.ts";
import {
  VideoGenerationRequestSchema,
  VideoGenerationSchema,
  VideoGenerationsSchema,
} from "./video-generations.ts";

const image: Media = {
  aiGenerated: false,
  altText: "A barista pouring milk into a flat white on a wooden counter.",
  byteSize: 482_133,
  codec: null,
  contentType: "image/jpeg",
  createdAt: DateTime.makeUnsafe("2026-11-03T10:12:00Z"),
  dimensions: { height: 1350, width: 1080 },
  durationMs: null,
  fileName: "flat-white.jpg",
  id: "019a4d02-3c61-7a18-8f2e-6b1d9c4e7a52",
  kind: "image",
  pageCount: null,
  status: { _tag: "ready" },
  updatedAt: DateTime.makeUnsafe("2026-11-03T10:12:04Z"),
  url: "https://media.example.com/media/019a4d02-3c61-7a18-8f2e-6b1d9c4e7a52.jpg?signature=synthetic",
};

const pendingVideo: Media = {
  aiGenerated: false,
  altText: null,
  byteSize: 24_117_248,
  codec: null,
  contentType: "video/mp4",
  createdAt: DateTime.makeUnsafe("2026-11-04T08:30:00Z"),
  dimensions: null,
  durationMs: null,
  fileName: "opening-day.mp4",
  id: "019a5210-8e4b-7c03-a1d7-3f9b2e6c8d14",
  kind: "video",
  pageCount: null,
  status: { _tag: "pending" },
  updatedAt: DateTime.makeUnsafe("2026-11-04T08:30:00Z"),
  url: null,
};

const partRequest = (part: number) => ({
  headers: { "content-length": "8388608" },
  method: "PUT" as const,
  url: `https://uploads.example.com/media/019a5210-8e4b-7c03-a1d7-3f9b2e6c8d14.mp4?partNumber=${String(part)}&signature=synthetic`,
});

const articleBody: ArticleBody = {
  content: [
    {
      content: [{ text: "Our winter menu", type: "text" }],
      type: "heading",
      attrs: { level: 2 },
    },
    {
      content: [
        {
          text: "Three new drinks arrive at Harbour Coffee this week.",
          type: "text",
        },
      ],
      type: "paragraph",
    },
  ],
  type: "doc",
};

const article: Article = {
  authorId: "019a3b7f-1d24-7e8a-b5c6-0f2d4a9e1c37",
  body: articleBody,
  categories: ["News"],
  channelId: "019a3c90-6f15-7b2d-9e48-c1a7d3f05b62",
  coverMediaId: "019a4d02-3c61-7a18-8f2e-6b1d9c4e7a52",
  createdAt: DateTime.makeUnsafe("2026-11-05T14:00:00Z"),
  excerpt: "Three new drinks for the cold months.",
  id: "019a5a41-2b9c-7d06-8c3e-5e7f1a2b4d98",
  siteStatus: "publish",
  state: {
    _tag: "scheduled",
    scheduledAt: DateTime.makeUnsafe("2026-11-12T08:00:00Z"),
    timeZone: "Europe/Paris",
  },
  tags: ["winter", "menu"],
  title: "Our winter menu is here",
  updatedAt: DateTime.makeUnsafe("2026-11-05T14:20:00Z"),
};

const video: VideoGeneration = {
  aspect: "portrait",
  createdAt: DateTime.makeUnsafe("2026-11-06T09:00:00Z"),
  durationSeconds: 8,
  finishedAt: DateTime.makeUnsafe("2026-11-06T09:03:41Z"),
  id: "019a5f73-4a0d-7e95-b2c1-8d6e3f7a9b20",
  imageMediaId: "019a4d02-3c61-7a18-8f2e-6b1d9c4e7a52",
  mediaId: "019a5f77-0c3e-7f12-a8d4-2b5c9e1f6a83",
  reason: null,
  startedAt: DateTime.makeUnsafe("2026-11-06T09:00:02Z"),
  status: "succeeded",
};

const textProvider = {
  baseUrl: "https://text.example.com/v1",
  keySet: true as const,
  keyUnreadable: false,
  kind: "openai-compatible" as const,
  model: "example-text-model",
  provider: "openai-compatible" as const,
  updatedAt: DateTime.makeUnsafe("2026-11-02T16:45:00Z"),
};

const imageProvider = {
  baseUrl: "https://images.example.com/v1",
  keySet: true as const,
  keyUnreadable: false,
  model: "example-image-model",
  provider: "openai-compatible" as const,
  updatedAt: DateTime.makeUnsafe("2026-11-02T16:50:00Z"),
};

const connection = {
  baseUrl: "https://ai.example.com/v1",
  keySet: true as const,
  keyUnreadable: false,
  provider: "openai-compatible" as const,
  updatedAt: DateTime.makeUnsafe("2026-11-02T16:40:00Z"),
};

const textModel = {
  capability: "text" as const,
  model: "example-text-model",
  provider: "openai-compatible" as const,
  serverModel: true,
  updatedAt: DateTime.makeUnsafe("2026-11-02T16:55:00Z"),
};

/** Examples of the components of the media library, the assistant and articles. */
export const mediaExamples: readonly ComponentExample[] = [
  example("Media", MediaSchema, image),
  example("MediaPage", MediaPageSchema, {
    items: [image],
    nextCursor: "eyJpZCI6IjAxOWE0ZDAyIn0",
  }),
  example("NewUpload", NewUploadSchema, {
    altText: null,
    byteSize: 24_117_248,
    contentType: "video/mp4",
    fileName: "opening-day.mp4",
  }),
  example("PreparedUpload", PreparedUploadSchema, {
    media: pendingVideo,
    upload: {
      _tag: "multipart",
      expiresAt: DateTime.makeUnsafe("2026-11-04T14:30:00Z"),
      partSize: 8_388_608,
      parts: [
        { byteSize: 8_388_608, partNumber: 1, request: partRequest(1) },
        { byteSize: 8_388_608, partNumber: 2, request: partRequest(2) },
        {
          byteSize: 7_340_032,
          partNumber: 3,
          request: {
            ...partRequest(3),
            headers: { "content-length": "7340032" },
          },
        },
      ],
    },
  }),
  example("MediaImport", MediaImportSchema, {
    altText: "The shop front of Harbour Coffee at dawn.",
    url: "https://files.example.com/photos/shop-front.jpg",
  }),
  example("MediaDescription", MediaDescriptionSchema, {
    altText: "A barista pouring milk into a flat white on a wooden counter.",
  }),
  example("MediaUsage", MediaUsageSchema, {
    draftArticles: [],
    drafts: ["019a5b12-7d3e-7a40-9f61-4c2e8b0d5a17"],
    scheduled: ["019a5b18-1e6f-7c22-b3a9-7d4f0e2c6b85"],
    scheduledArticles: ["019a5a41-2b9c-7d06-8c3e-5e7f1a2b4d98"],
  }),
  example("TranscriptionRequest", TranscriptionRequestSchema, {
    saveAsDescription: true,
  }),
  example("Transcript", TranscriptSchema, {
    descriptionSaved: true,
    durationSeconds: 42.5,
    language: "en",
    text: "Welcome to Harbour Coffee. Today we are trying our new winter blend.",
  }),
  example("VoiceoverRequest", VoiceoverRequestSchema, {
    text: "Our winter menu is here: three new drinks, all week long.",
    voice: "example-voice",
  }),
  example("VideoGenerationRequest", VideoGenerationRequestSchema, {
    aspect: "portrait",
    durationSeconds: 8,
    imageMediaId: "019a4d02-3c61-7a18-8f2e-6b1d9c4e7a52",
    prompt: "Steam rising slowly from a cup of coffee on a wooden counter.",
  }),
  example("VideoGeneration", VideoGenerationSchema, video),
  example("VideoGenerations", VideoGenerationsSchema, {
    generations: [video],
  }),
  example("ImageRequest", ImageRequestSchema, {
    aspect: "square",
    prompt: "A cup of coffee on a wooden counter, morning light.",
  }),
  example("Article", ArticleSchema, article),
  example("ArticlePage", ArticlePageSchema, {
    items: [article],
    nextCursor: null,
  }),
  example("ArticleInput", ArticleInputSchema, {
    body: articleBody,
    categories: ["News"],
    coverMediaId: "019a4d02-3c61-7a18-8f2e-6b1d9c4e7a52",
    excerpt: "Three new drinks for the cold months.",
    siteStatus: "publish",
    tags: ["winter", "menu"],
    title: "Our winter menu is here",
  }),
  example("NewArticle", NewArticleSchema, {
    body: articleBody,
    categories: ["News"],
    channelId: "019a3c90-6f15-7b2d-9e48-c1a7d3f05b62",
    coverMediaId: "019a4d02-3c61-7a18-8f2e-6b1d9c4e7a52",
    excerpt: "Three new drinks for the cold months.",
    schedule: {
      at: DateTime.makeUnsafe("2026-11-12T08:00:00Z"),
      timeZone: "Europe/Paris",
    },
    tags: ["winter", "menu"],
    title: "Our winter menu is here",
  }),
  example("ArticleTime", ArticleTimeSchema, {
    at: DateTime.makeUnsafe("2026-11-12T08:00:00Z"),
    timeZone: "Europe/Paris",
  }),
  example("AssistantStatus", AssistantStatusSchema, {
    available: true,
    dailyLimit: 100,
    images: {
      aspects: ["square", "landscape", "portrait"],
      available: true,
      dailyLimit: 100,
      maxPromptLength: 1000,
      month: null,
      reason: null,
      requestCost: 5,
      source: "server",
    },
    maxTextLength: 5000,
    month: null,
    reason: null,
    remaining: 93,
    resetsAt: DateTime.makeUnsafe("2026-11-07T00:00:00Z"),
    slideshows: {
      available: false,
      dailyLimit: 20,
      paymentMethodRequired: false,
      provider: null,
      remaining: 20,
      sandbox: false,
    },
    source: "server",
    transcriptions: {
      available: false,
      dailyLimit: 50,
      maxBytes: 25_000_000,
      provider: null,
      remaining: 50,
    },
    videos: {
      available: false,
      dailyLimit: 20,
      maxPromptLength: 1000,
      provider: null,
      remaining: 20,
    },
    voiceovers: {
      available: false,
      dailyLimit: 50,
      maxTextLength: 4000,
      provider: null,
      remaining: 50,
    },
  }),
  example("SuggestionRequest", SuggestionRequestSchema, {
    action: { _tag: "rewrite", tone: "friendly" },
    text: "Our winter menu is available from Monday in every shop.",
  }),
  example("Suggestion", SuggestionSchema, {
    _tag: "text",
    text: "Good news: our winter menu lands in every shop this Monday!",
  }),
  example("ImageProvider", ImageProviderSchema, imageProvider),
  example("ImageProviderSetting", ImageProviderSettingSchema, {
    provider: imageProvider,
  }),
  example("ImageProviderChange", ImageProviderChangeSchema, {
    apiKey: "sk-synthetic-image-key",
    baseUrl: "https://images.example.com/v1",
    model: "example-image-model",
    provider: "openai-compatible",
  }),
  example("TextProvider", TextProviderSchema, textProvider),
  example("TextProviderSetting", TextProviderSettingSchema, {
    provider: textProvider,
  }),
  example("TextProviderChange", TextProviderChangeSchema, {
    apiKey: "sk-synthetic-text-key",
    baseUrl: "https://text.example.com/v1",
    kind: "openai-compatible",
    model: "example-text-model",
    provider: "openai-compatible",
  }),
  example("AiProviderConnection", AiProviderConnectionSchema, connection),
  example("AiProviderConnections", AiProviderConnectionsSchema, {
    providers: [connection],
  }),
  example("AiProviderConnectionChange", AiProviderConnectionChangeSchema, {
    apiKey: "sk-synthetic-provider-key",
    baseUrl: "https://ai.example.com/v1",
  }),
  example("AiCapabilityModel", AiCapabilityModelSchema, textModel),
  example("AiCapabilityModels", AiCapabilityModelsSchema, {
    models: [
      textModel,
      {
        capability: "image",
        model: null,
        provider: null,
        serverModel: true,
        updatedAt: null,
      },
    ],
  }),
  example("AiCapabilityModelChange", AiCapabilityModelChangeSchema, {
    model: "example-text-model",
    provider: "openai-compatible",
  }),
  example("AiProviderTest", AiProviderTestSchema, {
    model: "example-text-model",
  }),
];
