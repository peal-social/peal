import { describe, expect, it } from "vitest";
import { handleEmojiData, servedByApi, serverPathOf } from "#server/handlers.ts";

describe("server API forwarding", () => {
  it("recognizes API, OAuth discovery, and server document paths", () => {
    expect(servedByApi("/api/auth/get-session")).toBeTruthy();
    expect(servedByApi("/api/rpc/publishing")).toBeTruthy();
    expect(servedByApi("/api/staff/health")).toBeTruthy();
    expect(servedByApi("/.well-known/oauth-authorization-server")).toBeTruthy();
    expect(servedByApi("/.well-known/api-catalog")).toBeTruthy();
    expect(servedByApi("/llms.txt")).toBeTruthy();
    expect(servedByApi("/login")).toBeFalsy();
    expect(servedByApi("/api-team/posts")).toBeFalsy();
  });

  it("rewrites /api/rpc/* and /api/staff/* to /rpc/* and /staff/*", () => {
    expect(serverPathOf("/api/rpc/publishing")).toBe("/rpc/publishing");
    expect(serverPathOf("/api/rpc/publishing/")).toBe("/rpc/publishing");
    expect(serverPathOf("/api/rpc/access-staff/")).toBe("/rpc/access-staff");
    expect(serverPathOf("/api/staff/users")).toBe("/staff/users");
    expect(serverPathOf("/api/auth/get-session")).toBe("/api/auth/get-session");
  });

  it("serves bundled emoji data for en and fr", () => {
    const en = handleEmojiData("/emoji-data/en/data.json");
    const fr = handleEmojiData("/emoji-data/fr/messages.json");
    const bad = handleEmojiData("/emoji-data/de/data.json");

    expect(en?.status).toBe(200);
    expect(fr?.status).toBe(200);
    expect(bad?.status).toBe(404);
  });
});
