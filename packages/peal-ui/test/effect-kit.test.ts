import { describe, expect, it } from "vitest";

import {
  buttonClasses,
  inputClasses,
  selectClasses,
} from "../src/effect/primitives";
import { buttonVariants } from "../src/recipes/button";
import { inputClass, selectClass } from "../src/recipes/form";

describe("peal-ui/effect shares recipes with peal-ui/components", () => {
  it("uses the exact same button height and variant classes as buttonVariants", () => {
    const defaultBtn = buttonClasses("default", "default");
    const recipeBtn = buttonVariants({ size: "default", variant: "default" });

    for (const token of recipeBtn.split(/\s+/u)) {
      expect(defaultBtn).toContain(token);
    }

    expect(buttonClasses("outline", "sm")).toContain("h-7.5");
    expect(buttonClasses("default", "lg")).toContain("h-9.5");
  });

  it("re-exports the exact input and select classes from recipes/form", () => {
    expect(inputClasses).toBe(inputClass);
    expect(selectClasses).toBe(selectClass);
    expect(inputClasses).toContain("h-8.5");
    expect(selectClasses).toContain("h-8.5");
  });
});
