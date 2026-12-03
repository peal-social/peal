import { describe, expect, it } from "@effect/vitest";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import { keywordProblemOf, keywordsOf, matches } from "../src/Automation/Keywords.ts";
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

  it("say what is wrong with them", () => {
    expect(keywordProblemOf([])).toBe("none");
    expect(keywordProblemOf(Array.from({ length: 11 }, (_, i) => `w${i}`))).toBe("tooMany");
    expect(keywordProblemOf(["x".repeat(61)])).toBe("tooLong");
    expect(keywordProblemOf(["price"])).toBe(undefined);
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
    expect(automationAllowed("mastodon")).toBe(true);
    expect(automationAllowed("instagram")).toBe(true);
    for (const platform of ["bluesky", "x", "linkedin", "youtube"] as const)
      expect(automationAllowed(platform)).toBe(false);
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
