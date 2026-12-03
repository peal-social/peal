import { describe, expect, it } from "@effect/vitest";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Schema from "effect/Schema";
import { MediaAssetId } from "peal-domain-shared/MediaAsset.id";
import { PostTargetId } from "peal-domain-shared/PostTarget.id";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { sha256 } from "../src/Post/Sha256.ts";
import { isRetryable, resultOf, type Target } from "../src/Post/Target.ts";
import { validateMediaFile } from "../src/Rules/Check.ts";
import { isTooLate, monthOf, scheduleOf } from "../src/Schedule/Schedule.ts";
import { TimeZone } from "../src/Schedule/TimeZone.ts";
import { fromWallClock } from "../src/Schedule/WallClock.ts";
import { nextAfter } from "../src/Send/Retries.ts";

const iso = (instant: DateTime.Utc) => DateTime.formatIso(instant);
const zone = (name: string) => TimeZone.make(name);

describe("wall-clock times", () => {
  it("an ordinary time is the instant its zone's offset gives", () => {
    expect(
      iso(
        fromWallClock(
          { year: 2026, month: 11, day: 30 },
          { hour: 9, minute: 30 },
          zone("Europe/Paris"),
        ),
      ),
    ).toBe("2026-11-30T08:30:00.000Z");
  });

  it("a skipped time moves to the moment the clocks jump, not by the gap's length", () => {
    expect(
      iso(
        fromWallClock(
          { year: 2026, month: 3, day: 29 },
          { hour: 2, minute: 30 },
          zone("Europe/Paris"),
        ),
      ),
    ).toBe("2026-03-29T01:00:00.000Z");
    expect(
      iso(
        fromWallClock(
          { year: 2026, month: 3, day: 8 },
          { hour: 2, minute: 15 },
          zone("America/New_York"),
        ),
      ),
    ).toBe("2026-03-08T07:00:00.000Z");
  });

  it("a repeated time is the first of the two", () => {
    expect(
      iso(
        fromWallClock(
          { year: 2026, month: 10, day: 25 },
          { hour: 2, minute: 30 },
          zone("Europe/Paris"),
        ),
      ),
    ).toBe("2026-10-25T00:30:00.000Z");
    expect(
      iso(
        fromWallClock(
          { year: 2026, month: 11, day: 1 },
          { hour: 1, minute: 30 },
          zone("America/New_York"),
        ),
      ),
    ).toBe("2026-11-01T05:30:00.000Z");
  });

  it("a zone whose clocks move by half an hour jumps where they do", () => {
    // Lord Howe Island moves from +10:30 to +11:00 at 02:00 on 4 October 2026.
    expect(
      iso(
        fromWallClock(
          { year: 2026, month: 10, day: 4 },
          { hour: 2, minute: 10 },
          zone("Australia/Lord_Howe"),
        ),
      ),
    ).toBe("2026-10-03T15:30:00.000Z");
  });

  it("a zone is an IANA name as written: offsets and misspellings are refused", () => {
    const isZone = Schema.is(TimeZone);
    expect(isZone("Europe/Paris")).toBe(true);
    expect(isZone("+01:00")).toBe(false);
    expect(isZone("EUROPE/PARIS")).toBe(false);
  });
});

describe("judging a time", () => {
  const now = DateTime.makeUnsafe("2026-11-30T09:00:00Z");
  const paris = zone("Europe/Paris");

  it("a time up to a minute ago is now; earlier is none", () => {
    expect(
      scheduleOf(
        { _tag: "Instant", at: DateTime.makeUnsafe("2026-11-30T08:59:00Z"), timeZone: paris },
        now,
      )?.at,
    ).toEqual(now);
    expect(
      scheduleOf(
        { _tag: "Instant", at: DateTime.makeUnsafe("2026-11-30T08:58:59Z"), timeZone: paris },
        now,
      ),
    ).toBeUndefined();
  });

  it("over an hour late is too late", () => {
    expect(isTooLate(now, DateTime.makeUnsafe("2026-11-30T10:00:00Z"))).toBe(false);
    expect(isTooLate(now, DateTime.makeUnsafe("2026-11-30T10:00:01Z"))).toBe(true);
  });

  it("the month is the UTC month", () => {
    expect(monthOf(DateTime.makeUnsafe("2026-11-30T23:30:00Z"))).toBe("2026-11");
    expect(monthOf(DateTime.makeUnsafe("2026-12-01T00:00:00Z"))).toBe("2026-12");
  });
});

