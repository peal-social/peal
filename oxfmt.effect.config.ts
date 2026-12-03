import { defineConfig } from "oxfmt";

// The format of the packages built on Alchemy and Effect (`alchemyPackages`
// in oxfmt.config.ts): Alchemy's own repository's oxfmt settings, as they are.
// Their TypeScript only: the JSON and YAML there keep the root's format or
// their tools' (the contract's `out/openapi.json`, the servers' cloud-init
// templates).
export default defineConfig({
  semi: true,
  singleQuote: false,
  tabWidth: 2,
  useTabs: false,
  printWidth: 100,
  endOfLine: "lf",
  trailingComma: "all",
  ternaries: true,
  insertFinalNewline: true,
  embeddedLanguageFormatting: "auto",
  sortImports: {
    newlinesBetween: false,
  },
  ignorePatterns: [
    "**/*.json",
    "**/*.jsonc",
    "**/*.yaml",
    "**/*.yml",
    "**/*.md",
    "**/*.mdx",
    "**/*.html",
    "**/*.css",
    "**/node_modules/**",
    "**/dist/**",
    "**/drizzle/**",
    // Written by their scripts, compared with what the scripts write.
    "packages/peal-server/src/Migrations.generated.ts",
    "packages/peal-server/src/Auth/AuthSchema.ts",
  ],
});
