import cloudflare from "@astrojs/cloudflare";
import node from "@astrojs/node";
import react from "@astrojs/react";
import { d1, r2 } from "@emdash-cms/cloudflare";
import tailwindcss from "@tailwindcss/vite";
import { defineConfig, fontProviders } from "astro/config";
import emdash, { s3 } from "emdash/astro";
import { postgres } from "emdash/db";
import { siteFonts } from "peal-ui/lib/site/fonts";
import { defaultLocale, locales } from "peal-ui/lib/site/locales";

const deployTarget = process.env["BLOG_DEPLOY_TARGET"]?.trim();
const isCloudflare = deployTarget === "cloudflare";

// The public origin, such as https://peal.social. At build it sets Astro's
// `site` and lets EmDash optimise its media through Astro's image endpoint,
// whose allow-list is fixed at build; at run time EmDash reads
// EMDASH_SITE_URL from the environment.
const site = process.env["BLOG_SITE_URL"]?.trim().replace(/\/+$/u, "");

if (site !== undefined && site !== "") {
  process.env["EMDASH_SITE_URL"] ??= site;
}

const base = process.env["BLOG_BASE"] ?? "/blog";

// The admin builds preview links from the collection's URL pattern without
// Astro's base; this pattern, which EmDash reads at build, puts it back.
// `{id}` is the entry's id, which the entry page also finds it by.
process.env["EMDASH_PREVIEW_PATH_PATTERN"] ??=
  `${base.replace(/\/+$/u, "")}/{locale}/{id}`;

const keptAdminLocales = new Set<string>(locales);

// `@emdash-cms/admin` bundles 36 UI locale catalogs (~2.7 MiB gzipped), which
// would push the Cloudflare Worker over the 3 MiB Free-plan compressed limit.
// In Cloudflare builds, keep only Peal's configured locales (`en`, `fr`);
// `loadMessages` already falls back to `DEFAULT_LOCALE` ("en") for any other
// `Accept-Language`.
const pruneEmDashAdminLocales = () => ({
  name: "peal-prune-emdash-admin-locales",
  transform(code: string, id: string) {
    if (!id.includes("@emdash-cms/admin/dist/loadMessages-")) {
      return null;
    }

    const transformed = code.replaceAll(
      /\s*"\.\/(?<locale>[^"/]+)\/messages\.mjs":\s*\(\)\s*=>\s*import\([^)]+\),?/gu,
      (match, locale: string) => (keptAdminLocales.has(locale) ? match : "")
    );

    return { code: transformed, map: null };
  },
});

const config = defineConfig({
  adapter: isCloudflare
    ? cloudflare({
        imageService: "passthrough",
        sessionKVBindingName: "SESSION",
      })
    : node({ mode: "standalone" }),
  base,
  devToolbar: { enabled: false },
  // Geist and Geist Mono, self-hosted, as the site has them.
  fonts: siteFonts().map((font) => ({
    ...font,
    provider: fontProviders.local(),
  })),
  i18n: {
    defaultLocale,
    locales: [...locales],
    // Never prefixDefaultLocale: EmDash's admin breaks with it.
    routing: { prefixDefaultLocale: false },
  },
  integrations: [
    // Isolated strictly to EmDash's `/admin` CMS boundary (`emdash@1.5.0`
    // declares `@astrojs/react`, `react`, and `react-dom` as peerDependencies).
    // Public blog pages render 100% via `peal-ui/effect/*` with 0 React bytes.
    react(),
    // Ahead of EmDash's, whose middleware is also "pre": integrations add
    // theirs in the order they are listed.
    {
      hooks: {
        "astro:config:setup": ({ addMiddleware, updateConfig }) => {
          addMiddleware({
            entrypoint: new URL("src/middleware/guard.ts", import.meta.url),
            order: "pre",
          });

          if (isCloudflare) {
            updateConfig({
              vite: {
                plugins: [pruneEmDashAdminLocales()],
              },
            });
          }
        },
      },
      name: "peal-blog-guard",
    },
    emdash({
      admin: { hiddenNavItems: ["comments", "menus", "redirects", "widgets"] },
      // On Cloudflare Workers, bind native D1 ("DB") and R2 ("MEDIA") bindings
      // provisioned by Alchemy. Locally (`peal-blog:dev`), Postgres and S3 read
      // PG* / S3_* from the environment.
      database: isCloudflare ? d1({ binding: "DB" }) : postgres({}),
      storage: isCloudflare ? r2({ binding: "MEDIA" }) : s3(),
      updateCheck: false,
    }),
  ],
  output: "server",
  // The port the image and dev listen on, which the Node adapter also uses
  // for a request's origin when its Host names none.
  server: { port: 4324 },
  vite: { plugins: [tailwindcss()] },
});

if (site !== undefined && site !== "") {
  config.site = site;
}

export default config;
