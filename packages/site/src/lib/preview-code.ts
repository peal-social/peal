/** The colors of the short code samples in the product previews. */
interface CodeToken {
  readonly color: string;
  readonly text: string;
}

const PLAIN = "#e4e4e7";
const COMMENT = "#93939d";
const KEYWORD = "#dd9bea";
const NUMBER = "#86b9f5";
const OBJECT = "#6dd3a4";
const STRING = "#f3b06c";

/** The first pattern that matches wins, so comments and strings come before the words inside them. */
const PATTERNS: readonly (readonly [color: string, pattern: string])[] = [
  [COMMENT, String.raw`\/\/.*$`],
  [STRING, String.raw`"[^"]*"`],
  [KEYWORD, String.raw`\b(?:await|const|from|import|new)\b`],
  [STRING, String.raw`(?<=\.)\w+(?=\()`],
  [OBJECT, String.raw`\b(?:PealClient|peal|posts|reviews|ads|sheet)\b(?!:)`],
  [NUMBER, String.raw`\b\d[\d_]*\b`],
];

const TOKEN = new RegExp(
  PATTERNS.map(([, pattern]) => `(${pattern})`).join("|"),
  "gu"
);

const colorOf = (match: RegExpExecArray): string =>
  PATTERNS.find((_, index) => match[index + 1] !== undefined)?.[0] ?? PLAIN;

/** Splits one line of TypeScript into colored pieces. */
export const previewCodeTokens = (line: string): readonly CodeToken[] => {
  const tokens: CodeToken[] = [];
  let end = 0;

  for (const match of line.matchAll(TOKEN)) {
    const [text] = match;

    tokens.push(
      { color: PLAIN, text: line.slice(end, match.index) },
      { color: colorOf(match), text }
    );
    end = match.index + text.length;
  }

  tokens.push({ color: PLAIN, text: line.slice(end) });

  return tokens.filter((token) => token.text !== "");
};
