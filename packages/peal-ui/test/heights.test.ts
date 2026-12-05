// `design-tokens.ts` fixes the controls' heights (34 px, 30 small, 38 for a
// toolbar's search): every control's size classes say the same, so a button,
// a field, and a select sit on one line in a toolbar or a form.
import { readFileSync } from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

import { buttonVariants } from "../src/components/button";
import { buttonClasses, inputClasses } from "../src/effect/primitives.ts";
import { controlHeightsPx } from "../src/lib/design-tokens.ts";

const source = (component: string) =>
  readFileSync(
    path.join(import.meta.dirname, `../src/components/${component}.tsx`),
    "utf-8"
  );

const recipe = (name: string) =>
  readFileSync(
    path.join(import.meta.dirname, `../src/recipes/${name}.ts`),
    "utf-8"
  );

// Tailwind's spacing step is 4 px: 34 px is `8.5`.
const step = (name: keyof typeof controlHeightsPx) =>
  String(controlHeightsPx[name] / 4);

const control = step("control");
const small = step("small");
const search = step("search");

const classesOf = (classes: string) => classes.split(/\s+/u);

describe("control heights", () => {
  it.each([
    { expected: `h-${control}`, size: "default" },
    { expected: `h-${small}`, size: "sm" },
    { expected: `h-${search}`, size: "lg" },
    { expected: `size-${control}`, size: "icon" },
    { expected: `size-${small}`, size: "icon-sm" },
    { expected: `size-${search}`, size: "icon-lg" },
  ] as const)("gives a $size button $expected", ({ expected, size }) => {
    expect(classesOf(buttonVariants({ size }))).toContain(expected);
  });

  it("gives an input the control height", () => {
    expect(recipe("form")).toMatch(new RegExp(` h-${control} `, "u"));
  });

  it("gives a select's trigger the control height, and the small one", () => {
    expect(source("select")).toContain(`data-[size=default]:h-${control} `);
    expect(source("select")).toContain(`data-[size=sm]:h-${small} `);
  });

  it("gives a row of tabs the control height", () => {
    expect(recipe("surface")).toContain(
      `group-data-horizontal/tabs:h-${control} `
    );
  });

  it("gives Effect UI buttons and inputs the exact control heights", () => {
    expect(classesOf(buttonClasses("default", "default"))).toContain(
      `h-${control}`
    );
    expect(classesOf(buttonClasses("default", "sm"))).toContain(`h-${small}`);
    expect(classesOf(buttonClasses("default", "lg"))).toContain(`h-${search}`);
    expect(classesOf(inputClasses)).toContain(`h-${control}`);
  });
});
