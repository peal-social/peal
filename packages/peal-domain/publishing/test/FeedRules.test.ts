import { describe, expect, it } from "@effect/vitest";
import * as DateTime from "effect/DateTime";
import { addressProblem, hostOf, isLocalHost, keptAddress } from "../src/Feeds/Address.ts";
import type { Entry } from "../src/Feeds/Entry.ts";
import { afterFailure, newItems } from "../src/Feeds/FeedState.ts";
import { templateProblem, writtenFrom } from "../src/Feeds/Template.ts";

// Synthetic addresses and text only.

const at = (iso: string) => DateTime.makeUnsafe(iso);
const entry = (digest: string, over: Partial<Entry> = {}): Entry => ({
  digest,
  title: null,
  link: null,
  summary: null,
  picture: null,
  publishedAt: null,
  ...over,
});

describe("a feed's address", () => {
  it("is an HTTPS address of a public host, on the default port, without credentials", () => {
    expect(addressProblem("https://blog.example.org/feed.xml")).toBeUndefined();
    expect(addressProblem("https://blog.example.org:8443/feed.xml")).toBe("notHttps");
    expect(addressProblem("ftp://blog.example.org/feed.xml")).toBe("notHttps");
    expect(addressProblem("https://:synthetic@blog.example.org/")).toBe("credentials");
    expect(addressProblem(`https://blog.example.org/${"a".repeat(2050)}`)).toBe("malformed");
  });

  it("names no host of the server's own network, as its text says it", () => {
    for (const host of [
      "127.0.0.1",
      "10.1.2.3",
      "172.16.0.1",
      "192.168.0.1",
      "169.254.169.254",
      "100.64.0.1",
      "0.0.0.0",
      "[::1]",
      "[fd00::1]",
      "[fe80::1]",
      "[::ffff:127.0.0.1]",
      "localhost",
      "printer.local",
      "intranet",
    ]) {
      expect(addressProblem(`https://${host}/feed.xml`)).toBe("notPublic");
    }
    // The URL parser writes a number as the address it is: 2130706433 is 127.0.0.1.
    expect(addressProblem("https://2130706433/feed.xml")).toBe("notPublic");
    expect(isLocalHost("93.184.215.14")).toBe(false);
    expect(isLocalHost("[2606:4700::1]")).toBe(false);
  });

  it("is kept without its fragment, and logged by its host alone", () => {
    expect(keptAddress(" https://blog.example.org/feed.xml?token=synthetic#top ")).toBe(
      "https://blog.example.org/feed.xml?token=synthetic",
    );
    expect(hostOf("https://blog.example.org/feed.xml?token=synthetic")).toBe("blog.example.org");
  });
});

describe("a feed's template", () => {
  it("names title, link and summary only, says something, and fits a post filled", () => {
    expect(templateProblem("{title}\r\n{link}")).toBeUndefined();
    expect(templateProblem("{title} {author}")).toEqual({
      reason: "unknownPlaceholder",
      placeholder: "author",
    });
    expect(templateProblem(" ")).toEqual({ reason: "empty" });
    expect(templateProblem("x".repeat(1001))).toEqual({ reason: "tooLong" });
    expect(templateProblem("{ not a placeholder }")).toBeUndefined();
  });

  it("writes a post leaving no gap where an item says nothing", () => {
    expect(
      writtenFrom(
        "{title}\n\n{summary}\n\n{link}",
        entry("a", { title: "Title", link: "https://example.org/a" }),
      ),
    ).toBe("Title\n\nhttps://example.org/a");
    expect(writtenFrom("{summary}", entry("a"))).toBeUndefined();
  });
});

describe("which items become posts", () => {
  const since = at("2026-11-30T08:00:00Z");

  it("the new ones, oldest first, three a read, and no more than the day leaves", () => {
    const items = ["e", "d", "c", "b", "a"].map((digest) => entry(digest));
    const run = newItems(items, ["a"], since, 0);
    expect(run.make.map((item) => item.digest)).toEqual(["b", "c", "d"]);
    expect(run.tooMany.map((item) => item.digest)).toEqual(["e"]);
    expect(newItems(items, [], since, 12).make).toEqual([]);
  });

  it("by date when every item has one; never one dated before the feed was added; each digest once", () => {
    const items = [
      entry("late", { publishedAt: at("2026-11-30T10:00:00Z") }),
      entry("early", { publishedAt: at("2026-11-30T09:00:00Z") }),
      entry("before", { publishedAt: at("2026-11-29T09:00:00Z") }),
      entry("early", { publishedAt: at("2026-11-30T09:00:00Z") }),
    ];
    expect(newItems(items, [], since, 0).make.map((item) => item.digest)).toEqual([
      "early",
      "late",
    ]);
  });
});

describe("after a failed read", () => {
  const now = at("2026-11-30T09:00:00Z");

  it("waits as long as it has failed, an hour to a day, or the host's wait, ten minutes to a day", () => {
    expect(afterFailure(at("2026-11-30T05:00:00Z"), "timeout", null, now)).toEqual({
      _tag: "Wait",
      until: at("2026-11-30T13:00:00Z"),
    });
    expect(afterFailure(at("2026-11-27T09:00:00Z"), "timeout", null, now)).toEqual({
      _tag: "Wait",
      until: at("2026-12-01T09:00:00Z"),
    });
    expect(afterFailure(now, "rateLimited", 172_800_000, now)).toEqual({
      _tag: "Wait",
      until: at("2026-12-01T09:00:00Z"),
    });
  });

  it("stops at once when gone, and after seven days of failing", () => {
    expect(afterFailure(now, "gone", null, now)).toEqual({ _tag: "Stop", reason: "gone" });
    expect(afterFailure(at("2026-11-23T09:00:00Z"), "serverError", null, now)).toEqual({
      _tag: "Stop",
      reason: "unreachable",
    });
    expect(afterFailure(at("2026-11-23T09:00:00Z"), "tooLarge", null, now)).toEqual({
      _tag: "Stop",
      reason: "notAFeed",
    });
  });
});
