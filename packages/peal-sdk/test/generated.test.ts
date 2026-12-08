import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

import type { PostsCreateError } from "../src/index.ts";

// The SDK is generated from the contract's document and committed: this
// fails while the document changed and the SDK was not generated again
// (`bun nx run peal-sdk:generate`). The document is read as a file, so the
// SDK depends on no package of the workspace.

const read = (relative: string) =>
  readFileSync(new URL(relative, import.meta.url));

// The document requires the envelope the server always fills, so a client
// reads `requestId` as a string and `code` as one of the operation's codes;
// `peal-sdk:typecheck` holds this file to it.
const envelopeOf = (error: PostsCreateError) => {
  const requestId: string = error.requestId;
  const code: PostsCreateError["code"] = error.code;

  return { code, message: error.message, requestId };
};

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

  it("types every error with its code, message and request id", () => {
    expect(
      envelopeOf({
        _tag: "DuplicatePost",
        code: "duplicate_post",
        message: "A synthetic duplicate",
        requestId: "synthetic-request-1",
      })
    ).toStrictEqual({
      code: "duplicate_post",
      message: "A synthetic duplicate",
      requestId: "synthetic-request-1",
    });
  });
});
