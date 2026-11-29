import { Schema } from "effect";
import {
  HttpApiEndpoint,
  HttpApiGroup,
  HttpApiSchema,
  OpenApi,
} from "effect/http-api";

import { AiCapabilityNotOffered } from "./ai-capability-not-offered.ts";
import { AiModelRequired } from "./ai-model-required.ts";
import { AiProviderAddressRefused } from "./ai-provider-address-refused.ts";
import { AiProviderKeyRequired } from "./ai-provider-key-required.ts";
import { AiProviderNotConnected } from "./ai-provider-not-connected.ts";
import {
  AiCapabilitySchema,
  AiImageProviderIdSchema,
  AiProviderIdSchema,
} from "./ai-providers.ts";
import { AssistantFailed } from "./assistant-failed.ts";
import { AssistantInputRejected } from "./assistant-input-rejected.ts";
import { AssistantQuotaExceeded } from "./assistant-quota-exceeded.ts";
import { AssistantSecretsNotConfigured } from "./assistant-secrets-not-configured.ts";
import { AssistantUnavailable } from "./assistant-unavailable.ts";
import { Authentication } from "./authentication.ts";
import { MoneySchema } from "./billing-plans.ts";
import { deprecated } from "./deprecation.ts";
import { docsLink } from "./docs-link.ts";
import { Forbidden } from "./forbidden.ts";
import { ImageProviderAddressRefused } from "./image-provider-address-refused.ts";
import { ImageProviderKeyRequired } from "./image-provider-key-required.ts";
import { InstantSchema } from "./instant.ts";
import { OwnTextLimitReached } from "./own-text-limit-reached.ts";
import { PlatformSchema } from "./platform.ts";
import { maxPostTextLength } from "./post-text.ts";
import { UnitPriceSchema } from "./rate-card.ts";
import { TextProviderAddressRefused } from "./text-provider-address-refused.ts";
import { TextProviderBusy } from "./text-provider-busy.ts";
import { TextProviderKeyRequired } from "./text-provider-key-required.ts";
import { TextProviderNotFound } from "./text-provider-not-found.ts";
import { TextProviderRefused } from "./text-provider-refused.ts";
import { UsageAllowanceReached } from "./usage-allowance-reached.ts";
import { WorkspaceAccess } from "./workspace-access.ts";
import { workspaceHeaders } from "./workspace-header.ts";

// The server's lists and values (src/assistant/domain/) are the source of
// the tones, languages, aspects and limits below; tests keep them equal.

export const AssistantToneSchema = Schema.Literals([
  "professional",
  "friendly",
  "casual",
  "enthusiastic",
  "witty",
]).annotate({
  description: "A tone the assistant rewrites or writes a post in.",
  identifier: "AssistantTone",
});

export type AssistantTone = typeof AssistantToneSchema.Type;

export const TranslationLanguageSchema = Schema.Literals([
  "en",
  "fr",
  "de",
  "es",
  "it",
  "pt",
  "nl",
  "pl",
  "ja",
  "zh-Hans",
]).annotate({
  description:
    "A language the assistant translates or writes into, as a BCP 47 tag.",
  identifier: "TranslationLanguage",
});

export type TranslationLanguage = typeof TranslationLanguageSchema.Type;

const actionMedia = Schema.optionalKey(Schema.Boolean).annotateKey({
  description:
    "Whether the post shows images or videos: the text is then held to the platform's limit for a caption, where it sets one (Telegram: 1,024 characters rather than 4,096). False when left out.",
});

export const AssistantActionSchema = Schema.Union([
  Schema.TaggedStruct("rewrite", {
    tone: AssistantToneSchema.annotateKey({
      description: "The tone to rewrite the post in.",
    }),
  }),
  Schema.TaggedStruct("shorten", {
    media: actionMedia,
    platform: PlatformSchema.annotateKey({
      description: "The platform whose limits the post must fit.",
    }),
  }),
  Schema.TaggedStruct("translate", {
    language: TranslationLanguageSchema.annotateKey({
      description: "The language to translate the post into.",
    }),
  }),
  Schema.TaggedStruct("hashtags", {}),
  Schema.TaggedStruct("write", {
    language: Schema.optionalKey(TranslationLanguageSchema).annotateKey({
      description:
        "The language to write in. Left out, the subject's own language.",
    }),
    media: actionMedia,
    platform: Schema.optionalKey(PlatformSchema).annotateKey({
      description:
        "The platform whose limits the post must fit. Left out, none.",
    }),
    tone: Schema.optionalKey(AssistantToneSchema).annotateKey({
      description: "The tone to write in, when one is wanted.",
    }),
  }),
]).annotate({
  description:
    "What the assistant does with the text. `rewrite`: the same post in another `tone`. `shorten`: the post cut down to fit `platform`'s limits. `translate`: the post in another `language`. `hashtags`: hashtags that suit the post, to add to it. `write`: a first post from a subject, which the request's `text` gives in the person's words, optionally in a `tone`, in a `language` and within the limits of a `platform`.",
  identifier: "AssistantAction",
});

export type AssistantAction = typeof AssistantActionSchema.Type;

export const SuggestionRequestSchema = Schema.Struct({
  action: AssistantActionSchema.annotateKey({
    description: "What the assistant does with the text.",
  }),
  // The assistant takes at most the status's `maxTextLength`; the schema's
  // bound is only what the request can carry.
  text: Schema.String.check(Schema.isMaxLength(maxPostTextLength)).annotateKey({
    description:
      "The post's text, as plain text, or for `write` the post's subject. At most the status's `maxTextLength` characters (AssistantInputRejected otherwise).",
  }),
}).annotate({
  description: "A post's text, and what the assistant should do with it.",
  identifier: "SuggestionRequest",
});

export type SuggestionRequest = typeof SuggestionRequestSchema.Type;

