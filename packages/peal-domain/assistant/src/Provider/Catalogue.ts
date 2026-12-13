import * as Schema from "effect/Schema";

/**
 * What the assistant is asked to make, each a use a workspace chooses a
 * provider and a model for: text (suggestions and the agent), images,
 * videos, voice-overs (`speech`), transcripts and slideshows
 * (`composition`). Persisted names: add, never rename.
 */
export const Use = Schema.Literals([
  "text",
  "image",
  "video",
  "speech",
  "transcription",
  "composition",
]);
export type Use = typeof Use.Type;

/**
 * The providers Peal knows by name. `openai-compatible` is any other
 * endpoint that serves the chat completions or images API. ElevenLabs and
 * fal write no text; Shotstack only composes videos. Persisted names: add,
 * never rename.
 */
export const ProviderId = Schema.Literals([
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
  "openai-compatible",
  "elevenlabs",
  "fal",
  "shotstack",
]);
export type ProviderId = typeof ProviderId.Type;

const text: ReadonlyArray<ProviderId> = [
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
  "openai-compatible",
];

/** Which providers offer each use, as the old catalogue listed them. */
export const offers: Readonly<Record<Use, ReadonlyArray<ProviderId>>> = {
  text,
  image: ["openai", "google", "xai", "togetherai", "openai-compatible", "fal"],
  video: ["google", "xai"],
  speech: ["openai", "google", "mistral", "xai", "elevenlabs", "fal"],
  transcription: ["openai", "google", "mistral", "xai", "groq", "elevenlabs", "fal"],
  composition: ["shotstack"],
};

/** Whether a provider offers a use: the catalogue's, never a connection's. */
export const offersUse = (provider: ProviderId, use: Use): boolean =>
  offers[use].includes(provider);

/**
 * Each provider's own address: where a connection goes unless a proxy is
 * named. `openai-compatible` has none, so a connection names one.
 */
export const homeOf: Readonly<Record<ProviderId, string | null>> = {
  anthropic: "https://api.anthropic.com",
  openai: "https://api.openai.com/v1",
  google: "https://generativelanguage.googleapis.com/v1beta",
  mistral: "https://api.mistral.ai/v1",
  xai: "https://api.x.ai/v1",
  groq: "https://api.groq.com/openai/v1",
  togetherai: "https://api.together.xyz/v1",
  deepseek: "https://api.deepseek.com",
  openrouter: "https://openrouter.ai/api/v1",
  cerebras: "https://api.cerebras.ai/v1",
  fireworks: "https://api.fireworks.ai/inference/v1",
  "openai-compatible": null,
  elevenlabs: "https://api.elevenlabs.io",
  fal: "https://fal.run",
  shotstack: "https://api.shotstack.io/edit/v1",
};

/**
 * Providers reached at their own addresses alone, whatever a connection
 * says (their client libraries send to their own hosts): Shotstack's
 * production API or its sandbox, ElevenLabs and fal.
 */
export const fixedAddresses: Readonly<Partial<Record<ProviderId, ReadonlyArray<string>>>> = {
  elevenlabs: ["https://api.elevenlabs.io"],
  fal: ["https://fal.run"],
  shotstack: ["https://api.shotstack.io/edit/v1", "https://api.shotstack.io/edit/stage"],
};

/** Slideshows are composed, not generated: their use takes no model of its own. */
export const compositionModel = "edit";

/** A model's name as a provider takes it: one line, bounded. */
export const ModelName = Schema.String.check(Schema.isPattern(/^[^\s][^\n\r]{0,199}$/));
export type ModelName = typeof ModelName.Type;