describe("what follows a call", () => {
  const fresh = { rateLimited: 0, unavailable: 0, sinceDue: Duration.zero };
  const refused = (
    refusal:
      | "PlatformUnavailable"
      | "RateLimited"
      | "TokenExpired"
      | "MediaRejected"
      | "BadRequest",
    code: string | null = null,
    retryAfterMillis: number | null = null,
  ) => ({ _tag: "Refused", refusal, code, retryAfterMillis }) as const;

  it("an outage is tried after 1, 5, 15, 60 and 60 minutes, then fails as unavailable", () => {
    const waits = [0, 1, 2, 3, 4].map((unavailable) => {
      const next = nextAfter(refused("PlatformUnavailable"), { ...fresh, unavailable });
      return next._tag === "Retry" ? Duration.toMinutes(next.delay) : next._tag;
    });
    expect(waits).toEqual([1, 5, 15, 60, 60]);
    expect(nextAfter(refused("PlatformUnavailable"), { ...fresh, unavailable: 5 })).toEqual({
      _tag: "Failed",
      reason: "unavailable",
      code: null,
    });
  });

  it("an app refused for its billing waits every 30 minutes until a day past its time", () => {
    expect(
      nextAfter(refused("PlatformUnavailable", "creditsDepleted"), { ...fresh, unavailable: 9 }),
    ).toEqual({
      _tag: "Retry",
      delay: Duration.minutes(30),
    });
    expect(
      nextAfter(refused("PlatformUnavailable", "creditsDepleted"), {
        ...fresh,
        sinceDue: Duration.hours(23.6),
      }),
    ).toEqual({
      _tag: "Failed",
      reason: "appBillingLimit",
      code: "creditsDepleted",
    });
  });

  it("a rate limit waits as asked, between a second and six hours, eight attempts at most", () => {
    expect(nextAfter(refused("RateLimited", null, 10), fresh)).toEqual({
      _tag: "Retry",
      delay: Duration.seconds(1),
    });
    expect(nextAfter(refused("RateLimited", null, 86_400_000), fresh)).toEqual({
      _tag: "Retry",
      delay: Duration.hours(6),
    });
    expect(nextAfter(refused("RateLimited"), { ...fresh, rateLimited: 7 })).toEqual({
      _tag: "Failed",
      reason: "rateLimited",
      code: null,
    });
    expect(
      nextAfter(refused("RateLimited", "quotaExceeded"), { ...fresh, rateLimited: 7 }),
    ).toEqual({
      _tag: "Failed",
      reason: "quotaExceeded",
      code: "quotaExceeded",
    });
  });

  it("refusals that no wait fixes fail at once, each with its reason", () => {
    expect(nextAfter(refused("MediaRejected", "mediaUnavailable"), fresh)).toEqual({
      _tag: "Failed",
      reason: "mediaRemoved",
      code: "mediaUnavailable",
    });
    expect(nextAfter(refused("MediaRejected", "tooLarge"), fresh)).toEqual({
      _tag: "Failed",
      reason: "mediaRejected",
      code: "tooLarge",
    });
    expect(nextAfter(refused("BadRequest", "xThreadCut"), fresh)).toEqual({
      _tag: "Failed",
      reason: "xThreadCut",
      code: "xThreadCut",
    });
    expect(nextAfter(refused("BadRequest", "repliesNotAllowed"), fresh)).toEqual({
      _tag: "Failed",
      reason: "repliesNotAllowed",
      code: "repliesNotAllowed",
    });
    expect(nextAfter(refused("BadRequest", "anything"), fresh)).toEqual({
      _tag: "Failed",
      reason: "contentRejected",
      code: "anything",
    });
  });

  it("an unknown outcome is never tried again", () => {
    expect(nextAfter({ _tag: "Unknown", reason: "noResponse" }, fresh)).toEqual({
      _tag: "Unconfirmed",
      reason: "noResponse",
    });
  });
});

