import { describe, expect, it } from "vitest";

import type { Shipped } from "../src/changelog/file.ts";
import {
  feedItems,
  feedSite,
  pageEntries,
  releasesHref,
  shippedIn,
} from "../src/changelog/page.ts";
import { messages } from "../src/i18n/messages.ts";

const entry = (id: string, title: string) => ({
  data: {
    date: new Date(`${id.slice(3, 13)}T00:00:00Z`),
    summary: `About ${title}.`,
    title,
  },
  id,
});

const entries = [
  entry("en/2026-11-20-older", "Older"),
  entry("fr/2026-11-20-older", "Plus ancienne"),
  entry("en/2026-11-29-newer", "Newer"),
  entry("fr/2026-11-29-newer", "Plus récente"),
];

const shipped: Shipped = {
  releases: [
    {
      commit: "1".repeat(40),
      date: "2026-11-21",
      highlights: [],
      tag: "v2026.11.21",
    },
    {
      commit: "0".repeat(40),
      date: "2026-11-20",
      highlights: ["older"],
      tag: "v2026.11.20",
    },
  ],
  repository: "peal-social/peal",
};

describe("the changelog page", () => {
  it("lists a language's entries newest first, with the release that shipped each", () => {
    const page = pageEntries(entries, "en", shipped);

    expect(page.map(({ release, slug }) => ({ release, slug }))).toEqual([
      { release: undefined, slug: "newer" },
      {
        release: {
          href: "https://github.com/peal-social/peal/releases/tag/v2026.11.20",
          tag: "v2026.11.20",
        },
        slug: "older",
      },
    ]);
    expect(page[0]?.day).toBe("29 November 2026");
    expect(page[0]?.date).toBe("2026-11-29");
  });

  it("writes the day in French, and keeps the anchors of the English page", () => {
    const page = pageEntries(entries, "fr", shipped);

    expect(page.map(({ entry: { data }, slug }) => [slug, data.title])).toEqual(
      [
        ["newer", "Plus récente"],
        ["older", "Plus ancienne"],
      ]
    );
    expect(page[0]?.day).toBe("29 novembre 2026");
  });

  it("links nothing to a release when none is known", () => {
    expect(
      pageEntries(entries, "en", {
        releases: [],
        repository: "peal-social/peal",
      }).map(({ release }) => release)
    ).toEqual([undefined, undefined]);
  });

  it("names the release in each language", () => {
    expect(shippedIn(messages("en").changelog.shipped, "v2026.11.20")).toBe(
      "Shipped in v2026.11.20"
    );
    expect(shippedIn(messages("fr").changelog.shipped, "v2026.11.20")).toBe(
      "Livrée dans v2026.11.20"
    );
    expect(releasesHref(shipped)).toBe(
      "https://github.com/peal-social/peal/releases"
    );
  });
});

describe("the changelog's feed", () => {
  it("gives each entry its anchor on the page in the feed's language", () => {
    const items = feedItems(
      pageEntries(entries, "fr", shipped),
      "/fr/changelog",
      ({ id }) => `<p>${id}</p>`
    );

    expect(items[0]).toEqual({
      content: "<p>fr/2026-11-29-newer</p>",
      description: "About Plus récente.",
      link: "/fr/changelog#newer",
      pubDate: new Date("2026-11-29T00:00:00Z"),
      title: "Plus récente",
    });
  });

  it("is absolute on the site's origin, or the development server's", () => {
    expect(feedSite(new URL("https://peal.example")).href).toBe(
      "https://peal.example/"
    );
    expect(feedSite(undefined).href).toBe("http://localhost:4321/");
  });
});