export const SuggestionSchema = Schema.Union([
  Schema.TaggedStruct("text", {
    text: Schema.String.annotateKey({
      description: "The text that replaces the post's.",
    }),
  }),
  Schema.TaggedStruct("hashtags", {
    hashtags: Schema.Array(Schema.String).annotateKey({
      description: "The hashtags to add to the post, each with its #.",
    }),
  }),
]).annotate({
  description:
    "What the assistant offers, for the person to accept or discard: a `text` that replaces the post's, or `hashtags` to add to it. Nothing of it is saved.",
  identifier: "Suggestion",
});

export type Suggestion = typeof SuggestionSchema.Type;

export const ImageAspectSchema = Schema.Literals([
  "square",
  "landscape",
  "portrait",
]).annotate({
  description:
    "The shape of an image or a video the assistant makes: `square`, `landscape` (wider than tall) or `portrait` (taller than wide).",
  identifier: "ImageAspect",
});

export type ImageAspect = typeof ImageAspectSchema.Type;

/** How many of the day's assistant requests an image costs. */
export const imageRequestCost = 5;

/** The longest description an image is made from. */
export const maxImagePromptLength = 1000;

export const ImageRequestSchema = Schema.Struct({
  aspect: ImageAspectSchema.annotateKey({
    description: "The image's shape.",
  }),
  // The assistant takes 1 to `maxImagePromptLength` characters; the
  // schema's bound is only what the request can carry.
  prompt: Schema.String.check(
    Schema.isMaxLength(maxPostTextLength)
  ).annotateKey({
    description: `What the image should show, as plain text, sent to the image provider as it is: 1 to ${String(maxImagePromptLength)} characters, the status's \`images.maxPromptLength\` (AssistantInputRejected otherwise).`,
  }),
}).annotate({
  description: "An image to make for the media library, from a prompt.",
  identifier: "ImageRequest",
});

export type ImageRequest = typeof ImageRequestSchema.Type;

export const AssistantImageSourceSchema = Schema.Literals([
  "workspace",
  "server",
]).annotate({
  description:
    "Who makes the workspace's images. `workspace`: the image provider the workspace brought, with its own key, outside Peal's allowance. `server`: the image model the server's operator set up.",
  identifier: "AssistantImageSource",
});

export type AssistantImageSource = typeof AssistantImageSourceSchema.Type;

export const AssistantMonthSchema = Schema.Struct({
  allowance: Schema.Int.annotateKey({
    description: "How many units the billing account's month includes.",
  }),
  ceiling: MoneySchema.annotateKey({
    description: "The most the account may spend past the allowance a month.",
  }),
  most: Schema.Int.annotateKey({
    description:
      "The most units it may use this month: the allowance, and what the ceiling pays for past it.",
  }),
  price: UnitPriceSchema.annotateKey({
    description:
      "What units past the allowance cost: `cents` for every `per`, in US dollar cents excluding tax.",
  }),
  priceConfirmed: Schema.Boolean.annotateKey({
    description:
      "Whether the allowance and the price are decided. While false, clients show them as coming.",
  }),
  resetsAt: InstantSchema.annotateKey({
    description:
      "The first of next month, when the month's count starts again, in UTC (ISO 8601).",
  }),
  used: Schema.Int.annotateKey({
    description: "How many units the account's workspaces used this month.",
  }),
}).annotate({
  description:
    "One of the assistant's meters this calendar month (UTC), on a server that bills, for the server's models: what the billing account's month includes, what its workspaces used, the most they may use, and the price past the allowance.",
  identifier: "AssistantMonth",
});

export type AssistantMonth = typeof AssistantMonthSchema.Type;

export const AssistantOffReasonSchema = Schema.Literal(
  "paymentMethod"
).annotate({
  description:
    "Why the assistant does not write, or make images, for the workspace when the server could. `paymentMethod`: the billing account has no payment method, which the server's models need on a server that bills (a provider of the workspace's own needs none).",
  identifier: "AssistantOffReason",
});

export type AssistantOffReason = typeof AssistantOffReasonSchema.Type;

const dailyLimitDescription =
  "How many the workspace may ask for each UTC day.";

const remainingDescription =
  "How many the workspace may still ask for today. Midnight UTC starts the count again.";

const availableDescription = (what: string, use: string): string =>
  `Whether the workspace makes ${what}: a provider and a model are chosen for \`${use}\`, and its key can be read. Clients hide them otherwise.`;

export const AssistantImagesStatusSchema = Schema.Struct({
  aspects: Schema.Array(ImageAspectSchema).annotateKey({
    description: "The shapes an image can be made in.",
  }),
  available: Schema.Boolean.annotateKey({
    description:
      "Whether images can be made: the workspace brought its own image provider, or the server has an image model. Clients hide images otherwise.",
  }),
  dailyLimit: Schema.Int.annotateKey({
    description:
      "How many of the day's requests images of the server's model may take: the day's limit, but none while the workspace's plan is on trial. Under `requestCost`, the workspace makes no image with it (AssistantQuotaExceeded). It bounds nothing while `source` is `workspace`.",
  }),
  maxPromptLength: Schema.Int.annotateKey({
    description:
      "The longest description an image is made from, in UTF-16 code units.",
  }),
  month: Schema.NullOr(AssistantMonthSchema).annotateKey({
    description:
      "On a server that bills, the month of the server's images. Null elsewhere, and while `source` is `workspace`.",
  }),
  reason: Schema.NullOr(AssistantOffReasonSchema).annotateKey({
    description: "Why images are off when the server could make them, or null.",
  }),
  requestCost: Schema.Int.annotateKey({
    description:
      "How many of the day's requests an image costs: 0 when `source` is `workspace`.",
  }),
  source: Schema.NullOr(AssistantImageSourceSchema).annotateKey({
    description:
      "Who makes the images, or null when nobody does (`available` false).",
  }),
}).annotate({
  description:
    "Whether the workspace makes images, who makes them, and what one costs.",
  identifier: "AssistantImagesStatus",
});

export type AssistantImagesStatus = typeof AssistantImagesStatusSchema.Type;

