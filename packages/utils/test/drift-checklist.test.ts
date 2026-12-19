import { describe, expect, test } from "bun:test";

import {
  DRIFT_CHECKLIST_MARKER,
  formatScopeChecklistComment,
} from "../src/drift-checklist.ts";
import { computeDriftScope } from "../src/drift-scope.ts";

describe("drift-checklist", () => {
  test("renders sticky checklist showing updated vs untouched candidate docs", () => {
    const scope = computeDriftScope([
      "packages/cli/src/index.ts",
      "packages/site/src/content/docs/sdk-and-api.mdx",
    ]);

    const rendered = formatScopeChecklistComment(scope);

    expect(rendered.untouchedCount).toBe(1);
    expect(rendered.body.startsWith(DRIFT_CHECKLIST_MARKER)).toBe(true);
    expect(rendered.body).toContain("`cli`");
    expect(rendered.body).toContain(
      "| `packages/site/src/content/docs/sdk-and-api.mdx` | Updated in PR |"
    );
    expect(rendered.body).toContain(
      "| `packages/skills/skills/peal/SKILL.md` | Not updated in PR |"
    );
    expect(rendered.body).toContain("bun run drift:audit");
  });

  test("reports zero untouched candidates when all mapped docs are updated in the PR", () => {
    const scope = computeDriftScope([
      "packages/cli/src/index.ts",
      "packages/site/src/content/docs/sdk-and-api.mdx",
      "packages/skills/skills/peal/SKILL.md",
    ]);

    const rendered = formatScopeChecklistComment(scope);

    expect(rendered.untouchedCount).toBe(0);
    expect(rendered.body).toContain(
      "All mapped candidate docs and skills were updated in this PR."
    );
  });
});
