import { assert, describe, it } from "@effect/vitest";
import { boundPlatform, classifyPlatformStatus } from "../src/DomainMetrics.ts";

describe("DomainMetrics", () => {
  it("bounds platform labels to known platforms and collapses handles or arbitrary strings", () => {
    assert.strictEqual(boundPlatform("X"), "x");
    assert.strictEqual(boundPlatform("linkedin"), "linkedin");
    assert.strictEqual(boundPlatform("  bluesky "), "bluesky");
    assert.strictEqual(boundPlatform("@alice.bsky.social"), "other");
    assert.strictEqual(boundPlatform("https://mastodon.example/@bob"), "other");
    assert.strictEqual(boundPlatform(undefined), "other");
  });

  it("classifies platform HTTP status codes into bounded classes and outcomes", () => {
    assert.deepStrictEqual(classifyPlatformStatus(200), { statusClass: "2xx", outcome: "ok" });
    assert.deepStrictEqual(classifyPlatformStatus(302), { statusClass: "3xx", outcome: "ok" });
    assert.deepStrictEqual(classifyPlatformStatus(401), {
      statusClass: "4xx",
      outcome: "token_refused",
    });
    assert.deepStrictEqual(classifyPlatformStatus(403), {
      statusClass: "4xx",
      outcome: "token_refused",
    });
    assert.deepStrictEqual(classifyPlatformStatus(429), {
      statusClass: "429",
      outcome: "rate_limited",
    });
    assert.deepStrictEqual(classifyPlatformStatus(400), { statusClass: "4xx", outcome: "error" });
    assert.deepStrictEqual(classifyPlatformStatus(503), { statusClass: "5xx", outcome: "error" });
  });
});