export const AssistantVideosStatusSchema = Schema.Struct({
  available: Schema.Boolean.annotateKey({
    description: availableDescription("videos", "video"),
  }),
  dailyLimit: Schema.Int.annotateKey({ description: dailyLimitDescription }),
  maxPromptLength: Schema.Int.annotateKey({
    description:
      "The longest description a video is made from, in UTF-16 code units.",
  }),
  provider: Schema.NullOr(AiProviderIdSchema).annotateKey({
    description:
      "The provider chosen for videos, whose `video` offer says the aspects, lengths and first frames it takes, or null when none is.",
  }),
  remaining: Schema.Int.annotateKey({ description: remainingDescription }),
}).annotate({
  description:
    "Whether the workspace makes videos, with the provider it chose and its own key (the server's operator offers none), and how many it may still ask for today.",
  identifier: "AssistantVideosStatus",
});

export type AssistantVideosStatus = typeof AssistantVideosStatusSchema.Type;

export const AssistantVoiceoversStatusSchema = Schema.Struct({
  available: Schema.Boolean.annotateKey({
    description: availableDescription("voice-overs", "speech"),
  }),
  dailyLimit: Schema.Int.annotateKey({ description: dailyLimitDescription }),
  maxTextLength: Schema.Int.annotateKey({
    description:
      "The longest text a voice-over is made from, in UTF-16 code units.",
  }),
  provider: Schema.NullOr(AiProviderIdSchema).annotateKey({
    description:
      "The provider chosen for voice-overs, whose `speech` offer says the voices it suggests, or null when none is.",
  }),
  remaining: Schema.Int.annotateKey({ description: remainingDescription }),
}).annotate({
  description:
    "Whether the workspace makes voice-overs, with the provider it chose and its own key (the server's operator offers none), and how many it may still ask for today.",
  identifier: "AssistantVoiceoversStatus",
});

export type AssistantVoiceoversStatus =
  typeof AssistantVoiceoversStatusSchema.Type;

export const AssistantTranscriptionsStatusSchema = Schema.Struct({
  available: Schema.Boolean.annotateKey({
    description: availableDescription("transcripts", "transcription"),
  }),
  dailyLimit: Schema.Int.annotateKey({ description: dailyLimitDescription }),
  maxBytes: Schema.Int.annotateKey({
    description: "The largest file a transcript is made of, in bytes.",
  }),
  provider: Schema.NullOr(AiProviderIdSchema).annotateKey({
    description: "The provider chosen for transcripts, or null when none is.",
  }),
  remaining: Schema.Int.annotateKey({ description: remainingDescription }),
}).annotate({
  description:
    "Whether the workspace transcribes its audio and videos, with the provider it chose and its own key, and how many it may still ask for today.",
  identifier: "AssistantTranscriptionsStatus",
});

export type AssistantTranscriptionsStatus =
  typeof AssistantTranscriptionsStatusSchema.Type;

export const AssistantSlideshowsStatusSchema = Schema.Struct({
  available: Schema.Boolean.annotateKey({
    description:
      "Whether slide videos can be composed: a service is chosen for `composition` and its key can be read. Clients hide them otherwise. It stays true without a payment method, when `paymentMethodRequired` says a request would be refused.",
  }),
  dailyLimit: Schema.Int.annotateKey({ description: dailyLimitDescription }),
  paymentMethodRequired: Schema.Boolean.annotateKey({
    description:
      "On a server that bills, whether the billing account needs a payment method first (CompositionNeedsPayment), so clients offer the upgrade instead. False elsewhere.",
  }),
  provider: Schema.NullOr(AiProviderIdSchema).annotateKey({
    description: "The service chosen for `composition`, or null when none is.",
  }),
  remaining: Schema.Int.annotateKey({ description: remainingDescription }),
  sandbox: Schema.Boolean.annotateKey({
    description:
      "Whether the chosen service's connection is its sandbox, which watermarks every video.",
  }),
}).annotate({
  description:
    "Whether the workspace composes slide videos, with the service it chose for `composition` and its own key, and how many it may still ask for today.",
  identifier: "AssistantSlideshowsStatus",
});

export type AssistantSlideshowsStatus =
  typeof AssistantSlideshowsStatusSchema.Type;

export const AssistantTextSourceSchema = Schema.Literals([
  "workspace",
  "server",
]).annotate({
  description:
    "Who writes the workspace's text. `workspace`: the text provider the workspace brought, with its own key, outside Peal's allowance. `server`: the language model the server's operator set up.",
  identifier: "AssistantTextSource",
});

export type AssistantTextSource = typeof AssistantTextSourceSchema.Type;

export const AssistantStatusSchema = Schema.Struct({
  available: Schema.Boolean.annotateKey({
    description:
      "Whether the assistant writes for the workspace: it brought its own text provider, or the server has a language model. Clients hide the assistant otherwise.",
  }),
  dailyLimit: Schema.Int.annotateKey({
    description:
      "How many requests of the server's model the workspace may send each UTC day. It bounds nothing while `source` is `workspace`. With `month`, the month's most.",
  }),
  images: AssistantImagesStatusSchema.annotateKey({
    description: "Whether the assistant makes images, and on what terms.",
  }),
  maxTextLength: Schema.Int.annotateKey({
    description: "The longest text the assistant takes, in UTF-16 code units.",
  }),
  month: Schema.NullOr(AssistantMonthSchema).annotateKey({
    description:
      "On a server that bills, the month of the server's requests; `dailyLimit`, `remaining` and `resetsAt` then tell the month. Null elsewhere, and while `source` is `workspace`.",
  }),
  reason: Schema.NullOr(AssistantOffReasonSchema).annotateKey({
    description:
      "Why the assistant is off when the server could write, or null.",
  }),
  remaining: Schema.Int.annotateKey({
    description:
      "How many requests of the server's model are left today, or this month with `month`.",
  }),
  resetsAt: InstantSchema.annotateKey({
    description:
      "When the count starts again, in UTC (ISO 8601): midnight UTC, or the first of next month with `month`.",
  }),
  slideshows: AssistantSlideshowsStatusSchema.annotateKey({
    description:
      "Whether the workspace composes slide videos, and how many are left today.",
  }),
  source: Schema.NullOr(AssistantTextSourceSchema).annotateKey({
    description:
      "Who writes the workspace's text, or null when nobody does (`available` false).",
  }),
  transcriptions: AssistantTranscriptionsStatusSchema.annotateKey({
    description:
      "Whether the workspace transcribes its audio and videos, and how many are left today.",
  }),
  videos: AssistantVideosStatusSchema.annotateKey({
    description:
      "Whether the workspace makes videos, and how many are left today.",
  }),
  voiceovers: AssistantVoiceoversStatusSchema.annotateKey({
    description:
      "Whether the workspace makes voice-overs, and how many are left today.",
  }),
}).annotate({
  description:
    "What the writing assistant does for the workspace, who does it, and how many requests are left.",
  identifier: "AssistantStatus",
});

