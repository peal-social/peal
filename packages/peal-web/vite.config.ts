import { DevToolsVite } from "@effect/ui-devtools/node";
import tailwindcss from "@tailwindcss/vite";
import { defineConfig, loadEnv, type Plugin } from "vite";

const preloadInterLatin = (): Plugin => ({
  name: "peal-preload-inter-latin",
  enforce: "post",
  transformIndexHtml: {
    order: "post",
    handler(_html, ctx) {
      if (ctx.bundle === undefined) {
        return [];
      }
      const font = Object.keys(ctx.bundle).find((name) =>
        /^assets\/inter-latin-wght-normal-[^/]+\.woff2$/u.test(name),
      );
      if (font === undefined) {
        return [];
      }
      return [
        {
          tag: "link",
          attrs: {
            rel: "preload",
            as: "font",
            type: "font/woff2",
            href: `/${font}`,
            crossorigin: "",
          },
          injectTo: "head",
        },
      ];
    },
  },
});

export default defineConfig(({ command, mode }) => {
  const env = loadEnv(mode, ".", "");
  const apiTarget = env["PEAL_API_URL"] ?? "http://127.0.0.1:8787";

  return {
    plugins: [
      tailwindcss(),
      preloadInterLatin(),
      ...(command === "serve" && env["PEAL_UI_DEVTOOLS"] === "1" ? [DevToolsVite.plugin()] : []),
    ],
    build: {
      outDir: "dist/client",
      emptyOutDir: true,
      target: "esnext",
      cssMinify: "lightningcss",
      modulePreload: { polyfill: false },
      sourcemap: "hidden",
    },
    server: {
      port: 3001,
      strictPort: false,
      proxy: {
        "/api": {
          target: apiTarget,
          changeOrigin: true,
          ws: true,
        },
        "/ws": {
          target: apiTarget,
          changeOrigin: true,
          ws: true,
        },
        "/healthz": {
          target: apiTarget,
          changeOrigin: true,
        },
      },
    },
  };
});
