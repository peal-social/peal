import { describe, expect, it } from "@effect/vitest";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import { keywordProblemOf, keywordsOf, matches } from "../src/Automation/Keywords.ts";
import { pickVariation, renderTemplate } from "../src/Automation/Template.ts";
import { webAddress } from "../src/Comment/Reply.ts";
import { automationAllowed, boundsKeeping } from "../src/Platform.ts";
import { intervalOf } from "../src/Thread/Cadence.ts";

describe("keywords", () => {
  it("are folded, trimmed and kept once, in the order given", () => {
    expect(keywordsOf(["  Prix ", "PRIX", "Ça   coûte", ""])).toEqual(["prix", "ca coute"]);
  });

  it("match as whole words, accents and case aside", () => {
    expect(matches(["prix"], "Quel est le PRIX ?")).toBe(true);
    expect(matches(["prix"], "Quels prixfixes")).toBe(false);
    expect(matches(["ca coute"], "Ça coûte combien ?")).toBe(true);
    expect(matches(["price"], "")).toBe(false);
  });

  it("support contains, exact, and empty catch-all match modes", () => {
    expect(matches(["prix"], "Quels prixfixes", "contains")).toBe(true);
    expect(matches(["prix"], "Bonjour", "contains")).toBe(false);
    expect(matches(["ca coute"], "  Ça   coûte  ", "exact")).toBe(true);
    expect(matches(["ca coute"], "Ça coûte combien ?", "exact")).toBe(false);
    expect(matches([], "Literally anything", "word")).toBe(true);
    expect(matches([], "", "exact")).toBe(true);
  });

  it("say what is wrong with them", () => {
    expect(keywordProblemOf([])).toBe("none");
    expect(keywordProblemOf([], { allowEmpty: true, rawCount: 0 })).toBe(undefined);
    expect(keywordProblemOf([], { allowEmpty: true, rawCount: 2 })).toBe("none");
    expect(keywordProblemOf(Array.from({ length: 11 }, (_, i) => `w${i}`))).toBe("tooMany");
    expect(keywordProblemOf(["x".repeat(61)])).toBe("tooLong");
    expect(keywordProblemOf(["price"])).toBe(undefined);
  });
});

describe("template interpolation and variation picking", () => {
  it("interpolates first_name, name, and username safely at send time", () => {
    const author = {
      platformId: "ig-user-1",
      handle: "@camille_r",
      displayName: "Camille Rivera",
    };
    expect(renderTemplate("Hey {{first_name}} ({{name}}, @{{ username }})!", author)).toBe(
      "Hey Camille (Camille Rivera, @camille_r)!",
    );
    expect(renderTemplate("Hi {{FIRST_NAME}}, {{unknown}} stays literal", author)).toBe(
      "Hi Camille, {{unknown}} stays literal",
    );
  });

  it("falls back to handle when displayName is null and cleans whitespace when author is null", () => {
    expect(
      renderTemplate("Hey {{first_name}}!", {
        platformId: "ig-user-2",
        handle: "@sam_dev",
        displayName: null,
      }),
    ).toBe("Hey sam_dev!");
    expect(renderTemplate("Hey {{first_name}}, check your DMs!", null)).toBe(
      "Hey, check your DMs!",
    );
    expect(renderTemplate("Hello {{name}}!\nLine 2", null)).toBe("Hello!\nLine 2");
  });

  it("picks variations deterministically per comment seed", () => {
    const variations = ["Sent you a DM!", "Check your inbox!", "Just messaged you!"];
    const first = pickVariation(variations, "comment-abc");
    expect(variations).toContain(first);
    expect(pickVariation(variations, "comment-abc")).toBe(first);
    const chosen = new Set(
      Array.from({ length: 20 }, (_, i) => pickVariation(variations, `comment-${i}`)),
    );
    expect(chosen.size).toBeGreaterThan(1);
  });
});

describe("the reading cadence", () => {
  const live = DateTime.makeUnsafe("2026-11-30T12:00:00Z");
  const after = (hours: number) => DateTime.add(live, { hours });
  it("is every sweep for a day, hourly for a week, then every six hours", () => {
    expect(Duration.toMinutes(intervalOf(live, after(23)))).toBe(10);
    expect(Duration.toMinutes(intervalOf(live, after(24)))).toBe(60);
    expect(Duration.toMinutes(intervalOf(live, after(24 * 7)))).toBe(360);
  });
});

describe("platforms", () => {
  it("let automations answer only where their rules allow it", () => {
    for (const platform of [
      "instagram",
      "facebook",
      "mastodon",
      "tiktok",
      "threads",
      "linkedin",
      "youtube",
    ] as const) {
      expect(automationAllowed(platform)).toBe(true);
    }
    for (const platform of ["bluesky", "x"] as const) {
      expect(automationAllowed(platform)).toBe(false);
    }
  });

  it("bound keeping on YouTube and LinkedIn only", () => {
    expect(boundsKeeping("youtube")).toBe(true);
    expect(boundsKeeping("linkedin")).toBe(true);
    expect(boundsKeeping("mastodon")).toBe(false);
  });
});

describe("permalinks", () => {
  it("are kept only when they are web addresses", () => {
    expect(webAddress("https://social.example/@peal/1")).toBe("https://social.example/@peal/1");
    expect(webAddress("javascript:alert(1)")).toBe(null);
    expect(webAddress(null)).toBe(null);
  });
});