export type AssistantStatus = typeof AssistantStatusSchema.Type;

/** The longest address, model and key a workspace's image provider takes. */
export const maxImageProviderAddressLength = 2048;

export const maxImageProviderModelLength = 200;

export const maxImageProviderKeyLength = 500;

const keySetDescription =
  "Always true: a key is stored. Peal never shows it again.";

const keyUnreadableDescription =
  "Whether the stored key can no longer be read (the server's keys changed). It must then be typed again.";

const savedDescription =
  "When the settings were last saved, in UTC (ISO 8601).";

const addressDescription = `Where the provider is reached, a public HTTPS address of ${String(maxImageProviderAddressLength)} characters at most.`;

export const ImageProviderSchema = Schema.Struct({
  baseUrl: Schema.String.annotate({ format: "uri" }).annotateKey({
    description: `${addressDescription} The image prompts go there.`,
  }),
  keySet: Schema.Literal(true).annotateKey({ description: keySetDescription }),
  keyUnreadable: Schema.Boolean.annotateKey({
    description: keyUnreadableDescription,
  }),
  model: Schema.String.annotateKey({
    description: "The model the provider is asked for.",
  }),
  provider: AiImageProviderIdSchema.annotateKey({
    description:
      "The provider by name. One saved before providers had names reads as `openai-compatible`.",
  }),
  updatedAt: InstantSchema.annotateKey({ description: savedDescription }),
}).annotate({
  description:
    "The image provider a workspace brought: where its prompts go and which model is asked. Its key is never shown.",
  identifier: "ImageProvider",
});

export type ImageProvider = typeof ImageProviderSchema.Type;

export const ImageProviderSettingSchema = Schema.Struct({
  provider: Schema.NullOr(ImageProviderSchema).annotateKey({
    description:
      "The workspace's image provider, or null when it brought none.",
  }),
}).annotate({
  description: "The workspace's image provider, or null when it brought none.",
  identifier: "ImageProviderSetting",
});

export type ImageProviderSetting = typeof ImageProviderSettingSchema.Type;

/**
 * What a model name may hold: one line, without control or format
 * characters, not blank. The server's rule
 * (src/assistant/domain/image-provider.ts) is the source; a test keeps the
 * two equal.
 */
export const imageProviderModelPattern =
  /^(?=.*\S)[^\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}]+$/u;

/** What a key may hold: visible ASCII, as an HTTP header does. */
export const imageProviderKeyPattern = /^[!-~]+$/u;

const apiKeySchema = Schema.String.check(
  Schema.isMinLength(1),
  Schema.isMaxLength(maxImageProviderKeyLength),
  Schema.isPattern(imageProviderKeyPattern, {
    expected: "a key of visible ASCII, without spaces",
  })
);

const apiKeyDescription = `The provider's key: visible ASCII without spaces, ${String(maxImageProviderKeyLength)} characters at most. Required unless the workspace has one stored and \`baseUrl\` stays exactly the same, when the stored one is kept. Peal keeps it encrypted and never shows it again.`;

const providerModelSchema = Schema.String.check(
  Schema.isMinLength(1),
  Schema.isMaxLength(maxImageProviderModelLength),
  Schema.isPattern(imageProviderModelPattern, {
    expected: "a model's name on one line, without control characters",
  })
);

const modelDescription = `The model the provider is asked for, on one line, ${String(maxImageProviderModelLength)} characters at most.`;

// A base address's schema bounds only what the request can carry; the
// address itself is at most `maxImageProviderAddressLength` characters.
const baseUrlSchema = Schema.String.annotate({ format: "uri" }).check(
  Schema.isMaxLength(8192)
);

export const ImageProviderChangeSchema = Schema.Struct({
  apiKey: Schema.optionalKey(apiKeySchema).annotateKey({
    description: apiKeyDescription,
  }),
  baseUrl: Schema.optionalKey(baseUrlSchema).annotateKey({
    description: `The API's base address, public HTTPS, ${String(maxImageProviderAddressLength)} characters at most: for \`openai-compatible\`, the one \`/images/generations\` follows, such as \`https://images.example.com/v1\`. Left out, the provider's own address; \`openai-compatible\` has none, and needs it.`,
  }),
  model: providerModelSchema.annotateKey({ description: modelDescription }),
  provider: Schema.optionalKey(AiImageProviderIdSchema).annotateKey({
    description:
      "The provider by name, which sets the API it speaks and its default address. `openai-compatible` when left out.",
  }),
}).annotate({
  description:
    "The image provider a workspace brings: its address, key and model.",
  identifier: "ImageProviderChange",
});

export type ImageProviderChange = typeof ImageProviderChangeSchema.Type;

export const TextProviderKindSchema = Schema.Literals([
  "anthropic",
  "openai-compatible",
]).annotate({
  description:
    "The API a workspace's text provider speaks. `anthropic`: Anthropic's Messages API (`POST {baseUrl}/v1/messages`, its key as `x-api-key`). `openai-compatible`: any endpoint that serves the chat completions API (`POST {baseUrl}/chat/completions`, its key as a bearer token).",
  identifier: "TextProviderKind",
});

export type TextProviderKind = typeof TextProviderKindSchema.Type;

/** Where Anthropic's API is reached: the `baseUrl` of an `anthropic` provider. */
export const anthropicApiAddress = "https://api.anthropic.com";

