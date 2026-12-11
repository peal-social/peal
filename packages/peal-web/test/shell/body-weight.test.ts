/**
 * DESIGN.md, Typography: the app's body weight is 450 and only peal-web sets
 * it; peal-ui's globals.css, shared with the site, blog and docs, leaves
 * html and body at the browser's 400.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "@effect/vitest";

const webStyles = readFileSync(path.join(import.meta.dirname, "../../src/styles.css"), "utf8");
const sharedGlobals = readFileSync(
  path.join(import.meta.dirname, "../../../peal-ui/src/styles/globals.css"),
  "utf8",
);

/** Innermost CSS rules as selector lists and their declarations. */
const innermostRules = (css: string) =>
  [...css.replaceAll(/\/\*[\s\S]*?\*\//g, "").matchAll(/([^{}]+)\{([^{}]*)\}/g)].map(
    ([, selector = "", body = ""]) => ({
      body,
      selectors: selector
        .split(",")
        .map((part) => part.trim())
        .filter((part) => part.length > 0),
    }),
  );

const setsBodyWeight = (body: string) =>
  /@apply[^;]*\bfont-normal\b/.test(body) || /font-weight\s*:/.test(body);

describe("app body weight", () => {
  it("sets the 450 default on html and body in peal-web's stylesheet", () => {
    const rules = innermostRules(webStyles).filter(({ body }) => setsBodyWeight(body));
    const selectors = new Set(rules.flatMap((rule) => rule.selectors));

    expect(selectors.has("html")).toBe(true);
    expect(selectors.has("body")).toBe(true);
  });

  it("leaves html and body weight unset in the globals shared with the site, blog and docs", () => {
    const rules = innermostRules(sharedGlobals).filter(({ selectors }) =>
      selectors.some((selector) => selector === "html" || selector === "body"),
    );

    expect(rules.length).toBeGreaterThan(0);
    for (const rule of rules) {
      expect(setsBodyWeight(rule.body)).toBe(false);
    }
  });
});
