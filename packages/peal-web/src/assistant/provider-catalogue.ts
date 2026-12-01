import {
  fixedAddresses,
  homeOf,
  offersUse,
  ProviderId,
  Use,
} from "peal-domain-assistant/Provider/Catalogue";
import type {
  ProviderId as Provider,
  Use as AssistantUse,
} from "peal-domain-assistant/Provider/Catalogue";

export type { ProviderId, Use } from "peal-domain-assistant/Provider/Catalogue";

/**
 * The order the settings list providers in, Anthropic's API first and
 * another provider (`openai-compatible`) last. Every provider the
 * assistant model knows is here once (the catalogue's test checks it), so
 * a new provider is added to the model's catalogue, and here in its place.
 */
export const providerOrder = [
  "anthropic",
  "openai",
  "google",
  "mistral",
  "xai",
  "groq",
  "togetherai",
  "deepseek",
  "openrouter",
  "cerebras",
  "fireworks",
  "elevenlabs",
  "fal",
  "shotstack",
  "openai-compatible",
] as const satisfies readonly Provider[];

/** Every provider the model knows, as its schema lists them. */
export const knownProviders: readonly Provider[] = ProviderId.literals;

/** The uses the settings list, in the model's order. */
export const capabilityOrder: readonly AssistantUse[] = Use.literals;

/** Each provider's own name, never translated; another provider's is the catalogue's. */
export const providerNames: Readonly<Record<Provider, string>> = {
  anthropic: "Anthropic",
  cerebras: "Cerebras",
  deepseek: "DeepSeek",
  elevenlabs: "ElevenLabs",
  fal: "fal",
  fireworks: "Fireworks AI",
  google: "Google Gemini",
  groq: "Groq",
  mistral: "Mistral",
  openai: "OpenAI",
  "openai-compatible": "Another provider",
  openrouter: "OpenRouter",
  shotstack: "Shotstack",
  togetherai: "Together AI",
  xai: "xAI",
};

// The models the settings suggest for each provider's use, newest or
// recommended first: a suggestion only, as the model takes any name.
const suggested: Partial<
  Record<Provider, Partial<Record<AssistantUse, readonly string[]>>>
> = {
  anthropic: {
    text: [
      "claude-sonnet-5-5",
      "claude-opus-5-5",
      "claude-haiku-5-5",
      "claude-fable-5-2",
    ],
  },
  cerebras: { text: ["gpt-oss-120b"] },
  deepseek: { text: ["deepseek-v4-pro", "deepseek-flash"] },
  elevenlabs: {
    speech: ["eleven_multilingual_v2", "eleven_v3", "eleven_flash_v2_5"],
    transcription: ["scribe_v2", "scribe_v1"],
  },
  fal: {
    image: ["fal-ai/flux/dev", "fal-ai/flux/schnell"],
    speech: ["fal-ai/minimax/speech-02-hd", "fal-ai/minimax/speech-02-turbo"],
    transcription: ["wizper", "whisper"],
  },
  fireworks: { text: ["accounts/fireworks/models/kimi-k2p5"] },
  google: {
    image: [
      "gemini-nano-banana-2.1",
      "gemini-3.1-flash-image-preview",
      "gemini-3-pro-image-preview",
    ],
    speech: ["gemini-3.8-flash-tts", "gemini-3.8-flash-lite-tts"],
    text: [
      "gemini-4-neon",
      "gemini-4-carbon",
      "gemini-4-hydrogen",
      "gemini-4-argon",
    ],
    transcription: ["gemini-3.5-transcribe"],
    video: [
      "veo-3.1-generate-preview",
      "veo-3.1-fast-generate-preview",
      "veo-3.1-lite-generate-preview",
    ],
  },
  groq: {
    text: ["openai/gpt-oss-120b", "openai/gpt-oss-20b"],
    transcription: ["whisper-large-v3-turbo", "whisper-large-v3"],
  },
  mistral: {
    speech: ["voxtral-mini-tts-3-0"],
    text: ["mistral-large-latest", "mistral-small-latest"],
    transcription: [
      "voxtral-mini-transcribe-3-0",
      "voxtral-small-transcribe-3-0",
    ],
  },
  openai: {
    image: ["gpt-image-2.6-flare", "gpt-image-2.6-sunburst"],
    speech: ["gpt-4o-mini-tts", "tts-1-hd", "tts-1"],
    text: ["gpt-6.2-astra", "gpt-6.2-sol"],
    transcription: ["gpt-4o-transcribe", "gpt-4o-mini-transcribe", "whisper-1"],
  },
  openrouter: {
    text: ["anthropic/claude-sonnet-5.5", "google/gemini-4-neon"],
  },
  togetherai: {
    image: ["black-forest-labs/FLUX.2-pro", "black-forest-labs/FLUX.1-schnell"],
    text: [
      "moonshotai/Kimi-K3.1-Pro",
      "zai-org/GLM-5.3",
      "openai/gpt-oss-120b",
    ],
  },
  xai: {
    image: ["grok-imagine-image-2.0", "grok-imagine-image-pro"],
    speech: ["default"],
    text: ["grok-4.7", "grok-4.6"],
    transcription: ["grok-voice-transcribe-2.0"],
    video: ["grok-imagine-video-1.5", "grok-imagine-video"],
  },
};

/** Whether a provider is the one with no address of its own. */
export const isAnotherProvider = (provider: Provider): boolean =>
  homeOf[provider] === null;

/** Where a provider is reached when none is typed; null for another one. */
export const defaultAddressOf = (provider: Provider): string | null =>
  homeOf[provider];

/**
 * Whether the provider is reached at its own addresses alone (ElevenLabs,
 * fal, Shotstack): its form shows no address field.
 */
export const hasFixedAddress = (provider: Provider): boolean =>
  fixedAddresses[provider] !== undefined;

/**
 * The sandbox a service offers beside its production address (Shotstack's
 * `stage`, free and always watermarked): the second of its fixed
 * addresses; null for every other provider.
 */
export const sandboxAddressOf = (provider: Provider): string | null =>
  fixedAddresses[provider]?.[1] ?? null;

/**
 * The models to suggest for a provider's use, newest or recommended
 * first; none for another provider, whose model is typed.
 */
export const modelsFor = (
  provider: Provider,
  capability: AssistantUse
): readonly string[] =>
  offersUse(provider, capability)
    ? (suggested[provider]?.[capability] ?? [])
    : [];

/**
 * Whether a use takes a model: every one but `composition`, whose service
 * renders what it is given, so its row shows the provider alone.
 */
export const takesModel = (capability: AssistantUse): boolean =>
  capability !== "composition";

/** Whether a provider offers a use, as the model's catalogue says. */
export const offers = (provider: Provider, capability: AssistantUse): boolean =>
  offersUse(provider, capability);

/** The providers a workspace may still connect, in the settings' order. */
export const connectable = (
  connected: readonly Provider[]
): readonly Provider[] =>
  providerOrder.filter((provider) => !connected.includes(provider));
