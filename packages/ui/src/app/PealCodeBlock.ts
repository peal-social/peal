import type { Html } from "effect/ui/html";
import { cx } from "../tokens/cx.ts";

/** Supported languages for the lightweight linear-time syntax highlighter in `@peal/ui`. */
export type PealCodeLang = "json" | "toml" | "bash" | "text";

export type PealCodeSurface = "dark" | "adaptive";

export interface PealCodeBlockOptions {
  readonly className?: string;
  readonly code: string;
  readonly lang: PealCodeLang;
  readonly surface?: PealCodeSurface;
}

export interface HighlightedToken {
  readonly content: string;
  readonly darkColor?: string | undefined;
  readonly lightColor?: string | undefined;
}

type TokenKind = "comment" | "constant" | "entity" | "key" | "operator" | "plain" | "string";

interface TokenPalette {
  readonly dark: string;
  readonly light: string;
}

// Exact github-dark-default and github-light-default token colors.
const tokenColors: Readonly<Record<TokenKind, TokenPalette>> = {
  comment: { dark: "#8B949E", light: "#6E7781" },
  constant: { dark: "#79C0FF", light: "#0550AE" },
  entity: { dark: "#FFA657", light: "#953800" },
  key: { dark: "#7EE787", light: "#116329" },
  operator: { dark: "#FF7B72", light: "#CF222E" },
  plain: { dark: "#E6EDF3", light: "#1F2328" },
  string: { dark: "#A5D6FF", light: "#0A3069" },
};

const jsonKeywords: readonly string[] = ["true", "false", "null"];
const tomlKeywords: readonly string[] = ["true", "false"];
const bashHttpMethods: readonly string[] = ["GET", "POST", "PUT", "PATCH", "DELETE"];

const CHAR_DOUBLE_QUOTE = 34;
const CHAR_HASH = 35;
const CHAR_DOLLAR = 36;
const CHAR_SINGLE_QUOTE = 39;
const CHAR_PLUS = 43;
const CHAR_MINUS = 45;
const CHAR_DOT = 46;
const CHAR_COLON = 58;
const CHAR_EQUALS = 61;
const CHAR_LEFT_BRACKET = 91;
const CHAR_BACKSLASH = 92;
const CHAR_RIGHT_BRACKET = 93;
const CHAR_UNDERSCORE = 95;
const CHAR_LEFT_BRACE = 123;

const whitespaceCodes = new Set<number>([
  9, 11, 12, 13, 32, 0xa0, 0x1680, 0x2028, 0x2029, 0x202f, 0x205f, 0x3000, 0xfeff,
]);

const isDigit = (code: number): boolean => code >= 48 && code <= 57;

const isAlphaOrUnderscore = (code: number): boolean =>
  (code >= 65 && code <= 90) || (code >= 97 && code <= 122) || code === CHAR_UNDERSCORE;

const isAlphaNum = (code: number): boolean =>
  isDigit(code) || (code >= 65 && code <= 90) || (code >= 97 && code <= 122);

const isWord = (code: number): boolean => isAlphaNum(code) || code === CHAR_UNDERSCORE;

const isWhitespace = (code: number): boolean =>
  whitespaceCodes.has(code) || (code >= 0x2000 && code <= 0x200a);

const isBashWordChar = (code: number): boolean =>
  !isWhitespace(code) &&
  code !== CHAR_DOUBLE_QUOTE &&
  code !== CHAR_SINGLE_QUOTE &&
  code !== CHAR_BACKSLASH;

const isTomlSectionChar = (code: number): boolean => isWord(code) || code === CHAR_MINUS;

const isBashFlagChar = (code: number): boolean =>
  isWord(code) || code === CHAR_EQUALS || code === CHAR_MINUS;

const isTrailingBoundary = (line: string, index: number): boolean =>
  index >= line.length || !isWord(line.charCodeAt(index));

const scanWhile = (
  line: string,
  start: number,
  end: number,
  predicate: (code: number) => boolean,
): number => {
  let pos = start;
  while (pos < end && predicate(line.charCodeAt(pos))) {
    pos += 1;
  }
  return pos;
};

const scanDoubleQuoted = (line: string, start: number): number => {
  let index = start + 1;

  while (index < line.length) {
    const code = line.charCodeAt(index);
    if (code === CHAR_DOUBLE_QUOTE) {
      return index + 1;
    }
    if (code === CHAR_BACKSLASH) {
      index += index + 1 < line.length ? 2 : 1;
      continue;
    }
    index += 1;
  }

  return line.length;
};

