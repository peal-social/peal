import { describe, expect, it } from "@effect/vitest";
import { normalizeHttpRoute, surfaceOfPath } from "../src/Route.ts";

describe("HTTP route normalization and surface classification", () => {
  it("classifies every request path into one of the five bounded surfaces", () => {
    expect(surfaceOfPath("/api/v1/posts")).toBe("public_api");
    expect(surfaceOfPath("/api/v1")).toBe("public_api");
    expect(surfaceOfPath("/rpc/publishing")).toBe("domain");
    expect(surfaceOfPath("/api/rpc/publishing/w/ws_1f7abae8d4fc420e99c99744895f3b10")).toBe(
      "domain",
    );
    expect(surfaceOfPath("/mcp")).toBe("mcp");
    expect(surfaceOfPath("/api/mcp")).toBe("mcp");
    expect(surfaceOfPath("/api/auth/get-session?disableCookieCache=true")).toBe("auth");
    expect(surfaceOfPath("/.well-known/openid-configuration")).toBe("auth");
    expect(surfaceOfPath("/api/client-errors")).toBe("internal");
    expect(surfaceOfPath("/api/me")).toBe("internal");
    expect(surfaceOfPath("/staff/publishing/Due")).toBe("internal");
  });

  it("replaces unbounded IDs, workspace IDs, short codes, tokens, and query strings", () => {
    expect(normalizeHttpRoute("/api/v1/posts?cursor=abc&limit=20")).toBe("/api/v1/posts");
    expect(normalizeHttpRoute("/api/rpc/publishing/w/ws_1f7abae8d4fc420e99c99744895f3b10")).toBe(
      "/api/rpc/publishing/w/:workspace",
    );
    expect(normalizeHttpRoute("/rpc/agent/w/my-custom-slug/")).toBe("/rpc/agent/w/:workspace");
    expect(
      normalizeHttpRoute(
        "/api/agent/conversations/01a236ed-de89-7210-bc74-3c0653dde8ee/transcript",
      ),
    ).toBe("/api/agent/conversations/:id/transcript");
    expect(normalizeHttpRoute("/api/v1/posts/post_01JABC1234567890")).toBe("/api/v1/posts/:id");
    expect(normalizeHttpRoute("/api/l/abc1234")).toBe("/api/l/:code");
    expect(normalizeHttpRoute("/l/abc1234")).toBe("/l/:code");
    expect(
      normalizeHttpRoute("/api/notifications/weekly-digest/unsubscribe/secret-token-value"),
    ).toBe("/api/notifications/weekly-digest/unsubscribe/:token");
    expect(normalizeHttpRoute("/")).toBe("/");
  });
});
