import { defineConfig } from "oxfmt";
import ultracite from "ultracite/oxfmt";

// Generated files and the reference clones in .local stay as their tools wrote
// them. drizzle-kit reads back the snapshots it writes next to each migration.
// Each SDK's folder is Fern's (packages/peal-sdk/scripts is ours). Trail-code
// writes .trail/ (its hook shim and the learnings) and rewrites it on upgrade.
export const generated = [
  "packages/peal-contract/openapi.json",
  "packages/peal-sdk/openapi.json",
  "packages/peal-site/changelog.json",
  "packages/peal-sdk/node/**",
  "packages/peal-sdk/python/**",
  "packages/peal-sdk/go/**",
  "packages/peal-sdk/ruby/**",
  "packages/peal-sdk/java/**",
  "packages/peal-sdk/php/**",
  "packages/peal-sdk/dotnet/**",
  "packages/peal-sdk/rust/**",
  "packages/peal-blog/emdash-env.d.ts",
  "packages/peal-server/drizzle/**",
  "packages/peal-server/src/*/infrastructure/*.generated.ts",
  ".local/**",
  ".trail/**",
];

// The domain models and the packages over them, written in Alchemy's own
// style, not Peal's: outside our lint and format rules.
export const experiments = [
  "packages/peal-domain/**",
  "packages/peal-contract-next/**",
  "packages/peal-server-next/**",
  "packages/peal-mcp/**",
  "packages/peal-cli-next/**",
];

export default defineConfig({
  ...ultracite,
  ignorePatterns: [
    ...(ultracite.ignorePatterns ?? []),
    ...generated,
    ...experiments,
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
