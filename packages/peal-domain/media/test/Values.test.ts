import { describe, expect, it } from "@effect/vitest";
import { contentTypeOf } from "../src/Asset/Format.ts";
import { isKeySafe } from "../src/Asset/Key.ts";
import { maxParts, partsOf, planOf } from "../src/Asset/Plan.ts";
import { isFinal } from "../src/Asset/State.ts";
import { altTextOf, fileNameOf } from "../src/Asset/Text.ts";

const mebibyte = 1024 * 1024;

describe("planOf", () => {
  it("sends up to 16 MiB in one request, and parts of 8 MiB above", () => {
    expect(planOf(16 * mebibyte)).toStrictEqual({ _tag: "Single" });
    expect(planOf(16 * mebibyte + 1)).toStrictEqual({
      _tag: "Multipart",
      partSize: 8 * mebibyte,
      parts: 3,
    });
    expect(planOf(1024 * mebibyte)).toStrictEqual({
      _tag: "Multipart",
      partSize: 8 * mebibyte,
      parts: 128,
    });
  });

  it("grows the parts by whole mebibytes past what the bucket takes", () => {
    const plan = planOf(100_000 * mebibyte);
    expect(plan).toStrictEqual({ _tag: "Multipart", partSize: 10 * mebibyte, parts: 10_000 });
    expect(plan._tag === "Multipart" && plan.parts <= maxParts).toBe(true);
  });

  it("splits a file into parts of the size given, the last one shorter", () => {
    expect(partsOf(17, 8)).toStrictEqual([
      { partNumber: 1, byteSize: 8 },
      { partNumber: 2, byteSize: 8 },
      { partNumber: 3, byteSize: 1 },
    ]);
  });
});

describe("contentTypeOf", () => {
  it("reads a type as browsers name it, and refuses one Peal does not store", () => {
    expect(contentTypeOf("Image/JPEG; charset=binary")).toBe("image/jpeg");
    expect(contentTypeOf("audio/wav")).toBe("audio/wav");
    expect(contentTypeOf("image/heic")).toBeUndefined();
    expect(contentTypeOf("")).toBeUndefined();
  });
});

describe("isKeySafe", () => {
  it("takes ids that cannot leave the workspace's folder", () => {
    expect(isKeySafe("0195f1a2-0000-7000-8000-000000000001")).toBe(true);
    expect(isKeySafe("../other")).toBe(false);
    expect(isKeySafe("a/b")).toBe(false);
    expect(isKeySafe("a.png")).toBe(false);
    expect(isKeySafe("")).toBe(false);
    expect(isKeySafe("a".repeat(129))).toBe(false);
  });
});

describe("fileNameOf", () => {
  it("keeps the last segment of a path, composed, on one line, without what shows nothing", () => {
    expect(fileNameOf("C:\\Users\\sam\\cat.png")).toBe("cat.png");
    expect(fileNameOf("/home/sam/photos/cat.png")).toBe("cat.png");
    expect(fileNameOf("cafe\u0301\u200B.png")).toBe("café.png");
    expect(fileNameOf("two\nlines.png")).toBe("two lines.png");
    expect(fileNameOf(`${"a".repeat(300)}.png`)).toHaveLength(255);
  });

  it("is null when nothing is left", () => {
    expect(fileNameOf("photos/")).toBeNull();
    expect(fileNameOf("\u200B\u200D")).toBeNull();
    expect(fileNameOf("..")).toBeNull();
  });
});

describe("altTextOf", () => {
  it("composes and trims, and is null when nothing is left", () => {
    expect(altTextOf("  A cafe\u0301  ")).toBe("A café");
    expect(altTextOf("   ")).toBeNull();
  });
});

describe("isFinal", () => {
  it("gives up on what probing again cannot change", () => {
    expect(isFinal("image", "unreadable", 1)).toBe(true);
    expect(isFinal("document", "unreadable", 1)).toBe(true);
    expect(isFinal("video", "unreadable", 2)).toBe(false);
    expect(isFinal("video", "unreadable", 3)).toBe(true);
    expect(isFinal("video", "tooLarge", 0)).toBe(true);
    expect(isFinal("document", "tooManyPages", 0)).toBe(true);
    expect(isFinal("video", "unavailable", 5)).toBe(false);
    expect(isFinal("image", "timedOut", 0)).toBe(false);
  });
});
