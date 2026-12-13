import { fileURLToPath } from "node:url";

import { strict } from "@effect/tsgo/oxlint-presets";
import { defineConfig } from "oxlint";
import antiSlop from "ultracite/oxlint/anti-slop";
import core from "ultracite/oxlint/core";
import react from "ultracite/oxlint/react";
import vitest from "ultracite/oxlint/vitest";

import { effectPackages, generated, parked } from "./oxfmt.config.ts";

// Unified Oxlint config for the entire repository, run in one process via
// `effect-tsgo --tsrs-lint oxlint --deny-warnings`:
// - Effect + Effect UI packages (`effectPackages`): Effect's `strict` preset,
//   opt-in `effecttsgo/*` rules, `devinjameson/effect-traits` (`effect/*` +
//   `effect-ui/*`), `anti-slop/*`, and Effect/Alchemy/distilled import guards.
// - Non-Effect packages & root scripts: Ultracite `core` + `anti-slop` (with
//   React/Vitest/n8n overrides scoped directly to their package folders).

const nonEffectPackages = [
  "scripts/**",
  "packages/peal-blog/**",
  "packages/peal-docs/**",
  "packages/peal-e2e/**",
  "packages/peal-emails/**",
  "packages/peal-n8n/**",
  "packages/peal-sdk/**",
  "packages/peal-site/**",
  "packages/peal-skills/**",
];

const effectUiPackages = ["packages/peal-ui/**", "packages/peal-web/**"];
const stacks = ["packages/peal-stacks/**"];

const effectTests = [
  "**/test/**",
  "**/*.test.ts",
  "**/*.prove.test.ts",
  "**/*.tear.ts",
  "**/*.tear.tsx",
  "**/*.system.ts",
];

// Libraries with an Effect-native replacement in the workspace.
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
    "Use @alchemy.run/docker for Docker, and the servers stack's Host for SSH.",
  ],
  [
    ["axios", "node-fetch", "got", "ky", "undici", "superagent", "cross-fetch"],
    "Use HttpClient from effect/http.",
  ],
  [
    ["pg", "postgres", "mysql2", "better-sqlite3"],
    "Use Effect's SQL clients (@effect/sql-pg), or Drizzle over them.",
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
    "Use Effect-native primitives from peal-ui/effect/* and effect/ui/kit.",
  ],
];

const reposBan = {
  group: ["**/.repos/**", ".repos/**"],
  message:
    "Vendored repositories under .repos/ are read-only reference material; import from package dependencies.",
};

