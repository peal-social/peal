// Keeps packages/peal-web/messages/en.json and fr.json in exact key and ICU
// argument parity so translations never drift silently.
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "@effect/vitest";

const messagesDir = path.join(import.meta.dirname, "../messages");
const srcDir = path.join(import.meta.dirname, "../src");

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

/**
 * Extracts only top-level ICU placeholder names (ignoring placeholders that
 * appear solely inside conditional `select` / `plural` branches).
 */
const topLevelIcuArgumentsOf = (message: string): ReadonlyArray<string> => {
  const args = new Set<string>();
  let i = 0;

  while (i < message.length) {
    if (message[i] === "'" && (message[i + 1] === "{" || message[i + 1] === "}")) {
      i += 2;
      while (i < message.length && message[i] !== "'") i += 1;
      i += 1;
      continue;
    }
    if (message[i] !== "{") {
      i += 1;
      continue;
    }

    let depth = 1;
    let j = i + 1;
    while (j < message.length && depth > 0) {
      if (message[j] === "{") depth += 1;
      else if (message[j] === "}") depth -= 1;
      j += 1;
    }
    const inner = message.slice(i + 1, j - 1);
    const argMatch = /^\s*(?<name>[a-zA-Z0-9_]+)\s*(?:,|$)/u.exec(inner);

    if (argMatch?.groups?.["name"]) {
      args.add(argMatch.groups["name"]);
    }

    i = j;
  }

  return [...args].toSorted();
};

const listTsFiles = (dir: string, out: Array<string> = []): Array<string> => {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      listTsFiles(full, out);
    } else if (entry.name.endsWith(".ts")) {
      out.push(full);
    }
  }
  return out;
};

/**
 * Extracts top-level property keys from an inline object literal starting at
 * `openBraceIdx`, returning `null` if a spread property makes keys dynamic.
 */
const extractObjectLiteralKeys = (
  source: string,
  openBraceIdx: number,
): ReadonlyArray<string> | null => {
  let i = openBraceIdx + 1;
  const keys: Array<string> = [];
  let depth = 1;
  let expectingKey = true;

  while (i < source.length && depth > 0) {
    const ch = source[i];
    if (ch === "/" && source[i + 1] === "/") {
      while (i < source.length && source[i] !== "\n") i += 1;
      continue;
    }
    if (ch === "/" && source[i + 1] === "*") {
      i += 2;
      while (i < source.length && !(source[i] === "*" && source[i + 1] === "/")) i += 1;
      i += 2;
      continue;
    }
    if (ch === '"' || ch === "'" || ch === "`") {
      const quote = ch;
      if (depth === 1 && expectingKey) {
        let j = i + 1;
        while (j < source.length && source[j] !== quote) {
          j += source[j] === "\\" ? 2 : 1;
        }
        keys.push(source.slice(i + 1, j));
        expectingKey = false;
        i = j + 1;
        continue;
      }
      i += 1;
      while (i < source.length && source[i] !== quote) {
        i += source[i] === "\\" ? 2 : 1;
      }
      i += 1;
      continue;
    }
    if (ch === "{" || ch === "(" || ch === "[") {
      depth += 1;
      i += 1;
      continue;
    }
    if (ch === "}" || ch === ")" || ch === "]") {
      depth -= 1;
      i += 1;
      continue;
    }
    if (depth === 1) {
      if (ch === ",") {
        expectingKey = true;
        i += 1;
        continue;
      }
      if (expectingKey && ch !== undefined) {
        if (/\s/u.test(ch)) {
          i += 1;
          continue;
        }
        if (source.slice(i, i + 3) === "...") {
          return null;
        }
        const idMatch = /^[A-Za-z_$][A-Za-z0-9_$]*/u.exec(source.slice(i));
        if (idMatch !== null) {
          keys.push(idMatch[0]);
          expectingKey = false;
          i += idMatch[0].length;
          continue;
        }
      }
    }
    i += 1;
  }

  return keys;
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

  it("validates every literal translator .t() call in src references an existing key and supplies required ICU parameters", () => {
    const violations: Array<string> = [];
    const callPattern = /(?:\b(?:tr|translator)|\))\.t\(\s*(?:"([^"]+)"|'([^']+)')\s*(,|\))/gu;

    for (const file of listTsFiles(srcDir)) {
      const source = readFileSync(file, "utf8");
      const rel = path.relative(path.join(srcDir, ".."), file);

      for (const match of source.matchAll(callPattern)) {
        const key = match[1] ?? match[2];
        const separator = match[3];
        if (key === undefined) continue;

        const line = source.slice(0, match.index).split("\n").length;
        const enMsg = en[key];
        const frMsg = fr[key];

        if (enMsg === undefined) {
          violations.push(`${rel}:${String(line)} missing key "${key}"`);
          continue;
        }

        const required = new Set([
          ...topLevelIcuArgumentsOf(enMsg),
          ...(frMsg !== undefined ? topLevelIcuArgumentsOf(frMsg) : []),
        ]);
        if (required.size === 0) continue;

        if (separator === ")") {
          violations.push(
            `${rel}:${String(line)} "${key}" missing required params [${[...required].join(", ")}]`,
          );
          continue;
        }

        let pos = match.index + match[0].length;
        while (pos < source.length && /\s/u.test(source[pos] ?? "")) pos += 1;

        if (source[pos] === "{") {
          const provided = extractObjectLiteralKeys(source, pos);
          if (provided !== null) {
            const providedSet = new Set(provided);
            const missing = [...required].filter((name) => !providedSet.has(name));
            if (missing.length > 0) {
              violations.push(
                `${rel}:${String(line)} "${key}" missing params [${missing.join(", ")}]`,
              );
            }
          }
        }
      }
    }

    expect(violations).toStrictEqual([]);
  });
});
