import * as Schema from "effect/Schema";
import type { ProviderId } from "../Provider/Catalogue.ts";

/**
 * What a member asks an image, a voice-over or a transcript of, and the
 * rules each must hold before any provider is asked. These are made in the
 * request that asks for them (the server's routes open a request with
 * `OpenRequest`, ask the provider it names, keep the file in the
 * workspace's media and close the request), so their quotas are the
 * request's: an image on the server's model costs five of the day, and a
 * workspace's own provider makes 50 images, voice-overs or transcripts a
 * UTC day (`Limits.ts`).
 */

/** The shapes an image is made in: square, wider than tall, taller than wide. Persisted names. */
export const ImageAspect = Schema.Literals(["square", "landscape", "portrait"]);
export type ImageAspect = typeof ImageAspect.Type;

/** The longest prompt of an image, as of a video. */
export const maxImagePromptLength = 1000;

/**
 * The longest text a voice-over is made from, in UTF-16 code units: under
 * the shortest limit of the providers offered (one speech API takes 4,096
 * characters).
 */
export const maxVoiceOverTextLength = 4000;

/** The longest voice a member may name: a provider's voice id or name. */
export const maxVoiceLength = 100;

/** The largest file a transcript is made of: what the providers' transcription APIs take in one request. */
export const maxTranscriptionBytes = 25_000_000;

/** The longest transcript kept as a file's description: the media library's limit (`maxAltTextLength`). */
export const maxDescriptionLength = 2000;

/**
 * Whether a member may name a voice for a provider's voice-overs: false
 * where the model speaks with its own. A provider absent makes no
 * voice-overs.
 */
export const takesVoice: Readonly<Partial<Record<ProviderId, boolean>>> = {
  openai: true,
  google: true,
  mistral: true,
  xai: true,
  elevenlabs: true,
  fal: false,
};

/** Why an ask is refused before anything is counted or asked. Persisted names. */
export const AskProblem = Schema.Literals(["prompt", "text", "voice", "voiceNotOffered"]);
export type AskProblem = typeof AskProblem.Type;

/** An image's prompt: 1 to 1,000 characters once trimmed. */
export const problemOfImage = (prompt: string): AskProblem | undefined => {
  const length = prompt.trim().length;
  return length < 1 || length > maxImagePromptLength ? "prompt" : undefined;
};

/**
 * A voice-over's text (1 to 4,000 characters once trimmed) and its voice:
 * one line of at most 100, named only for a provider that takes one.
 */
export const problemOfVoiceOver = (
  text: string,
  voice: string | null,
  provider: ProviderId,
): AskProblem | undefined => {
  const length = text.trim().length;
  if (length < 1 || length > maxVoiceOverTextLength) return "text";
  if (voice === null) return undefined;
  if (voice.trim() === "" || voice.length > maxVoiceLength || /[\n\r]/u.test(voice)) return "voice";
  return takesVoice[provider] === true ? undefined : "voiceNotOffered";
};

/**
 * Where a transcript goes once made: kept as the file's description only
 * when asked and when it fits one; answered either way.
 */
export const keptAsDescription = (asked: boolean, text: string): boolean =>
  asked && text.trim() !== "" && text.length <= maxDescriptionLength;
