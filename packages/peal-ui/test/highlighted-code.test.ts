// Highlighted code survives its trip through one string: every run comes
// back with its kind and its text, and the plain source is the text alone.
import { describe, expect, it } from "@effect/vitest";
import {
  buildPealCodeTheme,
  decodeHighlighted,
  encodeHighlighted,
  highlightedSource,
} from "../src/lib/highlighted-code";

const lines = [
  [
    { kind: "keyword", text: "const" },
    { text: " peal " },
    { kind: "punctuation", text: "=" },
    { kind: "string", text: ' "@peal-social/sdk"' },
  ],
  [],
  [{ kind: "comment", text: "// done" }],
] as const;

describe("highlighted code", () => {
  it("reads back each run's kind, text and offset", () => {
    expect(decodeHighlighted(encodeHighlighted(lines))).toStrictEqual([
      [
        { kind: "keyword", offset: 0, text: "const" },
        { offset: 5, text: " peal " },
        { kind: "punctuation", offset: 11, text: "=" },
        { kind: "string", offset: 12, text: ' "@peal-social/sdk"' },
      ],
      [],
      [{ kind: "comment", offset: 0, text: "// done" }],
    ]);
  });

  it("gives back the plain source", () => {
    expect(highlightedSource(encodeHighlighted(lines))).toBe(
      'const peal = "@peal-social/sdk"\n\n// done',
    );
  });

  it("refuses a run that holds a newline", () => {
    expect(() => encodeHighlighted([[{ text: "a\nb" }]])).toThrow("separator or a newline");
  });

  it("builds a CSS-variable Shiki theme for light and dark registrations", () => {
    const theme = buildPealCodeTheme("peal-dark", "dark");

    expect(theme.name).toBe("peal-dark");
    expect(theme.type).toBe("dark");
    expect(theme.colors["editor.background"]).toBe("var(--code-background)");
    expect(theme.settings.length).toBeGreaterThanOrEqual(8);
  });
});
