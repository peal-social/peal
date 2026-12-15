import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";

import { buildPealOpenApiDocument } from "../../shared/src/Api.ts";
import { PealApiError, createPealClient } from "../src/index.ts";

void describe("@peal-social/sdk freshness & client contract", () => {
  void it("keeps packages/sdk/openapi.json strictly synchronized with @peal/shared PealHttpApi", () => {
    const generatedRaw = readFileSync(
      path.resolve(import.meta.dirname, "../openapi.json"),
      "utf-8"
    );

    const expectedDoc = buildPealOpenApiDocument();
    const generatedDoc: unknown = JSON.parse(generatedRaw);

    assert.deepEqual(generatedDoc, expectedDoc);
    assert.ok(expectedDoc.openapi.startsWith("3.1"));
    assert.equal(expectedDoc.info.title, "Peal V2 API");
    assert.ok("/v1/workspaces/{workspaceId}/posts" in expectedDoc.paths);
    assert.ok(
      "/v1/workspaces/{workspaceId}/ads/proposals" in expectedDoc.paths
    );
  });

  void it("sends Bearer auth headers, parses typed responses, and throws PealApiError on HTTP errors", async () => {
    let seenAuth = "";

    const client = createPealClient({
      apiKey: "peal_sk_sdk_test",
      baseUrl: "https://api.peal.example/",
      fetch: async (url, init) => {
        const headers = new Headers(init.headers);
        seenAuth = headers.get("authorization") ?? "";

        if (url.endsWith("/v1/health")) {
          return await Promise.resolve(
            Response.json({
              models: ["access"],
              ok: true,
              timestampMs: 123,
            })
          );
        }

        return await Promise.resolve(
          new Response("Forbidden", { status: 403 })
        );
      },
    });

    const health = await client.system.getHealth();

    assert.equal(health.ok, true);
    assert.equal(seenAuth, "Bearer peal_sk_sdk_test");

    await assert.rejects(
      async () => await client.workspaces.list(),
      PealApiError
    );
  });
});
