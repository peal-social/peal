import { createHighlighterCoreSync } from "@shikijs/core";
import { createJavaScriptRegexEngine } from "@shikijs/engine-javascript";
import bash from "@shikijs/langs/bash";
import json from "@shikijs/langs/json";
import toml from "@shikijs/langs/toml";
import githubDarkDefault from "@shikijs/themes/github-dark-default";
import githubLightDefault from "@shikijs/themes/github-light-default";
import * as Predicate from "effect/Predicate";
import type { Html } from "effect/ui/html";
import { cx } from "../tokens/cx.ts";

/** Supported Shiki grammars bundled into `@peal/ui` via the zero-WASM JS regex engine. */
export type PealCodeLang = "json" | "toml" | "bash" | "text";

export type PealCodeSurface = "dark" | "adaptive";

export interface PealCodeBlockOptions {
  readonly className?: string;
  readonly code: string;
  readonly lang: PealCodeLang;
  readonly surface?: PealCodeSurface;
}

interface HighlightedToken {
  readonly content: string;
  readonly darkColor?: string | undefined;
  readonly fontStyle?: number | undefined;
  readonly lightColor?: string | undefined;
}

let cachedHighlighter: ReturnType<typeof createHighlighterCoreSync> | null = null;

const getHighlighter = () => {
  if (cachedHighlighter === null) {
    cachedHighlighter = createHighlighterCoreSync({
      engine: createJavaScriptRegexEngine(),
      langs: [json, toml, bash],
      themes: [githubDarkDefault, githubLightDefault],
    });
  }

  return cachedHighlighter;
};

const tokenCache = new Map<string, readonly (readonly HighlightedToken[])[]>();

const readStyleProp = (
  htmlStyle: string | Record<string, string> | undefined,
  key: string,
): string | undefined => {
  if (!Predicate.isObject(htmlStyle)) {
    return undefined;
  }

  return htmlStyle[key];
};

const tokenize = (
  code: string,
  lang: PealCodeLang,
  surface: PealCodeSurface,
): readonly (readonly HighlightedToken[])[] => {
  if (lang === "text") {
    return code.split("\n").map((line) => [{ content: line }]);
  }

  const cacheKey = `${surface}:${lang}:${code}`;
  const cached = tokenCache.get(cacheKey);

  if (cached !== undefined) {
    tokenCache.delete(cacheKey);
    tokenCache.set(cacheKey, cached);
    return cached;
  }

  let lines: readonly (readonly HighlightedToken[])[];

  if (surface === "adaptive") {
    const result = getHighlighter().codeToTokens(code, {
      lang,
      themes: {
        dark: "github-dark-default",
        light: "github-light-default",
      },
    });

    lines = result.tokens.map((line) =>
      line.map((token) => ({
        content: token.content,
        darkColor: readStyleProp(token.htmlStyle, "--shiki-dark"),
        fontStyle: token.fontStyle,
        lightColor: readStyleProp(token.htmlStyle, "color"),
      })),
    );
  } else {
    const result = getHighlighter().codeToTokens(code, {
      lang,
      theme: "github-dark-default",
    });

    lines = result.tokens.map((line) =>
      line.map((token) => ({
        content: token.content,
        darkColor: token.color,
        fontStyle: token.fontStyle,
      })),
    );
  }

  if (tokenCache.size >= 128) {
    const oldestKey = tokenCache.keys().next().value;
    if (oldestKey !== undefined) {
      tokenCache.delete(oldestKey);
    }
  }

  tokenCache.set(cacheKey, lines);

  return lines;
};

const fontStyleClass = (fontStyle: number | undefined): string => {
  if (fontStyle === undefined || fontStyle === 0) {
    return "";
  }

  const italic = (fontStyle & 1) !== 0;
  const bold = (fontStyle & 2) !== 0;
  const underline = (fontStyle & 4) !== 0;

  return cx(italic && "italic", bold && "font-semibold", underline && "underline");
};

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
 * Pure Effect UI syntax-highlighted code block powered by Shiki (`@shikijs/core` + JS regex engine).
 * Renders structured DOM token spans with zero raw HTML injection and full SSR/Light/Dark support.
 */
export const PealCodeBlock = <M>(h: Html.H<M>, options: PealCodeBlockOptions) => {
  const surface = options.surface ?? "dark";
  const lines = tokenize(options.code, options.lang, surface);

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
                    const styleCls = fontStyleClass(token.fontStyle);

                    if (surface === "adaptive") {
                      const vars = [
                        token.lightColor !== undefined ? `--shiki-light:${token.lightColor}` : "",
                        token.darkColor !== undefined ? `--shiki-dark:${token.darkColor}` : "",
                      ]
                        .filter((part) => part.length > 0)
                        .join(";");

                      return h.span
                        .key(`tok-${String(lineIndex)}-${String(tokenIndex)}`)
                        .attr("style", vars.length > 0 ? vars : undefined)
                        .class(
                          cx(
                            token.lightColor !== undefined && "text-[var(--shiki-light)]",
                            token.darkColor !== undefined && "dark:text-[var(--shiki-dark)]",
                            styleCls,
                          ),
                        )
                        .children(token.content);
                    }

                    return h.span
                      .key(`tok-${String(lineIndex)}-${String(tokenIndex)}`)
                      .attr(
                        "style",
                        token.darkColor !== undefined ? `color:${token.darkColor}` : undefined,
                      )
                      .class(styleCls)
                      .children(token.content);
                  }),
            ),
        ),
      ),
    );
};
