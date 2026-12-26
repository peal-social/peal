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
  let i = start + 1;

  while (i < line.length) {
    const code = line.charCodeAt(i);
    if (code === CHAR_DOUBLE_QUOTE) {
      return i + 1;
    }
    if (code === CHAR_BACKSLASH) {
      i += i + 1 < line.length ? 2 : 1;
      continue;
    }
    i += 1;
  }

  return line.length;
};

const scanSingleQuoted = (line: string, start: number): number => {
  const close = line.indexOf("'", start + 1);
  return close === -1 ? line.length : close + 1;
};

const scanNumberStart = (line: string, start: number, boundaryStart: number): number => {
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

const scanNumber = (line: string, start: number, boundaryStart: number): number => {
  const digitsStart = scanNumberStart(line, start, boundaryStart);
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
  start: number,
  boundaryStart: number,
  keywords: readonly string[],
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
  start: number,
  boundaryStart: number,
  keywords: readonly string[],
): number => {
  const code = line.charCodeAt(start);
  if (code === CHAR_MINUS || isDigit(code)) {
    return scanNumber(line, start, boundaryStart);
  }
  return matchKeyword(line, start, boundaryStart, keywords);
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
  let i = start;
  let plainStart = start;

  while (i < end) {
    const matched = matchAt(i);
    if (matched === undefined) {
      i += 1;
      continue;
    }

    const [matchEnd, kind] = matched;
    if (i > plainStart) {
      pushToken(tokens, line.slice(plainStart, i), fallbackKind, surface);
    }
    pushToken(tokens, line.slice(i, matchEnd), kind, surface);
    i = matchEnd;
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

const matchJsonToken = (line: string, i: number): TokenMatch | undefined => {
  if (line.charCodeAt(i) === CHAR_DOUBLE_QUOTE) {
    const end = scanDoubleQuoted(line, i);
    return [end, isJsonKeyFollow(line, end) ? "key" : "string"];
  }
  const constantEnd = scanConstant(line, i, 0, jsonKeywords);
  return constantEnd === -1 ? undefined : [constantEnd, "constant"];
};

const tokenizeJsonLine = (line: string, surface: PealCodeSurface): readonly HighlightedToken[] => {
  const tokens: HighlightedToken[] = [];
  scanSpan(line, 0, line.length, "plain", surface, tokens, (i) => matchJsonToken(line, i));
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
  for (let i = 0; i < line.length; i += 1) {
    const code = line.charCodeAt(i);
    if (code === CHAR_EQUALS) {
      return i + 1;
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
  scanSpan(line, start, end, "plain", surface, tokens, (i) =>
    isTomlSectionChar(line.charCodeAt(i))
      ? [scanWhile(line, i + 1, end, isTomlSectionChar), "entity"]
      : undefined,
  );
};

const matchTomlValueToken = (line: string, i: number, start: number): TokenMatch | undefined => {
  const code = line.charCodeAt(i);
  if (code === CHAR_HASH) {
    return [line.length, "comment"];
  }
  if (code === CHAR_DOUBLE_QUOTE) {
    return [scanDoubleQuoted(line, i), "string"];
  }
  if (code === CHAR_SINGLE_QUOTE) {
    return [scanSingleQuoted(line, i), "string"];
  }
  const constantEnd = scanConstant(line, i, start, tomlKeywords);
  return constantEnd === -1 ? undefined : [constantEnd, "constant"];
};

const tokenizeTomlValue = (
  line: string,
  start: number,
  surface: PealCodeSurface,
  tokens: HighlightedToken[],
): void => {
  scanSpan(line, start, line.length, "plain", surface, tokens, (i) =>
    matchTomlValueToken(line, i, start),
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

  scanSpan(text, 0, text.length, "string", surface, tokens, (i) => {
    if (text.charCodeAt(i) !== CHAR_DOLLAR || i + 1 >= text.length) {
      return undefined;
    }
    const next = text.charCodeAt(i + 1);
    if (isAlphaOrUnderscore(next)) {
      return [scanWhile(text, i + 2, text.length, isWord), "plain"];
    }
    if (next !== CHAR_LEFT_BRACE || !hasClosingBrace) {
      return undefined;
    }
    const close = text.indexOf("}", i + 2);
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
  return matchKeyword(line, start, 0, bashHttpMethods);
};

type BashTokenResult = readonly [
  end: number,
  kind: TokenKind | "double-quoted",
  clearsCommand: boolean,
];

const scanBashQuotedOrSpecial = (
  line: string,
  i: number,
  expectCommand: boolean,
): BashTokenResult | undefined => {
  const code = line.charCodeAt(i);
  if (isWhitespace(code)) {
    return [scanWhile(line, i + 1, line.length, isWhitespace), "plain", false];
  }
  if (code === CHAR_HASH) {
    return [line.length, "comment", false];
  }
  if (code === CHAR_DOUBLE_QUOTE) {
    return [scanDoubleQuoted(line, i), "double-quoted", true];
  }
  if (code === CHAR_SINGLE_QUOTE) {
    return [scanSingleQuoted(line, i), "string", true];
  }
  if (code === CHAR_BACKSLASH) {
    return i + 1 === line.length
      ? [line.length, "operator", false]
      : [i + 1, expectCommand ? "entity" : "plain", true];
  }
  return undefined;
};

const scanBashWord = (line: string, i: number, expectCommand: boolean): BashTokenResult => {
  const flagEnd = scanBashFlag(line, i);
  if (flagEnd !== -1) {
    return [flagEnd, "constant", true];
  }
  const urlOrMethodEnd = scanBashUrlOrMethod(line, i);
  if (urlOrMethodEnd !== -1) {
    return [urlOrMethodEnd, "string", true];
  }
  return [
    scanWhile(line, i + 1, line.length, isBashWordChar),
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
  let i = 0;

  while (i < line.length) {
    const [end, kind, clearsCommand] =
      scanBashQuotedOrSpecial(line, i, expectCommand) ?? scanBashWord(line, i, expectCommand);
    if (kind === "double-quoted") {
      pushBashDoubleQuoted(line.slice(i, end), surface, tokens);
    } else {
      pushToken(tokens, line.slice(i, end), kind, surface);
    }
    if (clearsCommand) {
      expectCommand = false;
    }
    i = end;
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

const buildPreClass = (surface: PealCodeSurface, className: string | undefined): string => {
  const extraTokens =
    className === undefined ? [] : className.split(/\s+/u).filter((token) => token.length > 0);
  const unprefixed = extraTokens.filter((token) => !token.includes(":"));
  const hasRadius = unprefixed.some((token) => token.startsWith("rounded"));
  const hasBorderZero = unprefixed.some((token) => token === "border-0" || token === "border-none");
  const hasBorderWidth =
    hasBorderZero ||
    unprefixed.some((token) => token === "border" || /^border-(?:2|4|8|\[)/u.test(token));
  const hasBorderColor =
    hasBorderZero ||
    unprefixed.some(
      (token) =>
        token.startsWith("border-") &&
        !/^border-(?:0|2|4|8|none|solid|dashed|dotted|double|hidden|collapse|separate|spacing-|x|y|t|r|b|l|s|e)/u.test(
          token,
        ),
    );
  const hasBg = unprefixed.some((token) => token.startsWith("bg-"));
  const hasAllPadding = unprefixed.some((token) => token.startsWith("p-"));
  const hasPaddingX = hasAllPadding || unprefixed.some((token) => /^p[xlrse]-/u.test(token));
  const hasPaddingY = hasAllPadding || unprefixed.some((token) => /^p[ytb]-/u.test(token));
  const hasTextSize = unprefixed.some((token) =>
    /^text-(?:xs|sm|base|lg|xl|\d+xl|\[)/u.test(token),
  );
  const hasTextColor = unprefixed.some(
    (token) =>
      token.startsWith("text-") &&
      !/^text-(?:xs|sm|base|lg|xl|\d+xl|left|center|right|justify|start|end|wrap|nowrap|balance|pretty|ellipsis|clip|\[)/u.test(
        token,
      ),
  );
  const isDarkSurface = surface === "dark";

  let paddingClass: string | false = false;

  if (!hasPaddingX && !hasPaddingY) {
    paddingClass = isDarkSurface ? "p-4" : "p-2.5";
  } else if (!hasPaddingX) {
    paddingClass = isDarkSurface ? "px-4" : "px-2.5";
  } else if (!hasPaddingY) {
    paddingClass = isDarkSurface ? "py-4" : "py-2.5";
  }

  return cx(
    "overflow-x-auto font-mono leading-relaxed focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
    !hasRadius && "rounded-lg",
    !hasBorderWidth && "border",
    !hasBorderColor && "border-border",
    !hasBg && (isDarkSurface ? "bg-gray-950" : "bg-background"),
    paddingClass,
    !hasTextSize && (isDarkSurface ? "text-xs" : "text-[11px]"),
    !hasTextColor && (isDarkSurface ? "text-gray-100" : "text-foreground"),
    className,
  );
};

/**
 * Pure Effect UI syntax-highlighted code block backed by a lightweight linear-time tokenizer.
 * Renders structured DOM token spans with zero raw HTML injection and full SSR/Light/Dark support.
 */
export const PealCodeBlock = <M>(h: Html.H<M>, options: PealCodeBlockOptions) => {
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
