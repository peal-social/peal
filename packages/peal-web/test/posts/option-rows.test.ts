import { describe, expect, it } from "@effect/vitest";
import type { Violation } from "peal-domain-publishing/Rules/Violation";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";

import {
  chosenOptionsCount,
  copiedOptions,
  copiesOptions,
  missingRequired,
  refusedChannelsOf,
} from "#posts/option-rows.ts";
import { initialValues } from "#posts/target-options.ts";

describe(copiesOptions, () => {
  it("gives a platform's options to its other channels", () => {
    expect(copiesOptions("instagram")).toBeTruthy();
    expect(copiesOptions("youtube")).toBeTruthy();
  });

  it("never TikTok's, which each creator's account limits", () => {
    expect(copiesOptions("tiktok")).toBeFalsy();
  });
});

describe(copiedOptions, () => {
  it("copies every field but those the account holds of its own", () => {
    expect(
      copiedOptions(
        "pinterest",
        { boardId: "board-a", link: "https://example.com/a", title: "A pin" },
        { boardId: "board-b", title: "Its own" }
      )
    ).toStrictEqual({
      boardId: "board-b",
      link: "https://example.com/a",
      title: "A pin",
    });
  });

  it("keeps a library file the other channel has", () => {
    expect(
      copiedOptions(
        "youtube",
        {
          ...initialValues("youtube"),
          thumbnailMediaId: "media-a",
          title: "T",
        },
        { ...initialValues("youtube"), thumbnailMediaId: "media-b" }
      )
    ).toMatchObject({ thumbnailMediaId: "media-b", title: "T" });
  });

  it("starts from a new channel's values when the other has none", () => {
    expect(
      copiedOptions("youtube", { madeForKids: false, title: "T" }, undefined)
    ).toMatchObject({ madeForKids: false, title: "T" });
  });
});

describe(chosenOptionsCount, () => {
  it("counts the fields holding something a new post does not start with", () => {
    expect(chosenOptionsCount("youtube", undefined)).toBe(0);
    expect(chosenOptionsCount("youtube", initialValues("youtube"))).toBe(0);
    expect(
      chosenOptionsCount("youtube", {
        ...initialValues("youtube"),
        madeForKids: false,
        title: "Field notes",
      })
    ).toBe(2);
  });

  it("leaves out a field emptied again", () => {
    expect(chosenOptionsCount("mastodon", { contentWarning: "" })).toBe(0);
  });
});

describe(missingRequired, () => {
  it("names the fields YouTube needs that are still empty", () => {
    expect(missingRequired("youtube", undefined, undefined)).toStrictEqual([
      "youtube.title",
      "youtube.madeForKids",
    ]);
    expect(
      missingRequired(
        "youtube",
        { ...initialValues("youtube"), madeForKids: false, title: "T" },
        undefined
      )
    ).toStrictEqual([]);
  });

  it("names Pinterest's board until one is chosen", () => {
    expect(missingRequired("pinterest", {}, undefined)).toStrictEqual([
      "pinterest.board",
    ]);
    expect(
      missingRequired("pinterest", { boardId: "board-a" }, undefined)
    ).toStrictEqual([]);
  });

  it("names nothing on a platform that needs nothing", () => {
    expect(missingRequired("mastodon", undefined, undefined)).toStrictEqual([]);
  });
});

describe(refusedChannelsOf, () => {
  const youtube = SocialAccountId.make("youtube-1");
  const pinterest = SocialAccountId.make("pinterest-1");

  const violations: readonly Violation[] = [
    {
      _tag: "optionMissing",
      field: "title",
      platform: "youtube",
      socialAccountId: youtube,
    },
    {
      _tag: "optionMissing",
      field: "madeForKids",
      platform: "youtube",
      socialAccountId: youtube,
    },
    {
      _tag: "optionInvalid",
      field: "link",
      platform: "pinterest",
      socialAccountId: pinterest,
    },
    {
      _tag: "empty",
      platform: "x",
      socialAccountId: SocialAccountId.make("x-1"),
    },
  ];

  it("names each channel whose options were refused, once", () => {
    expect(refusedChannelsOf(violations)).toStrictEqual([
      "youtube-1",
      "pinterest-1",
    ]);
  });

  it("names none without a violation of an option", () => {
    expect(refusedChannelsOf([])).toStrictEqual([]);
  });
});
