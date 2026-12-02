import { defineConfig } from "oxfmt";
import ultracite from "ultracite/oxfmt";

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
  // The n8n node's ESLint config, the file n8n's CLI writes, which its lint
  // compares with its own in strict mode (packages/peal-n8n/AGENTS.md).
  "packages/peal-n8n/eslint.config.mjs",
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
  "packages/peal-stacks/github/**",
  "packages/peal-stacks/app/**",
  "packages/peal-stacks/cli-image/**",
  "packages/peal-stacks/providers/**",
  "packages/peal-stacks/servers/**",
  "packages/peal-stacks/telemetry/**",
  "packages/peal-stacks/uptime/**",
];

// The package that needs the old server, parked until it is ported to
// the new one: tagged `parked` in its project.json too, which the root
// scripts and CI leave out.
export const parked = ["packages/peal-load/**"];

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
