import { fileURLToPath } from "node:url";

import cloudflare from "@cloudflare/oxlint-config";
import { strict } from "@effect/tsgo/oxlint-presets";
import type { DummyRuleMap } from "oxlint";
import { defineConfig } from "oxlint";
import antiSlop from "ultracite/oxlint/anti-slop";
import core from "ultracite/oxlint/core";

import { effectPackages, generated } from "./oxfmt.config.ts";

// Unified strictest Oxlint config for Peal, run in one process via
// `effect-tsgo --tsrs-lint oxlint --deny-warnings`:
// - `@effect/tsgo` `strict` preset + the opt-in `effecttsgo/*` rules listed below
// - `@cloudflare/oxlint-config` strict TS, safety, and `no-only-tests` rules
// - `anomalyco/opencode` `Reflect` ban, `anti-slop` suite, and single-executor HTTP guard
// - `devinjameson/effect-traits` (`effect/*` + `effect-ui/*`)
// - Effect / Alchemy / distilled import boundaries (zero legacy override sprawl)

const nonEffectPackages = [
  "*.config.ts",
  "packages/oxlint/**",
  "packages/sdk/**",
  "packages/utils/**",
  "packages/skills/**",
  "packages/emails/**",
  "packages/site/**",
  "packages/site/scripts/**",
  "packages/e2e/**",
  "**/*.tla.ts",
];

const effectUiPackages = ["packages/ui/**", "packages/app/**"];
const stacks = ["packages/stacks/**"];

const effectTests = [
  "**/test/**",
  "**/*.test.ts",
  "**/*.prove.test.ts",
  "**/*.tear.ts",
];

// Extract Cloudflare's `no-only-tests` plugin directly from `@cloudflare/oxlint-config`.
const noOnlyTestsPlugins = (cloudflare.jsPlugins ?? []).filter((plugin) =>
  JSON.stringify(plugin).includes("no-only-tests")
);

// Core Cloudflare safety & strict TypeScript rules (matching `@cloudflare/oxlint-config`).
const cloudflareStrictRules: DummyRuleMap = {
  "@typescript-eslint/no-misused-promises": "error",
  eqeqeq: "error",
  "import/consistent-type-specifier-style": ["error", "prefer-top-level"],
  "import/no-self-import": "error",
  "no-eval": "error",
  "no-only-tests/no-only-tests": "error",
  "no-promise-executor-return": "error",
  "typescript/consistent-type-imports": "error",
  "typescript/no-confusing-non-null-assertion": "error",
  "typescript/no-floating-promises": "error",
  "typescript/no-non-null-assertion": "error",
  "typescript/no-unnecessary-type-assertion": "error",
  "typescript/no-unsafe-argument": "error",
  "typescript/no-unsafe-assignment": "error",
  "typescript/no-unsafe-call": "error",
  "typescript/no-unsafe-member-access": "error",
  "typescript/no-unsafe-return": "error",
  "typescript/no-unsafe-type-assertion": "error",
  "typescript/only-throw-error": "error",
  "typescript/switch-exhaustiveness-check": [
    "error",
    {
      allowDefaultCaseForExhaustiveSwitch: true,
      considerDefaultExhaustiveForUnions: true,
    },
  ],
  "typescript/unbound-method": "error",
  "typescript/use-unknown-in-catch-callback-variable": "error",
  "unicorn/prefer-set-has": "error",
};

const reflectBan = {
  message: "Avoid Reflect; use explicit property access or typed helpers.",
  name: "Reflect",
} as const;

