import mdx from "@astrojs/mdx";
import tailwindcss from "@tailwindcss/vite";
import { defineConfig } from "astro/config";

export default defineConfig({
  integrations: [mdx()],
  output: "static",
  site: "https://peal.social",
  vite: {
    plugins: [tailwindcss()],
  },
});
