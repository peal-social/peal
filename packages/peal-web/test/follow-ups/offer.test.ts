import { describe, expect, it } from "@effect/vitest";

import { carriedOf, followUpOfferOn, rulesOnShelf } from "#follow-ups/rules.ts";

// Synthetic ids only.

const live = (socialAccountId: string) => ({
  socialAccountId,
  status: { _tag: "Pending" as const },
});

describe("what a follow-up rule may send on a post", () => {
  const platforms = new Map([
    ["bluesky", "bluesky"],
    ["linkedin", "linkedin"],
    ["x", "x"],
  ]);

  const platformOf = (id: string) => platforms.get(id);

  it("offers what the platforms of its live targets carry", () => {
    expect(followUpOfferOn({ targets: [live("bluesky")] }, platformOf)).toBe(
      "both"
    );
    expect(followUpOfferOn({ targets: [live("x")] }, platformOf)).toBe(
      "comment"
    );
    expect(followUpOfferOn({ targets: [live("linkedin")] }, platformOf)).toBe(
      "none"
    );
  });

  it("offers both while it cannot tell a target's platform, as the model decides", () => {
    expect(followUpOfferOn({ targets: [live("unknown")] }, platformOf)).toBe(
      "both"
    );
  });
});

describe("what a rule does on each account it reaches", () => {
  const rule = { comment: "Thanks", repost: true };

  it("says what goes out, what was not asked, and why the rest does not", () => {
    expect(
      carriedOf(rule, {
        comment: true,
        platform: "x",
        repost: false,
        socialAccountId: "x",
      })
    ).toStrictEqual({ comment: "available", repost: "notBuilt" });
    expect(
      carriedOf(
        { comment: null, repost: true },
        {
          comment: false,
          platform: "linkedin",
          repost: false,
          socialAccountId: "linkedin",
        }
      )
    ).toStrictEqual({ comment: "notAsked", repost: "notAllowed" });
  });
});

describe("the rules the follow-ups page lists", () => {
  it("lists those that go on, then those that ended", () => {
    expect(
      rulesOnShelf({ endedFollowUpRule: ["r-2"], followUpRule: ["r-1"] })
    ).toStrictEqual(["r-1", "r-2"]);
    expect(rulesOnShelf(null)).toStrictEqual([]);
  });
});
