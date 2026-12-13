import * as Option from "effect/Option";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import { measureText, TextUnitSchema } from "peal-domain-publishing/Rules/PostText";

/** The tones a rewrite or a first post takes. Persisted in no event: the contract's words. */
export const Tone = Schema.Literals([
  "professional",
  "friendly",
  "casual",
  "enthusiastic",
  "witty",
]);
export type Tone = typeof Tone.Type;

/** The languages the assistant translates into, as BCP 47 tags. */
export const Language = Schema.Literals([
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
export type Language = typeof Language.Type;

/** At most `maximum` of `unit`: one of the limits a platform sets on a post's text, as publishing counts them. */
export const Limit = Schema.Struct({ maximum: Schema.Int, unit: TextUnitSchema });
export type Limit = typeof Limit.Type;

/** The longest draft or subject the assistant takes. */
export const maxDraftLength = 10_000;

/** The longest text it suggests: twice the longest draft, so a translation into a wordier language fits. */
export const maxSuggestionLength = 2 * maxDraftLength;

/** The most hashtags one suggestion holds. */
export const maxHashtags = 8;

/**
 * What the assistant is asked to do with a post's text, each the work of a
 * process of its own, whose prose is the same for every request: the
 * parameters below go in the message, as data, beside the draft.
 *
 * - `rewrite`: the same post in another tone.
 * - `shorten`: the post cut to fit the limits given (a platform's, which
 *   the caller reads from publishing's rules).
 * - `translate`: the post in another language.
 * - `hashtags`: hashtags that suit the post, to add to it.
 * - `write`: a first post from a subject, in a tone, a language and within
 *   limits when given.
 */
export const Task = Schema.Union([
  Schema.TaggedStruct("rewrite", { tone: Tone }),
  Schema.TaggedStruct("shorten", { limits: Schema.Array(Limit) }),
  Schema.TaggedStruct("translate", { language: Language }),
  Schema.TaggedStruct("hashtags", {}),
  Schema.TaggedStruct("write", {
    tone: Schema.optionalKey(Tone),
    language: Schema.optionalKey(Language),
    limits: Limit.pipe(Schema.Array, Schema.optionalKey),
  }),
]);
export type Task = typeof Task.Type;

const hashtagPattern = /^#[\p{N}_]*\p{L}[\p{L}\p{N}_]*$/u;

/** What the assistant offers, for the person to accept or discard: a text that replaces the post's, or hashtags to add. */
export const Suggestion = Schema.Union([
  Schema.TaggedStruct("text", { text: Schema.String }),
  Schema.TaggedStruct("hashtags", { hashtags: Schema.Array(Schema.String) }),
]);
export type Suggestion = typeof Suggestion.Type;

/** Why an answer was not offered: never the answer itself. */
export class AnswerRejected extends Schema.TaggedError<
  AnswerRejected,
  { readonly brand: unique symbol }
>()("AnswerRejected", {
  reason: Schema.Literals(["notJson", "empty", "tooLong", "overLimit", "noHashtags"]),
}) {}

/**
 * The message a writing session is sent: one JSON object, the request's id
 * first (see `Letter.ts`), then the draft, or the subject of a first post,
 * and the task's parameters. JSON escapes quotes and line breaks, so a
 * draft cannot end the document early and write past it; the prose says
 * whatever the object holds is data.
 */
export const letterOf = (requestId: string, task: Task, text: string): string => {
  const { _tag, ...parameters } = task;
  return JSON.stringify({
    requestId,
    ...(_tag === "write" ? { subject: text } : { draft: text }),
    ...parameters,
  });
};

const TextAnswer = Schema.fromJsonString(Schema.Struct({ text: Schema.String }));
const HashtagsAnswer = Schema.fromJsonString(
  Schema.Struct({ hashtags: Schema.Array(Schema.String) }),
);

/** The JSON object an answer holds, without a code fence a model may put around it. */
const jsonOf = (reply: string): string =>
  reply
    .trim()
    .replace(/^```(?:json)?\s*/u, "")
    .replace(/\s*```$/u, "");

const limitsOf = (task: Task): ReadonlyArray<Limit> => {
  if (task._tag === "shorten") return task.limits;
  if (task._tag === "write") return task.limits ?? [];
  return [];
};

/**
 * The suggestion a session's answer holds, checked before anyone sees it:
 * the text trimmed, not empty, no longer than any post the assistant
 * writes, and within the limits the task gave; for hashtags, those that
 * are hashtags, once each, at most eight, and at least one.
 */
export const suggestionOf = (
  task: Task,
  reply: string,
): Result.Result<Suggestion, AnswerRejected> => {
  if (task._tag === "hashtags") {
    const answer = Schema.decodeOption(HashtagsAnswer)(jsonOf(reply));
    if (Option.isNone(answer)) return Result.fail(new AnswerRejected({ reason: "notJson" }));
    const kept = [...new Set(answer.value.hashtags.map((tag) => tag.trim()))]
      .filter((tag) => tag.length <= 100 && hashtagPattern.test(tag))
      .slice(0, maxHashtags);
    return kept.length === 0
      ? Result.fail(new AnswerRejected({ reason: "noHashtags" }))
      : Result.succeed({ _tag: "hashtags", hashtags: kept });
  }
  const answer = Schema.decodeOption(TextAnswer)(jsonOf(reply));
  if (Option.isNone(answer)) return Result.fail(new AnswerRejected({ reason: "notJson" }));
  const text = answer.value.text.trim();
  if (text === "") return Result.fail(new AnswerRejected({ reason: "empty" }));
  if (text.length > maxSuggestionLength)
    return Result.fail(new AnswerRejected({ reason: "tooLong" }));
  if (limitsOf(task).some((limit) => measureText(text, limit.unit) > limit.maximum)) {
    return Result.fail(new AnswerRejected({ reason: "overLimit" }));
  }
  return Result.succeed({ _tag: "text", text });
};
