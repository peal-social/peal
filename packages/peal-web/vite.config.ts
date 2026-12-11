import { DevToolsVite } from "@effect/ui-devtools/node";
import tailwindcss from "@tailwindcss/vite";
import { Config, Effect } from "effect";
import * as HtmlServerVite from "effect/ui/html/HtmlServerVite";
import { defineConfig } from "vite";

// Read when Vite loads this file, for the dev server's proxy: no build
// output depends on it.
const apiTarget = Effect.runSync(
  Config.String("PEAL_SERVER_URL").pipe(
    Config.orElse(() => Config.String("PEAL_API_URL")),
    Config.withDefault("http://127.0.0.1:8787"),
  ),
);

export default defineConfig({
  build: {
    outDir: "dist/client",
    sourcemap: "hidden",
  },
  plugins: [
    tailwindcss(),
    DevToolsVite.plugin({
      dispatch: true,
      fields: ["commandId"],
      workbench: {
        cases: "/src/**/*.cases.ts",
        setup: "/src/styles.css",
      },
    }),
    HtmlServerVite.plugin({
      entry: "/src/entry.server.ts",
      serverOutDir: "dist/server",
    }),
  ],
  server: {
    port: 3001,
    proxy: {
      "/.well-known/": { changeOrigin: false, target: apiTarget, xfwd: true },
      "/api/rpc/": {
        changeOrigin: false,
        rewrite: (p) => p.slice("/api".length),
        target: apiTarget,
        ws: true,
        xfwd: true,
      },
      "/api/staff/": {
        changeOrigin: false,
        rewrite: (p) => p.slice("/api".length),
        target: apiTarget,
        xfwd: true,
      },
      "/api/": { changeOrigin: false, target: apiTarget, xfwd: true },
      "/llms.txt": { changeOrigin: false, target: apiTarget, xfwd: true },
    },
  },
  ssr: {
    noExternal: ["@alchemy.run/domain", "effect", "peal-contract", "peal-ui", /^peal-domain-/u],
  },
});
