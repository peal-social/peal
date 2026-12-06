import { DevToolsVite } from "@effect/ui-devtools/node";
import tailwindcss from "@tailwindcss/vite";
import * as HtmlServerVite from "effect/ui/html/HtmlServerVite";
import { defineConfig } from "vite";

const apiTarget =
  process.env["PEAL_SERVER_URL"] ?? process.env["PEAL_API_URL"] ?? "http://127.0.0.1:8787";

export default defineConfig({
  build: {
    outDir: "dist/client",
    sourcemap: "hidden",
  },
  plugins: [
    tailwindcss(),
    DevToolsVite.plugin({
      dispatch: true,
      workbench: {
        cases: "/src/**/*.cases.ts",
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
    noExternal: ["effect", "peal-contract", "peal-ui", /^peal-domain-/u],
  },
});
