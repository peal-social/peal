import core from "ultracite/oxlint/core";

// Generated files, vendored upstream sources, and reference clones in .local
// stay exactly as their upstream tools or repositories wrote them.
export const generated = [
  "packages/peal-site/changelog.json",
  "packages/peal-blog/emdash-env.d.ts",
  ".local/**",
  // Vendored upstream reference repositories (git subtrees), MIT skills, and
  // upstream effect-traits markdown & oxlint plugin files.
  ".repos",
  ".repos/**",
  ".agents/skills/effect/**",
  ".agents/skills/tear/**",
  ".agents/traits/**",
  "oxlint/**",
  // The GNU Affero General Public License's text, word for word and laid
  // out as the Free Software Foundation publishes it, so GitHub recognises
  // it.
  "LICENSE.md",
  // The SDK's client and declarations, as hey api writes them from the
  // contract's document (packages/peal-sdk/scripts/generate.ts).
  "packages/peal-sdk/src/generated/**",
  "packages/peal-sdk/types/**",
  // The OpenAPI overlays the docs generate, as their script writes them
  // and its --check compares them (packages/peal-docs/scripts/generate-overlays.ts).
  "packages/peal-docs/overlays/generated/**",
  // The n8n node's ESLint config, the file n8n's CLI writes, which its lint
  // compares with its own in strict mode (packages/peal-n8n/AGENTS.md).
  "packages/peal-n8n/eslint.config.mjs",
  // Written by server generators and compared byte-for-byte with their output.
  "packages/peal-server/src/Migrations.generated.ts",
  "packages/peal-server/src/Auth/AuthSchema.ts",
];

// Packages built on Effect, Effect UI, and Alchemy.
export const effectPackages = [
  "packages/peal-domain/**",
  "packages/peal-ai/**",
  "packages/peal-contract/**",
  "packages/peal-server/**",
  "packages/peal-mcp/**",
  "packages/peal-cli/**",
  "packages/peal-ui/**",
  "packages/peal-web/**",
  "packages/peal-stacks/**",
];

// Parked until ported to the new server (tagged `parked` in its project.json).
export const parked = ["packages/peal-load/**"];

// Non-TS files inside Effect packages keep their own tools' layouts
// (contract's `out/openapi.json`, servers' cloud-init YAML templates, etc.).
const effectNonCodeIgnores = effectPackages.flatMap((pattern) => {
  const base = pattern.replace(/\/\*\*$/u, "");

  return [
    `${base}/**/*.{json,jsonc,yaml,yml,md,mdx,html,css}`,
    `${base}/*.{json,jsonc,yaml,yml,md,mdx,html,css}`,
  ];
});

export default {
  arrowParens: "always",
  bracketSameLine: false,
  bracketSpacing: true,
  endOfLine: "lf",
  ignorePatterns: [
    ...(core.ignorePatterns ?? []),
    ...generated,
    ...parked,
    "**/drizzle/**",
    ...effectNonCodeIgnores,
  ],
  jsxSingleQuote: false,
  overrides: [
    {
      // Compose and Nx files keep a wider layout.
      files: ["**/*.{yml,yaml,json}"],
      options: { printWidth: 100 },
    },
    {
      // Effect & Alchemy packages keep Alchemy's 100-col / trailing-comma-all /
      // compact import formatting.
      files: effectPackages,
      options: {
        printWidth: 100,
        sortImports: { newlinesBetween: false },
        ternaries: true,
        trailingComma: "all",
      },
    },
  ],
  printWidth: 80,
  // Keep prose wrapped as written rather than joining each paragraph into one line.
  proseWrap: "preserve",
  quoteProps: "as-needed",
  semi: true,
  singleQuote: false,
  sortImports: {
    ignoreCase: true,
    newlinesBetween: true,
    order: "asc",
  },
  sortPackageJson: true,
  sortTailwindcss: {
    functions: ["clsx", "cva", "tw", "twMerge", "cn", "twJoin", "tv"],
  },
  tabWidth: 2,
  trailingComma: "es5",
  useTabs: false,
};
