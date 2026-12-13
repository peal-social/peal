// @vitest-environment node
import { mkdtempSync, mkdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import * as NodeHttpServer from "@effect/platform-node/NodeHttpServer";
import * as Effect from "effect/Effect";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientResponse from "effect/http/HttpClientResponse";
import * as HttpRouter from "effect/http/HttpRouter";
import * as Layer from "effect/Layer";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { makeWebRoutes, resolveApiTarget } from "../src/server-app.ts";

describe("peal-web production server", () => {
  let tmpRoot = "";
  let clientDir = "";
  let outsideSecret = "";

  beforeAll(() => {
    tmpRoot = mkdtempSync(path.join(os.tmpdir(), "peal-web-server-"));
    clientDir = path.join(tmpRoot, "client");
    mkdirSync(path.join(clientDir, "assets"), { recursive: true });
    writeFileSync(
      path.join(clientDir, "index.html"),
      "<!doctype html><html><head><title>Peal</title></head><body><div id='app'>spa</div></body></html>",
    );
    writeFileSync(path.join(clientDir, "assets", "app-123.js"), "console.log('ok');");
    writeFileSync(path.join(clientDir, "empty.txt"), "");
    outsideSecret = path.join(tmpRoot, "secret.txt");
    writeFileSync(outsideSecret, "TOP_SECRET");
    symlinkSync(outsideSecret, path.join(clientDir, "leak.txt"));
  });

  afterAll(() => {
    rmSync(tmpRoot, { recursive: true, force: true });
  });

  const makeHandler = (
    upstreamHandler: (
      request: Parameters<Parameters<typeof HttpClient.make>[0]>[0],
    ) => Response | Promise<Response>,
    extraOptions?: { readonly crispWebsiteId?: string | null | undefined },
  ) => {
    const mockClient = Layer.succeed(
      HttpClient.HttpClient,
      HttpClient.make((request) =>
        Effect.promise(async () => {
          const res = await upstreamHandler(request);
          return HttpClientResponse.fromWeb(request, res);
        }),
      ),
    );
    const appLayer = makeWebRoutes({
      apiBase: "http://api.internal:8787",
      clientDir,
      ...(extraOptions?.crispWebsiteId === undefined
        ? {}
        : { crispWebsiteId: extraOptions.crispWebsiteId }),
    }).pipe(Layer.provideMerge(NodeHttpServer.layerHttpServices), Layer.provideMerge(mockClient));
    return HttpRouter.toWebHandler(appLayer);
  };

  it("validates /api proxy URLs and rejects traversal or origin escape", () => {
    expect(resolveApiTarget("http://api.internal:8787", "/api/posts?page=1")).toBe(
      "http://api.internal:8787/api/posts?page=1",
    );
    expect(resolveApiTarget("http://api.internal:8787", "/api")).toBe(
      "http://api.internal:8787/api",
    );
    expect(resolveApiTarget("http://api.internal:8787", "/api/../internal")).toBeNull();
    expect(resolveApiTarget("http://api.internal:8787", "/api/%2e%2e/internal")).toBeNull();
    expect(resolveApiTarget("http://api.internal:8787", "/api/..%5cinternal")).toBeNull();
    expect(resolveApiTarget("http://api.internal:8787", "//evil.example/api")).toBeNull();
    expect(resolveApiTarget("http://api.internal:8787", "https://evil.example/api")).toBeNull();
  });

  it("serves /healthz, SPA fallback, hashed assets, 0-byte files, and strict 404s with security headers", async () => {
    const { handler, dispose } = makeHandler(() => new Response("unused"));
    try {
      const health = await handler(new Request("http://localhost/healthz"));
      expect(health.status).toBe(200);
      expect(await health.json()).toEqual({ ok: true });
      expect(health.headers.get("x-frame-options")).toBe("DENY");
      expect(health.headers.get("x-content-type-options")).toBe("nosniff");

      const spa = await handler(new Request("http://localhost/acme/posts"));
      expect(spa.status).toBe(200);
      expect(spa.headers.get("cache-control")).toBe("no-cache");
      expect(await spa.text()).toContain("<div id='app'>spa</div>");

      const asset = await handler(new Request("http://localhost/assets/app-123.js"));
      expect(asset.status).toBe(200);
      expect(asset.headers.get("cache-control")).toBe("public, max-age=31536000, immutable");

      // 0-byte static files return 200 rather than 404
      const empty = await handler(new Request("http://localhost/empty.txt"));
      expect(empty.status).toBe(200);
      expect(await empty.text()).toBe("");

      // Missing hashed asset or non-HTML extension returns 404, not SPA index.html
      const missingChunk = await handler(new Request("http://localhost/assets/stale-chunk.js"));
      expect(missingChunk.status).toBe(404);
      expect(missingChunk.headers.get("x-content-type-options")).toBe("nosniff");

      const missingCss = await handler(new Request("http://localhost/missing.css"));
      expect(missingCss.status).toBe(404);

      // Traversal, bad percent-encoding, null byte, and symlink escape rejected
      const traversal = await handler(new Request("http://localhost/%2e%2e/secret.txt"));
      expect(traversal.status).toBe(404);

      const badEncoding = await handler(new Request("http://localhost/%E0%A4%A"));
      expect([400, 404]).toContain(badEncoding.status);

      const nullByte = await handler(new Request("http://localhost/index.html%00.png"));
      expect(nullByte.status).toBe(400);

      const symlinkEscape = await handler(new Request("http://localhost/leak.txt"));
      expect(symlinkEscape.status).toBe(404);
    } finally {
      await dispose();
    }
  });

  it("proxies /api with stripped encoding/hop-by-hop headers, intact Set-Cookie, redirects, peal-workspace header, and HEAD length", async () => {
    const seenUrls: string[] = [];
    let seenWorkspaceHeader: string | null = null;
    const { handler, dispose } = makeHandler((request) => {
      seenUrls.push(request.url);
      if (request.url.endsWith("/api/rpc/social-accounts")) {
        seenWorkspaceHeader = request.headers["peal-workspace"] ?? null;
        return new Response(JSON.stringify({ ok: true }), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }
      if (request.url.endsWith("/api/auth/login")) {
        const headers = new Headers({
          "content-type": "application/json",
          "content-encoding": "gzip",
          "transfer-encoding": "chunked",
          connection: "keep-alive, x-custom-hop",
          "x-custom-hop": "drop-me",
        });
        headers.append(
          "set-cookie",
          "peal_session=abc; Path=/; HttpOnly; Expires=Thu, 01 Jan 2030 00:00:00 GMT",
        );
        headers.append("set-cookie", "peal_csrf=xyz; Path=/; SameSite=Lax");
        return new Response(JSON.stringify({ ok: true }), {
          status: 200,
          headers,
        });
      }
      if (request.url.endsWith("/api/oauth/start")) {
        return new Response(null, {
          status: 302,
          headers: { location: "https://provider.example/authorize" },
        });
      }
      if (request.method === "HEAD") {
        return new Response(null, {
          status: 200,
          headers: { "content-length": "4096" },
        });
      }
      return new Response("ok", { status: 200 });
    });

    try {
      const login = await handler(
        new Request("http://localhost/api/auth/login", { method: "POST" }),
      );
      expect(login.status).toBe(200);
      expect(await login.json()).toEqual({ ok: true });
      expect(login.headers.get("content-encoding")).toBeNull();
      expect(login.headers.get("transfer-encoding")).toBeNull();
      expect(login.headers.get("connection")).toBeNull();
      expect(login.headers.get("x-custom-hop")).toBeNull();
      expect(login.headers.get("x-frame-options")).toBe("DENY");
      expect(login.headers.getSetCookie()).toHaveLength(2);

      // Redirects are passed back to browser verbatim
      const redirect = await handler(new Request("http://localhost/api/oauth/start"));
      expect(redirect.status).toBe(302);
      expect(redirect.headers.get("location")).toBe("https://provider.example/authorize");

      // HEAD preserves upstream content-length
      const head = await handler(new Request("http://localhost/api/media/1", { method: "HEAD" }));
      expect(head.status).toBe(200);
      expect(head.headers.get("content-length")).toBe("4096");

      // Workspace scope header is forwarded intact to upstream /api
      const rpc = await handler(
        new Request("http://localhost/api/rpc/social-accounts", {
          method: "POST",
          headers: { "peal-workspace": "ws-north" },
        }),
      );
      expect(rpc.status).toBe(200);
      expect(seenWorkspaceHeader).toBe("ws-north");

      // Encoded traversal inside /api never reaches upstream
      const escaped = await handler(new Request("http://localhost/api/%2e%2e/internal"));
      expect(escaped.status).toBeLessThan(500);
      expect(seenUrls.some((u) => u.includes("/internal"))).toBe(false);

      // Unknown HTTP method returns 405 Method Not Allowed (never coerced to GET)
      const unknownMethod = await handler(
        new Request("http://localhost/api/posts", { method: "MKCOL" }),
      );
      expect([404, 405]).toContain(unknownMethod.status);
    } finally {
      await dispose();
    }
  });

  it("injects runtime peal-crisp-website-id meta tag into HTML only when configured", async () => {
    const websiteId = "123e4567-e89b-12d3-a456-426614174000";
    const { handler, dispose } = makeHandler(() => new Response("unused"), {
      crispWebsiteId: websiteId,
    });
    try {
      const spa = await handler(new Request("http://localhost/acme/posts"));
      expect(spa.status).toBe(200);
      expect(spa.headers.get("content-type")).toContain("text/html");
      const body = await spa.text();
      expect(body).toContain(`<meta name="peal-crisp-website-id" content="${websiteId}" />`);
      expect(body).toContain("<div id='app'>spa</div>");

      // Non-HTML assets are never mutated
      const asset = await handler(new Request("http://localhost/assets/app-123.js"));
      expect(await asset.text()).not.toContain("peal-crisp-website-id");
    } finally {
      await dispose();
    }

    // Malformed / XSS website IDs are rejected even when passed directly to makeWebRoutes
    const xssHandler = makeHandler(() => new Response("unused"), {
      crispWebsiteId: '"><script>alert(1)</script>',
    });
    try {
      const spa = await xssHandler.handler(new Request("http://localhost/acme/posts"));
      const body = await spa.text();
      expect(body).not.toContain("peal-crisp-website-id");
      expect(body).not.toContain("<script>");
    } finally {
      await xssHandler.dispose();
    }
  });
});
