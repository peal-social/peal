import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

import { notResent } from "../src/generated/resend.ts";
import { apiVersion, createPeal } from "../src/index.ts";
import type { PostsCreateError, ServiceUnavailable } from "../src/index.ts";

// The SDK is generated from the contract's document and committed: this
// fails while the document changed and the SDK was not generated again
// (`bun nx run peal-sdk:generate`). The document is read as a file, so the
// SDK depends on no package of the workspace.

const read = (relative: string) =>
  readFileSync(new URL(relative, import.meta.url));

// The document requires the envelope the server always fills, so a client
// reads `requestId` as a string and `code` as one of the operation's codes.
// A 503 is the exception: it may come from the edge with no body, so none of
// its fields is certain. `peal-sdk:typecheck` holds this file to it.
const envelopeOf = (error: Exclude<PostsCreateError, ServiceUnavailable>) => {
  const requestId: string = error.requestId;
  const code: PostsCreateError["code"] = error.code;

  return { code, message: error.message, requestId };
};

const unavailableRequestIdOf = (
  error: ServiceUnavailable
): string | undefined => error.requestId;

type Json =
  | string
  | number
  | boolean
  | null
  | readonly Json[]
  | { readonly [key: string]: Json };

const isRecord = (value: unknown): value is Readonly<Record<string, Json>> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

// Whether the client has a property of this name, read from the document.
const isKeyOf = <TValue extends object>(
  value: TValue,
  name: string
): name is Extract<keyof TValue, string> => name in value;

const isCallable = <TValue>(
  value: TValue
): value is TValue & ((...args: never[]) => object) =>
  typeof value === "function";

// Whether the group has a method of this name.
const hasMethod = <TGroup extends object>(
  group: TGroup,
  name: string
): name is Extract<keyof TGroup, string> =>
  isKeyOf(group, name) && isCallable(group[name]);

describe("the generated SDK", () => {
  it("lists as not sent again exactly the operations the document marks x-peal-replay or x-peal-resend", () => {
    const document: unknown = JSON.parse(
      read("../../peal-contract/out/openapi.json").toString()
    );

    const paths =
      isRecord(document) && isRecord(document.paths) ? document.paths : {};

    const marked = Object.entries(paths).flatMap(([template, item]) =>
      isRecord(item)
        ? Object.entries(item).flatMap(([method, operation]) =>
            isRecord(operation) &&
            (operation["x-peal-replay"] !== undefined ||
              operation["x-peal-resend"] !== undefined)
              ? [`${method.toUpperCase()} ${template}`]
              : []
          )
        : []
    );

    expect(marked.length).toBeGreaterThan(0);
    expect(new Set(notResent)).toStrictEqual(new Set(marked));
    expect(notResent.size).toBe(marked.length);
  });

  it("was generated from the contract's current document (bun nx run peal-sdk:generate)", () => {
    const document = createHash("sha256")
      .update(read("../../peal-contract/out/openapi.json"))
      .digest("hex");

    expect(read("../src/generated/openapi.sha256").toString().trim()).toBe(
      document
    );
  });

  it("names the document's API version, which every call sends as peal-version", () => {
    const document: unknown = JSON.parse(
      read("../../peal-contract/out/openapi.json").toString()
    );

    expect(document).toMatchObject({ info: { version: apiVersion } });
  });

  it("has a method on the client for every operation of the document", () => {
    // Every operation's id is `<group>.<endpoint>`, and the client nests its
    // methods the same way: `posts.create` is `peal.posts.create`.
    const operationIds = [
      ...read("../../peal-contract/out/openapi.json")
        .toString()
        .matchAll(/"operationId":\s*"(?<id>[^"]+)"/gu),
    ].map((match) => match.groups?.id ?? "");

    const peal = createPeal({ apiKey: "peal_synthetic_test" });

    const missing = operationIds.filter((operationId) => {
      const [group = "", endpoint = "", ...more] = operationId.split(".");

      return (
        more.length > 0 ||
        !isKeyOf(peal, group) ||
        !hasMethod(peal[group], endpoint)
      );
    });

    expect(operationIds.length).toBeGreaterThan(50);
    expect(missing).toStrictEqual([]);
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
    expect(unavailableRequestIdOf({})).toBeUndefined();
  });
});