const scanSingleQuoted = (line: string, start: number): number => {
  const close = line.indexOf("'", start + 1);
  return close === -1 ? line.length : close + 1;
};

const scanNumberStart = (
  line: string,
  { boundaryStart, start }: { readonly boundaryStart: number; readonly start: number },
): number => {
  const first = line.charCodeAt(start);
  if (first === CHAR_MINUS) {
    return start + 1 < line.length && isDigit(line.charCodeAt(start + 1)) ? start + 1 : -1;
  }
  if (!isDigit(first)) {
    return -1;
  }
  return start > boundaryStart && isWord(line.charCodeAt(start - 1)) ? -1 : start;
};

const scanFraction = (line: string, pos: number): number =>
  pos + 1 < line.length && line.charCodeAt(pos) === CHAR_DOT && isDigit(line.charCodeAt(pos + 1))
    ? scanWhile(line, pos + 2, line.length, isDigit)
    : -1;

const scanExponent = (line: string, pos: number): number => {
  if (pos >= line.length || (line.charCodeAt(pos) !== 101 && line.charCodeAt(pos) !== 69)) {
    return -1;
  }
  const signCode = line.charCodeAt(pos + 1);
  const expPos = signCode === CHAR_PLUS || signCode === CHAR_MINUS ? pos + 2 : pos + 1;
  return expPos < line.length && isDigit(line.charCodeAt(expPos))
    ? scanWhile(line, expPos + 1, line.length, isDigit)
    : -1;
};

const scanNumber = (
  line: string,
  { boundaryStart, start }: { readonly boundaryStart: number; readonly start: number },
): number => {
  const digitsStart = scanNumberStart(line, { boundaryStart, start });
  if (digitsStart === -1) {
    return -1;
  }

  const intEnd = scanWhile(line, digitsStart, line.length, isDigit);
  const fracEnd = scanFraction(line, intEnd);
  const expEnd = scanExponent(line, fracEnd === -1 ? intEnd : fracEnd);

  if (expEnd !== -1 && isTrailingBoundary(line, expEnd)) {
    return expEnd;
  }
  if (fracEnd !== -1 && isTrailingBoundary(line, fracEnd)) {
    return fracEnd;
  }
  return isTrailingBoundary(line, intEnd) ? intEnd : -1;
};

const matchKeyword = (
  line: string,
  {
    boundaryStart,
    keywords,
    start,
  }: {
    readonly boundaryStart: number;
    readonly keywords: readonly string[];
    readonly start: number;
  },
): number => {
  if (start > boundaryStart && isWord(line.charCodeAt(start - 1))) {
    return -1;
  }

  for (const keyword of keywords) {
    if (line.startsWith(keyword, start) && isTrailingBoundary(line, start + keyword.length)) {
      return start + keyword.length;
    }
  }

  return -1;
};

const scanConstant = (
  line: string,
  {
    boundaryStart,
    keywords,
    start,
  }: {
    readonly boundaryStart: number;
    readonly keywords: readonly string[];
    readonly start: number;
  },
): number => {
  const code = line.charCodeAt(start);
  if (code === CHAR_MINUS || isDigit(code)) {
    return scanNumber(line, { boundaryStart, start });
  }
  return matchKeyword(line, { boundaryStart, keywords, start });
};

const pushToken = (
  tokens: HighlightedToken[],
  content: string,
  kind: TokenKind,
  surface: PealCodeSurface,
): void => {
  if (content.length === 0) {
    return;
  }

  const palette = tokenColors[kind];
  const darkColor = palette.dark;
  const lightColor = surface === "adaptive" ? palette.light : undefined;
  const previous = tokens.at(-1);

  if (
    previous !== undefined &&
    previous.darkColor === darkColor &&
    previous.lightColor === lightColor
  ) {
    tokens[tokens.length - 1] = {
      content: previous.content + content,
      darkColor,
      lightColor,
    };
    return;
  }

  tokens.push({ content, darkColor, lightColor });
};

type TokenMatch = readonly [end: number, kind: TokenKind];

