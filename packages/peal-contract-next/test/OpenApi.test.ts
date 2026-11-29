import { describe, expect, it } from "@effect/vitest";
import { readFileSync } from "node:fs";
import * as OpenApi from "effect/http-api/OpenApi";
import { PublicApi } from "../src/PublicApi.ts";

describe("the OpenAPI document", () => {
  it("is what out/openapi.json holds (bun nx run peal-contract-next:generate)", () => {
    const committed: unknown = JSON.parse(readFileSync(new URL("../out/openapi.json", import.meta.url), "utf8"));
    expect(OpenApi.fromApi(PublicApi)).toStrictEqual(committed);
  });

  it("serves the short links and the audit logs under /api/v1, and nothing else", () => {
    const paths = Object.keys(OpenApi.fromApi(PublicApi).paths).toSorted();
    expect(paths).toStrictEqual(["/api/v1/audit-logs", "/api/v1/links", "/api/v1/links/settings", "/api/v1/links/status", "/api/v1/links/{code}"]);
  });
});
