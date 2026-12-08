import { describe, expect, test } from "bun:test";

import { sqliteLiteral } from "../scripts/export-pg-to-d1.ts";
import { rawTargetOf, wrapBlogFetch } from "../src/cloudflare-worker.ts";

const okUpstream = () =>
  new Response("ok", {
    headers: { "content-type": "text/html; charset=utf-8" },
    status: 200,
  });

describe("cloudflare blog worker wrapper", () => {
  test("extracts raw request target before URL normalization", () => {
    expect(rawTargetOf("https://peal.social/blog/%2e%2e/_emdash?a=1")).toBe(
      "/blog/%2e%2e/_emdash?a=1"
    );
    expect(rawTargetOf("https://peal.social")).toBe("/");
  });

  test("refuses dot-segment and encoded-traversal paths before calling upstream", async () => {
    let called = false;

    const handler = wrapBlogFetch(() => {
      called = true;

      return okUpstream();
    });

    // Double-encoded and encoded-backslash targets survive WHATWG Request URL parsing.
    const encodedResponses = await Promise.all(
      [
        "https://peal.social/blog/%252e%252e/_emdash",
        "https://peal.social/blog/%5c_emdash",
      ].map(
        async (url) =>
          await handler(new Request(url), { CF_ACCESS_REQUIRED: "true" }, {})
      )
    );

    for (const response of encodedResponses) {
      expect(response.status).toBe(404);
      expect(response.headers.get("X-Content-Type-Options")).toBe("nosniff");
      expect(response.headers.get("Strict-Transport-Security")).toBe(
        "max-age=63072000; includeSubDomains"
      );
    }

    // Raw unnormalized targets as Cloudflare workerd delivers them on the wire.
    const rawResponses = await Promise.all(
      [
        "https://peal.social/blog/%2e%2e/_emdash/api",
        "https://peal.social/blog/../_emdash",
      ].map(async (rawUrl) => {
        const syntheticRequest = new Request("https://peal.social/blog");

        Object.defineProperty(syntheticRequest, "url", { value: rawUrl });

        return await handler(
          syntheticRequest,
          { CF_ACCESS_REQUIRED: "true" },
          {}
        );
      })
    );

    for (const response of rawResponses) {
      expect(response.status).toBe(404);
    }

    const baseEmDash = await handler(
      new Request("https://peal.social/blog/_emdash"),
      { CF_ACCESS_REQUIRED: "true" },
      {}
    );

    expect(baseEmDash.status).toBe(404);

    expect(called).toBe(false);
  });

  test("enforces Cf-Access-Jwt-Assertion on /_emdash admin paths when required", async () => {
    const handler = wrapBlogFetch(okUpstream);

    const deniedRoot = await handler(
      new Request("https://peal.social/_emdash"),
      { CF_ACCESS_REQUIRED: "true" },
      {}
    );

    expect(deniedRoot.status).toBe(403);

    const deniedAdmin = await handler(
      new Request("https://peal.social/_emdash/admin"),
      { CF_ACCESS_REQUIRED: "true" },
      {}
    );

    expect(deniedAdmin.status).toBe(403);

    const allowedAdmin = await handler(
      new Request("https://peal.social/_emdash/admin", {
        headers: { "Cf-Access-Jwt-Assertion": "eyJhbGciOiJSUzI1NiJ9.test.sig" },
      }),
      { CF_ACCESS_REQUIRED: "true" },
      {}
    );

    expect(allowedAdmin.status).toBe(200);
    expect(allowedAdmin.headers.get("Referrer-Policy")).toBe(
      "strict-origin-when-cross-origin"
    );
  });

  test("keeps public blog pages, media files, and health check accessible without Access JWT", async () => {
    const handler = wrapBlogFetch(okUpstream);

    const responses = await Promise.all(
      [
        "https://peal.social/blog",
        "https://peal.social/blog/fr/launch",
        "https://peal.social/_emdash/api/media/file/01JABCDEF123.webp",
        "https://peal.social/_emdash/api/health",
      ].map(
        async (url) =>
          await handler(new Request(url), { CF_ACCESS_REQUIRED: "true" }, {})
      )
    );

    for (const response of responses) {
      expect(response.status).toBe(200);
      expect(response.headers.get("X-Content-Type-Options")).toBe("nosniff");
    }
  });
});

describe("export-pg-to-d1 sqliteLiteral", () => {
  test("formats Postgres values as safe SQLite literals", () => {
    expect(sqliteLiteral(null)).toBe("NULL");
    expect(sqliteLiteral(true)).toBe("1");
    expect(sqliteLiteral(false)).toBe("0");
    expect(sqliteLiteral(42)).toBe("42");
    expect(sqliteLiteral("O'Reilly")).toBe("'O''Reilly'");
    expect(sqliteLiteral(new Date("2026-12-08T10:00:00.000Z"))).toBe(
      "'2026-12-08T10:00:00.000Z'"
    );
    expect(sqliteLiteral({ a: 1 })).toBe("'{\"a\":1}'");
  });
});
