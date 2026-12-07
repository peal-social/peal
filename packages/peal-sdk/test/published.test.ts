import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

import { publishedManifest } from "../scripts/manifest.ts";

// What npm gets is dist/, which `bun nx run peal-sdk:build` writes: the
// compiled JavaScript, its declarations, and this manifest. The workspace
// keeps running src/ against types/ (package.json's own `exports`).

const source = readFileSync(
  new URL("../package.json", import.meta.url),
  "utf-8"
);

describe("the published package.json", () => {
  const published = publishedManifest(source);

  it("points at the compiled JavaScript and its declarations", () => {
    expect(published.exports).toEqual({
      ".": { default: "./index.js", types: "./index.d.ts" },
    });
    expect(published.main).toBe("./index.js");
    expect(published.types).toBe("./index.d.ts");
  });
});
