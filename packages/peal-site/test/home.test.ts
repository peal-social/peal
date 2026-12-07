// The home page links only to docs pages that exist in every language, and
// its mocks count their texts as the contract does.
import { existsSync } from "node:fs";
import path from "node:path";

import { codeBlockParts } from "peal-ui/effect/site-static";
import { describe, expect, it } from "vitest";

import { homeCode } from "../src/code/home-code.ts";
import {
  cliRequest,
  publishResponse,
  publishSnippets,
  webhookPayload,
} from "../src/code/snippets.ts";
import {
  apiCode,
  apiRows,
  clientIcons,
  heroCode,
  heroTabs,
  studioBento,
} from "../src/home.ts";
import type { HomeSettings } from "../src/home.ts";
import { defaultLocale, locales } from "../src/i18n/locales.ts";
import type { Locale } from "../src/i18n/locales.ts";
import { messages } from "../src/i18n/messages.ts";

const docsRoot = path.join(import.meta.dirname, "../../peal-docs/docs");

const docsBase = "https://docs.test/";

const settings: HomeSettings = {
  app: (page) => `https://app.test/${page}`,
  docs: (page) => `${docsBase}${page}`,
  pulls: [],
  stars: undefined,
};

const code = await homeCode();

// The bytes of JSON the home page's islands may take for the hero and the
// code blocks, mostly the languages' marks (37 KB): the code itself crosses
// once, as static HTML in the slots. With the code in props, it took 90 KB.
const propsBudget = 40_000;

const pageExists = (locale: Locale, page: string) => {
  const folder =
    locale === defaultLocale ? docsRoot : path.join(docsRoot, locale);

  const [file = ""] = page.split("#");

  return (
    existsSync(path.join(folder, `${file}.mdx`)) ||
    existsSync(path.join(folder, file, "index.mdx"))
  );
};

/** Every docs page the hero, the bento and the rows link to. */
const docsPages = (locale: Locale) => {
  const t = messages(locale).home;
  const tabs = heroTabs(locale, messages(locale), settings);
  const bento = studioBento(locale, t, settings);
  const rows = apiRows(t, settings);

  return [
    ...tabs.flatMap((tab) => tab.chips.map((chip) => chip.href)),
    ...bento.cards.flatMap((card) =>
      card.link === undefined ? [] : [card.link.href]
    ),
    ...bento.tiles.flatMap((tile) =>
      tile.href === undefined ? [] : [tile.href]
    ),
    ...rows.flatMap((row) => (row.link === undefined ? [] : [row.link.href])),
  ].flatMap((href) =>
    href.startsWith(docsBase) ? [href.slice(docsBase.length)] : []
  );
};

describe("the home page", () => {
  it.each(locales)("links to docs pages that exist in %s", (locale) => {
    const pages = docsPages(locale);

    expect(pages.length).toBeGreaterThan(15);

    for (const page of pages) {
      expect(pageExists(locale, page), page).toBe(true);
    }
  });

  it.each(locales)(
    "keeps the code out of its islands' props in %s",
    (locale) => {
      const t = messages(locale).home;

      // What the hero stage and each code block's island serialise.
      const props = JSON.stringify([
        heroTabs(locale, messages(locale), settings),
        codeBlockParts(heroCode(t, code)).props,
        ...Object.values(apiCode(t, code)).map(
          (block) => codeBlockParts(block).props
        ),
      ]);

      for (const snippet of [
        cliRequest,
        publishResponse,
        webhookPayload,
        ...Object.values(publishSnippets).map((sample) => sample.code),
      ]) {
        // Its longest line, as JSON would write it.
        const [line = ""] = snippet
          .split("\n")
          .map((text) => text.trim())
          .toSorted((a, b) => b.length - a.length);

        expect(props).not.toContain(JSON.stringify(line).slice(1, -1));
      }

      // The languages' names and marks, and the stage's composer.
      expect(props.length).toBeLessThan(propsBudget);
    }
  );
});

describe("the hero's Connect menu", () => {
  it.each(clientIcons)("serves %s, an icon it names", (icon) => {
    expect(existsSync(path.join(import.meta.dirname, "../public", icon))).toBe(
      true
    );
  });
});