const scanSpan = (
  line: string,
  start: number,
  end: number,
  fallbackKind: TokenKind,
  surface: PealCodeSurface,
  tokens: HighlightedToken[],
  matchAt: (index: number) => TokenMatch | undefined,
): void => {
  let index = start;
  let plainStart = start;

  while (index < end) {
    const matched = matchAt(index);
    if (matched === undefined) {
      index += 1;
      continue;
    }

    const [matchEnd, kind] = matched;
    if (index > plainStart) {
      pushToken(tokens, line.slice(plainStart, index), fallbackKind, surface);
    }
    pushToken(tokens, line.slice(index, matchEnd), kind, surface);
    index = matchEnd;
    plainStart = matchEnd;
  }

  if (plainStart < end) {
    pushToken(tokens, line.slice(plainStart, end), fallbackKind, surface);
  }
};

const isJsonKeyFollow = (line: string, afterQuote: number): boolean => {
  const cursor = scanWhile(line, afterQuote, line.length, isWhitespace);
  return cursor < line.length && line.charCodeAt(cursor) === CHAR_COLON;
};

const matchJsonToken = (line: string, index: number): TokenMatch | undefined => {
  if (line.charCodeAt(index) === CHAR_DOUBLE_QUOTE) {
    const end = scanDoubleQuoted(line, index);
    return [end, isJsonKeyFollow(line, end) ? "key" : "string"];
  }
  const constantEnd = scanConstant(line, {
    boundaryStart: 0,
    keywords: jsonKeywords,
    start: index,
  });
  return constantEnd === -1 ? undefined : [constantEnd, "constant"];
};

const tokenizeJsonLine = (line: string, surface: PealCodeSurface): readonly HighlightedToken[] => {
  const tokens: HighlightedToken[] = [];
  scanSpan(line, 0, line.length, "plain", surface, tokens, (index) => matchJsonToken(line, index));
  return tokens;
};

const findTomlSection = (
  line: string,
): readonly [openEnd: number, closeStart: number, closeEnd: number] | undefined => {
  const start = scanWhile(line, 0, line.length, isWhitespace);
  if (start >= line.length || line.charCodeAt(start) !== CHAR_LEFT_BRACKET) {
    return undefined;
  }

  const isDoubleOpen =
    line.charCodeAt(start + 1) === CHAR_LEFT_BRACKET &&
    start + 2 < line.length &&
    line.charCodeAt(start + 2) !== CHAR_RIGHT_BRACKET;
  const openEnd = start + (isDoubleOpen ? 2 : 1);
  const closeStart = line.indexOf("]", openEnd);
  if (closeStart <= openEnd) {
    return undefined;
  }

  const isDoubleClose = line.charCodeAt(closeStart + 1) === CHAR_RIGHT_BRACKET;
  return [openEnd, closeStart, closeStart + (isDoubleClose ? 2 : 1)];
};

const findTomlAssignEnd = (line: string): number => {
  for (let index = 0; index < line.length; index += 1) {
    const code = line.charCodeAt(index);
    if (code === CHAR_EQUALS) {
      return index + 1;
    }
    if (code === CHAR_HASH || code === CHAR_DOUBLE_QUOTE || code === CHAR_SINGLE_QUOTE) {
      return -1;
    }
  }
  return -1;
};

const tokenizeTomlSectionName = (
  line: string,
  start: number,
  end: number,
  surface: PealCodeSurface,
  tokens: HighlightedToken[],
): void => {
  scanSpan(line, start, end, "plain", surface, tokens, (index) =>
    isTomlSectionChar(line.charCodeAt(index))
      ? [scanWhile(line, index + 1, end, isTomlSectionChar), "entity"]
      : undefined,
  );
};

const matchTomlValueToken = (
  line: string,
  { index, start }: { readonly index: number; readonly start: number },
): TokenMatch | undefined => {
  const code = line.charCodeAt(index);
  if (code === CHAR_HASH) {
    return [line.length, "comment"];
  }
  if (code === CHAR_DOUBLE_QUOTE) {
    return [scanDoubleQuoted(line, index), "string"];
  }
  if (code === CHAR_SINGLE_QUOTE) {
    return [scanSingleQuoted(line, index), "string"];
  }
  const constantEnd = scanConstant(line, {
    boundaryStart: start,
    keywords: tomlKeywords,
    start: index,
  });
  return constantEnd === -1 ? undefined : [constantEnd, "constant"];
};

