import { readFileSync } from "node:fs";
import { describe, expect, it } from "@effect/vitest";
import * as OpenApi from "effect/http-api/OpenApi";
import * as Schema from "effect/Schema";
import { errorCatalogue } from "../src/ErrorCatalogue.ts";
import { errorCodeOf } from "../src/ErrorCodes.ts";
import { isRefusedPath } from "../src/PathSpelling.ts";
import { PublicApi } from "../src/PublicApi.ts";

// The document the SDK is generated from and the docs render, and the rules
// it is held to: a lint of the document as the contract writes it.

const document = OpenApi.fromApi(PublicApi);
const methods = ["get", "put", "post", "patch", "delete"] as const;
type Operation = NonNullable<(typeof document.paths)[string]["get"]>;
const operations: ReadonlyArray<{
  readonly path: string;
  readonly method: string;
  readonly operation: Operation;
}> = Object.entries(document.paths).flatMap(([path, item]) =>
  methods.flatMap((method) => {
    const operation = item[method];
    return operation === undefined ? [] : [{ path, method, operation }];
  }),
);

describe("the OpenAPI document", () => {
  it("is what out/openapi.json holds (bun nx run peal-contract:generate)", () => {
    const committed: unknown = JSON.parse(
      readFileSync(new URL("../out/openapi.json", import.meta.url), "utf8"),
    );
    expect(document).toStrictEqual(committed);
  });

  it("serves every operation under /api/v1, each with its own id, a summary, a description and the bearer scheme", () => {
    expect(operations.length).toBeGreaterThan(50);
    const ids = operations.map(({ operation }) => operation.operationId);
    expect(new Set(ids).size).toBe(ids.length);
    for (const { path, method, operation } of operations) {
      const where = `${method.toUpperCase()} ${path}`;
      expect(path.startsWith("/api/v1/"), where).toBe(true);
      expect(operation.summary, where).toBeTruthy();
      expect(operation.description, where).toBeTruthy();
      expect(operation.security, where).toStrictEqual([{ bearer: [] }]);
      expect(isRefusedPath(path), where).toBe(false);
    }
  });

  it("names every operation <group>.<endpoint>, under its group's tag", () => {
    for (const { path, method, operation } of operations) {
      const where = `${method.toUpperCase()} ${path}`;
      expect(operation.operationId, where).toMatch(/^[a-z][A-Za-z0-9]*\.[a-z][A-Za-z0-9]*$/u);
      expect(operation.tags, where).toStrictEqual([operation.operationId.split(".")[0]]);
    }
  });

  it("labels every tag, and declares every tag an operation uses", () => {
    const tags = Schema.decodeUnknownSync(
      Schema.Array(Schema.Struct({ name: Schema.String, "x-displayName": Schema.NonEmptyString })),
    )(document.tags);
    const declared = new Set(tags.map((tag) => tag.name));
    expect(declared.size).toBe(tags.length);
    for (const { path, method, operation } of operations) {
      for (const tag of operation.tags ?? []) {
        expect(declared.has(tag), `${method.toUpperCase()} ${path}: ${tag}`).toBe(true);
      }
    }
  });

  it("resolves every reference to a schema it holds", () => {
    const text = JSON.stringify(document);
    const references = [...text.matchAll(/"\$ref":"#\/components\/schemas\/([^"]+)"/gu)].map(
      (match) => match[1] ?? "",
    );
    const missing = [...new Set(references)].filter(
      (name) => !(decodeURIComponent(name) in document.components.schemas),
    );
    expect(references.length).toBeGreaterThan(0);
    expect(missing).toStrictEqual([]);
  });

  it("declares each changing operation's Idempotency-Key, and the workspace header everywhere", () => {
    for (const { path, method, operation } of operations) {
      const headers = (operation.parameters ?? []).flatMap((parameter) =>
        "in" in parameter && parameter.in === "header" ? [parameter.name] : [],
      );
      expect(headers, `${method} ${path}`).toContain("peal-workspace");
      if (method !== "get") expect(headers, `${method} ${path}`).toContain("idempotency-key");
    }
  });
  it("declares every query limit parameter as a bounded integer", () => {
    const limits = operations.flatMap(({ path, method, operation }) =>
      (operation.parameters ?? []).flatMap((parameter) =>
        "in" in parameter && parameter.in === "query" && parameter.name === "limit"
          ? [{ where: `${method.toUpperCase()} ${path}`, schema: parameter.schema }]
          : [],
      ),
    );
    expect(limits.length).toBeGreaterThan(20);
    for (const { where, schema } of limits) {
      expect(schema, where).toMatchObject({ type: "integer" });
      const bounded = schema as { readonly minimum?: unknown; readonly maximum?: unknown };
      expect(typeof bounded.minimum === "number" && bounded.minimum >= 1, where).toBe(true);
      expect(
        typeof bounded.maximum === "number" && bounded.maximum >= (bounded.minimum as number),
        where,
      ).toBe(true);
    }
  });
});

describe("the error catalogue", () => {
  it("gives every error one code, its tag in snake case, and a message", () => {
    const catalogue = errorCatalogue();
    expect(new Set(catalogue.map(({ code }) => code)).size).toBe(catalogue.length);
    for (const entry of catalogue) {
      expect(entry.code).toBe(errorCodeOf(entry.tag));
      expect(entry.message.length, entry.tag).toBeGreaterThan(10);
    }
    expect(catalogue.map(({ code }) => code)).toEqual(
      expect.arrayContaining([
        "invalid_request",
        "unauthenticated",
        "forbidden",
        "workspace_header_required",
        "workspace_not_found",
        "post_not_found",
        "not_found",
      ]),
    );
  });
});

describe("refused path spellings", () => {
  it("refuses encoded slashes, backslashes, semicolons and dot segments, in the path only", () => {
    for (const path of [
      "/api/v1/posts/a%2Fb",
      "/api/v1/posts/a%5cb",
      "/api/v1/posts/a\\b",
      "/api/v1/posts;x",
      "/api/v1/../x",
      "/api/v1/%2e%2e/x",
      "/api/v1/./x",
    ]) {
      expect(isRefusedPath(path), path).toBe(true);
    }
    for (const path of ["/api/v1/posts", "/api/v1/posts/abc?cursor=a%2Fb", "/api/v1/posts/a.b"]) {
      expect(isRefusedPath(path), path).toBe(false);
    }
  });
});
