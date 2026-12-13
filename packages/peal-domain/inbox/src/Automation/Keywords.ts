import * as Schema from "effect/Schema";

// From packages/peal-server/src/engagement/domain/comment-rule.ts on main.

/** The most keywords an automation listens for. */
export const maxKeywords = 10;

/** The longest keyword, in characters. */
export const maxKeywordLength = 60;

/** A text as keywords are matched in it: compatibility forms folded, accents dropped, lower case. */
export const folded = (text: string): string =>
  text
    .normalize("NFKD")
    .replaceAll(/\p{Mn}/gu, "")
    .toLocaleLowerCase("und");

const wordCharacter = /[\p{L}\p{N}_]/u;

/**
 * The keywords as an automation keeps them: folded, trimmed, inner spaces
 * made one, empty and repeated ones left out, in the order given.
 */
export const keywordsOf = (given: ReadonlyArray<string>): ReadonlyArray<string> => [
  ...new Set(
    given.flatMap((keyword) => {
      const kept = folded(keyword).trim().replaceAll(/\s+/gu, " ");
      return kept.length > 0 ? [kept] : [];
    }),
  ),
];

/** Whether `keyword` stands in `text` as a word, or words: not inside a longer one. */
const holds = (text: string, keyword: string): boolean => {
  let from = text.indexOf(keyword);
  while (from !== -1) {
    const before = text.charAt(from - 1);
    const after = text.charAt(from + keyword.length);
    if ((from === 0 || !wordCharacter.test(before)) && (after === "" || !wordCharacter.test(after)))
      return true;
    from = text.indexOf(keyword, from + 1);
  }
  return false;
};

/**
 * How keywords are matched against a comment's text:
 * - `word`: whole word/phrase boundaries (default)
 * - `contains`: case- and accent-folded substring anywhere in the comment
 * - `exact`: entire trimmed comment (collapsed whitespace) equals the keyword
 */
export const MatchMode = Schema.Literals(["contains", "word", "exact"]);
export type MatchMode = typeof MatchMode.Type;

const keywordMatchers: Readonly<
  Record<MatchMode, (keywords: ReadonlyArray<string>, read: string) => boolean>
> = {
  word: (keywords, read) => keywords.some((keyword) => holds(read, keyword)),
  contains: (keywords, read) => keywords.some((keyword) => read.includes(keyword)),
  exact: (keywords, read) => {
    const normalized = read.trim().replaceAll(/\s+/gu, " ");
    return keywords.some((keyword) => normalized === keyword);
  },
};

/**
 * Whether a comment's text matches `keywords` under `mode`.
 * An empty keyword list is a catch-all trigger matching any comment.
 */
export const matches = (
  keywords: ReadonlyArray<string>,
  text: string,
  mode: MatchMode = "word",
): boolean => {
  if (keywords.length === 0) return true;
  return keywordMatchers[mode](keywords, folded(text));
};

/** Why keywords cannot be kept: none, too many, or one too long. */
export const KeywordProblem = Schema.Literals(["none", "tooMany", "tooLong"]);
export type KeywordProblem = typeof KeywordProblem.Type;

/**
 * What is wrong with the keywords an automation is given, if anything.
 * When `allowEmpty` is true, an intentionally empty input array (`rawCount === 0`)
 * is accepted as a catch-all trigger, while an array of only blank strings
 * (`rawCount > 0` and `kept.length === 0`) still fails with `"none"`.
 */
export const keywordProblemOf = (
  kept: ReadonlyArray<string>,
  options?: { readonly allowEmpty?: boolean; readonly rawCount?: number },
): KeywordProblem | undefined => {
  const emptyAllowed =
    options?.allowEmpty === true && (options.rawCount === undefined || options.rawCount === 0);
  if (kept.length === 0 && !emptyAllowed) return "none";
  if (kept.length > maxKeywords) return "tooMany";
  if (kept.some((keyword) => keyword.length > maxKeywordLength)) return "tooLong";
  return undefined;
};