const tokenizeTomlValue = (
  line: string,
  start: number,
  surface: PealCodeSurface,
  tokens: HighlightedToken[],
): void => {
  scanSpan(line, start, line.length, "plain", surface, tokens, (index) =>
    matchTomlValueToken(line, { index, start }),
  );
};

const tokenizeTomlLine = (line: string, surface: PealCodeSurface): readonly HighlightedToken[] => {
  const tokens: HighlightedToken[] = [];
  const section = findTomlSection(line);

  if (section !== undefined) {
    const [openEnd, closeStart, closeEnd] = section;
    pushToken(tokens, line.slice(0, openEnd), "plain", surface);
    tokenizeTomlSectionName(line, openEnd, closeStart, surface, tokens);
    pushToken(tokens, line.slice(closeStart, closeEnd), "plain", surface);
    tokenizeTomlValue(line, closeEnd, surface, tokens);
    return tokens;
  }

  const assignEnd = findTomlAssignEnd(line);

  if (assignEnd !== -1) {
    pushToken(tokens, line.slice(0, assignEnd), "plain", surface);
    tokenizeTomlValue(line, assignEnd, surface, tokens);
    return tokens;
  }

  tokenizeTomlValue(line, 0, surface, tokens);
  return tokens;
};

const pushBashDoubleQuoted = (
  text: string,
  surface: PealCodeSurface,
  tokens: HighlightedToken[],
): void => {
  let hasClosingBrace = true;

  scanSpan(text, 0, text.length, "string", surface, tokens, (index) => {
    if (text.charCodeAt(index) !== CHAR_DOLLAR || index + 1 >= text.length) {
      return undefined;
    }
    const next = text.charCodeAt(index + 1);
    if (isAlphaOrUnderscore(next)) {
      return [scanWhile(text, index + 2, text.length, isWord), "plain"];
    }
    if (next !== CHAR_LEFT_BRACE || !hasClosingBrace) {
      return undefined;
    }
    const close = text.indexOf("}", index + 2);
    if (close === -1) {
      hasClosingBrace = false;
      return undefined;
    }
    return [close + 1, "plain"];
  });
};

const scanBashFlag = (line: string, start: number): number => {
  if (line.charCodeAt(start) !== CHAR_MINUS) {
    return -1;
  }
  const pos = line.charCodeAt(start + 1) === CHAR_MINUS ? start + 2 : start + 1;
  return pos < line.length && isAlphaNum(line.charCodeAt(pos))
    ? scanWhile(line, pos + 1, line.length, isBashFlagChar)
    : -1;
};

const scanBashUrlOrMethod = (line: string, start: number): number => {
  if (line.startsWith("http://", start) || line.startsWith("https://", start)) {
    const prefixLen = line.charCodeAt(start + 4) === 115 ? 8 : 7;
    if (start + prefixLen < line.length && isBashWordChar(line.charCodeAt(start + prefixLen))) {
      return scanWhile(line, start + prefixLen + 1, line.length, isBashWordChar);
    }
  }
  return matchKeyword(line, { boundaryStart: 0, keywords: bashHttpMethods, start });
};

type BashTokenResult = readonly [
  end: number,
  kind: TokenKind | "double-quoted",
  clearsCommand: boolean,
];

const scanBashQuotedOrSpecial = (
  line: string,
  index: number,
  expectCommand: boolean,
): BashTokenResult | undefined => {
  const code = line.charCodeAt(index);
  if (isWhitespace(code)) {
    return [scanWhile(line, index + 1, line.length, isWhitespace), "plain", false];
  }
  if (code === CHAR_HASH) {
    return [line.length, "comment", false];
  }
  if (code === CHAR_DOUBLE_QUOTE) {
    return [scanDoubleQuoted(line, index), "double-quoted", true];
  }
  if (code === CHAR_SINGLE_QUOTE) {
    return [scanSingleQuoted(line, index), "string", true];
  }
  if (code === CHAR_BACKSLASH) {
    return index + 1 === line.length
      ? [line.length, "operator", false]
      : [index + 1, expectCommand ? "entity" : "plain", true];
  }
  return undefined;
};