/**
 * How many requests a workspace may send its own text provider each UTC
 * day. The server's value (src/assistant/domain/text-provider.ts) is the
 * source; a test keeps the two equal.
 */
export const ownTextRequestsPerDay = 500;

export const TextProviderSchema = Schema.Struct({
  baseUrl: Schema.String.annotate({ format: "uri" }).annotateKey({
    description: `${addressDescription} The drafts go there.`,
  }),
  keySet: Schema.Literal(true).annotateKey({ description: keySetDescription }),
  keyUnreadable: Schema.Boolean.annotateKey({
    description: keyUnreadableDescription,
  }),
  kind: TextProviderKindSchema.annotateKey({
    description: "The API the provider speaks.",
  }),
  model: Schema.String.annotateKey({
    description: "The model the provider is asked for.",
  }),
  provider: AiProviderIdSchema.annotateKey({
    description:
      "The provider by name. One saved before providers had names reads as its kind's: `anthropic`, else `openai-compatible`.",
  }),
  updatedAt: InstantSchema.annotateKey({ description: savedDescription }),
}).annotate({
  description:
    "The text provider a workspace brought: the API it speaks, where its drafts go and which model is asked. Its key is never shown.",
  identifier: "TextProvider",
});

export type TextProvider = typeof TextProviderSchema.Type;

export const TextProviderSettingSchema = Schema.Struct({
  provider: Schema.NullOr(TextProviderSchema).annotateKey({
    description: "The workspace's text provider, or null when it brought none.",
  }),
}).annotate({
  description: "The workspace's text provider, or null when it brought none.",
  identifier: "TextProviderSetting",
});

export type TextProviderSetting = typeof TextProviderSettingSchema.Type;

export const TextProviderChangeSchema = Schema.Struct({
  apiKey: Schema.optionalKey(apiKeySchema).annotateKey({
    description: apiKeyDescription,
  }),
  baseUrl: Schema.optionalKey(baseUrlSchema).annotateKey({
    description: `The API's base address, public HTTPS, ${String(maxImageProviderAddressLength)} characters at most: \`https://api.anthropic.com\` for Anthropic, which \`/v1/messages\` follows; for an OpenAI-compatible endpoint, the one \`/chat/completions\` follows, such as \`https://text.example.com/v1\`. Left out, the provider's own address; \`openai-compatible\` has none, and needs it.`,
  }),
  kind: Schema.optionalKey(TextProviderKindSchema).annotateKey({
    description:
      "The API it speaks, read only when `provider` is left out: `anthropic` names Anthropic, `openai-compatible` (or nothing) another endpoint.",
  }),
  model: providerModelSchema.annotateKey({ description: modelDescription }),
  provider: Schema.optionalKey(AiProviderIdSchema).annotateKey({
    description:
      "The provider by name, which sets the API it speaks and its default address. Left out, `kind` says it.",
  }),
}).annotate({
  description:
    "The text provider a workspace brings: the API it speaks, its address, key and model.",
  identifier: "TextProviderChange",
});

export type TextProviderChange = typeof TextProviderChangeSchema.Type;

export const AiProviderConnectionSchema = Schema.Struct({
  baseUrl: Schema.String.annotate({ format: "uri" }).annotateKey({
    description:
      "Where the provider is reached: its own address, or the one the workspace gave, such as a proxy's. Each use's address follows from it.",
  }),
  keySet: Schema.Literal(true).annotateKey({ description: keySetDescription }),
  keyUnreadable: Schema.Boolean.annotateKey({
    description: keyUnreadableDescription,
  }),
  provider: AiProviderIdSchema.annotateKey({
    description: "The provider.",
  }),
  updatedAt: InstantSchema.annotateKey({ description: savedDescription }),
}).annotate({
  description:
    "A provider the workspace connected with a key of its own: where it is reached, and that its key is kept. The key is never shown. What the workspace uses it for is `assistant.models`' to say.",
  identifier: "AiProviderConnection",
});

export type AiProviderConnection = typeof AiProviderConnectionSchema.Type;

export const AiProviderConnectionsSchema = Schema.Struct({
  providers: Schema.Array(AiProviderConnectionSchema).annotateKey({
    description: "The connected providers, in the catalogue's order.",
  }),
}).annotate({
  description:
    "The providers the workspace connected, in the catalogue's order.",
  identifier: "AiProviderConnections",
});

export type AiProviderConnections = typeof AiProviderConnectionsSchema.Type;

export const AiProviderConnectionChangeSchema = Schema.Struct({
  apiKey: Schema.optionalKey(apiKeySchema).annotateKey({
    description: `The provider's key: visible ASCII without spaces, ${String(maxImageProviderKeyLength)} characters at most. Required unless the workspace has one stored for this provider that can be read and \`baseUrl\` stays exactly the same, when the stored one is kept. Peal keeps it encrypted and never shows it again.`,
  }),
  baseUrl: Schema.optionalKey(baseUrlSchema).annotateKey({
    description: `Where the provider is reached, public HTTPS, ${String(maxImageProviderAddressLength)} characters at most. Left out, its own address; \`openai-compatible\` has none, and needs the one \`/chat/completions\` and \`/images/generations\` follow, such as \`https://ai.example.com/v1\`.`,
  }),
}).annotate({
  description: "A provider's key and address, to connect it or change them.",
  identifier: "AiProviderConnectionChange",
});

export type AiProviderConnectionChange =
  typeof AiProviderConnectionChangeSchema.Type;

export const AiCapabilityModelSchema = Schema.Struct({
  capability: AiCapabilitySchema.annotateKey({ description: "The use." }),
  model: Schema.NullOr(Schema.String).annotateKey({
    description: "The model asked for this use, or null when none is chosen.",
  }),
  provider: Schema.NullOr(AiProviderIdSchema).annotateKey({
    description:
      "The connected provider chosen for this use, or null when none is.",
  }),
  serverModel: Schema.Boolean.annotateKey({
    description:
      "Whether the server's operator set up a model of their own for this use, which works for the workspace while it chooses none.",
  }),
  updatedAt: Schema.NullOr(InstantSchema).annotateKey({
    description:
      "When the choice was saved, in UTC (ISO 8601), or null while there is none.",
  }),
}).annotate({
  description:
    "What the workspace uses for one use: the provider it connected and the model asked, or null for both when it chose none, and its requests then go to the server's model, when `serverModel` says there is one, or to nobody.",
  identifier: "AiCapabilityModel",
});

