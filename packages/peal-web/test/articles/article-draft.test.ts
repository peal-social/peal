import { describe, expect, it } from "@effect/vitest";
import { DateTime, Exit, Option, Schema } from "effect";
import { Body } from "peal-domain-blogs/Article/Body";
import { TimeZone } from "peal-domain-blogs/Schedule/TimeZone";
import { MediaAssetId } from "peal-domain-shared/MediaAsset.id";

import type { Article } from "#articles/api.ts";
import {
  articleFailureOf,
  contentOf,
  draftOf,
  whenOf,
} from "#articles/article-draft.ts";

const body = Schema.decodeUnknownSync(Body)({
  content: [
    { content: [{ text: "Sow early.", type: "text" }], type: "paragraph" },
  ],
  type: "doc",
});

const article: Article = {
  change: null,
  content: {
    body,
    categories: ["Garden", "Vegetables"],
    coverId: MediaAssetId.make("asset_synthetic_c001"),
    excerpt: null,
    siteStatus: "future",
    tags: ["peas"],
    title: "Spring sowing",
  },
  id: "art_synthetic_f001",
  socialAccountId: "sa_synthetic_a003",
  status: {
    _tag: "Scheduled",
    schedule: {
      at: DateTime.makeUnsafe("2026-11-20T08:30:00Z"),
      timeZone: TimeZone.make("Europe/Paris"),
    },
    sendAt: DateTime.makeUnsafe("2026-11-20T08:30:00Z"),
  },
};

describe("an article's draft", () => {
  it("holds what the article says, its time on the reader's clock", () => {
    const draft = draftOf(article, "unused", "Europe/Paris");

    expect(draft.categories).toBe("Garden, Vegetables");
    expect(draft.time).toBe("2026-11-20T09:30");
    expect(draft.site).toBe(article.socialAccountId);
  });

  it("goes back as the model takes it: names split, an empty excerpt none", () => {
    const draft = {
      ...draftOf(article, "unused", "Europe/Paris"),
      excerpt: "  ",
      tags: " peas , , beans ",
    };

    expect(contentOf(draft)).toStrictEqual(
      Option.some({
        body,
        categories: ["Garden", "Vegetables"],
        coverId: article.content.coverId,
        excerpt: null,
        siteStatus: "future",
        tags: ["peas", "beans"],
        title: "Spring sowing",
      })
    );
  });

  it("refuses a body the model's allow-list does not take", () => {
    const draft = {
      ...draftOf(article, "unused", "Europe/Paris"),
      body: { content: [{ type: "table" }], type: "doc" },
    };

    expect(contentOf(draft)).toStrictEqual(Option.none());
  });

  it("sends at the wall-clock time in the zone, or now when none is given", () => {
    const draft = draftOf(article, "unused", "Europe/Paris");

    const when = whenOf(draft, "Europe/Paris");

    expect(
      when.pipe(
        Option.map((given) =>
          given._tag === "Instant" ? DateTime.formatIso(given.at) : given._tag
        )
      )
    ).toStrictEqual(Option.some("2026-11-20T08:30:00.000Z"));
    expect(
      whenOf({ ...draft, time: "" }, "Europe/Paris").pipe(
        Option.map(({ _tag }) => _tag)
      )
    ).toStrictEqual(Option.some("Now"));
    expect(whenOf(draft, "+01:00")).toStrictEqual(Option.none());
  });

  it("words the refusals it knows, the site's rules all at once, and the others as unknown", () => {
    expect(
      articleFailureOf(
        Exit.fail({
          _tag: "ArticleRejected",
          violations: [{ _tag: "titleMissing" }, { _tag: "timeInPast" }],
        })
      )
    ).toStrictEqual(
      Option.some({
        _tag: "violations",
        violations: ["titleMissing", "timeInPast"],
      })
    );
    expect(
      articleFailureOf(
        Exit.fail({ _tag: "MissingPermission", permission: "post:update" })
      )
    ).toStrictEqual(Option.some({ _tag: "error", key: "Forbidden" }));
    expect(articleFailureOf(Exit.fail({ _tag: "CallInFlight" }))).toStrictEqual(
      Option.some({ _tag: "error", key: "CallInFlight" })
    );
    expect(
      articleFailureOf(Exit.fail({ _tag: "SomethingElse" }))
    ).toStrictEqual(Option.some({ _tag: "error", key: "unknown" }));
    expect(articleFailureOf(Exit.succeed("done"))).toStrictEqual(Option.none());
  });
});
