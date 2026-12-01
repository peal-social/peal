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

  it("keeps the name, the version, the licence and where the code is", () => {
    expect(published).toMatchObject({
      license: "Apache-2.0",
      name: "@peal-social/sdk",
      repository: {
        directory: "packages/peal-sdk",
        url: "git+https://github.com/peal-social/peal.git",
      },
      type: "module",
    });
    expect(published.version).toMatch(/^\d+\.\d+\.\d+$/u);
  });

  it("points at the compiled JavaScript and its declarations", () => {
    expect(published.exports).toEqual({
      ".": { default: "./index.js", types: "./index.d.ts" },
    });
    expect(published.main).toBe("./index.js");
    expect(published.types).toBe("./index.d.ts");
  });

  it("has no dependency, and is published publicly with provenance", () => {
    expect(published).not.toHaveProperty("dependencies");
    expect(published).not.toHaveProperty("devDependencies");
    expect(published.publishConfig).toEqual({
      access: "public",
      provenance: true,
    });
  });
});
