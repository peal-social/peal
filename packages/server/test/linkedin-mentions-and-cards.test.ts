import { describe, expect, it } from "@effect/vitest";
import type { LinkedInOptions } from "@peal/shared/TargetOptions";
import * as Effect from "effect/Effect";
import { publishRecorded } from "./adapter-requests.ts";

const publish = (
  options: Omit<LinkedInOptions, "platform">,
  post: Partial<Parameters<typeof publishRecorded>[0]> = {},
) =>
  publishRecorded({ ...post, targetOptions: { ...options, platform: "linkedin" } }, () => ({
    body: "",
    headers: { "x-restli-id": "urn:li:share:1" },
    status: 201,
  }));

describe("LinkedIn mentions and link cards", () => {
  it.effect("links a page's name in the text, and still escapes the rest", () =>
    Effect.gen(function* () {
      const { sent } = yield* publish(
        { mentions: [{ name: "Northstar (Lyon)", urn: "urn:li:organization:1" }] },
        { text: "Brewed with @Northstar (Lyon) for @you [today]" },
      );

      expect(sent.map(({ fields }) => fields["commentary"])).toEqual([
        String.raw`Brewed with @[Northstar \(Lyon\)](urn:li:organization:1) for \@you \[today\]`,
      ]);
    }),
  );

  it.effect("shows a link as a card with its title and description", () =>
    Effect.gen(function* () {
      const { sent } = yield* publish({
        linkDescription: "Orange, clove and dark chocolate.",
        linkTitle: "Winter menu",
        linkUrl: "https://example.com/menu",
      });

      expect(sent[0]?.fields["content"]).toEqual({
        article: {
          description: "Orange, clove and dark chocolate.",
          source: "https://example.com/menu",
          title: "Winter menu",
        },
      });
    }),
  );

  it.effect("titles a card with the site's address when it has no title", () =>
    Effect.gen(function* () {
      const { sent } = yield* publish({ linkTitle: " ", linkUrl: "https://example.com/menu" });
      expect(sent[0]?.fields["content"]).toEqual({
        article: { source: "https://example.com/menu", title: "example.com" },
      });
    }),
  );

  it.effect("sends a plain post when none is set", () =>
    Effect.gen(function* () {
      const { result, sent } = yield* publish({});
      expect(sent[0]?.fields).toMatchObject({ commentary: "Synthetic post" });
      expect(sent[0]?.fields).not.toHaveProperty("content");
      expect(result).toMatchObject({ success: { externalPostId: "urn:li:share:1" } });
    }),
  );

  it.effect("refuses a card next to a file, and a mention the text doesn't have", () =>
    Effect.gen(function* () {
      const media = [
        { byteSize: 5, mimeType: "image/png", url: "https://cdn.peal.example/photo.png" },
      ];
      for (const refused of [
        yield* publish({ linkUrl: "https://example.com" }, { media }),
        yield* publish({ mentions: [{ name: "Northstar", urn: "urn:li:organization:1" }] }),
      ]) {
        expect(refused.result).toMatchObject({ failure: { kind: "content_rejected" } });
        expect(refused.sent).toEqual([]);
      }
    }),
  );
});
