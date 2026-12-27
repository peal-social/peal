import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { brotliCompressSync, brotliDecompressSync, constants as zlibConstants } from "node:zlib";
import { BunFileSystem } from "@effect/platform-bun";
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as HttpRouter from "effect/http/HttpRouter";
import * as HttpServerResponse from "effect/http/HttpServerResponse";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import { ServerConfigTest } from "../src/config/ServerConfig.ts";
import { StaticAppSpaRoutes } from "../src/http/StaticAppSpaRoutes.ts";

const INDEX_HTML = "<!doctype html><html><body>peal-spa-shell</body></html>";
const APP_JS_V1 = 'console.log("v1");'.repeat(32);
const APP_JS_V2 = 'console.log("v2");';
const STYLES_CSS = "body { margin: 0; }";
/** The first bytes of any PNG file. */
const LOGO_PNG = Uint8Array.of(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a);
const FAVICON_SVG = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16"></svg>';

const compressBr = (content: string): Buffer => {
  const raw = Buffer.from(content, "utf8");

  return brotliCompressSync(raw, {
    params: {
      [zlibConstants.BROTLI_PARAM_MODE]: zlibConstants.BROTLI_MODE_TEXT,
      [zlibConstants.BROTLI_PARAM_QUALITY]: 11,
      [zlibConstants.BROTLI_PARAM_SIZE_HINT]: raw.length,
    },
  });
};

const APP_JS_V1_BR = compressBr(APP_JS_V1);
const INDEX_HTML_BR = compressBr(INDEX_HTML);
const FAVICON_SVG_BR = compressBr(FAVICON_SVG);

interface TestFixture {
  readonly appJsBrPath: string;
  readonly appJsPath: string;
  readonly cleanup: () => void;
  readonly distDir: string;
  readonly dispose: () => Promise<void>;
  readonly existsCounts: Map<string, number>;
  readonly handler: (request: Request) => Promise<Response>;
  readonly readFileCounts: Map<string, number>;
  readonly stylesCssBrPath: string;
  readonly stylesCssPath: string;
}

/** Routes of other modules, as `main.ts` merges them next to the static app. */
const OtherModuleRoutes = HttpRouter.use(
  Effect.fn(function* (router) {
    yield* router.add("GET", "/other/module/page", HttpServerResponse.text("other-module"));
    yield* router.add("GET", "/other/:kind/:id", HttpServerResponse.text("other-param"));
    yield* router.add("GET", "/other/refused/page/:id", HttpServerResponse.empty({ status: 404 }));
    yield* router.add("*", "/files/*", HttpServerResponse.text("other-wildcard"));
    yield* router.add("POST", "/other/post/only/route", HttpServerResponse.text("posted"));
  }),
);

const BROWSER_ACCEPT = "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8";

const makeFixture = (): TestFixture => {
  const rootDir = mkdtempSync(path.join(tmpdir(), "peal-static-spa-"));
  const distDir = path.join(rootDir, "dist");
  const assetsDir = path.join(distDir, "assets");
  const appJsPath = path.join(assetsDir, "app.js");
  const appJsBrPath = `${appJsPath}.br`;
  const stylesCssPath = path.join(assetsDir, "styles.css");
  const stylesCssBrPath = `${stylesCssPath}.br`;

  mkdirSync(path.join(assetsDir, "email"), { recursive: true });
  writeFileSync(path.join(assetsDir, "email", "peal-mark-v1.png"), LOGO_PNG);
  writeFileSync(path.join(distDir, "index.html"), INDEX_HTML);
  writeFileSync(path.join(distDir, "index.html.br"), INDEX_HTML_BR);
  writeFileSync(path.join(distDir, "favicon.svg"), FAVICON_SVG);
  writeFileSync(path.join(distDir, "favicon.svg.br"), FAVICON_SVG_BR);
  writeFileSync(appJsPath, APP_JS_V1);
  writeFileSync(appJsBrPath, APP_JS_V1_BR);
  writeFileSync(stylesCssPath, STYLES_CSS);
  writeFileSync(path.join(rootDir, "secret.js"), 'console.log("top-secret");');

  const existsCounts = new Map<string, number>();
  const readFileCounts = new Map<string, number>();

  const countingFsLayer = Layer.effect(
    FileSystem.FileSystem,
    Effect.gen(function* () {
      const base = yield* FileSystem.FileSystem;

      return FileSystem.FileSystem.of({
        ...base,
        exists: (filePath) => {
          existsCounts.set(filePath, (existsCounts.get(filePath) ?? 0) + 1);

          return base.exists(filePath);
        },
        readFile: (filePath) => {
          readFileCounts.set(filePath, (readFileCounts.get(filePath) ?? 0) + 1);

          return base.readFile(filePath);
        },
      });
    }),
  ).pipe(Layer.provide(BunFileSystem.layer));

  const routesLayer = StaticAppSpaRoutes.pipe(
    Layer.provide([
      ServerConfigTest({ appDistDir: Option.some(distDir) }),
      countingFsLayer,
      Path.layer,
    ]),
  );

  const { dispose, handler } = HttpRouter.toWebHandler(
    Layer.mergeAll(OtherModuleRoutes, routesLayer),
    { disableLogger: true },
  );

  return {
    appJsBrPath,
    appJsPath,
    cleanup: () => rmSync(rootDir, { force: true, recursive: true }),
    distDir,
    dispose,
    existsCounts,
    handler,
    readFileCounts,
    stylesCssBrPath,
    stylesCssPath,
  };
};

