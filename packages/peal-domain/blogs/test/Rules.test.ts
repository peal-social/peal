import { describe, expect, it } from "@effect/vitest";
import * as Duration from "effect/Duration";
import * as Schema from "effect/Schema";
import { MediaAssetId } from "peal-domain-shared/MediaAsset.id";
import { assetsOf, Body, bodyWithout, maxBodyDepth } from "../src/Article/Body.ts";
import { assetsShown } from "../src/Article/Content.ts";
import { hashnodeSlugOf, rulesOf } from "../src/Article/SiteRules.ts";
import { nextAfter, unavailableBackoff } from "../src/Send/Retries.ts";
import { cover, figure, illustrated } from "./fixtures.ts";

const decode = Schema.decodeUnknownExit(Body);

const linked = (href: string) => ({
  type: "doc",
  content: [
    {
      type: "paragraph",
      content: [{ type: "text", text: "a link", marks: [{ type: "link", attrs: { href } }] }],
    },
  ],
});

describe("an article's body", () => {
  it("takes links to a page or an address only", () => {
    expect(decode(linked("https://blog.example/a"))._tag).toBe("Success");
    expect(decode(linked("mailto:someone@example.com"))._tag).toBe("Success");
    expect(decode(linked("javascript:alert(1)"))._tag).toBe("Failure");
    expect(decode(linked("data:text/html,hi"))._tag).toBe("Failure");
  });

  it("refuses what the allow-list does not hold, and text a store would not keep", () => {
    expect(decode({ type: "doc", content: [{ type: "script", content: [] }] })._tag).toBe(
      "Failure",
    );
    expect(
      decode({
        type: "doc",
        content: [{ type: "paragraph", content: [{ type: "text", text: "\u0000" }] }],
      })._tag,
    ).toBe("Failure");
  });

  it("refuses a document nested deeper than an article may be", () => {
    let block: unknown = { type: "paragraph" };
    for (let depth = 0; depth < maxBodyDepth + 1; depth += 1)
      block = { type: "blockquote", content: [block] };
    expect(decode({ type: "doc", content: [block] })._tag).toBe("Failure");
  });

  it("names its cover, then its body's files, once each", () => {
    expect(assetsShown(illustrated)).toEqual([cover, figure]);
    expect(assetsShown({ ...illustrated, coverId: figure })).toEqual([figure]);
    expect(assetsOf(illustrated.body)).toEqual([figure]);
  });

  it("loses a file the library deleted, an empty paragraph where it was", () => {
    const body = bodyWithout(illustrated.body, figure);
    expect(body.content[1]).toEqual({ type: "paragraph" });
    expect(bodyWithout(illustrated.body, MediaAssetId.make("asset-other"))).toEqual(
      illustrated.body,
    );
  });
});

describe("what each site takes", () => {
  it("DEV takes four tags of letters and digits, Hashnode fifteen slugs, WordPress twenty names", () => {
    expect(rulesOf.devto.maxTags).toBe(4);
    expect(rulesOf.devto.takesTag("effect")).toBe(true);
    expect(rulesOf.devto.takesTag("two words")).toBe(false);
    expect(rulesOf.hashnode.maxTags).toBe(15);
    expect(rulesOf.hashnode.takesFuture).toBe(false);
    expect(rulesOf.wordpress.maxTags).toBe(20);
    expect(rulesOf.wordpressCom).toBe(rulesOf.wordpress);
  });

  it("a Hashnode slug keeps letters and digits, words by hyphens", () => {
    expect(hashnodeSlugOf("  Événement Rapide! ")).toBe("evenement-rapide");
  });
});

describe("what follows a call", () => {
  const context = { rateLimited: 0, unavailable: 0, sinceDue: Duration.zero };
  const unavailable = {
    _tag: "Refused",
    refusal: "PlatformUnavailable",
    code: null,
    retryAfterMillis: null,
  } as const;

  it("an outage is tried again after 1, 5 and 15 minutes, then an hour twice, then fails", () => {
    expect(unavailableBackoff.map(Duration.toMinutes)).toEqual([1, 5, 15, 60, 60]);
    expect(nextAfter(unavailable, { ...context, unavailable: 5 })).toEqual({
      _tag: "Failed",
      reason: "unavailable",
      code: null,
    });
  });

  it("a busy gate is asked again every minute, until a day past the article's time", () => {
    const busy = { ...unavailable, code: "siteBusy" } as const;
    expect(nextAfter(busy, { ...context, unavailable: 9 })).toEqual({
      _tag: "Retry",
      delay: Duration.minutes(1),
    });
    expect(nextAfter(busy, { ...context, sinceDue: Duration.days(1) })._tag).toBe("Failed");
  });

  it("a rate limit gives up after eight attempts", () => {
    const limited = {
      _tag: "Refused",
      refusal: "RateLimited",
      code: null,
      retryAfterMillis: 1000,
    } as const;
    expect(nextAfter(limited, { ...context, rateLimited: 7 })).toEqual({
      _tag: "Failed",
      reason: "rateLimited",
      code: null,
    });
  });
});
