import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

// The SDK is generated from the contract's document and committed: this
// fails while the document changed and the SDK was not generated again
// (`bun nx run peal-sdk:generate`). The document is read as a file, so the
// SDK depends on no package of the workspace.

const read = (relative: string) =>
  readFileSync(new URL(relative, import.meta.url));

describe("the generated SDK", () => {
  it("was generated from the contract's current document (bun nx run peal-sdk:generate)", () => {
    const document = createHash("sha256")
      .update(read("../../peal-contract/out/openapi.json"))
      .digest("hex");

    expect(read("../src/generated/openapi.sha256").toString().trim()).toBe(
      document
    );
  });

  it("has a function for every operation of the document", () => {
    // Every operation of the document names itself once, and the generator
    // writes one exported function per operation: both texts are counted as
    // they are, without reading either as a value.
    const operations =
      read("../../peal-contract/out/openapi.json")
        .toString()
        .match(/"operationId":/gu)?.length ?? 0;

    const functions =
      read("../src/generated/sdk.gen.ts")
        .toString()
        .match(/^export const /gmu)?.length ?? 0;

    expect(operations).toBeGreaterThan(50);
    expect(functions).toBe(operations);
  });
});
