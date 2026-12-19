import { describe, expect, it } from "bun:test";

import {
  buildGeneratedDocs,
  checkGeneratedDocs,
} from "../src/generate-docs.ts";
import { REPO_ROOT } from "../src/lib/repo.ts";

describe("Zero-drift code-derived documentation", () => {
  it("keeps all generated site docs and agent skill files byte-identical to source code", () => {
    const docs = buildGeneratedDocs(REPO_ROOT);

    expect(docs.length).toBe(4);
    expect(checkGeneratedDocs(REPO_ROOT)).toEqual([]);
  });
});