// Libraries with an Effect-native, Alchemy, or distilled replacement in the workspace.
const replaced: readonly (readonly [
  modules: readonly string[],
  message: string,
])[] = [
  [
    ["aws-sdk"],
    "Use distilled's SDK (@distilled.cloud/s3, @distilled.cloud/aws), or for infrastructure @alchemy.run/aws.",
  ],
  [
    ["stripe"],
    "Use @distilled.cloud/stripe, or for infrastructure @alchemy.run/stripe.",
  ],
  [
    ["cloudflare"],
    "Use @distilled.cloud/cloudflare, or for infrastructure @alchemy.run/cloudflare.",
  ],
  [
    ["octokit"],
    "Use @distilled.cloud/github, or for infrastructure @alchemy.run/github.",
  ],
  [["resend"], "Use @distilled.cloud/resend."],
  [["posthog-node"], "Use @distilled.cloud/posthog."],
  [
    ["cdktf", "aws-cdk-lib"],
    "Infrastructure is Alchemy's: declare it with alchemy and @alchemy.run/*.",
  ],
  [
    ["dockerode", "docker-modem", "ssh2", "node-ssh"],
    "Use @alchemy.run/docker for Docker, and Alchemy stacks for server management.",
  ],
  [
    ["axios", "node-fetch", "got", "ky", "undici", "superagent", "cross-fetch"],
    "Use HttpClient from effect/http.",
  ],
  [
    ["pg", "postgres", "mysql2", "better-sqlite3"],
    "Use Effect's SQL clients (@effect/sql-pg), or @alchemy.run/drizzle over them.",
  ],
  [["zod", "yup", "joi", "valibot", "ajv"], "Use Schema from effect."],
  [
    ["node:fs", "node:fs/promises", "fs", "fs/promises"],
    "Use FileSystem from effect (provided by @effect/platform-node or -bun).",
  ],
  [
    ["node:child_process", "child_process"],
    "Use ChildProcess from effect/process.",
  ],
  [
    ["@distilled.cloud/gcp"],
    "Import @distilled.cloud/gcp/<service> by subpath, never the package root.",
  ],
  [
    [
      "class-variance-authority",
      "frimousse",
      "lucide-react",
      "react-day-picker",
      "recharts",
      "shadcn",
      "tw-animate-css",
    ],
    "Use Effect-native primitives from @peal/ui/app and effect/ui/kit.",
  ],
];

const referencesBan = {
  group: ["**/.local/**", ".local/**"],
  message:
    "Clones under .local/references/ are read-only reference material; import from package dependencies.",
};

const replacedScopes = [
  referencesBan,
  {
    group: ["@ui-sdk/*"],
    message:
      "Use Effect-native primitives from @peal/ui/app and effect/ui/kit.",
  },
  {
    group: ["@aws-sdk/*"],
    message:
      "Use distilled's SDK (@distilled.cloud/s3, @distilled.cloud/aws), or for infrastructure @alchemy.run/aws.",
  },
  {
    group: ["@octokit/*"],
    message:
      "Use @distilled.cloud/github, or for infrastructure @alchemy.run/github.",
  },
  {
    group: ["@axiomhq/*"],
    message: "Use @alchemy.run/axiom, or the server's OTLP export.",
  },
  {
    group: ["@pulumi/*", "@cdktf/*", "@aws-cdk/*"],
    message:
      "Infrastructure is Alchemy's: declare it with alchemy and @alchemy.run/*.",
  },
  { group: ["zod/*"], message: "Use Schema from effect." },
];

const effectFirstPaths = replaced.flatMap(([modules, message]) =>
  modules.map((name) => ({ message, name }))
);

// Distilled packages whose resources Alchemy declares in `@alchemy.run/<name>`.
const alchemyProviders: readonly (readonly [
  distilled: string,
  alchemy: string,
])[] = [
  ["acme", "acme"],
  ["aws", "aws"],
  ["axiom", "axiom"],
  ["cloudflare", "cloudflare"],
  ["gcp", "gcp"],
  ["github", "github"],
  ["hetzner", "hetzner"],
  ["stripe", "stripe"],
];

const infrastructureFirst = alchemyProviders.map(([distilled, alchemy]) => ({
  group: [`@distilled.cloud/${distilled}`, `@distilled.cloud/${distilled}/*`],
  message: `Alchemy declares these resources: use @alchemy.run/${alchemy}. Call distilled only for what no @alchemy.run package exposes.`,
}));

// Top-level plugins must declare `effecttsgo` so scoped overrides can toggle individual rules.
const allEffectStrictOff = Object.fromEntries(
  Object.keys(strict.rules ?? {}).map((rule) => [rule, "off" as const])
);

