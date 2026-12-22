import { describe, expect, it } from "bun:test";

import {
  buildGeneratedDocs,
  checkGeneratedDocs,
} from "../src/generate-docs.ts";
import { REPO_ROOT } from "../src/lib/repo.ts";

describe("Zero-drift code-derived documentation", () => {
  it("keeps generated pages, generated regions, and the agent skill in sync with the code", () => {
    const docs = buildGeneratedDocs(REPO_ROOT);

    // Environment variables, SKILL.md, and one region per platform, plan, tool, webhook, and API page.
    expect(docs.length).toBe(15);
    expect(checkGeneratedDocs(REPO_ROOT)).toEqual([]);
  });
});
