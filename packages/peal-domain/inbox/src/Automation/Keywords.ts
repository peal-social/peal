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

/** Whether a comment's text holds one of the keywords (as `keywordsOf` keeps them) as a word. */
export const matches = (keywords: ReadonlyArray<string>, text: string): boolean => {
  const read = folded(text);
  return keywords.some((keyword) => holds(read, keyword));
};

/** Why keywords cannot be kept: none, too many, or one too long. */
export const KeywordProblem = Schema.Literals(["none", "tooMany", "tooLong"]);
export type KeywordProblem = typeof KeywordProblem.Type;

/** What is wrong with the keywords an automation is given, if anything. */
export const keywordProblemOf = (kept: ReadonlyArray<string>): KeywordProblem | undefined =>
  kept.length === 0
    ? "none"
    : kept.length > maxKeywords
      ? "tooMany"
      : kept.some((keyword) => keyword.length > maxKeywordLength)
        ? "tooLong"
        : undefined;