export default defineConfig({
  categories: { correctness: "off" },
  env: core.env ?? {},
  ignorePatterns: [
    ...(core.ignorePatterns ?? []),
    ...generated,
    "**/drizzle/**",
  ],
  jsPlugins: [
    ...(antiSlop.jsPlugins ?? []),
    ...noOnlyTestsPlugins,
    fileURLToPath(new URL("packages/oxlint/src/effect.ts", import.meta.url)),
    fileURLToPath(new URL("packages/oxlint/src/effect-ui.ts", import.meta.url)),
  ],
  options: {
    reportUnusedDisableDirectives: "error",
    typeAware: true,
    typeCheck: false,
  },
  overrides: [
    // =========================================================================
    // 1. Non-Effect packages & workspace tooling
    // =========================================================================
    {
      excludeFiles: effectPackages,
      files: ["**/*"],
      rules: {
        ...core.rules,
        ...antiSlop.rules,
        ...cloudflareStrictRules,
        "no-restricted-globals": ["error", reflectBan],
        "no-restricted-imports": ["error", { patterns: [referencesBan] }],
        // Effect's `Schema.TaggedError<Self>()(...)` factory is not a `new Error`.
        "unicorn/throw-new-error": "off",
      },
    },
    ...(core.overrides ?? []).map((override) => ({
      ...override,
      excludeFiles: effectPackages,
    })),
    {
      // `packages/utils/src/test-preload.ts` implements Chai's untyped `assert` bridge for bun test.
      files: ["packages/utils/src/test-preload.ts"],
      rules: {
        "anti-slop/no-runtime-typeof": "off",
        "anti-slop/no-unknown-parameters": "off",
        "anti-slop/no-unsafe-dictionary-type": "off",
        "typescript/no-unsafe-argument": "off",
        "typescript/no-unsafe-assignment": "off",
        "typescript/no-unsafe-call": "off",
        "typescript/no-unsafe-member-access": "off",
        "typescript/no-unsafe-return": "off",
        "typescript/no-unsafe-type-assertion": "off",
        "typescript/strict-boolean-expressions": "off",
      },
    },
    {
      // Root config files import untyped third-party presets (ultracite / oxlint).
      files: ["oxlint.config.ts", "oxfmt.config.ts", "vite.config.ts"],
      rules: {
        "typescript/no-unsafe-argument": "off",
        "typescript/no-unsafe-assignment": "off",
        "typescript/no-unsafe-member-access": "off",
      },
    },

    // =========================================================================
    // 2. Effect + Effect UI packages (`effectPackages`)
    // =========================================================================
    {
      files: effectPackages,
      rules: {
        ...strict.rules,
        ...cloudflareStrictRules,

        // `devinjameson/effect-traits` rules
        "effect/dispatch-unions-exhaustively": "error",
        "effect/give-each-step-one-job": "error",
        "effect/keep-effect-import-names": "error",
        "effect/name-option-bindings-maybe": "error",
        "effect/name-parameters-with-an-object": "error",
        "effect/prefer-effect-array-helpers": "error",
        "effect/separate-top-level-definitions": "error",
        "effect/separate-yields-from-the-return": "error",
        "effect/spell-out-application-names": "error",
        "effect/use-named-combinators": "error",

        // Effect opt-in rules (explicitly enabled, including all 6 `-in-effect` rules)
        "effecttsgo/any-unknown-in-error-context": "error",
        "effecttsgo/crypto-random-uuid": "error",
        "effecttsgo/crypto-random-uuid-in-effect": "error",
        "effecttsgo/effect-do-notation": "error",
        "effecttsgo/effect-try-without-catch": "error",
        "effecttsgo/extends-native-error": "error",
        "effecttsgo/for-loop-push-to-for-each": "error",
        "effecttsgo/global-console": "error",
        "effecttsgo/global-console-in-effect": "error",
        "effecttsgo/global-date": "error",
        "effecttsgo/global-date-in-effect": "error",
        "effecttsgo/global-fetch": "error",
        "effecttsgo/global-fetch-in-effect": "error",
        "effecttsgo/global-json-in-effect": "error",
        "effecttsgo/global-random": "error",
        "effecttsgo/global-random-in-effect": "error",
        "effecttsgo/global-timers": "error",
        "effecttsgo/global-timers-in-effect": "error",
        "effecttsgo/instance-of-schema": "error",
        "effecttsgo/map-map-error-to-map-both": "error",
        "effecttsgo/missing-concurrency-option": "error",
        "effecttsgo/missing-effect-service-dependency": "error",
        "effecttsgo/nested-effect-gen-yield": "error",
        "effecttsgo/new-promise": "error",
        "effecttsgo/node-builtin-import": "error",
        "effecttsgo/prefer-schema-tagged-error": "error",
        "effecttsgo/prefer-schema-type-property": "error",
        "effecttsgo/process-env": "error",
        "effecttsgo/process-env-in-effect": "error",
        "effecttsgo/promise-all-in-effect": "error",
        "effecttsgo/promise-race-in-effect": "error",
        "effecttsgo/provide-merge-all-to-array": "error",
        "effecttsgo/schema-sync": "error",
        "effecttsgo/service-not-as-class": "error",
        "effecttsgo/sql-tagged-row-type-to-sql-schema": "error",
        "effecttsgo/type-union-to-schema-union": "error",
        "effecttsgo/unnecessary-arrow-block": "error",
        "effecttsgo/unsafe-effect-type-assertion": "error",
        "effecttsgo/yield-in-call-argument": "error",

        // Plugs the randomness gap `@effect/tsgo` does not cover.
        "eslint/no-nested-ternary": "error",
        "eslint/no-restricted-properties": [
          "error",
          {
            message:
              "Use SecureRandom from effect/crypto/SecureRandom instead of crypto.getRandomValues.",
            object: "crypto",
            property: "getRandomValues",
          },
          {
            message:
              "Use SecureRandom from effect/crypto/SecureRandom instead of crypto.randomBytes.",
            object: "crypto",
            property: "randomBytes",
          },
        ],

        // `anti-slop` rules enforced across Effect packages
        "anti-slop/no-array-filter-map": "error",
        "anti-slop/no-chained-type-assertions": "error",
        "anti-slop/no-known-value-widening": "error",
        "anti-slop/no-module-mocking": "error",
        "anti-slop/no-object-parameters": "error",
        "anti-slop/no-reduce-accumulator-copy": "error",
        "anti-slop/no-reflect-apply": "error",
        "anti-slop/no-reflect-get": "error",
        "anti-slop/no-runtime-typeof": ["error", { allowInTypeGuards: true }],
        "anti-slop/no-unknown-parameters": "error",
        "anti-slop/no-unknown-type-aliases": "error",
        "anti-slop/no-unsafe-dictionary-type": "error",
        "anti-slop/no-widen-then-assert": "error",

        // Core correctness & type-aware safety
        "no-irregular-whitespace": "off",
        "no-restricted-globals": ["error", reflectBan],
        "no-restricted-imports": [
          "error",
          { paths: effectFirstPaths, patterns: replacedScopes },
        ],
        "no-unused-vars": [
          "error",
          {
            argsIgnorePattern: "^_",
            caughtErrorsIgnorePattern: "^_",
            varsIgnorePattern: "^_",
          },
        ],
        "no-useless-escape": "error",
        "oxc/no-accumulating-spread": "error",
        "require-yield": "off",
        "typescript/await-thenable": "error",
        "typescript/no-array-delete": "error",
        "typescript/no-base-to-string": "error",
        "typescript/no-duplicate-enum-values": "error",
        "typescript/no-duplicate-type-constituents": "error",
        "typescript/no-extra-non-null-assertion": "error",
        "typescript/no-for-in-array": "error",
        "typescript/no-implied-eval": "error",
        "typescript/no-meaningless-void-operator": "error",
        "typescript/no-misused-new": "off",
        "typescript/no-misused-spread": "error",
        "typescript/no-non-null-asserted-optional-chain": "error",
        "typescript/no-redundant-type-constituents": "error",
        "typescript/no-this-alias": "error",
        "typescript/no-unnecessary-parameter-property-assignment": "error",
        "typescript/no-unsafe-declaration-merging": "error",
        "typescript/no-unsafe-unary-minus": "error",
        "typescript/no-useless-default-assignment": "error",
        "typescript/no-useless-empty-export": "error",
        "typescript/no-wrapper-object-types": "error",
        "typescript/prefer-as-const": "error",
        "typescript/prefer-namespace-keyword": "error",
        "typescript/require-array-sort-compare": "error",
        "typescript/restrict-template-expressions": "error",
        "typescript/triple-slash-reference": "error",
        "unicorn/no-new-array": "error",
        "unicorn/no-useless-fallback-in-spread": "error",
        "unicorn/no-useless-length-check": "error",
        "unicorn/no-useless-spread": "error",
        "unicorn/prefer-string-starts-ends-with": "error",
      },
    },

    // =========================================================================
    // 3. Effect UI rules (`packages/ui`, `packages/app`) — strictly enforced
    // =========================================================================
    {
      files: effectUiPackages,
      rules: {
        "effect-ui/carry-requirements-through-view-helpers": "error",
        "effect-ui/name-derived-model-values-next": "error",
        "effect-ui/name-test-harnesses-by-kind": "error",
        "effect-ui/render-optional-children-with-and": "error",
        "effect-ui/reserve-pascal-case-for-components": "error",
        "effect-ui/separate-update-handlers": "error",
        "effect-ui/use-null-for-a-model-without-state": "error",
      },
    },

    // =========================================================================
    // 4. Scoped architectural boundaries (zero legacy file lists)
    // =========================================================================
    {
      // Alchemy stacks use `@alchemy.run/*` over raw distilled SDKs and factory Layers.
      files: stacks,
      rules: {
        "effecttsgo/lazy-effect": "off",
        "no-restricted-imports": [
          "error",
          {
            paths: effectFirstPaths,
            patterns: [...replacedScopes, ...infrastructureFirst],
          },
        ],
      },
    },
    {
      // Domain ExternalSystems carry Alchemy Domain runtime context by design.
      files: ["packages/domain/src/**/*.external.ts"],
      rules: { "effecttsgo/leaking-requirements": "off" },
    },
    {
      // Single-executor outbound HTTP boundary: only `packages/server/src/outbound/**`
      // may touch `FetchHttpClient` directly.
      excludeFiles: ["packages/server/src/outbound/**"],
      files: ["packages/server/src/**"],
      rules: {
        "no-restricted-imports": [
          "error",
          {
            paths: [
              ...effectFirstPaths,
              {
                message:
                  "Use PublicHttp (SSRF-guarded outbound client in packages/server/src/outbound/PublicHttp.ts) instead of FetchHttpClient.",
                name: "effect/http/FetchHttpClient",
              },
            ],
            patterns: replacedScopes,
          },
        ],
      },
    },
    {
      // Node-compatible CLI source and pure domain models stay free of Bun globals.
      files: ["packages/cli/src/**", "packages/domain/src/**"],
      rules: {
        "no-restricted-globals": [
          "error",
          reflectBan,
          {
            message:
              "Do not use Bun globals in Node-compatible CLI or domain source.",
            name: "Bun",
          },
        ],
      },
    },
    {
      // TLA-ts models are a small checked dialect, translated argument by argument.
      files: ["**/*.tla.ts"],
      rules: { "effect/name-parameters-with-an-object": "off" },
    },
    {
      // Effect test harnesses may read clocks, random values, env, and sync schemas.
      excludeFiles: nonEffectPackages,
      files: effectTests,
      rules: {
        "effecttsgo/any-unknown-in-error-context": "off",
        "effecttsgo/crypto-random-uuid": "off",
        "effecttsgo/crypto-random-uuid-in-effect": "off",
        "effecttsgo/global-date": "off",
        "effecttsgo/global-date-in-effect": "off",
        "effecttsgo/global-fetch": "off",
        "effecttsgo/global-fetch-in-effect": "off",
        "effecttsgo/global-json-in-effect": "off",
        "effecttsgo/global-random": "off",
        "effecttsgo/global-random-in-effect": "off",
        "effecttsgo/global-timers": "off",
        "effecttsgo/global-timers-in-effect": "off",
        "effecttsgo/new-promise": "off",
        "effecttsgo/node-builtin-import": "off",
        "effecttsgo/process-env": "off",
        "effecttsgo/process-env-in-effect": "off",
        "effecttsgo/schema-sync": "off",
        "effecttsgo/schema-sync-in-effect": "off",
        "eslint/no-restricted-properties": "off",
        "no-restricted-imports": "off",
      },
    },
  ],
  plugins: [
    "eslint",
    "typescript",
    "unicorn",
    "oxc",
    "import",
    "jsdoc",
    "node",
    "promise",
    "effecttsgo",
  ],
  rules: {
    ...allEffectStrictOff,
  },
});
