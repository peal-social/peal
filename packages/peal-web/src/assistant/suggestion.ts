import { Match, Schema } from "effect";
import type { Types } from "effect";
import { PlatformName } from "peal-domain-publishing/Rules/PlatformName";
import type { PlatformName as Platform } from "peal-domain-publishing/Rules/PlatformName";
import {
  platformRules,
  rulesFor,
  textLimitsOf,
} from "peal-domain-publishing/Rules/PostText";
import type { TextLimit } from "peal-domain-publishing/Rules/PostText";

// What the composer asks the writing assistant, and what it answers. A
// suggestion is no command of the assistant model: the server's route
// opens a counted request, asks the writing process and closes it
// (peal-server's `suggestAs`, peal-ai's `Task` and `Suggestion`).

export type { PlatformName as Platform } from "peal-domain-publishing/Rules/PlatformName";

/** A tone the assistant rewrites or writes a post in (peal-ai's `Tone`). */
export const AssistantToneSchema = Schema.Literals([
  "professional",
  "friendly",
  "casual",
  "enthusiastic",
  "witty",
]);

export type AssistantTone = typeof AssistantToneSchema.Type;

/** A language the assistant translates or writes into (peal-ai's `Language`). */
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
]);

export type TranslationLanguage = typeof TranslationLanguageSchema.Type;

/** The longest text the assistant takes (peal-ai's `maxDraftLength`). */
export const maxAssistantTextLength = 10_000;

/** What the person asked the assistant to do with the text. */
export type AssistantAction =
  | { readonly _tag: "hashtags" }
  | { readonly _tag: "rewrite"; readonly tone: AssistantTone }
  | {
      readonly _tag: "shorten";
      readonly media?: boolean;
      readonly platform: Platform;
    }
  | { readonly _tag: "translate"; readonly language: TranslationLanguage }
  | {
      readonly _tag: "write";
      readonly language?: TranslationLanguage;
      readonly media?: boolean;
      readonly platform?: Platform;
      readonly tone?: AssistantTone;
    };

/** What the assistant offers: a text that replaces the post's, or hashtags to add. */
export const SuggestionSchema = Schema.Union([
  Schema.TaggedStruct("text", { text: Schema.String }),
  Schema.TaggedStruct("hashtags", { hashtags: Schema.Array(Schema.String) }),
]);

export type Suggestion = typeof SuggestionSchema.Type;

/** What the server's route takes: peal-ai's `Task`. */
export type Task =
  | { readonly _tag: "hashtags" }
  | { readonly _tag: "rewrite"; readonly tone: AssistantTone }
  | { readonly _tag: "shorten"; readonly limits: readonly TextLimit[] }
  | { readonly _tag: "translate"; readonly language: TranslationLanguage }
  | {
      readonly _tag: "write";
      readonly language?: TranslationLanguage;
      readonly limits?: readonly TextLimit[];
      readonly tone?: AssistantTone;
    };

/** The limits a platform holds a post to, as the task carries them. */
const limitsOf = (
  platform: Platform,
  media: boolean | undefined
): readonly TextLimit[] =>
  textLimitsOf(rulesFor(platform, undefined), media === true);

/**
 * The task the server's route takes for an action (peal-ai's `Task`): a
 * platform becomes its text limits, by publishing's own rules.
 */
export const taskOf = (action: AssistantAction): Task =>
  Match.valueTags(action, {
    hashtags: (hashtags): Task => hashtags,
    rewrite: (rewrite): Task => rewrite,
    shorten: ({ media, platform }): Task => ({
      _tag: "shorten",
      limits: limitsOf(platform, media),
    }),
    translate: (translate): Task => translate,
    write: (write): Task => {
      const task: Types.Mutable<Extract<Task, { readonly _tag: "write" }>> = {
        _tag: "write",
      };

      if (write.tone !== undefined) {
        task.tone = write.tone;
      }

      if (write.language !== undefined) {
        task.language = write.language;
      }

      if (write.platform !== undefined) {
        task.limits = limitsOf(write.platform, write.media);
      }

      return task;
    },
  });

/**
 * Why a suggestion failed: a refusal of the assistant model (its day's
 * quota, billing's meter, no model, a busy lane, the workspace's own
 * provider's day), an answer the assistant could not use, or a request
 * that failed on the way.
 */
