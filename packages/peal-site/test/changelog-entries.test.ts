// Every changelog entry, as committed: in every language under the same
// name, with front matter the site and release.yml both read, and, in
// English, a post that X takes as one post once its link is appended.
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

import {
  defaultSite,
  entryFrontMatter,
  entryLink,
  entryName,
  fitsX,
  socialText,
} from "../src/changelog/entry.ts";
import { locales } from "../src/i18n/locales.ts";

const folder = fileURLToPath(
  new URL("../src/content/changelog", import.meta.url)
);

const filesIn = (locale: string): readonly string[] =>
  readdirSync(path.join(folder, locale)).toSorted();

const read = (locale: string, file: string) =>
  entryFrontMatter(readFileSync(path.join(folder, locale, file), "utf-8"));

const english = filesIn("en");

describe("changelog entries", () => {
  it("has at least one entry", () => {
    expect(english.length).toBeGreaterThan(0);
  });

  it("has every entry in every language, under the same name", () => {
    for (const locale of locales) {
      expect(filesIn(locale), locale).toStrictEqual(english);
    }
  });

  it("names each file by its day and a slug no other entry has", () => {
    const names = english.map((file) => entryName(file));

    expect(names, "a name is <YYYY-MM-DD>-<slug>.md").not.toContain(undefined);

    const slugs = names.map((name) => name?.slug);

    expect(new Set(slugs).size).toBe(slugs.length);
  });

  it("gives each its title, its day and a summary, the day the file's", () => {
    for (const locale of locales) {
      for (const file of filesIn(locale)) {
        const front = read(locale, file);

        expect(front, `${locale}/${file}`).toBeDefined();
        expect(front?.date, `${locale}/${file}`).toBe(entryName(file)?.date);
      }
    }
  });

  it("has its post in English only, short enough for X with its link", () => {
    for (const file of english) {
      const post = read("en", file)?.post;
      const slug = entryName(file)?.slug ?? "";

      expect(post, `en/${file} needs a post`).toBeDefined();
      expect(
        fitsX(socialText(post ?? "", entryLink(defaultSite, slug))),
        `en/${file}'s post and link are too long for X`
      ).toBe(true);
    }

    for (const locale of locales.filter((code) => code !== "en")) {
      for (const file of filesIn(locale)) {
        expect(read(locale, file)?.post, `${locale}/${file}`).toBeUndefined();
      }
    }
  });
});

describe("an entry's front matter", () => {
  it("is refused without its summary, or with a day that is not one", () => {
    expect(
      entryFrontMatter("---\ntitle: A title\ndate: 2026-11-29\n---\nBody")
    ).toBeUndefined();
    expect(
      entryFrontMatter(
        "---\ntitle: A title\ndate: 2026-02-30\nsummary: One line.\n---\n"
      )
    ).toBeUndefined();
    expect(entryFrontMatter("No front matter")).toBeUndefined();
  });

  it("takes a post and an image", () => {
    expect(
      entryFrontMatter(
        "---\ntitle: A title\ndate: 2026-11-29\nsummary: One line.\npost: Read it.\nimage: /changelog/a.png\n---\nBody"
      )
    ).toStrictEqual({
      date: "2026-11-29",
      image: "/changelog/a.png",
      post: "Read it.",
      summary: "One line.",
      title: "A title",
    });
  });

  it("refuses a post X would not take in one", () => {
    const link = entryLink(defaultSite, "a-slug");

    expect(fitsX(socialText("a".repeat(256), link))).toBe(true);
    expect(fitsX(socialText("a".repeat(257), link))).toBe(false);
  });
});
