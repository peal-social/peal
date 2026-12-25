import { brotliCompressSync, constants as zlibConstants } from "node:zlib";
import { NodeFileSystem } from "@effect/platform-node";
import { DevToolsVite } from "@effect/ui-devtools/node";
import tailwindcss from "@tailwindcss/vite";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import { defineConfig } from "vite";
import type { Plugin } from "vite";

const BROTLI_EXTENSIONS = new Set([".js", ".css", ".svg", ".html"]);

const compressOutputDirectory = (outDir: string) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const pathApi = yield* Path.Path;
    const entries = yield* fs.readDirectory(outDir, { recursive: true });

    yield* Effect.forEach(
      entries,
      (entry) =>
        Effect.gen(function* () {
          if (!BROTLI_EXTENSIONS.has(pathApi.extname(entry))) {
            return;
          }

          const filePath = pathApi.join(outDir, entry);
          const info = yield* fs.stat(filePath);
          if (info.type !== "File") {
            return;
          }

          const raw = yield* fs.readFile(filePath);
          const compressed = brotliCompressSync(raw, {
            params: {
              [zlibConstants.BROTLI_PARAM_MODE]: zlibConstants.BROTLI_MODE_TEXT,
              [zlibConstants.BROTLI_PARAM_QUALITY]: 11,
              [zlibConstants.BROTLI_PARAM_SIZE_HINT]: raw.byteLength,
            },
          });

          if (compressed.byteLength < raw.byteLength) {
            yield* fs.writeFile(`${filePath}.br`, compressed);
          }
        }),
      { concurrency: 1, discard: true },
    );
  });

const precompressBrotli = (): Plugin => ({
  apply: "build",
  name: "peal-precompress-brotli",
  async writeBundle(options) {
    if (options.dir === undefined) {
      return;
    }

    await Effect.runPromise(
      compressOutputDirectory(options.dir).pipe(Effect.provide([NodeFileSystem.layer, Path.layer])),
    );
  },
});

export default defineConfig({
  build: {
    outDir: "dist",
    sourcemap: false,
    target: "es2022",
  },
  plugins: [
    tailwindcss(),
    DevToolsVite.plugin({
      dispatch: true,
      fields: ["commandId"],
      overlay: { position: "BottomRight" },
      port: 4774,
    }),
    precompressBrotli(),
  ],
  server: {
    host: "127.0.0.1",
    port: 5173,
    proxy: {
      "/.well-known": "http://127.0.0.1:4000",
      "/api": "http://127.0.0.1:4000",
      "/healthz": "http://127.0.0.1:4000",
      "/openapi.json": "http://127.0.0.1:4000",
      "/pulse": "http://127.0.0.1:4000",
      "/rpc": "http://127.0.0.1:4000",
      "/v1": "http://127.0.0.1:4000",
      "/webhooks": "http://127.0.0.1:4000",
    },
    strictPort: true,
  },
});