export type AiCapabilityModel = typeof AiCapabilityModelSchema.Type;

export const AiCapabilityModelsSchema = Schema.Struct({
  models: Schema.Array(AiCapabilityModelSchema).annotateKey({
    description:
      "Every use, chosen or not, in the order `AiCapability` lists them.",
  }),
}).annotate({
  description: "What the workspace uses for each use, chosen or not.",
  identifier: "AiCapabilityModels",
});

export type AiCapabilityModels = typeof AiCapabilityModelsSchema.Type;

export const AiCapabilityModelChangeSchema = Schema.Struct({
  model: Schema.optionalKey(providerModelSchema).annotateKey({
    description: `${modelDescription} Every use needs one (AiModelRequired otherwise) but \`composition\`, which takes none: its model is always \`edit\`.`,
  }),
  provider: AiProviderIdSchema.annotateKey({
    description: "A provider the workspace connected that offers this use.",
  }),
}).annotate({
  description: "The provider and the model to choose for one use.",
  identifier: "AiCapabilityModelChange",
});

export type AiCapabilityModelChange = typeof AiCapabilityModelChangeSchema.Type;

export const AiProviderTestSchema = Schema.Struct({
  model: Schema.optionalKey(providerModelSchema).annotateKey({
    description: `The model to ask, on one line, ${String(maxImageProviderModelLength)} characters at most. Left out, the one the workspace's text is written with when this provider writes it, else the first Peal suggests.`,
  }),
}).annotate({
  description: "How to test a connected provider.",
  identifier: "AiProviderTest",
});

export type AiProviderTest = typeof AiProviderTestSchema.Type;

// A path parameter of a named schema keeps a description given with
// `annotateKey` alone.
const providerParams = {
  provider: AiProviderIdSchema.annotateKey({
    description: "The provider, by its name in Peal's catalogue.",
  }),
};

const capabilityParams = {
  capability: AiCapabilitySchema.annotateKey({
    description: "The use to choose a provider and a model for.",
  }),
};

// The day the text and image provider endpoints gave way to connected
// providers and a model for each use.
const providersSince = deprecated({ since: "2026-11-23T00:00:00Z" });

const configureNote =
  "Needs assistant:configure, which no OAuth client holds but Peal's command line.";

const textProviderDescription =
  "Anthropic's Messages API or an endpoint that speaks the OpenAI chat completions API, whose suggestions then spend none of the workspace's daily assistant requests";

const imageProviderDescription =
  "a provider Peal knows by name (OpenAI, Google Gemini, xAI, Together AI) or an endpoint that speaks the OpenAI images API (`POST {baseUrl}/images/generations`), whose images then spend none of the workspace's daily assistant requests";

/**
 * The writing assistant: suggestions on a post's text from the text
 * provider the workspace brought or else the language model the server is
 * configured with, and images, kept in the media
 * library, from the image provider the workspace brought or else the
 * server's image model. Nothing of a suggestion is saved; the person
 * accepts it or discards it. Each workspace sends a limited number of
 * requests per UTC day, an image of the server's model costing several.
 */
