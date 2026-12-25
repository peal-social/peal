import type { Html } from "effect/ui/html";
import { cx } from "../tokens/cx.ts";

/** Supported languages for the lightweight regex syntax highlighter in `@peal/ui`. */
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

// Regex patterns intentionally avoid lookbehind for older Safari compatibility.
const jsonPattern =
  /("(?:\\.|[^"\\])*"(?=\s*:))|("(?:\\.|[^"\\])*(?:"|\\?$))|((?:-\d+|\b\d+)(?:\.\d+)?(?:[eE][+-]?\d+)?\b|\b(?:true|false|null)\b)/gu;
const jsonKinds: readonly TokenKind[] = ["key", "string", "constant"];

const tomlSectionPattern = /^(\s*\[\[?)([^\]]+)(\]\]?)(.*)$/u;
const tomlSectionNamePattern = /([\w-]+)/gu;
const tomlSectionNameKinds: readonly TokenKind[] = ["entity"];
const tomlAssignPattern = /^([^#"'=]*=)(.*)$/u;
const tomlValuePattern =
  /(#.*$)|("(?:\\.|[^"\\])*(?:"|\\?$)|'[^']*'?)|((?:-\d+|\b\d+)(?:\.\d+)?(?:[eE][+-]?\d+)?\b|\b(?:true|false)\b)/gu;
const tomlValueKinds: readonly TokenKind[] = ["comment", "string", "constant"];

const bashVarPattern = /\$(?:[A-Za-z_]\w*|\{[^}]*\})/gu;
const bashTokenPattern =
  /(\s+)|(#.*$)|("(?:\\.|[^"\\])*(?:"|\\?$))|('[^']*'?)|(\\$)|(--?[A-Za-z0-9][\w=-]*)|(https?:\/\/[^\s"'\\]+|\b(?:GET|POST|PUT|PATCH|DELETE)\b)|([^\s"'\\]+|\\)/gu;

interface BashGroupRule {
  readonly clearsCommand: boolean;
  readonly group: number;
  readonly kind: TokenKind;
}

const bashGroupRules: readonly BashGroupRule[] = [
  { clearsCommand: false, group: 1, kind: "plain" },
  { clearsCommand: false, group: 2, kind: "comment" },
  { clearsCommand: true, group: 4, kind: "string" },
  { clearsCommand: false, group: 5, kind: "operator" },
  { clearsCommand: true, group: 6, kind: "constant" },
  { clearsCommand: true, group: 7, kind: "string" },
];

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

const tokenizeByRegex = (
  line: string,
  pattern: RegExp,
  kinds: readonly TokenKind[],
  surface: PealCodeSurface,
  tokens: HighlightedToken[],
): void => {
  let cursor = 0;

  for (const match of line.matchAll(pattern)) {
    const start = match.index;

    if (start > cursor) {
      pushToken(tokens, line.slice(cursor, start), "plain", surface);
    }

    const matchedKind = kinds.find((_, index) => match[index + 1] !== undefined) ?? "plain";
    pushToken(tokens, match[0], matchedKind, surface);
    cursor = start + match[0].length;
  }

  if (cursor < line.length) {
    pushToken(tokens, line.slice(cursor), "plain", surface);
  }
};

const tokenizeTomlLine = (line: string, surface: PealCodeSurface): readonly HighlightedToken[] => {
  const tokens: HighlightedToken[] = [];
  const section = tomlSectionPattern.exec(line);

  if (section !== null) {
    pushToken(tokens, section[1] ?? "", "plain", surface);
    tokenizeByRegex(
      section[2] ?? "",
      tomlSectionNamePattern,
      tomlSectionNameKinds,
      surface,
      tokens,
    );
    pushToken(tokens, section[3] ?? "", "plain", surface);
    tokenizeByRegex(section[4] ?? "", tomlValuePattern, tomlValueKinds, surface, tokens);
    return tokens;
  }

  const assign = tomlAssignPattern.exec(line);

  if (assign !== null) {
    pushToken(tokens, assign[1] ?? "", "plain", surface);
    tokenizeByRegex(assign[2] ?? "", tomlValuePattern, tomlValueKinds, surface, tokens);
    return tokens;
  }

  tokenizeByRegex(line, tomlValuePattern, tomlValueKinds, surface, tokens);
  return tokens;
};

const pushBashDoubleQuoted = (
  text: string,
  surface: PealCodeSurface,
  tokens: HighlightedToken[],
): void => {
  let cursor = 0;

  for (const match of text.matchAll(bashVarPattern)) {
    const start = match.index;

    if (start > cursor) {
      pushToken(tokens, text.slice(cursor, start), "string", surface);
    }

    pushToken(tokens, match[0], "plain", surface);
    cursor = start + match[0].length;
  }

  if (cursor < text.length) {
    pushToken(tokens, text.slice(cursor), "string", surface);
  }
};

const tokenizeBashLine = (
  line: string,
  isContinuation: boolean,
  surface: PealCodeSurface,
): readonly HighlightedToken[] => {
  const tokens: HighlightedToken[] = [];
  let expectCommand = !isContinuation;

  for (const match of line.matchAll(bashTokenPattern)) {
    const text = match[0];

    if (match[3] !== undefined) {
      pushBashDoubleQuoted(text, surface, tokens);
      expectCommand = false;
      continue;
    }

    const rule = bashGroupRules.find((candidate) => match[candidate.group] !== undefined);

    if (rule !== undefined) {
      pushToken(tokens, text, rule.kind, surface);
      if (rule.clearsCommand) {
        expectCommand = false;
      }
      continue;
    }

    pushToken(tokens, text, expectCommand ? "entity" : "plain", surface);
    expectCommand = false;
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
  json: (rawLines, surface) =>
    rawLines.map((line) => {
      const tokens: HighlightedToken[] = [];
      tokenizeByRegex(line, jsonPattern, jsonKinds, surface, tokens);
      return tokens;
    }),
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
    "overflow-x-auto font-mono leading-relaxed",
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
 * Pure Effect UI syntax-highlighted code block backed by a lightweight regex tokenizer.
 * Renders structured DOM token spans with zero raw HTML injection and full SSR/Light/Dark support.
 */
export const PealCodeBlock = <M>(h: Html.H<M>, options: PealCodeBlockOptions) => {
  const surface = options.surface ?? "dark";
  const lines = tokenizeCode(options.code, options.lang, surface);

  return h.pre
    .attrs({ "data-language": options.lang })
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