describe("StaticAppSpaRoutes", () => {
  it("opens the app with status 404 when a browser asks for an address no route has", async () => {
    const fixture = makeFixture();

    try {
      for (const pathname of ["/nope/abc", "/nope/abc/def?x=1", "/acme/settingz/", "/apix/abc"]) {
        const response = await fixture.handler(
          new Request(`http://peal.local${pathname}`, { headers: { accept: BROWSER_ACCEPT } }),
        );

        expect(response.status, pathname).toBe(404);
        expect(response.headers.get("content-type"), pathname).toContain("text/html");
        expect(response.headers.get("cache-control"), pathname).toBe("no-store");
        expect(response.headers.get("x-frame-options"), pathname).toBe("DENY");
        expect(await response.text(), pathname).toBe(INDEX_HTML);
      }

      const brRes = await fixture.handler(
        new Request("http://peal.local/nope/abc", {
          headers: { accept: BROWSER_ACCEPT, "accept-encoding": "br" },
        }),
      );
      expect(brRes.status).toBe(404);
      expect(brRes.headers.get("content-encoding")).toBe("br");
      expect(brotliDecompressSync(Buffer.from(await brRes.arrayBuffer())).toString("utf8")).toBe(
        INDEX_HTML,
      );

      // The 404 must not leak into the shell that real pages get.
      const home = await fixture.handler(new Request("http://peal.local/"));
      expect(home.status).toBe(200);
      expect(home.headers.get("cache-control")).toBe("no-cache");
    } finally {
      await fixture.dispose();
      fixture.cleanup();
    }
  });

  it("lets a mail app load the logo of the emails", async () => {
    const fixture = makeFixture();

    try {
      const response = await fixture.handler(
        new Request("http://peal.local/assets/email/peal-mark-v1.png", {
          headers: { "accept-encoding": "gzip, br", referer: "https://mail.example/" },
        }),
      );

      expect(response.status).toBe(200);
      expect(response.headers.get("content-type")).toBe("image/png");
      expect(response.headers.get("content-encoding")).toBeNull();
      expect(response.headers.get("cross-origin-resource-policy")).toBeNull();
      expect(new Uint8Array(await response.arrayBuffer())).toEqual(LOGO_PNG);
    } finally {
      await fixture.dispose();
      fixture.cleanup();
    }
  });

  it("keeps the empty 404 for unknown machine addresses, even for a browser", async () => {
    const fixture = makeFixture();

    try {
      const machinePaths = [
        "/api/nope",
        "/API/nope",
        "//api/nope",
        "/%61pi/nope",
        "/api%2Fnope/abc",
        "/api/%zz",
        `/api/${"x".repeat(500)}`,
        "/oauth/nope",
        "/.well-known/nope",
        "/v1/Nope/key",
        "/rpc/nope",
        "/webhooks/nope",
        "/pulse/site/nope",
      ];

      for (const pathname of machinePaths) {
        const response = await fixture.handler(
          new Request(`http://peal.local${pathname}`, { headers: { accept: BROWSER_ACCEPT } }),
        );

        expect(response.status, pathname).toBe(404);
        expect(response.headers.get("content-type"), pathname).toBeNull();
        expect(await response.text(), pathname).toBe("");
      }

      const asset = await fixture.handler(
        new Request("http://peal.local/assets/gone.js", { headers: { accept: BROWSER_ACCEPT } }),
      );
      expect(asset.status).toBe(404);
      expect(await asset.text()).toBe("");
    } finally {
      await fixture.dispose();
      fixture.cleanup();
    }
  });

  it("keeps the empty 404 for requests that aren't a browser opening a page", async () => {
    const fixture = makeFixture();

    try {
      const requests: ReadonlyArray<RequestInit> = [
        {},
        { headers: { accept: "*/*" } },
        { headers: { accept: "application/json" } },
        { headers: { accept: "image/avif,image/webp,*/*;q=0.8" } },
        { headers: { accept: "application/json, text/html;q=0" } },
        { headers: { accept: BROWSER_ACCEPT }, method: "POST" },
        { headers: { accept: BROWSER_ACCEPT }, method: "DELETE" },
      ];

      for (const init of requests) {
        const response = await fixture.handler(new Request("http://peal.local/nope/abc", init));

        expect(response.status, JSON.stringify(init)).toBe(404);
        expect(response.headers.get("content-type"), JSON.stringify(init)).toBeNull();
        expect(await response.text(), JSON.stringify(init)).toBe("");
      }
    } finally {
      await fixture.dispose();
      fixture.cleanup();
    }
  });

  it("never replaces what a route of another module answers", async () => {
    const fixture = makeFixture();

    try {
      const answers: ReadonlyArray<readonly [string, string, number, string]> = [
        ["GET", "/other/module/page", 200, "other-module"],
        ["GET", "/other/some/thing", 200, "other-param"],
        ["GET", "/files/a/b/c", 200, "other-wildcard"],
        ["POST", "/other/post/only/route", 200, "posted"],
        ["GET", "/other/refused/page/1", 404, ""],
      ];

      for (const [method, pathname, status, body] of answers) {
        const response = await fixture.handler(
          new Request(`http://peal.local${pathname}`, {
            headers: { accept: BROWSER_ACCEPT },
            method,
          }),
        );

        expect(response.status, pathname).toBe(status);
        expect(await response.text(), pathname).toBe(body);
      }
    } finally {
      await fixture.dispose();
      fixture.cleanup();
    }
  });

  it("returns uncached 404 for missing /assets/* paths with a file extension", async () => {
    const fixture = makeFixture();

    try {
      const missingPaths = [
        "/assets/index-missing.js",
        "/assets/index-missing.css",
        "/assets/index-missing.js.map",
        "/assets/logo.svg",
        "/assets/sub/.hidden.js",
        "/ASSETS/index-missing.js",
        "/assets/..%2F..%2Fsecret.js",
      ];

      for (const pathname of missingPaths) {
        const response = await fixture.handler(new Request(`http://peal.local${pathname}`));
        const body = await response.text();

        expect(response.status, pathname).toBe(404);
        expect(response.headers.get("cache-control"), pathname).toBe("no-store");
        expect(response.headers.get("x-content-type-options"), pathname).toBe("nosniff");
        expect(body, pathname).not.toContain("peal-spa-shell");
        expect(body, pathname).not.toContain("top-secret");
      }
    } finally {
      await fixture.dispose();
      fixture.cleanup();
    }
  });

  it("falls back to index.html for extensionless and non-extension /assets/* SPA routes", async () => {
    const fixture = makeFixture();

    try {
      const spaPaths = [
        "/assets/publish",
        "/assets/publish/post_123",
        "/assets/media",
        "/assets/settings/billing",
        "/assets/publish/",
        "/assets/v1.0/publish",
        "/assets/foo.",
        "/assets/foo..",
        "/assets/.hidden",
        "/assets/sub/.hidden",
        "/assets/foo.js/",
        "/assets/.",
        "/assets/..",
      ];

      for (const pathname of spaPaths) {
        const response = await fixture.handler(new Request(`http://peal.local${pathname}`));
        const body = await response.text();

        expect(response.status, pathname).toBe(200);
        expect(response.headers.get("content-type"), pathname).toContain("text/html");
        expect(body, pathname).toBe(INDEX_HTML);
      }
    } finally {
      await fixture.dispose();
      fixture.cleanup();
    }
  });

  it("serves existing assets with immutable caching", async () => {
    const fixture = makeFixture();

    try {
      const jsRes = await fixture.handler(new Request("http://peal.local/assets/app.js"));
      expect(jsRes.status).toBe(200);
      expect(jsRes.headers.get("content-type")).toBe("application/javascript; charset=utf-8");
      expect(jsRes.headers.get("cache-control")).toBe("public, max-age=31536000, immutable");
      expect(jsRes.headers.get("x-content-type-options")).toBe("nosniff");
      expect(await jsRes.text()).toBe(APP_JS_V1);

      const cssRes = await fixture.handler(new Request("http://peal.local/assets/styles.css"));
      expect(cssRes.status).toBe(200);
      expect(cssRes.headers.get("content-type")).toBe("text/css; charset=utf-8");
      expect(cssRes.headers.get("cache-control")).toBe("public, max-age=31536000, immutable");
    } finally {
      await fixture.dispose();
      fixture.cleanup();
    }
  });

  it("does not cache misses or let 300 missing requests starve real assets", async () => {
    const fixture = makeFixture();

    try {
      for (let index = 0; index < 300; index += 1) {
        const missRes = await fixture.handler(
          new Request(`http://peal.local/assets/miss-${index}.js`),
        );
        expect(missRes.status).toBe(404);
        expect(missRes.headers.get("cache-control")).toBe("no-store");
        expect(missRes.headers.get("x-content-type-options")).toBe("nosniff");
      }

      const missZeroPath = path.join(fixture.distDir, "assets", "miss-0.js");
      const existsBeforeRepeat = fixture.existsCounts.get(missZeroPath) ?? 0;
      const repeatMissRes = await fixture.handler(
        new Request("http://peal.local/assets/miss-0.js"),
      );
      expect(repeatMissRes.status).toBe(404);
      expect(fixture.existsCounts.get(missZeroPath)).toBe(existsBeforeRepeat + 1);

      const firstHit = await fixture.handler(new Request("http://peal.local/assets/app.js"));
      expect(firstHit.status).toBe(200);
      expect(await firstHit.text()).toBe(APP_JS_V1);

      const secondHit = await fixture.handler(new Request("http://peal.local/assets/app.js"));
      expect(secondHit.status).toBe(200);
      expect(await secondHit.text()).toBe(APP_JS_V1);

      writeFileSync(fixture.appJsPath, APP_JS_V2);

      const thirdHit = await fixture.handler(new Request("http://peal.local/assets/app.js"));
      expect(thirdHit.status).toBe(200);
      expect(await thirdHit.text()).toBe(APP_JS_V1);
      expect(fixture.readFileCounts.get(fixture.appJsPath)).toBe(1);
    } finally {
      await fixture.dispose();
      fixture.cleanup();
    }
  });

  it("serves precompressed .br asset when Accept-Encoding includes br", async () => {
    const fixture = makeFixture();

    try {
      for (const acceptEncoding of [
        "gzip, deflate, br, zstd",
        "BR",
        "br;q=1",
        "br;q=1.0",
        "gzip, br;q=0.5",
        "br;ext;foo=1;q=0.5",
      ]) {
        const response = await fixture.handler(
          new Request("http://peal.local/assets/app.js", {
            headers: { "accept-encoding": acceptEncoding },
          }),
        );
        const compressed = Buffer.from(await response.arrayBuffer());

        expect(response.status, acceptEncoding).toBe(200);
        expect(response.headers.get("content-encoding"), acceptEncoding).toBe("br");
        expect(response.headers.get("vary"), acceptEncoding).toBe("Accept-Encoding");
        expect(response.headers.get("content-type"), acceptEncoding).toBe(
          "application/javascript; charset=utf-8",
        );
        expect(response.headers.get("cache-control"), acceptEncoding).toBe(
          "public, max-age=31536000, immutable",
        );
        expect(response.headers.get("x-content-type-options"), acceptEncoding).toBe("nosniff");
        expect(brotliDecompressSync(compressed).toString("utf8"), acceptEncoding).toBe(APP_JS_V1);
      }

      const rootRes = await fixture.handler(
        new Request("http://peal.local/", {
          headers: { "accept-encoding": "gzip, deflate, br" },
        }),
      );
      expect(rootRes.status).toBe(200);
      expect(rootRes.headers.get("content-encoding")).toBe("br");
      expect(rootRes.headers.get("vary")).toBe("Accept-Encoding");
      expect(rootRes.headers.get("content-type")).toContain("text/html");
      expect(rootRes.headers.get("cache-control")).toBe("no-cache");
      expect(rootRes.headers.get("x-frame-options")).toBe("DENY");
      expect(brotliDecompressSync(Buffer.from(await rootRes.arrayBuffer())).toString("utf8")).toBe(
        INDEX_HTML,
      );

      const rawRootRes = await fixture.handler(new Request("http://peal.local/"));
      expect(rawRootRes.status).toBe(200);
      expect(rawRootRes.headers.get("content-encoding")).toBeNull();
      expect(rawRootRes.headers.get("vary")).toBe("Accept-Encoding");
      expect(await rawRootRes.text()).toBe(INDEX_HTML);

      const faviconRes = await fixture.handler(
        new Request("http://peal.local/favicon.svg", {
          headers: { "accept-encoding": "br" },
        }),
      );
      expect(faviconRes.status).toBe(200);
      expect(faviconRes.headers.get("content-encoding")).toBe("br");
      expect(faviconRes.headers.get("vary")).toBe("Accept-Encoding");
      expect(faviconRes.headers.get("content-type")).toBe("image/svg+xml");
      expect(
        brotliDecompressSync(Buffer.from(await faviconRes.arrayBuffer())).toString("utf8"),
      ).toBe(FAVICON_SVG);
    } finally {
      await fixture.dispose();
      fixture.cleanup();
    }
  });

  it("serves raw bytes when Accept-Encoding omits br, rejects br with q=0, or is empty/missing", async () => {
    const fixture = makeFixture();

    try {
      const nonBrHeaders: ReadonlyArray<Record<string, string>> = [
        { "accept-encoding": "gzip" },
        { "accept-encoding": "gzip, deflate" },
        { "accept-encoding": "br;q=0" },
        { "accept-encoding": "br;q=0.0" },
        { "accept-encoding": "br;q=0.000" },
        { "accept-encoding": "gzip, br ; q = 0" },
        { "accept-encoding": "br;foo=1;q=0" },
        { "accept-encoding": "br;q=1.5" },
        { "accept-encoding": "br;q=invalid" },
        { "accept-encoding": "brotli" },
        { "accept-encoding": "" },
        {},
      ];

      for (const headers of nonBrHeaders) {
        const label = headers["accept-encoding"] ?? "<missing>";
        const response = await fixture.handler(
          new Request("http://peal.local/assets/app.js", { headers }),
        );

        expect(response.status, label).toBe(200);
        expect(response.headers.get("content-encoding"), label).toBeNull();
        expect(response.headers.get("vary"), label).toBe("Accept-Encoding");
        expect(response.headers.get("content-type"), label).toBe(
          "application/javascript; charset=utf-8",
        );
        expect(await response.text(), label).toBe(APP_JS_V1);
      }
    } finally {
      await fixture.dispose();
      fixture.cleanup();
    }
  });

  it("handles HEAD requests with Accept-Encoding: br", async () => {
    const fixture = makeFixture();

    try {
      const response = await fixture.handler(
        new Request("http://peal.local/assets/app.js", {
          headers: { "accept-encoding": "gzip, br" },
          method: "HEAD",
        }),
      );

      expect(response.status).toBe(200);
      expect(response.headers.get("content-encoding")).toBe("br");
      expect(response.headers.get("vary")).toBe("Accept-Encoding");
      expect(response.headers.get("content-type")).toBe("application/javascript; charset=utf-8");
      expect(response.headers.get("content-length")).toBe(String(APP_JS_V1_BR.byteLength));
      expect(await response.text()).toBe("");
    } finally {
      await fixture.dispose();
      fixture.cleanup();
    }
  });

  it("falls back to raw asset when .br sibling is missing and does not cache the .br miss", async () => {
    const fixture = makeFixture();

    try {
      const first = await fixture.handler(
        new Request("http://peal.local/assets/styles.css", {
          headers: { "accept-encoding": "br" },
        }),
      );

      expect(first.status).toBe(200);
      expect(first.headers.get("content-encoding")).toBeNull();
      expect(first.headers.get("vary")).toBe("Accept-Encoding");
      expect(first.headers.get("content-type")).toBe("text/css; charset=utf-8");
      expect(await first.text()).toBe(STYLES_CSS);
      expect(fixture.existsCounts.get(fixture.stylesCssBrPath)).toBe(1);
      expect(fixture.readFileCounts.get(fixture.stylesCssPath)).toBe(1);

      const second = await fixture.handler(
        new Request("http://peal.local/assets/styles.css", {
          headers: { "accept-encoding": "br" },
        }),
      );

      expect(second.status).toBe(200);
      expect(second.headers.get("content-encoding")).toBeNull();
      expect(second.headers.get("vary")).toBe("Accept-Encoding");
      expect(await second.text()).toBe(STYLES_CSS);
      // .br miss was not cached, so the .br path is checked again while the raw file stays cached.
      expect(fixture.existsCounts.get(fixture.stylesCssBrPath)).toBe(2);
      expect(fixture.readFileCounts.get(fixture.stylesCssPath)).toBe(1);
    } finally {
      await fixture.dispose();
      fixture.cleanup();
    }
  });

  it("isolates br and identity cache entries in both request orders without extra disk reads", async () => {
    const brFirst = makeFixture();

    try {
      const resBr1 = await brFirst.handler(
        new Request("http://peal.local/assets/app.js", {
          headers: { "accept-encoding": "br" },
        }),
      );
      expect(resBr1.headers.get("content-encoding")).toBe("br");
      expect(brotliDecompressSync(Buffer.from(await resBr1.arrayBuffer())).toString("utf8")).toBe(
        APP_JS_V1,
      );

      const resGzip1 = await brFirst.handler(
        new Request("http://peal.local/assets/app.js", {
          headers: { "accept-encoding": "gzip" },
        }),
      );
      expect(resGzip1.headers.get("content-encoding")).toBeNull();
      expect(await resGzip1.text()).toBe(APP_JS_V1);

      const resBr2 = await brFirst.handler(
        new Request("http://peal.local/assets/app.js", {
          headers: { "accept-encoding": "gzip, br" },
        }),
      );
      expect(resBr2.headers.get("content-encoding")).toBe("br");
      expect(brotliDecompressSync(Buffer.from(await resBr2.arrayBuffer())).toString("utf8")).toBe(
        APP_JS_V1,
      );

      const resGzip2 = await brFirst.handler(
        new Request("http://peal.local/assets/app.js", {
          headers: { "accept-encoding": "gzip" },
        }),
      );
      expect(resGzip2.headers.get("content-encoding")).toBeNull();
      expect(await resGzip2.text()).toBe(APP_JS_V1);

      expect(brFirst.readFileCounts.get(brFirst.appJsBrPath)).toBe(1);
      expect(brFirst.readFileCounts.get(brFirst.appJsPath)).toBe(1);
    } finally {
      await brFirst.dispose();
      brFirst.cleanup();
    }

    const gzipFirst = makeFixture();

    try {
      const resGzip1 = await gzipFirst.handler(
        new Request("http://peal.local/assets/app.js", {
          headers: { "accept-encoding": "gzip" },
        }),
      );
      expect(resGzip1.headers.get("content-encoding")).toBeNull();
      expect(await resGzip1.text()).toBe(APP_JS_V1);

      const resBr1 = await gzipFirst.handler(
        new Request("http://peal.local/assets/app.js", {
          headers: { "accept-encoding": "br" },
        }),
      );
      expect(resBr1.headers.get("content-encoding")).toBe("br");
      expect(brotliDecompressSync(Buffer.from(await resBr1.arrayBuffer())).toString("utf8")).toBe(
        APP_JS_V1,
      );

      const resGzip2 = await gzipFirst.handler(
        new Request("http://peal.local/assets/app.js", {
          headers: { "accept-encoding": "gzip" },
        }),
      );
      expect(resGzip2.headers.get("content-encoding")).toBeNull();
      expect(await resGzip2.text()).toBe(APP_JS_V1);

      const resBr2 = await gzipFirst.handler(
        new Request("http://peal.local/assets/app.js", {
          headers: { "accept-encoding": "br" },
        }),
      );
      expect(resBr2.headers.get("content-encoding")).toBe("br");
      expect(brotliDecompressSync(Buffer.from(await resBr2.arrayBuffer())).toString("utf8")).toBe(
        APP_JS_V1,
      );

      expect(gzipFirst.readFileCounts.get(gzipFirst.appJsPath)).toBe(1);
      expect(gzipFirst.readFileCounts.get(gzipFirst.appJsBrPath)).toBe(1);
    } finally {
      await gzipFirst.dispose();
      gzipFirst.cleanup();
    }
  });
});