const scanBashWord = (line: string, index: number, expectCommand: boolean): BashTokenResult => {
  const flagEnd = scanBashFlag(line, index);
  if (flagEnd !== -1) {
    return [flagEnd, "constant", true];
  }
  const urlOrMethodEnd = scanBashUrlOrMethod(line, index);
  if (urlOrMethodEnd !== -1) {
    return [urlOrMethodEnd, "string", true];
  }
  return [
    scanWhile(line, index + 1, line.length, isBashWordChar),
    expectCommand ? "entity" : "plain",
    true,
  ];
};

const tokenizeBashLine = (
  line: string,
  isContinuation: boolean,
  surface: PealCodeSurface,
): readonly HighlightedToken[] => {
  const tokens: HighlightedToken[] = [];
  let expectCommand = !isContinuation;
  let index = 0;

  while (index < line.length) {
    const [end, kind, clearsCommand] =
      scanBashQuotedOrSpecial(line, index, expectCommand) ??
      scanBashWord(line, index, expectCommand);
    if (kind === "double-quoted") {
      pushBashDoubleQuoted(line.slice(index, end), surface, tokens);
    } else {
      pushToken(tokens, line.slice(index, end), kind, surface);
    }
    if (clearsCommand) {
      expectCommand = false;
    }
    index = end;
  }

  return tokens;
};

const langTokenizers: Readonly<
  Record<
    PealCodeLang,
    (
      rawLines: readonly string[],
      surface: PealCodeSurface,
    ) => readonly (readonly HighlightedToken[])[]
  >
> = {
  bash: (rawLines, surface) => {
    let isContinuation = false;
    return rawLines.map((line) => {
      const tokens = tokenizeBashLine(line, isContinuation, surface);
      isContinuation = line.endsWith("\\");
      return tokens;
    });
  },
  json: (rawLines, surface) => rawLines.map((line) => tokenizeJsonLine(line, surface)),
  text: (rawLines) => rawLines.map((line) => [{ content: line }]),
  toml: (rawLines, surface) => rawLines.map((line) => tokenizeTomlLine(line, surface)),
};

export const tokenizeCode = (
  code: string,
  lang: PealCodeLang,
  surface: PealCodeSurface,
): readonly (readonly HighlightedToken[])[] => langTokenizers[lang](code.split("\n"), surface);

/** `cx` merges Tailwind classes, so a caller's own radius, padding, or colour wins. */
const buildPreClass = (surface: PealCodeSurface, className: string | undefined): string =>
  cx(
    "overflow-x-auto rounded-lg border font-mono code-paragraph focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
    surface === "dark"
      ? "border-ui-contrast-border-base bg-ui-contrast-bg-base p-4 text-ui-contrast-fg-primary shadow-elevation-code-block"
      : "border-ui-border-base bg-ui-bg-subtle p-3 text-ui-fg-base",
    className,
  );

/**
 * Pure Effect UI syntax-highlighted code block backed by a lightweight linear-time tokenizer.
 * Renders structured DOM token spans with zero raw HTML injection and full SSR/Light/Dark support.
 */
export const pealCodeBlock = <M>(h: Html.H<M>, options: PealCodeBlockOptions) => {
  const surface = options.surface ?? "dark";
  const lines = tokenizeCode(options.code, options.lang, surface);

  return h.pre
    .attrs({ "data-language": options.lang, tabindex: "0" })
    .class(buildPreClass(surface, options.className))
    .children(
      h.code.class("block").children(
        lines.map((line, lineIndex) =>
          h.span
            .key(`line-${String(lineIndex)}`)
            .class("block")
            .children(
              line.length === 0
                ? "\n"
                : line.map((token, tokenIndex) => {
                    if (surface === "adaptive") {
                      if (token.lightColor !== undefined && token.darkColor !== undefined) {
                        return h.span
                          .key(`tok-${String(lineIndex)}-${String(tokenIndex)}`)
                          .attr(
                            "style",
                            `--code-light:${token.lightColor};--code-dark:${token.darkColor}`,
                          )
                          .class("text-[var(--code-light)] dark:text-[var(--code-dark)]")
                          .children(token.content);
                      }

                      return h.span
                        .key(`tok-${String(lineIndex)}-${String(tokenIndex)}`)
                        .children(token.content);
                    }

                    return h.span
                      .key(`tok-${String(lineIndex)}-${String(tokenIndex)}`)
                      .attr(
                        "style",
                        token.darkColor !== undefined ? `color:${token.darkColor}` : undefined,
                      )
                      .children(token.content);
                  }),
            ),
        ),
      ),
    );
};
