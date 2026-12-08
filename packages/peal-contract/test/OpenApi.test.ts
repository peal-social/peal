import { readFileSync } from "node:fs";
import { describe, expect, it } from "@effect/vitest";
import * as OpenApi from "effect/http-api/OpenApi";
import * as Schema from "effect/Schema";
import { errorCatalogue, generalErrorOf } from "../src/ErrorCatalogue.ts";
import { errorCodeOf, generalErrors } from "../src/ErrorCodes.ts";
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

/** A schema of the document, read as plain JSON. */
type Json = Readonly<Record<string, unknown>>;
const isJson = (value: unknown): value is Json =>
  typeof value === "object" && value !== null && !Array.isArray(value);
const schemas: Readonly<Record<string, Json>> = Object.fromEntries(
  Object.entries(document.components.schemas).flatMap(([name, schema]) =>
    isJson(schema) ? [[name, schema]] : [],
  ),
);
const propertyOf = (schema: Json | undefined, name: string): Json | undefined => {
  const properties = schema?.["properties"];
  const property = isJson(properties) ? properties[name] : undefined;
  return isJson(property) ? property : undefined;
};
/** The tag of an error schema: its `_tag`'s single value. */
const tagOf = (schema: Json): string | undefined => {
  const values = propertyOf(schema, "_tag")?.["enum"];
  return Array.isArray(values) && values.length === 1 && typeof values[0] === "string"
    ? values[0]
    : undefined;
};
/** The schemas an answer of a status may carry, by name. */
const answeredWith = (operation: Operation, status: string): ReadonlyArray<string> => {
  const response: unknown = (operation.responses as Record<string, unknown>)[status];
  const content = isJson(response) ? response["content"] : undefined;
  const json = isJson(content) ? content["application/json"] : undefined;
  const schema = isJson(json) ? json["schema"] : undefined;
  const members: ReadonlyArray<unknown> =
    isJson(schema) && Array.isArray(schema["anyOf"]) ? schema["anyOf"] : [schema];
  return members.flatMap((member) =>
    isJson(member) && typeof member["$ref"] === "string"
      ? [member["$ref"].replace("#/components/schemas/", "")]
      : [],
  );
};
/** The general errors the document states every operation may answer. */
const serverErrors = generalErrors.filter(({ status }) => status >= 500);

describe("the document's errors", () => {
  it("names every error after its tag and requires the envelope the server fills", () => {
    const errors = Object.entries(schemas).flatMap(([name, schema]) => {
      const tag = tagOf(schema);
      return tag === undefined ? [] : [{ name, schema, tag }];
    });
    expect(errors.length).toBeGreaterThan(100);
    for (const { name, schema, tag } of errors) {
      expect(name).toBe(tag);
      expect(schema["required"], tag).toEqual(
        expect.arrayContaining(["_tag", "code", "message", "requestId"]),
      );
      expect(propertyOf(schema, "code"), tag).toStrictEqual({
        type: "string",
        enum: [errorCodeOf(tag)],
      });
    }
    const unstated = new Set<string>(
      generalErrors.filter(({ status }) => status < 500).map(({ tag }) => tag),
    );
    for (const entry of errorCatalogue()) {
      if (unstated.has(entry.tag)) continue;
      expect(propertyOf(schemas[entry.tag], "code")?.["enum"], entry.tag).toStrictEqual([
        entry.code,
      ]);
    }
  });

  it("documents the general server errors on every operation", () => {
    for (const { path, method, operation } of operations) {
      for (const { status, tag } of serverErrors) {
        expect(answeredWith(operation, String(status)), `${method} ${path}`).toContain(tag);
      }
    }
    for (const { status, tag } of serverErrors) {
      expect(propertyOf(schemas[tag], "code")?.["enum"]).toStrictEqual([
        generalErrorOf(status).code,
      ]);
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
