import { describe, expect, it } from "@effect/vitest";
import { normalizeCrispWebsiteId } from "../src/lib/support.ts";

describe("peal-web support Crisp website ID normalization", () => {
  it("accepts valid UUIDs (case-insensitive, trimmed) and rejects malformed values", () => {
    expect(normalizeCrispWebsiteId("  123E4567-E89B-12D3-A456-426614174000  ")).toBe(
      "123e4567-e89b-12d3-a456-426614174000",
    );
    expect(normalizeCrispWebsiteId("")).toBeNull();
    expect(normalizeCrispWebsiteId("not-a-uuid")).toBeNull();
    expect(normalizeCrispWebsiteId(null)).toBeNull();
    expect(normalizeCrispWebsiteId(undefined)).toBeNull();
  });
});
