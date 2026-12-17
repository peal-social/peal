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
  readonly embedded?: boolean;
  readonly lang: PealCodeLang;
  readonly rounded?: "md" | "lg";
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
    tokenCache.clear();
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

const buildPreClass = (
  surface: PealCodeSurface,
  embedded: boolean,
  rounded: "md" | "lg",
  className: string | undefined,
): string => {
  const isDarkSurface = surface === "dark";

  return cx(
    "overflow-x-auto font-mono leading-relaxed",
    embedded
      ? "border-0 bg-transparent p-0"
      : cx(
          rounded === "md" ? "rounded-md" : "rounded-lg",
          "border border-border",
          isDarkSurface ? "bg-zinc-950 p-4" : "bg-background p-2.5",
        ),
    isDarkSurface ? "text-xs text-zinc-100" : "text-[11px] text-foreground",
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
    .class(
      buildPreClass(surface, options.embedded === true, options.rounded ?? "lg", options.className),
    )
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
