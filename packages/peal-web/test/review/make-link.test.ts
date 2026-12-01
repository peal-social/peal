import { describe, expect, it } from "@effect/vitest";
import { DateTime, Option, Schema } from "effect";
import { linkIdOf } from "peal-domain-publishing/Review/Link.id";

import { MadeLinkSchema, reviewLinkPath } from "#review/make-link.ts";

const madeLinkOf = Schema.decodeUnknownOption(MadeLinkSchema);

// The server draws a review link's token and answers it once; the browser
// only reads that answer.

const token = "c3ludGhldGljLXJldmlldy1saW5rLXRva2VuLTAwMDA";

describe("a review link the server made", () => {
  it("is asked of the server's own route", () => {
    expect(reviewLinkPath).toBe("/api/review-links");
  });

  it("is read from the answer: the token once, its digest and its end", () => {
    const made = Option.getOrThrow(
      madeLinkOf({
        expiresAt: "2026-12-15T10:00:00.000Z",
        linkId: linkIdOf(token),
        token,
      })
    );

    expect(made.token).toBe(token);
    expect(made.linkId).toBe(linkIdOf(token));
    expect(DateTime.toEpochMillis(made.expiresAt)).toBe(
      Date.parse("2026-12-15T10:00:00.000Z")
    );
  });

  it("is refused when the digest is not the token's, or a field is missing", () => {
    expect(
      madeLinkOf({
        expiresAt: "2026-12-15T10:00:00.000Z",
        linkId: linkIdOf("another-synthetic-token"),
        token,
      })
    ).toStrictEqual(Option.none());
    expect(madeLinkOf({ linkId: linkIdOf(token), token })).toStrictEqual(
      Option.none()
    );
  });
});
