import { readFileSync } from "node:fs";
import { describe, expect, it } from "@effect/vitest";
import * as OpenApi from "effect/http-api/OpenApi";
import { errorCatalogue, errorCodeOf } from "../src/ErrorCatalogue.ts";
import { isRefusedPath } from "../src/PathSpelling.ts";
import { PublicApi } from "../src/PublicApi.ts";
import { apiVersion } from "../src/Version.ts";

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

  it("names the API's version and its bearer scheme", () => {
    expect(document.info.version).toBe(apiVersion);
    expect(document.components.securitySchemes).toHaveProperty("bearer");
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

  it("answers 400, 401, 403 and 404 on every operation, and links every tag to the docs", () => {
    for (const { path, method, operation } of operations) {
      for (const status of ["400", "401", "403", "404"]) {
        expect(operation.responses, `${method.toUpperCase()} ${path} ${status}`).toHaveProperty(
          status,
        );
      }
    }
    for (const tag of document.tags) expect(tag.externalDocs, tag.name).toBeDefined();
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

  it("declares the analytics export, a file as CSV or as JSON lines", () => {
    const exported = document.paths["/api/v1/analytics/export"]?.get;
    expect(exported?.operationId).toBe("analytics.export");
    expect(Object.keys(exported?.responses["200"]?.content ?? {}).toSorted()).toStrictEqual([
      "application/x-ndjson",
      "text/csv",
    ]);
    expect(
      (exported?.parameters ?? [])
        .map((parameter) => ("name" in parameter ? parameter.name : ""))
        .toSorted(),
    ).toEqual(expect.arrayContaining(["format", "from", "kind", "to"]));
  });
});
