import { DevToolsVite } from "@effect/ui-devtools/node";
import tailwindcss from "@tailwindcss/vite";
import { defineConfig } from "vite";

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
