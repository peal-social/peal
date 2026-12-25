import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { BunFileSystem } from "@effect/platform-bun";
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as HttpRouter from "effect/http/HttpRouter";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import { ServerConfigTest } from "../src/config/ServerConfig.ts";
import { StaticAppSpaRoutes } from "../src/http/StaticAppSpaRoutes.ts";

const INDEX_HTML = "<!doctype html><html><body>peal-spa-shell</body></html>";
const APP_JS_V1 = 'console.log("v1");';
const APP_JS_V2 = 'console.log("v2");';
const STYLES_CSS = "body { margin: 0; }";

interface TestFixture {
  readonly appJsPath: string;
  readonly cleanup: () => void;
  readonly distDir: string;
  readonly dispose: () => Promise<void>;
  readonly existsCounts: Map<string, number>;
  readonly handler: (request: Request) => Promise<Response>;
  readonly readFileCounts: Map<string, number>;
}

const makeFixture = (): TestFixture => {
  const rootDir = mkdtempSync(path.join(tmpdir(), "peal-static-spa-"));
  const distDir = path.join(rootDir, "dist");
  const assetsDir = path.join(distDir, "assets");
  const appJsPath = path.join(assetsDir, "app.js");

  mkdirSync(assetsDir, { recursive: true });
  writeFileSync(path.join(distDir, "index.html"), INDEX_HTML);
  writeFileSync(appJsPath, APP_JS_V1);
  writeFileSync(path.join(assetsDir, "styles.css"), STYLES_CSS);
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

  const { dispose, handler } = HttpRouter.toWebHandler(routesLayer, { disableLogger: true });

  return {
    appJsPath,
    cleanup: () => rmSync(rootDir, { force: true, recursive: true }),
    distDir,
    dispose,
    existsCounts,
    handler,
    readFileCounts,
  };
};

describe("StaticAppSpaRoutes", () => {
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
        const res = await fixture.handler(new Request(`http://peal.local${pathname}`));
        const body = await res.text();

        expect(res.status, pathname).toBe(404);
        expect(res.headers.get("cache-control"), pathname).toBe("no-store");
        expect(res.headers.get("x-content-type-options"), pathname).toBe("nosniff");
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
        const res = await fixture.handler(new Request(`http://peal.local${pathname}`));
        const body = await res.text();

        expect(res.status, pathname).toBe(200);
        expect(res.headers.get("content-type"), pathname).toContain("text/html");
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
      for (let i = 0; i < 300; i += 1) {
        const missRes = await fixture.handler(new Request(`http://peal.local/assets/miss-${i}.js`));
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
});
