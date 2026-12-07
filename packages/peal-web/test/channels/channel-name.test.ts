import { describe, expect, it } from "@effect/vitest";
import { Option } from "effect";
import { labelUpdateOf, maxChannelLabelLength } from "#channels/channel-label.ts";

describe(labelUpdateOf, () => {
  it("takes the name back for nothing but spaces", () => {
    expect(labelUpdateOf("   ")).toStrictEqual(Option.some({ label: null }));
  });

  it("sends nothing the contract would refuse", () => {
    expect(Option.isSome(labelUpdateOf("a".repeat(maxChannelLabelLength)))).toBeTruthy();
    expect(Option.isNone(labelUpdateOf("a".repeat(maxChannelLabelLength + 1)))).toBeTruthy();
  });
});
