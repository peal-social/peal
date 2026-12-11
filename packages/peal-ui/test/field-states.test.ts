// Compiles the real class lists of the form controls against globals.css and
// plays the cascade for a few states, so the states hold whatever the class
// order: focus draws its outline over an invalid field's border, an invalid
// border holds under the pointer, and a pressed toggle keeps its tint under
// the pointer (DESIGN.md, Form controls).
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { compile } from "tailwindcss";
import { selectTriggerClasses } from "../src/effect/overlays.ts";
import {
  buttonClasses,
  inputClasses,
  inputLargeClasses,
  searchFieldClasses,
  selectClasses,
  textareaClasses,
} from "../src/effect/primitives.ts";

const globalsPath = path.join(import.meta.dirname, "../src/styles/globals.css");
const tailwindDir = path.dirname(
  createRequire(import.meta.url).resolve("tailwindcss/package.json"),
);

const compiler = await compile(readFileSync(globalsPath, "utf8"), {
  base: path.dirname(globalsPath),
  loadStylesheet: async (id, base) => {
    const file =
      id === "tailwindcss" ? path.join(tailwindDir, "index.css") : path.resolve(base, id);

    return { base: path.dirname(file), content: readFileSync(file, "utf8"), path: file };
  },
});

// Tailwind's selector escape for a class candidate.
const escapeClass = (candidate: string): string =>
  candidate.replaceAll(/[^a-zA-Z0-9_-]/gu, (char) => `\\${char}`);

// The variants of a candidate (`hover:not-[[readonly]]:border-x` →
// `hover`, `not-[[readonly]]`), split on colons outside brackets.
const variantsOf = (candidate: string): readonly string[] => {
  const parts: string[] = [];
  let depth = 0;
  let current = "";

  for (const char of candidate) {
    if (char === "[") depth += 1;
    if (char === "]") depth -= 1;

    if (char === ":" && depth === 0) {
      parts.push(current);
      current = "";
    } else {
      current += char;
    }
  }

  return parts;
};

interface Declaration {
  readonly order: number;
  readonly property: string;
  readonly value: string;
  readonly variants: readonly string[];
}

// Every declaration a class list compiles to, with its place in the output.
const declarationsOf = (classes: string): readonly Declaration[] => {
  const candidates = classes.split(/\s+/u).filter((candidate) => candidate !== "");
  const css = compiler.build(candidates);
  const declarations: Declaration[] = [];

  for (const candidate of candidates) {
    const selector = `.${escapeClass(candidate)}`;
    let from = css.indexOf(selector);

    while (from !== -1) {
      const next = css[from + selector.length];

      if (next === ":" || next === "[" || next === " " || next === "{") {
        const open = css.indexOf("{", from);
        const close = css.indexOf("}", open);
        const body = css.slice(open + 1, close);

        for (const match of body.matchAll(/(?<property>[a-z-]+):\s*(?<value>[^;]+);/gu)) {
          declarations.push({
            order: from,
            property: match.groups?.["property"] ?? "",
            value: (match.groups?.["value"] ?? "").trim(),
            variants: variantsOf(candidate),
          });
        }
      }

      from = css.indexOf(selector, from + selector.length);
    }
  }

  return declarations;
};

// The value the cascade settles on for `property` when the element is in
// `states` (each a variant name; `not-[[readonly]]` holds unless "readonly"
// is among them). Every rule here has the same specificity, so the last one
// in the output wins.
const settled = (
  declarations: readonly Declaration[],
  property: string,
  states: readonly string[],
): string | undefined =>
  declarations
    .filter(
      (declaration) =>
        declaration.property === property &&
        declaration.variants.every((variant) =>
          variant === "not-[[readonly]]" ? !states.includes("readonly") : states.includes(variant),
        ),
    )
    .toSorted((first, second) => first.order - second.order)
    .at(-1)?.value;

const fields = [
  ["text input", inputClasses],
  ["large text input", inputLargeClasses],
  ["textarea", textareaClasses],
  ["native select", selectClasses],
  ["search field", searchFieldClasses],
  ["select trigger", selectTriggerClasses],
] as const;

describe("field states in the compiled CSS", () => {
  it.each(fields)("draws the focus outline over an invalid %s", (_name, classes) => {
    const declarations = declarationsOf(classes);
    const focusedInvalid = ["focus-visible", "aria-invalid"];

    expect(settled(declarations, "outline-color", focusedInvalid)).toBe("var(--brand-focus)");
    expect(settled(declarations, "outline-width", focusedInvalid)).toBe("1px");
    expect(settled(declarations, "outline-offset", focusedInvalid)).toBe("calc(1px * -1)");
    expect(settled(declarations, "border-color", focusedInvalid)).toBe("var(--destructive)");
    expect(settled(declarations, "outline-color", ["focus-visible"])).toBe("var(--brand-focus)");
  });

  it.each(fields)("keeps an invalid %s's border under the pointer", (_name, classes) => {
    const declarations = declarationsOf(classes);

    expect(settled(declarations, "border-color", ["aria-invalid"])).toBe("var(--destructive)");
    expect(settled(declarations, "border-color", ["hover", "aria-invalid"])).toBe(
      "var(--destructive)",
    );
    expect(settled(declarations, "outline-color", ["aria-invalid"])).toBeUndefined();
  });

  it.each(fields.slice(0, 5))(
    "leaves a read-only %s at rest under the pointer",
    (_name, classes) => {
      const declarations = declarationsOf(classes);

      expect(settled(declarations, "border-color", ["hover"])).toBe("var(--input-hover)");
      expect(settled(declarations, "border-color", ["hover", "readonly"])).toBe("var(--input)");
    },
  );
});

describe("pressed toggle buttons in the compiled CSS", () => {
  it.each(["secondary", "outline", "ghost"] as const)(
    "keeps a pressed %s button's tint, ring and text under the pointer",
    (variant) => {
      const declarations = declarationsOf(buttonClasses(variant, "xs"));

      for (const pressed of ["aria-pressed", "data-[pressed]"]) {
        const states = ["hover", pressed];

        expect(settled(declarations, "background-color", states)).toBe("var(--control-pressed)");
        expect(settled(declarations, "color", states)).toBe("var(--foreground)");
        expect(settled(declarations, "--tw-shadow", states)).toBe(
          "var(--shadow-control-ring-pressed)",
        );
      }

      expect(settled(declarations, "background-color", ["hover"])).toBe("var(--control-hover)");
    },
  );
});

describe("the signed-out pages' 44px controls in the compiled CSS", () => {
  it("draws the large field 44px tall with the card's radius and no vertical padding", () => {
    const declarations = declarationsOf(inputLargeClasses);

    expect(settled(declarations, "height", [])).toBe("calc(var(--spacing) * 11)");
    expect(settled(declarations, "padding-block", [])).toBe("0px");
    expect(settled(declarations, "padding-inline", [])).toBe("calc(var(--spacing) * 3)");
    expect(settled(declarations, "border-color", [])).toBe("var(--input)");
  });

  it("draws the xl button as a 44px brand pill", () => {
    const declarations = declarationsOf(buttonClasses("brand", "xl"));

    expect(settled(declarations, "height", [])).toBe("calc(var(--spacing) * 11)");
    expect(settled(declarations, "padding-inline", [])).toBe("calc(var(--spacing) * 4.5)");
    expect(settled(declarations, "background-color", [])).toBe("var(--brand)");
    expect(settled(declarations, "background-color", ["hover"])).toBe("var(--brand-hover)");
  });
});
