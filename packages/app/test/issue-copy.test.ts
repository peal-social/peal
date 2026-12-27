import { assert, describe, it } from "@effect/vitest";
import { validatePostPart, validateTikTokDisclosures } from "@peal/shared/PostText";
import { plainIssue } from "../src/features/composer/IssueCopy.ts";

const pdf = { byteSize: 1000, contentType: "application/pdf" } as const;

describe("composer problems in plain words", () => {
  it("reads the validator's own sentences, so the numbers stay right", () => {
    const [tooLong] = validatePostPart("x", "a".repeat(337), []);
    assert.isDefined(tooLong);
    assert.strictEqual(plainIssue(tooLong).message, "57 characters too long.");

    const [oneOver] = validatePostPart("x", "a".repeat(281), []);
    assert.isDefined(oneOver);
    assert.strictEqual(plainIssue(oneOver).message, "1 character too long.");

    const unsupported = validatePostPart("x", "Hello", [pdf]).find(
      (issue) => issue.code === "unsupported_media_type",
    );
    assert.isDefined(unsupported);
    assert.strictEqual(plainIssue(unsupported).message, "Doesn't take PDFs.");

    const missing = validatePostPart("instagram", "Hello", []).find(
      (issue) => issue.code === "media_required",
    );
    assert.isDefined(missing);
    assert.strictEqual(plainIssue(missing).message, "Add an image or a video.");

    const tooManyPdfs = validatePostPart("linkedin", "Hello", [pdf, pdf]).find(
      (issue) => issue.code === "too_many_media",
    );
    assert.isDefined(tooManyPdfs);
    assert.strictEqual(plainIssue(tooManyPdfs).message, "A post with PDFs takes at most 1 file.");

    const [noAudience] = validateTikTokDisclosures({ platform: "tiktok" });
    assert.isDefined(noAudience);
    assert.strictEqual(plainIssue(noAudience).message, "Select an audience.");
  });

  it("keeps a sentence it has no plain version for", () => {
    const issue = { code: "platform_not_connected", message: "Connect a Threads account." };
    assert.deepStrictEqual(plainIssue(issue), issue);
  });
});
