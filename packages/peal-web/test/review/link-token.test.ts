import { describe, expect, it } from "@effect/vitest";
import { LinkId } from "peal-domain-publishing/Review/Link.id";

import {
  linkOfToken,
  reviewAddress,
  tokenOfFragment,
} from "#review/link-token.ts";

describe("a review link's token", () => {
  it("is what follows the # in its address", () => {
    expect(tokenOfFragment("#VSohJ3yZiv7FXmf-TgIfJpiYQJ_P")).toBe(
      "VSohJ3yZiv7FXmf-TgIfJpiYQJ_P"
    );
    expect(tokenOfFragment("#a%2Db")).toBe("a-b");
    expect(tokenOfFragment("")).toBe("");
  });

  it("is taken as it is when the address was cut short or mangled", () => {
    // A stray % is no address component: it opens nothing, and breaks
    // nothing.
    expect(tokenOfFragment("#VSohJ3%")).toBe("VSohJ3%");
    expect(tokenOfFragment("#%E0%A4%A")).toBe("%E0%A4%A");
  });

  it("opens the link its digest names, the only thing the model knows", () => {
    const linkId = linkOfToken("synthetic-token");

    expect(LinkId.make(linkId)).toBe(linkId);
    expect(linkId).toMatch(/^[\da-f]{64}$/u);
    expect(linkOfToken("synthetic-token")).toBe(linkId);
    expect(linkOfToken("another-synthetic-token")).not.toBe(linkId);
  });

  it("is handed out in the fragment of the review page, in the maker's language", () => {
    expect(reviewAddress("https://app.example.test", "en", "abc")).toBe(
      "https://app.example.test/review#abc"
    );
    expect(reviewAddress("https://app.example.test", "fr", "abc")).toBe(
      "https://app.example.test/fr/review#abc"
    );
  });
});
