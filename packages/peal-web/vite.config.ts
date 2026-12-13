import { DevToolsVite } from "@effect/ui-devtools/node";
import tailwindcss from "@tailwindcss/vite";
import { defineConfig, loadEnv, type Plugin, type PluginOption } from "vite";
import { normalizeCrispWebsiteId } from "./src/lib/support.ts";

const injectDevCrispMeta = (crispWebsiteId: string | null): Plugin => ({
  name: "peal-dev-crisp-meta",
  apply: "serve",
  transformIndexHtml(html) {
    if (crispWebsiteId === null) {
      return html;
    }
    return {
      html,
      tags: [
        {
          tag: "meta",
          attrs: { name: "peal-crisp-website-id", content: crispWebsiteId },
          injectTo: "head",
        },
      ],
    };
  },
});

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

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, ".", "");
  const apiTarget = env["PEAL_API_URL"] ?? "http://127.0.0.1:8787";
  const crispWebsiteId = normalizeCrispWebsiteId(env["PEAL_CRISP_WEBSITE_ID"]);

  const plugins: Array<PluginOption> = [
    DevToolsVite.plugin({ dispatch: true }),
    tailwindcss(),
    preloadInterLatin(),
    injectDevCrispMeta(crispWebsiteId),
  ];

  return {
    plugins,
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