const replacedScopes = [
  reposBan,
  {
    group: ["@ui-sdk/*"],
    message:
      "Use Effect-native primitives from peal-ui/effect/* and effect/ui/kit.",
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
  ["archil", "archil"],
  ["aws", "aws"],
  ["axiom", "axiom"],
  ["boat-dev", "boat"],
  ["cloudflare", "cloudflare"],
  ["convex", "convex"],
  ["daytona", "daytona"],
  ["digitalocean", "digitalocean"],
  ["doppler", "doppler"],
  ["e2b", "e2b"],
  ["fly-io", "fly"],
  ["gcp", "gcp"],
  ["github", "github"],
  ["hetzner", "hetzner"],
  ["infisical", "infisical"],
  ["modal", "modal"],
  ["neon", "neon"],
  ["planetscale", "planetscale"],
  ["prisma", "prisma"],
  ["railway", "railway"],
  ["rivet", "rivet"],
  ["stripe", "stripe"],
  ["turso", "turso"],
];

const infrastructureFirst = alchemyProviders.map(([distilled, alchemy]) => ({
  group: [`@distilled.cloud/${distilled}`, `@distilled.cloud/${distilled}/*`],
  message: `Alchemy declares these resources: use @alchemy.run/${alchemy}. Call distilled only for what no @alchemy.run package exposes.`,
}));

// Scope vitest overrides from Ultracite to a specific package prefix.
const scopedVitestOverrides = (prefix: string) =>
  (vitest.overrides ?? []).map((override) => ({
    ...override,
    files: override.files.map((glob) => `${prefix}/${glob}`),
  }));

// Top-level plugins must declare `effecttsgo` so later overrides (tests, k6,
// etc.) can cleanly turn individual `effecttsgo/*` rules off.
const allEffectStrictOff = Object.fromEntries(
  Object.keys(strict.rules ?? {}).map((rule) => [rule, "off" as const])
);

export default defineConfig({
  categories: { correctness: "off" },
  env: core.env ?? {},
  ignorePatterns: [
    ...(core.ignorePatterns ?? []),
    ...generated,
    ...parked,
    "**/drizzle/**",
  ],
  jsPlugins: [
    ...(antiSlop.jsPlugins ?? []),
    fileURLToPath(new URL("oxlint/effect.ts", import.meta.url)),
    fileURLToPath(new URL("oxlint/effect-ui.ts", import.meta.url)),
  ],
  options: {
    reportUnusedDisableDirectives: "error",
    typeAware: true,
    typeCheck: false,
  },
  overrides: [
    // =========================================================================
    // 1. Non-Effect packages & root scripts (Ultracite core + anti-slop)
    // =========================================================================
    {
      excludeFiles: effectPackages,
      files: ["**/*"],
      rules: {
        ...core.rules,
        ...antiSlop.rules,
        "no-restricted-imports": ["error", { patterns: [reposBan] }],
        // Oxlint reports any call to a function named `…Error`, flagging Effect's
        // `Schema.TaggedError<Self>()(…)` factory.
        "unicorn/throw-new-error": "off",
      },
    },
    ...(core.overrides ?? []).map((override) => ({
      ...override,
      excludeFiles: effectPackages,
    })),
    {
      files: ["packages/peal-emails/**"],
      plugins: react.plugins,
      rules: react.rules,
    },
    ...scopedVitestOverrides("packages/peal-emails"),
    ...scopedVitestOverrides("packages/peal-n8n"),
    {
      // n8n loads each node and credential by its file name, and its own lint
      // requires the class to be named after it (`Peal.node.ts` holds `Peal`).
      files: [
        "packages/peal-n8n/**/*.node.ts",
        "packages/peal-n8n/**/*.credentials.ts",
      ],
      rules: { "unicorn/filename-case": "off" },
    },
    {
      // n8n calls a node's hooks, load-option and webhook methods with its
      // execution context as `this`.
      files: ["packages/peal-n8n/nodes/**"],
      rules: { "oxc/no-this-in-exported-function": "off" },
    },
    {
      // n8n types every request hook as returning a promise and awaits it.
      files: ["packages/peal-n8n/nodes/Peal/hooks.ts"],
      rules: { "eslint/require-await": "off" },
    },
    {
      // n8n Cloud refuses runtime dependencies, so there is no schema library:
      // these readers check each shape and return typed values.
      files: ["packages/peal-n8n/nodes/shared/parse.ts"],
      rules: {
        "anti-slop/no-runtime-typeof": "off",
        "anti-slop/no-unknown-parameters": "off",
        "anti-slop/no-unknown-returns": "off",
        "anti-slop/no-unsafe-dictionary-type": "off",
      },
    },
    {
      // `scripts/test-preload.ts` implements Chai's untyped `assert` runtime
      // bridge for `@effect/vitest` under `bun test`.
      files: ["scripts/test-preload.ts"],
      rules: {
        "anti-slop/no-runtime-typeof": "off",
        "anti-slop/no-unknown-parameters": "off",
        "anti-slop/no-unsafe-dictionary-type": "off",
        "typescript/strict-boolean-expressions": "off",
      },
    },

    // =========================================================================
    // 2. Effect + Effect UI packages (`effectPackages`)
    // =========================================================================
    {
      files: effectPackages,
      rules: {
        ...strict.rules,

        // `devinjameson/effect-traits` rules
        "effect/dispatch-unions-exhaustively": "error",
        "effect/keep-effect-import-names": "error",
        "effect/separate-yields-from-the-return": "error",
        "effect/use-named-combinators": "error",

        // Effect opt-in rules (defaultSeverity "off" in @effect/tsgo)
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

        // Core correctness & type-aware safety rules
        "no-irregular-whitespace": "off",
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
        "typescript/no-floating-promises": "error",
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
        "typescript/unbound-method": "error",
        "unicorn/no-new-array": "error",
        "unicorn/no-useless-fallback-in-spread": "error",
        "unicorn/no-useless-length-check": "error",
        "unicorn/no-useless-spread": "error",
        "unicorn/prefer-string-starts-ends-with": "error",
      },
    },

    // =========================================================================
    // 3. Effect UI rules (`peal-ui`, `peal-web`)
    // =========================================================================
    {
      files: effectUiPackages,
      rules: {
        "effect-ui/name-test-harnesses-by-kind": "error",
        "effect-ui/render-optional-children-with-and": "error",
        "effect-ui/separate-update-handlers": "error",
        "effect-ui/use-null-for-a-model-without-state": "error",
      },
    },

    // =========================================================================
    // 4. Scoped Effect overrides
    // =========================================================================
    {
      // Alchemy's convention: `XProvider()`, `providers()` and Layer factories
      // stay functions returning a fresh Layer per call.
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
      // In-memory store doubles for stories and tests are factories returning a
      // fresh store per call.
      files: [
        "packages/peal-domain/analytics/src/Snapshots.ts",
        "packages/peal-domain/audit-logs/src/EntryIndex.ts",
        "packages/peal-domain/audit-logs/src/Staff/StaffIndex.ts",
        "packages/peal-domain/blogs/src/Article/ArticleIndex.ts",
        "packages/peal-domain/inbox/src/Thread/ThreadIndex.ts",
        "packages/peal-domain/legal/src/Hold/HoldIndex.ts",
        "packages/peal-domain/legal/src/Request/RequestIndex.ts",
        "packages/peal-domain/media/src/Asset/AssetIndex.ts",
        "packages/peal-domain/notifications/src/Inbox/NoticeIndex.ts",
        "packages/peal-domain/publishing/src/Post/PostIndex.ts",
        "packages/peal-domain/short-links/src/Clicks/LinkIndex.ts",
        "packages/peal-domain/social-accounts/src/Account/AccountIndex.ts",
        "packages/peal-domain/webhooks/src/Delivery/DeliveryIndex.ts",
      ],
      rules: { "effecttsgo/lazy-effect": "off" },
    },
    {
      // Domain ExternalSystems carry Alchemy Domain's runtime context by design.
      files: ["packages/peal-domain/*/src/**/*.external.ts"],
      rules: { "effecttsgo/leaking-requirements": "off" },
    },
    {
      // Tests build fixtures with the clock, random ids, JSON and environment
      // of the test run, and drive Node/Bun APIs directly.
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
    {
      // Command-line scripts inside Effect packages: plain Error is the exit answer.
      excludeFiles: nonEffectPackages,
      files: ["**/scripts/**"],
      rules: {
        "effecttsgo/any-unknown-in-error-context": "off",
        "effecttsgo/global-error-in-effect-failure": "off",
      },
    },
    {
      // Host composition boundaries whose services/failures span every model.
      files: [
        "packages/peal-server/src/PealLive.ts",
        "packages/peal-server/src/Http.ts",
        "packages/peal-server/src/Dev.ts",
        "packages/peal-server/src/Docker/Peal.ts",
        "packages/peal-server/src/Docker/PealApi.ts",
        "packages/peal-server/src/Ads/AdsHost.ts",
        "packages/peal-mcp/src/PealMcp.ts",
        "packages/peal-ai/src/Hosts.ts",
        "packages/peal-server/src/Assistant/Rounds.ts",
      ],
      rules: { "effecttsgo/any-unknown-in-error-context": "off" },
    },
    {
      // Public API errors: field names are part of the wire contract (`NameInUse.name`).
      files: ["packages/peal-contract/src/Errors.ts"],
      rules: { "effecttsgo/error-payload-shadows-name": "off" },
    },
    {
      // Operator secret-handling scripts wired directly to child process stdio.
      files: [
        "packages/peal-stacks/stages/app/scripts/keep-secrets.ts",
        "packages/peal-stacks/stages/app/scripts/restore-drill.ts",
      ],
      rules: {
        "effecttsgo/global-console": "off",
        "effecttsgo/node-builtin-import": "off",
        "effecttsgo/process-env": "off",
        "effecttsgo/schema-sync": "off",
        "no-restricted-imports": "off",
      },
    },
    {
      // Standalone Node/Bun web proxy and asset scripts.
      files: [
        "packages/peal-ui/scripts/email-art.ts",
        "packages/peal-ui/scripts/email-art/files.ts",
        "packages/peal-web/src/server.ts",
        "packages/peal-web/src/server/handlers.ts",
        "packages/peal-web/scripts/smoke.ts",
      ],
      rules: {
        "effecttsgo/global-console": "off",
        "effecttsgo/global-date": "off",
        "effecttsgo/global-date-in-effect": "off",
        "effecttsgo/global-fetch": "off",
        "effecttsgo/node-builtin-import": "off",
        "effecttsgo/process-env": "off",
        "no-restricted-imports": "off",
      },
    },
    {
      // Node builtins where Effect has no synchronous / streaming counterpart
      // (TLS IP pinning, Node createServer, streaming AES-CBC, sync crypto hashes/ECDH).
      files: [
        "packages/peal-server/src/Dev.ts",
        "packages/peal-server/src/Docker/Settings.ts",
        "packages/peal-server/src/Docker/StageSecrets.ts",
        "packages/peal-server/src/Outbound/Transport.ts",
        "packages/peal-server/src/Platforms/Bluesky/Dpop.ts",
        "packages/peal-server/src/Platforms/Snapchat/SnapchatAdapter.ts",
        "packages/peal-ui/src/lib/site/seo-hygiene.ts",
      ],
      rules: { "effecttsgo/node-builtin-import": "off" },
    },
    {
      // Size-budgeted browser scripts carrying no Effect runtime.
      files: [
        "packages/peal-ui/src/effect/astro-boot.ts",
        "packages/peal-ui/src/lib/site/consent/**",
      ],
      rules: {
        "effecttsgo/global-date": "off",
        "effecttsgo/global-timers": "off",
      },
    },
    {
      // Zero-dependency Cloudflare Worker canary.
      files: ["packages/peal-stacks/global/uptime/src/CanaryWorker.ts"],
      rules: {
        "effecttsgo/global-timers": "off",
        "effecttsgo/new-promise": "off",
      },
    },
    {
      // k6 load scripts run in k6's JS runtime, not Node or Effect.
      files: ["packages/peal-server/**/*.k6.js"],
      rules: {
        "effecttsgo/global-date": "off",
        "effecttsgo/global-random": "off",
      },
    },
    {
      // Pure synchronous browser helpers ported from the previous web app.
      files: [
        "packages/peal-web/src/articles/article-draft.ts",
        "packages/peal-web/src/inbox/inbox-query.ts",
        "packages/peal-web/src/media/library-search.ts",
        "packages/peal-web/src/media/upload-api.ts",
        "packages/peal-web/src/publishing/listing.ts",
        "packages/peal-web/src/webhooks/atoms.ts",
        "packages/peal-web/test/media/upload-file.test.ts",
      ],
      rules: {
        "effecttsgo/any-unknown-in-error-context": "off",
        "effecttsgo/crypto-random-uuid-in-effect": "off",
        "effecttsgo/run-effect-inside-effect": "off",
        "effecttsgo/schema-sync": "off",
      },
    },
    {
      // Better Auth reads its database through a pg Pool of its own.
      files: ["packages/peal-server/src/Auth/AuthDatabase.ts"],
      rules: { "no-restricted-imports": "off" },
    },
    {
      // Outbound platform/blog/webhook traffic must go through PublicHttp (SSRF guard).
      files: [
        "packages/peal-server/src/Platforms/**",
        "packages/peal-server/src/Webhooks/**",
        "packages/peal-server/src/Publishing/**",
        "packages/peal-server/src/Blogs/**",
      ],
      rules: {
        "no-restricted-imports": [
          "error",
          {
            paths: [
              ...effectFirstPaths,
              {
                message:
                  "Use PublicHttp (SSRF-guarded outbound client) instead of FetchHttpClient.",
                name: "effect/http/FetchHttpClient",
              },
            ],
            patterns: replacedScopes,
          },
        ],
      },
    },
    {
      // Node-compatible CLI source and domain models must stay free of Bun globals.
      excludeFiles: ["packages/peal-cli/src/bin.ts"],
      files: ["packages/peal-cli/src/**", "packages/peal-domain/*/src/**"],
      rules: {
        "no-restricted-globals": [
          "error",
          {
            message:
              "Do not use Bun globals in Node-compatible CLI or domain source.",
            name: "Bun",
          },
        ],
      },
    },
    {
      // AccessVault is restricted to Access, Notifications, and PealLive.
      excludeFiles: [
        "packages/peal-server/src/Access/**",
        "packages/peal-server/src/Notifications/**",
        "packages/peal-server/src/PealLive.ts",
        "packages/peal-server/src/Auth/AuthDatabase.ts",
        "packages/peal-server/src/Platforms/**",
        "packages/peal-server/src/Webhooks/**",
        "packages/peal-server/src/Publishing/**",
        "packages/peal-server/src/Blogs/**",
      ],
      files: ["packages/peal-server/src/**"],
      rules: {
        "no-restricted-imports": [
          "error",
          {
            paths: effectFirstPaths,
            patterns: [
              ...replacedScopes,
              {
                group: ["**/AccessVault*", "**/Access/AccessVault*"],
                message:
                  "AccessVault is restricted to Access, Notifications, and PealLive wiring.",
              },
            ],
          },
        ],
      },
    },
    {
      // WebhookVault and Webhooks/Issue are restricted to Webhooks, Public/WebhooksGroupLive, Jobs, and PealLive.
      excludeFiles: [
        "packages/peal-server/src/Webhooks/**",
        "packages/peal-server/src/Public/WebhooksGroupLive.ts",
        "packages/peal-server/src/Jobs.ts",
        "packages/peal-server/src/PealLive.ts",
        "packages/peal-server/src/Auth/AuthDatabase.ts",
        "packages/peal-server/src/Platforms/**",
        "packages/peal-server/src/Publishing/**",
        "packages/peal-server/src/Blogs/**",
      ],
      files: ["packages/peal-server/src/**"],
      rules: {
        "no-restricted-imports": [
          "error",
          {
            paths: effectFirstPaths,
            patterns: [
              ...replacedScopes,
              {
                group: [
                  "**/WebhookVault*",
                  "**/Webhooks/WebhookVault*",
                  "**/Webhooks/Issue*",
                ],
                message:
                  "WebhookVault and Webhooks/Issue are restricted to Webhooks, Public/WebhooksGroupLive, Jobs, and PealLive.",
              },
            ],
          },
        ],
      },
    },
    {
      // Stack providers wrap distilled SDKs rather than raw HttpClient.
      files: ["packages/peal-stacks/lib/providers/src/**"],
      rules: {
        "no-restricted-imports": [
          "error",
          {
            paths: [
              ...effectFirstPaths,
              {
                message:
                  "Use distilled SDK clients instead of raw HttpClient in stack providers.",
                name: "effect/http/HttpClient",
              },
            ],
            patterns: replacedScopes,
          },
        ],
      },
    },
    {
      // Google Workspace Admin Directory / Gmail come from `@distilled.cloud/gcp`.
      files: ["packages/peal-stacks/lib/providers/src/GoogleWorkspace/**"],
      rules: {
        "no-restricted-imports": [
          "error",
          {
            paths: [
              ...effectFirstPaths,
              {
                message:
                  "Use distilled SDK clients instead of raw HttpClient in stack providers.",
                name: "effect/http/HttpClient",
              },
            ],
            patterns: [
              ...replacedScopes,
              ...infrastructureFirst.filter(
                (entry) => !entry.group.includes("@distilled.cloud/gcp")
              ),
            ],
          },
        ],
      },
    },
    {
      // Three single-line upstream / generic-erasure boundaries where TypeScript
      // has no safe overlap without an intermediate `unknown`:
      // - `Telemetry.ts`: `@distilled.cloud/axiom` types webhook fields as `string` while runtime unwraps `Redacted`.
      // - `ToolCatalog.ts`: `@alchemy.run/domain/Ai`'s `ApiToolkit` leaks `any` via `Tool.Any`.
      // - `PealLive.ts`: `hostPeal` erases `RP | RS` across 17 models to prevent exponential `Layer` typecheck blowup.
      files: [
        "packages/peal-mcp/src/ToolCatalog.ts",
        "packages/peal-server/src/PealLive.ts",
        "packages/peal-stacks/stages/telemetry/src/Telemetry.ts",
      ],
      rules: { "anti-slop/no-chained-type-assertions": "off" },
    },
    {
      // Temporary during `feat/web-rewrite`: `packages/peal-ui` and
      // `packages/peal-web` are being rewritten on `feat/web-rewrite`. Remove
      // this single block after rebasing `feat/web-rewrite` so every rule
      // applies to the rewritten frontend immediately.
      files: effectUiPackages,
      rules: {
        "anti-slop/no-array-filter-map": "off",
        "anti-slop/no-chained-type-assertions": "off",
        "anti-slop/no-known-value-widening": "off",
        "anti-slop/no-runtime-typeof": "off",
        "anti-slop/no-unknown-parameters": "off",
        "anti-slop/no-unsafe-dictionary-type": "off",
        "effect-ui/name-test-harnesses-by-kind": "off",
        "effect-ui/render-optional-children-with-and": "off",
        "effect-ui/separate-update-handlers": "off",
        "effect-ui/use-null-for-a-model-without-state": "off",
        "effect/dispatch-unions-exhaustively": "off",
        "effect/separate-yields-from-the-return": "off",
        "effect/use-named-combinators": "off",
        "effecttsgo/yield-in-call-argument": "off",
        "eslint/no-nested-ternary": "off",
        "eslint/no-restricted-properties": "off",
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
