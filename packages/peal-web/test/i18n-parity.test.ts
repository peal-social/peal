// Keeps packages/peal-web/messages/en.json and fr.json in exact key and ICU
// argument parity so translations never drift silently.
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "@effect/vitest";

const messagesDir = path.join(import.meta.dirname, "../messages");

const flatten = (
  value: unknown,
  prefix = "",
  out: Record<string, string> = {},
): Record<string, string> => {
  if (typeof value === "object" && value !== null && !Array.isArray(value)) {
    for (const [key, nested] of Object.entries(value)) {
      flatten(nested, prefix === "" ? key : `${prefix}.${key}`, out);
    }
  } else {
    out[prefix] = String(value);
  }
  return out;
};

/**
 * Extracts ICU argument names from a message string without treating
 * select/plural branch text (`other {Clicks}`) as argument names or
 * misreading English contractions (`month's`) as ICU quoted literals.
 */
const icuArgumentsOf = (message: string): ReadonlyArray<string> => {
  const args = new Set<string>();

  const parse = (text: string, start: number, end: number): void => {
    let i = start;
    while (i < end) {
      if (text[i] === "'" && (text[i + 1] === "{" || text[i + 1] === "}")) {
        // ICU only starts a quoted literal when `'` precedes syntax chars (`'{`, `'}`).
        i += 2;
        while (i < end && text[i] !== "'") i += 1;
        i += 1;
        continue;
      }
      if (text[i] !== "{") {
        i += 1;
        continue;
      }

      let depth = 1;
      let j = i + 1;
      while (j < end && depth > 0) {
        if (text[j] === "{") depth += 1;
        else if (text[j] === "}") depth -= 1;
        j += 1;
      }
      const inner = text.slice(i + 1, j - 1);
      const argMatch = /^\s*(?<name>[a-zA-Z0-9_]+)\s*(?:,(?<rest>[\s\S]*))?$/u.exec(inner);

      if (argMatch?.groups?.["name"]) {
        args.add(argMatch.groups["name"]);
        const rest = argMatch.groups["rest"];
        if (rest !== undefined) {
          const branchesMatch = /^\s*(?:plural|select|selectordinal)\s*,([\s\S]*)$/u.exec(rest);
          if (branchesMatch?.[1] !== undefined) {
            const branches = branchesMatch[1];
            let k = 0;
            while (k < branches.length) {
              if (branches[k] === "{") {
                let bDepth = 1;
                let m = k + 1;
                while (m < branches.length && bDepth > 0) {
                  if (branches[m] === "{") bDepth += 1;
                  else if (branches[m] === "}") bDepth -= 1;
                  m += 1;
                }
                parse(branches, k + 1, m - 1);
                k = m;
              } else {
                k += 1;
              }
            }
          }
        }
      }

      i = j;
    }
  };

  parse(message, 0, message.length);
  return [...args].toSorted();
};

// Keys where one locale legitimately omits a grammatical-plural-only argument
// needed by the other locale's grammar.
const allowedFrOmittedArgs: Readonly<Record<string, ReadonlyArray<string>>> = {
  "ConnectLink.left": ["count"],
};
const allowedEnOmittedArgs: Readonly<Record<string, ReadonlyArray<string>>> = {
  "Posts.Composer.publishNowSkipped": ["count"],
};

describe("peal-web i18n message parity", () => {
  const en = flatten(JSON.parse(readFileSync(path.join(messagesDir, "en.json"), "utf8")));
  const fr = flatten(JSON.parse(readFileSync(path.join(messagesDir, "fr.json"), "utf8")));

  it("has identical keys in en.json and fr.json", () => {
    expect(Object.keys(fr).toSorted()).toStrictEqual(Object.keys(en).toSorted());
  });

  it("uses matching ICU argument names across en.json and fr.json", () => {
    const mismatches: Array<string> = [];

    for (const [key, enValue] of Object.entries(en)) {
      const frValue = fr[key];
      if (frValue === undefined) continue;
      const frOmitted = new Set(allowedFrOmittedArgs[key] ?? []);
      const enOmitted = new Set(allowedEnOmittedArgs[key] ?? []);
      const enVars = icuArgumentsOf(enValue).filter((arg) => !frOmitted.has(arg));
      const frVars = icuArgumentsOf(frValue).filter((arg) => !enOmitted.has(arg));
      if (enVars.join(",") !== frVars.join(",")) {
        mismatches.push(`${key}: en=[${enVars.join(",")}] fr=[${frVars.join(",")}]`);
      }
    }

    expect(mismatches).toStrictEqual([]);
  });

  it("never hardcodes currency prices in en.json or fr.json (read from peal-contract/rate-card)", () => {
    const pricePattern = /(?:[$€]\s*\d+|\d+\s*(?:€|EUR|USD)\b)/u;
    const violations: Array<string> = [];

    for (const [locale, dict] of [
      ["en", en],
      ["fr", fr],
    ] as const) {
      for (const [key, value] of Object.entries(dict)) {
        if (pricePattern.test(value)) {
          violations.push(`${locale}:${key} = ${value}`);
        }
      }
    }

    expect(violations).toStrictEqual([]);
  });
});
