import { describe, expect, it } from "bun:test";

import { partitionStagedFiles } from "./hk-staged.ts";

describe("hk-staged file routing", () => {
  it("routes Effect and Ultracite files to their respective format and lint regimes", () => {
    const result = partitionStagedFiles([
      "scripts/hk-staged.ts",
      "packages/peal-server/src/Dates.ts",
      "packages/peal-domain/shared/src/Workspace.id.ts",
      "packages/peal-stacks/lib/providers/package.json",
      "packages/peal-emails/src/assets.ts",
      "README.md",
    ]);

    expect(result.ultraciteFormat).toEqual([
      "scripts/hk-staged.ts",
      "packages/peal-emails/src/assets.ts",
      "README.md",
    ]);
    expect(result.ultraciteLint).toEqual([
      "scripts/hk-staged.ts",
      "packages/peal-emails/src/assets.ts",
    ]);
    expect(result.effectFormat).toEqual([
      "packages/peal-server/src/Dates.ts",
      "packages/peal-domain/shared/src/Workspace.id.ts",
    ]);
    expect(result.effectLint).toEqual([
      "packages/peal-server/src/Dates.ts",
      "packages/peal-domain/shared/src/Workspace.id.ts",
    ]);
  });

  it("ignores generated, parked, vendored, and missing files", () => {
    const result = partitionStagedFiles([
      "LICENSE.md",
      "packages/peal-sdk/src/generated/client.gen.ts",
      "packages/peal-load/src/index.ts",
      ".repos/vendor/effect/README.md",
      "does-not-exist.ts",
    ]);

    expect(result.ultraciteFormat).toEqual([]);
    expect(result.ultraciteLint).toEqual([]);
    expect(result.effectFormat).toEqual([]);
    expect(result.effectLint).toEqual([]);
  });
});
