import tailwindcss from "@tailwindcss/vite";
import * as HtmlServerVite from "effect/ui/html/HtmlServerVite";
import { defineConfig } from "vite";

const apiTarget = process.env["PEAL_API_URL"] ?? "http://127.0.0.1:3000";

export default defineConfig({
  build: {
    outDir: "dist/client",
  },
  plugins: [
    tailwindcss(),
    HtmlServerVite.plugin({
      entry: "/src/entry.server.ts",
      serverOutDir: "dist/server",
    }),
  ],
  server: {
    port: 3001,
    proxy: {
      "/.well-known/": { changeOrigin: true, target: apiTarget },
      "/api/rpc/": {
        changeOrigin: true,
        rewrite: (p) => p.slice("/api".length),
        target: apiTarget,
        ws: true,
      },
      "/api/staff/": {
        changeOrigin: true,
        rewrite: (p) => p.slice("/api".length),
        target: apiTarget,
      },
      "/api/": { changeOrigin: true, target: apiTarget },
      "/llms.txt": { changeOrigin: true, target: apiTarget },
    },
  },
  ssr: {
    noExternal: ["peal-contract", "peal-ui", /^peal-domain-/u],
  },
});
