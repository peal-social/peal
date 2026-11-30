import { defineConfig } from "oxfmt";
import ultracite from "ultracite/oxfmt";

import { parkedGlobs as webParkedGlobs } from "./packages/peal-web/parked.ts";

// Generated files and the reference clones in .local stay as their tools wrote
// them. Trail-code writes .trail/ (its hook shim and the learnings) and
// rewrites it on upgrade.
export const generated = [
  "packages/peal-site/changelog.json",
  "packages/peal-blog/emdash-env.d.ts",
  ".local/**",
  ".trail/**",
  // The Apache License's text, word for word and laid out as the Apache
  // Software Foundation publishes it, so GitHub recognises it.
  "LICENSE.md",
  // Alchemy's AI packages built from its sources, with their licence and
  // notices as Alchemy wrote them (scripts/alchemy-ai-tarballs.ts).
  "vendor/**",
  // The SDK's client and declarations, as hey api writes them from the
  // contract's document (packages/peal-sdk/scripts/generate.ts).
  "packages/peal-sdk/src/generated/**",
  "packages/peal-sdk/types/**",
];

// The domain models and the packages over them, written to Alchemy's and
// Effect's conventions, not Peal's: outside our lint and format rules.
export const alchemyPackages = [
  "packages/peal-domain/**",
  "packages/peal-ai/**",
  "packages/peal-contract/**",
  "packages/peal-server/**",
  "packages/peal-mcp/**",
  "packages/peal-cli/**",
  "packages/peal-stacks/account/**",
  "packages/peal-stacks/environment/**",
  "packages/peal-stacks/app/**",
  "packages/peal-stacks/providers/**",
  "packages/peal-stacks/servers/**",
  "packages/peal-stacks/uptime/**",
];

// The packages that need the old server, parked until they are ported to
// the new one: tagged `parked` in their project.json too, which the root
// scripts and CI leave out. The web app is ported screen by screen: its
// screens not yet ported are in its own list (packages/peal-web/parked.ts).
export const parked = [
  ...webParkedGlobs("packages/peal-web/"),
  "packages/peal-e2e/**",
  "packages/peal-load/**",
];

export default defineConfig({
  ...ultracite,
  ignorePatterns: [
    ...(ultracite.ignorePatterns ?? []),
    ...generated,
    ...alchemyPackages,
    ...parked,
  ],
  overrides: [
    {
      // Compose, Ansible and Nx files keep a wider layout.
      files: ["**/*.{yml,yaml,json}"],
      options: { printWidth: 100 },
    },
  ],
  // Keep prose wrapped as written rather than joining each paragraph into one line.
  proseWrap: "preserve",
});