describe("targets", () => {
  const at = DateTime.makeUnsafe("2026-11-30T09:00:00Z");
  const target = (status: Target["status"], liveParts: Target["liveParts"] = []): Target => ({
    targetId: PostTargetId.make("t"),
    socialAccountId: SocialAccountId.make("a"),
    round: 1,
    liveParts,
    calls: [],
    dueAt: null,
    status,
  });
  const published = target({
    _tag: "Published",
    publishedAt: at,
    platformPostId: "p",
    permalink: null,
    keptPrivate: false,
    thumbnailNotSet: false,
  });
  const failed = (reason: "contentRejected" | "partsNotSent" | "repliesNotAllowed") =>
    target({ _tag: "Failed", failedAt: at, reason, code: null });
  const unconfirmed = target({ _tag: "Unconfirmed", attemptedAt: at, reason: "noResponse" });
  const cancelled = target({ _tag: "Cancelled", cancelledAt: at });

  it("one unconfirmed target makes the post unconfirmed; the rest add up", () => {
    expect(resultOf([published, unconfirmed])).toBe("unconfirmed");
    expect(resultOf([published, published])).toBe("published");
    expect(resultOf([published, failed("contentRejected")])).toBe("partiallyPublished");
    expect(resultOf([cancelled, cancelled])).toBe("cancelled");
    expect(resultOf([failed("contentRejected"), cancelled])).toBe("failed");
  });

  it("a target retried would stop where it did is not retried", () => {
    expect(isRetryable(failed("contentRejected"))).toBe(true);
    expect(isRetryable(unconfirmed)).toBe(true);
    expect(isRetryable(failed("partsNotSent"))).toBe(false);
    expect(isRetryable(failed("repliesNotAllowed"))).toBe(false);
    expect(isRetryable(published)).toBe(false);
    expect(
      isRetryable(
        target({ _tag: "Failed", failedAt: at, reason: "contentRejected", code: null }, [
          { index: 0, round: 1, platformPostId: null, permalink: null, publishedAt: at },
        ]),
      ),
    ).toBe(false);
  });
});

describe("media validation helper", () => {
  it("checks format, size, dimensions, duration and alt text per platform", () => {
    const okPng = {
      assetId: MediaAssetId.make("m-1"),
      type: "image/png" as const,
      byteSize: 100_000,
      width: 1080,
      height: 1080,
      durationMs: null,
    };
    expect(validateMediaFile("x", okPng)).toEqual([]);
    expect(validateMediaFile("bluesky", okPng)).toEqual([]);

    const huge = { ...okPng, byteSize: 50_000_000 };
    expect(validateMediaFile("bluesky", huge).map((v) => v._tag)).toContain("mediaTooLarge");

    const pdf = {
      assetId: MediaAssetId.make("m-2"),
      type: "application/pdf" as const,
      byteSize: 500_000,
      width: null,
      height: null,
      durationMs: null,
    };
    expect(validateMediaFile("x", pdf).map((v) => v._tag)).toContain("mediaTypeUnsupported");
    expect(validateMediaFile("linkedin", pdf)).toEqual([]);

    expect(
      validateMediaFile("x", okPng, { altText: "a".repeat(1500) }).map((v) => v._tag),
    ).toContain("altTextTooLong");
  });
});

describe("SHA-256", () => {
  it("matches the standard's test vectors", () => {
    expect(sha256("")).toBe("e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855");
    expect(sha256("abc")).toBe("ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
    expect(sha256("abcdbcdecdefdefgefghfghighijhijkijkljklmklmnlmnomnopnopq")).toBe(
      "248d6a61d20638b8e5c026930c3e6039a33ce45964ff2167f6ecedd419db06c1",
    );
    expect(sha256("a".repeat(1000))).toBe(
      "41edece42d63e8d9bf515a9ba6932e1c20cbc9f5a5d134645adb5db1b9737ea3",
    );
    // Hashed as UTF-8.
    expect(sha256("é")).toBe("4a99557e4033c3539de2eb65472017cad5f9557f7a0625a09f1c3f6e2ba69c4c");
  });
});
