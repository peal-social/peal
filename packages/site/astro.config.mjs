import { rehypeHeadingIds, unified } from "@astrojs/markdown-remark";
import mdx from "@astrojs/mdx";
import sitemap from "@astrojs/sitemap";
import tailwindcss from "@tailwindcss/vite";
import { defineConfig, fontProviders } from "astro/config";
import rehypeAutolinkHeadings from "rehype-autolink-headings";

import { rehypeTableWrap } from "./src/lib/rehype-table-wrap.ts";

export default defineConfig({
  fonts: [
    {
      cssVariable: "--font-peal-sans",
      display: "swap",
      fallbacks: [
        "ui-sans-serif",
        "system-ui",
        "-apple-system",
        "BlinkMacSystemFont",
        "Segoe UI",
        "sans-serif",
      ],
      name: "Geist",
      provider: fontProviders.fontsource(),
      styles: ["normal"],
      subsets: ["latin"],
      weights: [400, 500, 600, 700],
    },
    {
      cssVariable: "--font-peal-mono",
      display: "swap",
      fallbacks: [
        "ui-monospace",
        "SFMono-Regular",
        "Menlo",
        "Monaco",
        "Consolas",
        "monospace",
      ],
      name: "JetBrains Mono",
      provider: fontProviders.fontsource(),
      styles: ["normal"],
      subsets: ["latin"],
      weights: [400, 500, 600],
    },
  ],
  integrations: [
    mdx(),
    sitemap({
      filter: (page) => !page.includes("/dev/"),
    }),
  ],
  markdown: {
    processor: unified({
      rehypePlugins: [
        rehypeHeadingIds,
        [
          rehypeAutolinkHeadings,
          {
            behavior: "append",
            content: {
              children: [],
              properties: {
                ariaHidden: "true",
                className: ["peal-heading-anchor-glyph"],
              },
              tagName: "span",
              type: "element",
            },
            properties: {
              ariaLabel: "Permalink to section",
              className: ["peal-heading-anchor"],
            },
            test: ["h2", "h3"],
          },
        ],
        rehypeTableWrap,
      ],
    }),
    shikiConfig: {
      defaultColor: false,
      themes: {
        dark: "github-dark-default",
        light: "github-light-default",
      },
    },
  },
  output: "static",
  site: "https://peal.social",
  vite: {
    plugins: [tailwindcss()],
  },
});
