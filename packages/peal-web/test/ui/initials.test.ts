import { describe, expect, it } from "@effect/vitest";
import { initialsOf } from "#ui/initials.ts";

describe(initialsOf, () => {
  it("takes the first letter of the first two words", () => {
    expect(initialsOf("Ada Lovelace")).toBe("AL");
    expect(initialsOf("Grace Brewster Hopper")).toBe("GB");
  });

  it("skips an emoji or a sign before a word's first letter, never splitting one", () => {
    expect(initialsOf("🌸 Flora")).toBe("F");
    expect(initialsOf("🌸Flora Bloom")).toBe("FB");
    expect(initialsOf("👩🏽‍💻")).toBe("");
    expect(initialsOf("@reader@fake.invalid")).toBe("R");
  });

  it("keeps a letter with its accent whole, upper-cased", () => {
    expect(initialsOf("élodie martin")).toBe("ÉM");
  });
});