export const AssistantFailureSchema = Schema.Union([
  Schema.TaggedStruct("AssistantUnavailable", {}),
  Schema.TaggedStruct("QuotaReached", {
    limit: Schema.Int,
    resetsAt: Schema.DateTimeUtcFromString,
  }),
  Schema.TaggedStruct("OwnLimitReached", { limit: Schema.Int }),
  Schema.TaggedStruct("UsageRefused", {
    reason: Schema.Literals([
      "paymentMethodRequired",
      "spendCapReached",
      "thresholdReached",
    ]),
  }),
  Schema.TaggedStruct("Busy", {}),
  Schema.TaggedStruct("MissingPermission", {}),
  Schema.TaggedStruct("ImpersonationRefused", {}),
  Schema.TaggedStruct("AnswerRejected", {}),
  Schema.TaggedStruct("Unexpected", {}),
]);

export type AssistantFailure = typeof AssistantFailureSchema.Type;

/**
 * Why the person cannot ask now, if they cannot: no text, or too much of
 * it. The day's requests left are the server's to count, and a refusal
 * says so.
 */
export const assistantBlockedBy = (
  text: string
): "needsText" | "textTooLong" | null => {
  if (text.trim() === "") {
    return "needsText";
  }

  return text.length > maxAssistantTextLength ? "textTooLong" : null;
};

// The platforms whose text limits are known: the only ones a post can be
// shortened to fit.
const limited = PlatformName.literals.filter(
  (platform) => platformRules[platform].textLimits.length > 0
);

/**
 * The platforms the assistant offers to shorten a post for: those of the
 * channels it goes to, or every platform with a known limit while no
 * channel is picked.
 */
export const shortenablePlatforms = (
  platforms: readonly Platform[]
): readonly Platform[] => {
  const picked = limited.filter((platform) => platforms.includes(platform));

  return picked.length === 0 ? limited : picked;
};

/**
 * The longest text limit a platform may have for the assistant to offer to
 * write a post within it: X's, Bluesky's, Threads' and Mastodon's.
 */
const shortLimit = 500;

/**
 * The platforms of the post's channels whose text limit is short, for which
 * the person may ask that a post written from a subject fits.
 */
export const writablePlatforms = (
  platforms: readonly Platform[]
): readonly Platform[] =>
  limited.filter(
    (platform) =>
      platforms.includes(platform) &&
      platformRules[platform].textLimits.some(
        ({ maximum }) => maximum <= shortLimit
      )
  );

/** What the person chose in the dialog that writes a post from a subject. */
export interface WriteChoices {
  readonly platform: Platform | null;
  readonly tone: AssistantTone | null;
}

type WriteAction = Extract<AssistantAction, { readonly _tag: "write" }>;

type ShortenAction = Extract<AssistantAction, { readonly _tag: "shorten" }>;

/**
 * The action that shortens the post for a platform: to a caption's limit
 * when the post shows media, where the platform sets one.
 */
export const shortenAction = (
  platform: Platform,
  showsMedia: boolean
): ShortenAction =>
  showsMedia
    ? { _tag: "shorten", media: true, platform }
    : { _tag: "shorten", platform };

/**
 * The action that writes a post, naming only what the person chose, and
 * that the post shows media when it does and a platform is named.
 */
export const writeAction = (
  { platform, tone }: WriteChoices,
  showsMedia = false
): WriteAction => {
  const action: Types.Mutable<WriteAction> = { _tag: "write" };

  if (platform !== null) {
    action.platform = platform;

    if (showsMedia) {
      action.media = true;
    }
  }

  if (tone !== null) {
    action.tone = tone;
  }

  return action;
};

/**
 * The post's text once a suggestion is accepted: the suggested text, or the
 * text followed by the hashtags on a line of their own.
 */
export const acceptedText = (text: string, suggestion: Suggestion): string => {
  if (suggestion._tag === "text") {
    return suggestion.text;
  }

  const body = text.trimEnd();
  const hashtags = suggestion.hashtags.join(" ");

  return body === "" ? hashtags : `${body}\n\n${hashtags}`;
};

/**
 * A language's name as the reader's language writes it at the start of a
 * menu item: "Français" rather than "français".
 */
export const languageLabel = (
  names: Intl.DisplayNames,
  locale: string,
  language: string
): string => {
  const name = names.of(language) ?? language;

  return `${name.charAt(0).toLocaleUpperCase(locale)}${name.slice(1)}`;
};
