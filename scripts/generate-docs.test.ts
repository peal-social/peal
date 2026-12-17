import { describe, expect, it } from "bun:test";
import path from "node:path";

import { buildGeneratedDocs, checkGeneratedDocs } from "./generate-docs.ts";

const rootDir = path.resolve(import.meta.dirname, "..");

describe("Zero-drift code-derived documentation", () => {
  it("keeps all generated site docs and agent skill files byte-identical to source code", () => {
    const docs = buildGeneratedDocs(rootDir);

    expect(docs.length).toBe(4);
    expect(checkGeneratedDocs(rootDir)).toEqual([]);
  });
});