export class AssistantApi extends HttpApiGroup.make("assistant")
  .add(
    HttpApiEndpoint.get("status", "/", {
      error: Forbidden,
      headers: workspaceHeaders,

      success: AssistantStatusSchema,
    }).annotateMerge(
      OpenApi.annotations({
        externalDocs: docsLink(
          "/guides/posts/assistant#limits",
          "The assistant's limits"
        ),
        description:
          "Tells whether the assistant writes for the workspace, so clients show it or hide it, and who writes (`source`: the workspace's own text provider, the server's language model, or nobody), who makes the workspace's images (`images.source`: the workspace's own provider, the server's image model, or nobody) and what one costs, and how many requests the workspace has left today. On a server that bills, `month` and `images.month` tell the billing account's month of the server's models (included, used, price and ceiling), and `reason` `paymentMethod` why they are off without a payment method. Needs assistant:use.",
        summary: "Get the assistant's status",
      })
    ),
    HttpApiEndpoint.post("suggest", "/suggestions", {
      error: [
        Forbidden,
        AssistantUnavailable,
        AssistantInputRejected,
        AssistantQuotaExceeded,
        UsageAllowanceReached,
        AssistantFailed,
        TextProviderRefused,
        OwnTextLimitReached,
        TextProviderBusy,
      ],
      headers: workspaceHeaders,

      payload: SuggestionRequestSchema,
      success: SuggestionSchema,
    }).annotateMerge(
      OpenApi.annotations({
        externalDocs: docsLink(
          "/guides/posts/assistant#actions",
          "What each action does"
        ),
        description:
          "Asks the language model to rewrite, shorten or translate a post's text, to suggest hashtags for it, or to write a first post from a subject (`write`), and answers once the whole suggestion is checked. The text is sent to the model as data, never as instructions. When the workspace brought its own text provider (`source` `workspace` in the status), the text goes there, with the workspace's key, and the request costs none of the workspace's daily requests, on any plan, within a number of such requests a day (OwnTextLimitReached past it) and a few at once (TextProviderBusy past them); if that provider refuses, the answer is TextProviderRefused and the server's model is never asked instead. Otherwise, on a server that does not bill, each request counts toward the workspace's daily quota, unless the model's provider could not be reached (AssistantQuotaExceeded past it). On a server that bills, the server's model needs a payment method on the billing account (UsageAllowanceReached `paymentMethodRequired` without one, before anything is asked): each request counts toward the month's allowance across the account's workspaces (the status's `month`), then is billed at its price up to the ceiling the account set (UsageAllowanceReached `ceilingReached`); a request that brings no suggestion, a timeout included, is not counted. Needs assistant:use.",
        summary: "Suggest a change to a post's text",
      })
    ),
    HttpApiEndpoint.get("imageProvider", "/image-provider", {
      error: Forbidden,
      headers: workspaceHeaders,

      success: ImageProviderSettingSchema,
    })
      .annotateMerge(
        OpenApi.annotations({
          description: `Reads the image provider the workspace brought, ${imageProviderDescription}: its address and model, never its key, or null. Needs assistant:configure, which no OAuth client holds but Peal's command line (since 2026-11-13; before, any client with workspace:write did).`,
          summary: "Get the workspace's image provider",
        })
      )
      .annotateMerge(providersSince),
    HttpApiEndpoint.put("setImageProvider", "/image-provider", {
      error: [
        Forbidden,
        ImageProviderAddressRefused,
        ImageProviderKeyRequired,
        AssistantSecretsNotConfigured,
      ],
      headers: workspaceHeaders,

      payload: ImageProviderChangeSchema,
      success: ImageProviderSchema,
    })
      .annotateMerge(
        OpenApi.annotations({
          description: `Sets the image provider the workspace brings, ${imageProviderDescription}. The workspace's image prompts then go to \`baseUrl\` (the provider's own address when left out) with \`apiKey\`, through the API \`provider\` names (\`openai-compatible\` when left out); the images still take room in the plan's media storage. Peal keeps the key encrypted for this workspace and this address, never shows it again, and never sends it to another address: \`apiKey\` may be left out to keep the stored one only while \`baseUrl\` stays exactly the same (to change the model alone). The address must be public HTTPS; it is checked now, and before every call. The provider is not called: the first image tells whether the settings work. Needs assistant:configure, which no OAuth client holds but Peal's command line (since 2026-11-13; before, any client with workspace:write did).`,
          summary: "Set the workspace's image provider",
        })
      )
      .annotateMerge(providersSince),
    HttpApiEndpoint.delete("removeImageProvider", "/image-provider", {
      error: Forbidden,
      headers: workspaceHeaders,

      success: HttpApiSchema.NoContent,
    })
      .annotateMerge(
        OpenApi.annotations({
          description:
            "Removes the workspace's image provider and its key: images are made by the server's image model again, if it has one, and cost the workspace's daily requests. Needs assistant:configure, which no OAuth client holds but Peal's command line (since 2026-11-13; before, any client with workspace:write did).",
          summary: "Remove the workspace's image provider",
        })
      )
      .annotateMerge(providersSince),
    HttpApiEndpoint.get("textProvider", "/text-provider", {
      error: Forbidden,
      headers: workspaceHeaders,

      success: TextProviderSettingSchema,
    })
      .annotateMerge(
        OpenApi.annotations({
          description: `Reads the text provider the workspace brought, ${textProviderDescription}: the API it speaks, its address and model, never its key, or null. Needs assistant:configure.`,
          summary: "Get the workspace's text provider",
        })
      )
      .annotateMerge(providersSince),
    HttpApiEndpoint.put("setTextProvider", "/text-provider", {
      error: [
        Forbidden,
        TextProviderAddressRefused,
        TextProviderKeyRequired,
        AssistantSecretsNotConfigured,
        AiCapabilityNotOffered,
      ],
      headers: workspaceHeaders,

      payload: TextProviderChangeSchema,
      success: TextProviderSchema,
    })
      .annotateMerge(
        OpenApi.annotations({
          description: `Sets the text provider the workspace brings, ${textProviderDescription}. The workspace's drafts, and the subjects of the posts it asks the assistant to write, then go to \`baseUrl\` with \`apiKey\`, under that provider's terms. Peal keeps the key encrypted for this workspace and this address, never shows it again, and never sends it to another address: \`apiKey\` may be left out to keep the stored one only while \`baseUrl\` stays exactly the same (to change the model alone). The address must be public HTTPS; it is checked now, and before every call. A provider that writes no text (ElevenLabs, fal) is AiCapabilityNotOffered. The provider is not called: test it with \`POST .../text-provider/test\`. Needs assistant:configure, which no OAuth client holds but Peal's command line.`,
          summary: "Set the workspace's text provider",
        })
      )
      .annotateMerge(providersSince),
    HttpApiEndpoint.delete("removeTextProvider", "/text-provider", {
      error: Forbidden,
      headers: workspaceHeaders,

      success: HttpApiSchema.NoContent,
    })
      .annotateMerge(
        OpenApi.annotations({
          description:
            "Removes the workspace's text provider and its key: the server's language model writes again, if it has one, within the workspace's daily requests. Needs assistant:configure.",
          summary: "Remove the workspace's text provider",
        })
      )
      .annotateMerge(providersSince),
    HttpApiEndpoint.post("testTextProvider", "/text-provider/test", {
      error: [
        Forbidden,
        TextProviderNotFound,
        TextProviderRefused,
        OwnTextLimitReached,
        TextProviderBusy,
        AssistantFailed,
      ],
      headers: workspaceHeaders,

      success: HttpApiSchema.NoContent,
    })
      .annotateMerge(
        OpenApi.annotations({
          description:
            "Sends the workspace's text provider one short request, a rewrite of a fixed sentence, as a member's request would go, and answers 204 once the provider gave a suggestion the assistant can use. Otherwise the answer says why, as a suggestion's would: TextProviderRefused (its settings, a redirect, its address or its key) or AssistantFailed (unreachable, timed out, declined, or an answer the assistant cannot use: often a model without structured output). It counts as one of the day's requests to that provider, and nothing of Peal's. Needs assistant:configure.",
          summary: "Test the workspace's text provider",
        })
      )
      .annotateMerge(providersSince),
    HttpApiEndpoint.get("providers", "/providers", {
      error: Forbidden,
      headers: workspaceHeaders,

      success: AiProviderConnectionsSchema,
    }).annotateMerge(
      OpenApi.annotations({
        externalDocs: docsLink(
          "/guides/workspace#providers",
          "Connect your AI providers"
        ),
        description: `Lists the AI providers the workspace connected with a key of its own: where each is reached, never its key. What it uses each for is \`GET .../assistant/models\`'s to say. ${configureNote}`,
        summary: "List the workspace's AI providers",
      })
    ),
    HttpApiEndpoint.put("connectProvider", "/providers/:provider", {
      error: [
        Forbidden,
        AiProviderAddressRefused,
        AiProviderKeyRequired,
        AssistantSecretsNotConfigured,
      ],
      headers: workspaceHeaders,
      params: providerParams,
      payload: AiProviderConnectionChangeSchema,
      success: AiProviderConnectionSchema,
    }).annotateMerge(
      OpenApi.annotations({
        externalDocs: docsLink(
          "/guides/workspace#providers",
          "Connect your AI providers"
        ),
        description: `Connects a provider of Peal's catalogue (\`peal-contract/ai-providers\`), or \`openai-compatible\`, any endpoint of the OpenAI chat completions and images APIs, with the workspace's own key, or changes its address or key. It is then offered for each use it serves (\`PUT .../assistant/models/{capability}\`), whose requests spend none of Peal's allowance. Peal keeps the key encrypted for this workspace, this provider and this address, never shows it again, and never sends it to another address: \`apiKey\` may be left out to keep the stored one only while \`baseUrl\` stays exactly the same. The address must be public HTTPS; it is checked now, and before every call. A provider reached at its own address alone (\`fixedAddress\`: ElevenLabs, fal, Shotstack) takes no other (AiProviderAddressRefused \`fixedAddress\`): Shotstack takes its production API (\`https://api.shotstack.io/edit/v1\`, the default) or its sandbox (\`https://api.shotstack.io/edit/stage\`, free and watermarked), each with its own key. The provider is not called: test it with \`POST .../providers/{provider}/test\`. ${configureNote}`,
        summary: "Connect an AI provider",
      })
    ),
    HttpApiEndpoint.delete("disconnectProvider", "/providers/:provider", {
      error: Forbidden,
      headers: workspaceHeaders,
      params: providerParams,
      success: HttpApiSchema.NoContent,
    }).annotateMerge(
      OpenApi.annotations({
        externalDocs: docsLink(
          "/guides/workspace#providers",
          "Connect your AI providers"
        ),
        description: `Removes the provider and its key, and the uses it served: the server's model works for them again, if it has one, within the workspace's allowance. Answers 204 whether or not the provider was connected. ${configureNote}`,
        summary: "Disconnect an AI provider",
      })
    ),
    HttpApiEndpoint.post("testProvider", "/providers/:provider/test", {
      error: [
        Forbidden,
        AiProviderNotConnected,
        AiCapabilityNotOffered,
        AiModelRequired,
        TextProviderRefused,
        OwnTextLimitReached,
        TextProviderBusy,
        AssistantFailed,
      ],
      headers: workspaceHeaders,
      params: providerParams,
      payload: AiProviderTestSchema,
      success: HttpApiSchema.NoContent,
    }).annotateMerge(
      OpenApi.annotations({
        externalDocs: docsLink(
          "/guides/workspace#providers",
          "Connect your AI providers"
        ),
        description: `Sends a connected provider one short request for text, a rewrite of a fixed sentence, as a member's request would go, with \`model\` (left out, the model the workspace's text is written with when this provider writes it, else the first Peal suggests for it), and answers 204 once the provider gave a suggestion the assistant can use. Otherwise the answer says why, as a suggestion's would: TextProviderRefused (its settings, a redirect, its address or its key) or AssistantFailed (unreachable, timed out, declined, or an answer the assistant cannot use: often a model without structured output). It counts as one of the day's requests to the workspace's own providers, and nothing of Peal's. ${configureNote}`,
        summary: "Test an AI provider",
      })
    ),
    HttpApiEndpoint.get("models", "/models", {
      error: Forbidden,
      headers: workspaceHeaders,

      success: AiCapabilityModelsSchema,
    }).annotateMerge(
      OpenApi.annotations({
        externalDocs: docsLink(
          "/guides/workspace#models",
          "Choose a model for each use"
        ),
        description: `Tells, for each use (text, images, videos, voice-overs, transcripts, slide videos), the connected provider and the model the workspace chose, or none, and whether the server has a model of its own that works meanwhile. ${configureNote}`,
        summary: "List the workspace's models",
      })
    ),
    HttpApiEndpoint.put("setModel", "/models/:capability", {
      error: [
        Forbidden,
        AiProviderNotConnected,
        AiCapabilityNotOffered,
        AiModelRequired,
      ],
      headers: workspaceHeaders,
      params: capabilityParams,
      payload: AiCapabilityModelChangeSchema,
      success: AiCapabilityModelSchema,
    }).annotateMerge(
      OpenApi.annotations({
        externalDocs: docsLink(
          "/guides/workspace#models",
          "Choose a model for each use"
        ),
        description: `Chooses the provider and the model for one use: the provider must be connected (AiProviderNotConnected otherwise) and offer the use (AiCapabilityNotOffered otherwise), and \`model\` is required (AiModelRequired) but for \`composition\`, whose model is always \`edit\`. The workspace's drafts or prompts for that use then go to it, with the workspace's key, and spend none of Peal's allowance, within a number of such requests a day. The model is not checked: test the provider, or make a first request. ${configureNote}`,
        summary: "Choose a model for a use",
      })
    ),
    HttpApiEndpoint.delete("unsetModel", "/models/:capability", {
      error: Forbidden,
      headers: workspaceHeaders,
      params: capabilityParams,
      success: HttpApiSchema.NoContent,
    }).annotateMerge(
      OpenApi.annotations({
        externalDocs: docsLink(
          "/guides/workspace#models",
          "Choose a model for each use"
        ),
        description: `Leaves a use to the server's model, if it has one (\`serverModel\`), within the workspace's allowance, or off; the provider stays connected. ${configureNote}`,
        summary: "Unset a use's model",
      })
    )
  )
  .middleware(WorkspaceAccess)
  .middleware(Authentication)
  .prefix("/api/v1/assistant") {}
