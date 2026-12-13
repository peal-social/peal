import { assert, describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { linksToShorten, withShortLinks } from "peal-domain-publishing/Rules/ShortLinks";
import { PostId } from "peal-domain-shared/Post.id";
import { PostTargetId } from "peal-domain-shared/PostTarget.id";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { Shortener, ShortenerLive } from "../src/Publishing/ShortenedText.ts";

const addresses = { base: base.href, codeLength: 7 };
import { code1, code2 } from "./fixtures.ts";
import { base, inWorld } from "./support.ts";

// Synthetic addresses and ids only.

const long = "https://example.com/a/very/long/path/that/a/short/address/beats";
const other = "https://example.org/another/long/path/worth/shortening/today";

describe("which links go out shortened", () => {
  it("takes written links longer than a short address, once per address, every place kept", () => {
    const text = `Read ${long} and ${other}, then ${long} again. Also example.com/bare and https://ex.co/a`;
    const links = linksToShorten(text, "mastodon", addresses);
    expect(links.map((link) => link.address)).toEqual([long, other]);
    expect(links[0]?.places).toHaveLength(2);
  });

  it("leaves Pinterest's, Instagram's and TikTok's links as written, and a platform's own pages", () => {
    expect(linksToShorten(`See ${long}`, "pinterest", addresses)).toEqual([]);
    expect(linksToShorten(`See ${long}`, "tiktok", addresses)).toEqual([]);
    expect(
      linksToShorten(
        "Watch https://www.youtube.com/watch?v=synthetic-video-id-long",
        "youtube",
        addresses,
      ),
    ).toEqual([]);
  });

  it("replaces from the end, and never with something longer", () => {
    const text = `A ${long} B ${long}`;
    const [link] = linksToShorten(text, "x", addresses);
    assert(link !== undefined);
    expect(withShortLinks(text, [{ ...link, shortUrl: "https://peal.test/l/Abc1234" }])).toBe(
      "A https://peal.test/l/Abc1234 B https://peal.test/l/Abc1234",
    );
    expect(withShortLinks(text, [{ ...link, shortUrl: `${long}/even/longer` }])).toBe(text);
  });
});

describe("the shortener at send", () => {
  const part = {
    workspaceId: WorkspaceId.make("ws-short"),
    socialAccountId: SocialAccountId.make("social-account-short"),
    postId: PostId.make("post-short"),
    targetId: PostTargetId.make("post-short/social-account-short"),
    part: 0,
    platform: "mastodon",
  };

  it.effect("gives each address the part's code, the same on every run", () =>
    Effect.gen(function* () {
      const shortener = yield* Shortener;
      const text = `Read ${long} and ${other}`;
      const sent = yield* shortener.shorten({ ...part, text });
      expect(sent).toBe(`Read ${base.href}${code1} and ${base.href}${code2}`);
      const again = yield* shortener.shorten({ ...part, text });
      expect(again).toBe(sent);
    }).pipe(Effect.provide(Layer.fresh(ShortenerLive)), inWorld([code1, code2, code2])),
  );

  it.effect("sends the text as written without a base", () =>
    Effect.gen(function* () {
      const shortener = yield* Shortener;
      const shortened = yield* shortener.shorten({ ...part, text: `Read ${long}` });
      expect(shortened).toBe(`Read ${long}`);
    }).pipe(Effect.provide(Layer.fresh(ShortenerLive)), inWorld([code1], {}, false)),
  );
});
