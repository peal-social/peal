import { describe, expect, it } from "bun:test";
import {
  extractBlueskyFacets,
  hasXLink,
  maxPostTextLength,
  validatePostPart,
  xLinksIn,
} from "../src/PostText.ts";

// The work must grow with the text, not with its square. A scan that starts again at every
// character takes from one second to minutes on these, and a linear one a few milliseconds.
const budgetMs = 1000;

const fill = (unit: string, length: number): string =>
  unit.repeat(Math.ceil(length / unit.length)).slice(0, length);

const elapsedMs = (run: () => void): number => {
  const start = performance.now();
  run();

  return performance.now() - start;
};

const urlsIn = (text: string): readonly string[] => xLinksIn(text).map((link) => link.url);

describe("link detection on hostile text", () => {
  const length = maxPostTextLength * 4;

  it.each([
    ["a run of letters X takes before a link", `. ${fill("é", length)}`],
    ["labels joined by hyphens", `. ${fill("a-", length)}`],
    ["characters outside the Basic Multilingual Plane", `. ${fill("😀", length)}`],
    ["a chain where every domain follows an underscore", fill("a.comé_", length)],
    ["one long label", `${fill("漢", length)}.com`],
    ["one long label written as punycode", `xn--${fill("a", length)}漢.com`],
  ])("reads %s in linear time", (_name, text) => {
    expect(elapsedMs(() => xLinksIn(text))).toBeLessThan(budgetMs);
  });

  it("checks a longest post for every network that counts links", () => {
    const text = `. ${fill("é", maxPostTextLength - 2)}`;

    expect(
      elapsedMs(() => {
        validatePostPart("x", text, []);
        validatePostPart("threads", text, []);
        hasXLink(text);
      }),
    ).toBeLessThan(budgetMs);
  });

  it("finds Bluesky facets in linear time", () => {
    expect(elapsedMs(() => extractBlueskyFacets(fill("#a ", maxPostTextLength * 4)))).toBeLessThan(
      budgetMs,
    );
  });
});

describe("links X finds next to other characters", () => {
  it.each([
    ["é.com", ["é.com"]],
    ["éa.com", ["a.com"]],
    ["voir éa.com", ["éa.com"]],
    ["xa.com", ["xa.com"]],
    ["@a.com", []],
    ["a_b.com", []],
    ["a.comé_b.com", ["a.com"]],
    ["foo.bar.https://a.com/x", ["foo.bar", "https://a.com/x"]],
    ["foo.é😀HTTPS://a.com", ["HTTPS://a.com"]],
    ["xhttp://a.com", []],
    ["-http://a.com", ["http://a.com"]],
    ["https://漢字.com/a", ["https://漢字.com/a"]],
    [`https://${"漢".repeat(80)}.com`, []],
    [`${"a".repeat(63)}.com`, [`${"a".repeat(63)}.com`]],
    [`${"a".repeat(64)}.com`, []],
    ["https://a-.com b-.a.com", []],
    ["a.com, b.fr. c.zzz", ["a.com", "b.fr"]],
  ])("reads %j", (text, expected) => {
    expect(urlsIn(text)).toEqual(expected);
  });

  it("does not make a Bluesky tag from the fragment of a link", () => {
    const facets = extractBlueskyFacets("#one https://a.com/#two #three");

    expect(facets.map((facet) => facet.features[0]?.$type)).toEqual([
      "app.bsky.richtext.facet#tag",
      "app.bsky.richtext.facet#link",
      "app.bsky.richtext.facet#tag",
    ]);
  });
});
