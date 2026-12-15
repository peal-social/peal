import core from "ultracite/oxlint/core";

// Generated files, vendored upstream sources, and license texts stay verbatim.
export const generated = [
  "packages/site/changelog.json",
  ".local/**",
  ".trail/**",
  ".repos",
  ".repos/**",
  ".agents/skills/effect/**",
  ".agents/skills/tear/**",
  ".agents/traits/**",
  "oxlint/**",
  "LICENSE",
  "fern/openapi/openapi.json",
  "packages/site/src/pages/docs/environment-variables.mdx",
  "packages/site/src/pages/docs/mcp.mdx",
  "packages/site/src/pages/docs/sdk-and-api.mdx",
  "packages/skills/skills/peal/SKILL.md",
  "packages/shared/LICENSE",
  "packages/skills/LICENSE",
  "packages/skills/skills/peal/LICENSE",
  "packages/server/src/Migrations.generated.ts",
  "packages/server/src/auth/AuthSchema.ts",
];

// Flattened packages built on Effect, Effect UI, and Alchemy.
export const effectPackages = [
  "packages/shared/**",
  "packages/domain/**",
  "packages/server/**",
  "packages/ui/**",
  "packages/app/**",
  "packages/cli/**",
  "packages/stacks/**",
];

// Non-TS files inside Effect packages keep their own tools' layouts.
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
    "**/drizzle/**",
    ...effectNonCodeIgnores,
  ],
  jsxSingleQuote: false,
  overrides: [
    {
      files: ["**/*.{yml,yaml,json}"],
      options: { printWidth: 100 },
    },
    {
      // Effect & Alchemy packages keep 100-col / trailing-comma-all / compact import formatting.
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
