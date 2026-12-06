import { defineConfig } from "oxlint";

// The lint of the packages built on Alchemy and Effect (`alchemyPackages` in
// oxfmt.config.ts), run by `bun run check` (scripts/lint-effect.ts). It is
// Alchemy's own repository's oxlint.config.ts: the `effecttsgo` rules of
// Effect's language service (Oxlint patched by `effect-tsgo patch --oxlint`,
// scripts/patch-typescript.ts) and its type-aware TypeScript rules. Peal adds
// the imports below: Effect, Alchemy and distilled before anything else.

// A library with an Effect-native replacement in the workspace, refused in
// every package built on Effect: exact module names, and scopes.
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
    "Use HttpClient from effect/unstable/http.",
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

const replacedScopes = [
  {
    group: ["@ui-sdk/*"],
    message:
      "Use Effect-native primitives from peal-ui/effect/* and effect/ui/kit.",
  },
  {
    group: ["**/.repos/**", ".repos/**"],
    message:
      "Vendored repositories under .repos/ are read-only reference material; import from package dependencies.",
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
  modules.map((name) => ({ name, message }))
);

// distilled packages whose resources Alchemy declares in a package of its own
// (`@alchemy.run/<name>`): infrastructure code goes through Alchemy there, and
// calls distilled only for what no `@alchemy.run` package exposes (Resend,
// PostHog and Scaleway today). The list is Alchemy's provider packages and
// the distilled package each one wraps.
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

// The stacks: Peal's infrastructure.
const stacks = [
  "packages/peal-stacks/account/**",
  "packages/peal-stacks/environment/**",
  "packages/peal-stacks/github/**",
  "packages/peal-stacks/app/**",
  "packages/peal-stacks/cli-image/**",
  "packages/peal-stacks/providers/**",
  "packages/peal-stacks/servers/**",
  "packages/peal-stacks/telemetry/**",
  "packages/peal-stacks/uptime/**",
  "packages/peal-stacks/workspace/**",
];

const tests = ["**/test/**", "**/*.test.ts", "**/*.prove.test.ts"];

export default defineConfig({
  options: {
    reportUnusedDisableDirectives: "error",
    typeAware: true,
    typeCheck: false,
  },
  plugins: ["import", "effecttsgo", "typescript", "node", "unicorn", "oxc"],
  jsPlugins: ["./scripts/oxlint-peal-design.ts"],
  ignorePatterns: ["**/node_modules/**", "**/dist/**", "**/drizzle/**"],
  rules: {
    "peal-design/no-design-drift": "error",
    "peal-design/no-location-assign": "error",
    "peal-design/no-async-result-match": "error",
    "no-irregular-whitespace": "off",
    "no-unused-vars": [
      "error",
      {
        argsIgnorePattern: "^_",
        varsIgnorePattern: "^_",
        caughtErrorsIgnorePattern: "^_",
      },
    ],
    "no-useless-escape": "error",
    "require-yield": "off",
    "no-restricted-imports": [
      "error",
      { paths: effectFirstPaths, patterns: replacedScopes },
    ],

    "effecttsgo/abort-controller-in-effect": "error",
    "effecttsgo/acquire-release-disposable": "error",
    "effecttsgo/all-of-map-to-for-each": "error",
    "effecttsgo/any-unknown-in-error-context": "error",
    "effecttsgo/catch-all-tag-dispatch-to-catch-tag": "error",
    "effecttsgo/catch-all-to-map-error": "error",
    "effecttsgo/catch-chain-to-first-success-of": "error",
    "effecttsgo/catch-conditional-refail-to-catch-if": "error",
    "effecttsgo/catch-die-to-or-die": "error",
    "effecttsgo/catch-if-tag-to-catch-tag": "error",
    "effecttsgo/catch-refail-to-tap-error": "error",
    "effecttsgo/catch-tag-to-catch-reason": "error",
    "effecttsgo/catch-to-ignore": "error",
    "effecttsgo/catch-to-or-else-succeed": "error",
    "effecttsgo/catch-unfailable-effect": "error",
    "effecttsgo/class-self-mismatch": "error",
    "effecttsgo/crypto-random-uuid-in-effect": "error",
    "effecttsgo/duplicate-package": "error",
    "effecttsgo/effect-do-notation": "error",
    "effecttsgo/effect-fn-iife": "error",
    "effecttsgo/effect-fn-implicit-any": "error",
    "effecttsgo/effect-fn-opportunity": "error",
    "effecttsgo/effect-gen-uses-adapter": "error",
    "effecttsgo/effect-in-failure": "error",
    "effecttsgo/effect-in-void-success": "error",
    "effecttsgo/effect-map-flatten": "error",
    "effecttsgo/effect-map-void": "error",
    "effecttsgo/effect-sleep-zero-to-yield-now": "error",
    "effecttsgo/effect-succeed-with-void": "error",
    "effecttsgo/error-payload-shadows-name": "error",
    "effecttsgo/experimental-api-usage": "error",
    "effecttsgo/extends-native-error": "error",
    "effecttsgo/flat-map-conditional-to-filter-or-fail": "off",
    "effecttsgo/flat-map-ignored-param-to-and-then": "error",
    "effecttsgo/flat-map-to-map": "error",
    "effecttsgo/flat-map-to-tap": "error",
    "effecttsgo/floating-effect": "error",
    "effecttsgo/floating-effect-in-vitest": "error",
    "effecttsgo/generic-effect-services": "error",
    "effecttsgo/global-console-in-effect": "error",
    "effecttsgo/global-date-in-effect": "error",
    "effecttsgo/global-error-in-effect-catch": "error",
    "effecttsgo/global-error-in-effect-failure": "error",
    "effecttsgo/global-fetch-in-effect": "error",
    "effecttsgo/global-random-in-effect": "error",
    "effecttsgo/global-timers-in-effect": "error",
    "effecttsgo/instance-of-schema": "error",
    "effecttsgo/layer-merge-all-with-dependencies": "off",
    // Layer factories stay functions: they return a fresh Layer per call.
    "effecttsgo/lazy-effect": "off",
    "effecttsgo/lazy-promise-in-effect-sync": "error",
    "effecttsgo/leaking-requirements": "off",
    "effecttsgo/map-some-to-as-some": "error",
    "effecttsgo/match-effect-to-map-both": "error",
    "effecttsgo/match-effect-to-match": "error",
    "effecttsgo/missed-pipeable-opportunity": "error",
    "effecttsgo/missing-effect-context": "error",
    "effecttsgo/missing-effect-error": "error",
    "effecttsgo/missing-effect-service-dependency": "error",
    "effecttsgo/missing-layer-context": "error",
    "effecttsgo/missing-return-yield-star": "error",
    "effecttsgo/missing-star-in-yield-effect-gen": "error",
    "effecttsgo/multiple-catch-tag": "error",
    "effecttsgo/multiple-effect-provide": "error",
    "effecttsgo/nested-effect-gen-yield": "error",
    "effecttsgo/new-schema-class": "error",
    "effecttsgo/non-object-effect-service-type": "error",
    "effecttsgo/obsolete-match-import": "error",
    "effecttsgo/obsolete-schema-import": "error",
    "effecttsgo/option-match-to-from-option": "error",
    "effecttsgo/outdated-api": "error",
    "effecttsgo/overridden-schema-constructor": "error",
    "effecttsgo/prefer-barrel-import": "error",
    "effecttsgo/prefer-namespace-import": "error",
    "effecttsgo/prefer-schema-type-property": "error",
    "effecttsgo/prefer-succeed-some-or-none": "error",
    "effecttsgo/prefer-typed-schema-decoder": "error",
    "effecttsgo/prefer-unsafe-constructor": "error",
    "effecttsgo/process-env-in-effect": "error",
    "effecttsgo/promise-in-effect-success": "error",
    "effecttsgo/provide-layer-succeed-to-provide-service": "error",
    "effecttsgo/race-first-with-sleep-to-timeout": "error",
    "effecttsgo/redundant-map-error": "error",
    "effecttsgo/redundant-or-die": "error",
    "effecttsgo/redundant-schema-tag-identifier": "error",
    "effecttsgo/return-effect-in-gen": "off",
    "effecttsgo/run-effect-inside-effect": "error",
    "effecttsgo/run-of-exit-to-run-exit": "error",
    "effecttsgo/schema-class-missing-brand": "off",
    "effecttsgo/schema-class-object-literal": "error",
    "effecttsgo/schema-literal-non-finite": "error",
    "effecttsgo/schema-number": "off",
    "effecttsgo/schema-opaque-instance-member": "error",
    "effecttsgo/schema-struct-with-tag": "error",
    "effecttsgo/schema-sync": "error",
    "effecttsgo/schema-sync-in-effect": "error",
    "effecttsgo/schema-union-of-literals": "error",
    "effecttsgo/scope-in-layer-effect": "error",
    "effecttsgo/service-not-as-class": "error",
    // Layers built per call from runtime data (a grant's token, a stage's
    // settings) are provided where they are made, as in Alchemy.
    "effecttsgo/strict-effect-provide": "off",
    "effecttsgo/sync-to-succeed": "error",
    "effecttsgo/timeout-catch-tag-to-timeout-or-else": "error",
    "effecttsgo/try-catch-in-effect-gen": "error",
    "effecttsgo/unknown-in-effect-catch": "error",
    "effecttsgo/unnecessary-arrow-block": "error",
    "effecttsgo/unnecessary-effect-gen": "error",
    "effecttsgo/unnecessary-fail-yieldable-error": "error",
    "effecttsgo/unnecessary-pipe": "error",
    "effecttsgo/unnecessary-pipe-chain": "error",
    "effecttsgo/unnecessary-typeof-type": "error",
    "effecttsgo/unsafe-effect-type-assertion": "error",
    // Unstable modules are allowed one by one in tsconfig.base.json's
    // `allowedUnstableApis`, which typecheck enforces.
    "effecttsgo/unstable-api-usage": "off",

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
  overrides: [
    {
      // Infrastructure: Alchemy first, distilled only where Alchemy has no
      // package for the resource.
      files: stacks,
      rules: {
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
      // Tests build fixtures with the clock, random ids and the environment
      // of the test run, and erase the types of what they host.
      files: tests,
      rules: {
        "effecttsgo/any-unknown-in-error-context": "off",
        "effecttsgo/crypto-random-uuid-in-effect": "off",
        "effecttsgo/global-date-in-effect": "off",
        "effecttsgo/global-fetch-in-effect": "off",
        "effecttsgo/global-random-in-effect": "off",
        "effecttsgo/global-timers-in-effect": "off",
        "effecttsgo/process-env-in-effect": "off",
        "effecttsgo/schema-sync": "off",
        "effecttsgo/schema-sync-in-effect": "off",
        "no-restricted-imports": "off",
      },
    },
    {
      // Command-line tooling run by hand or by a target: a plain Error is
      // its answer.
      files: ["**/scripts/**"],
      rules: {
        "effecttsgo/global-error-in-effect-failure": "off",
        "effecttsgo/any-unknown-in-error-context": "off",
      },
    },
    {
      // Type-erasure boundaries: the hosts that compose every model, whose
      // services and failures are whatever each model provides.
      files: [
        "packages/peal-server/src/PealLive.ts",
        "packages/peal-server/src/Http.ts",
        "packages/peal-server/src/Dev.ts",
        "packages/peal-server/src/Docker/Peal.ts",
        "packages/peal-server/src/Docker/PealApi.ts",
        "packages/peal-server/src/Ads/AdsHost.ts",
        "packages/peal-mcp/src/PealMcp.ts",
        "packages/peal-ai/src/Hosts.ts",
        // The writing assistant's shim over the language model's stream,
        // whose options the model's own types cannot name.
        "packages/peal-server/src/Assistant/Rounds.ts",
      ],
      rules: { "effecttsgo/any-unknown-in-error-context": "off" },
    },
    {
      // The public API's errors: their fields are the API's (`NameInUse`'s
      // `name`), and renaming one breaks its clients.
      files: ["packages/peal-contract/src/Errors.ts"],
      rules: { "effecttsgo/error-payload-shadows-name": "off" },
    },
    {
      // The operator's scripts that move production secrets (into Proton
      // Pass; a backup's secrets file for the restore drill): each child
      // process's input, output and errors are wired by hand so that no
      // value reaches a terminal, and a rewrite can only be proved against
      // the vault and a real backup. Ported to Effect with that proof.
      files: [
        "packages/peal-stacks/app/scripts/keep-secrets.ts",
        "packages/peal-stacks/app/scripts/restore-drill.ts",
      ],
      rules: {
        "no-restricted-imports": "off",
        "effecttsgo/schema-sync": "off",
      },
    },
    {
      // The web app's Node HTTP server streams static files and proxies
      // WebSockets directly; its scripts and peal-ui's email-art generator run
      // standalone under Node/Bun.
      files: [
        "packages/peal-ui/scripts/email-art.ts",
        "packages/peal-ui/scripts/email-art/files.ts",
        "packages/peal-web/src/server.ts",
        "packages/peal-web/scripts/relay-studio-assets.ts",
        "packages/peal-web/scripts/smoke.ts",
      ],
      rules: {
        "effecttsgo/global-date-in-effect": "off",
        "no-restricted-imports": "off",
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
      // Outbound requests to external platforms, blogs, and webhooks go through
      // PublicHttp (SSRF guard, TLS, streaming), never raw FetchHttpClient.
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
                name: "effect/http/FetchHttpClient",
                message:
                  "Use PublicHttp (SSRF-guarded outbound client) instead of FetchHttpClient.",
              },
            ],
            patterns: replacedScopes,
          },
        ],
      },
    },
    {
      // CLI source (except the native bin.ts entry) and domain models must run
      // under Node.js as well as Bun, so Bun globals stay out.
      files: ["packages/peal-cli/src/**", "packages/peal-domain/*/src/**"],
      excludeFiles: ["packages/peal-cli/src/bin.ts"],
      rules: {
        "no-restricted-globals": [
          "error",
          {
            name: "Bun",
            message:
              "Do not use Bun globals in Node-compatible CLI or domain source.",
          },
        ],
      },
    },
    {
      // Shotstack PolyForm Shield license forbids VideoExporter and internal imports.
      files: ["packages/peal-web/src/**"],
      excludeFiles: ["packages/peal-web/src/server.ts"],
      rules: {
        "no-restricted-imports": [
          "error",
          {
            paths: [
              ...effectFirstPaths,
              {
                name: "@shotstack/shotstack-studio",
                importNames: ["VideoExporter"],
                message:
                  "VideoExporter is prohibited under the Shotstack PolyForm Shield license.",
              },
              {
                name: "@shotstack/shotstack-studio/internal",
                message: "Do not import Shotstack internal entrypoints.",
              },
            ],
            patterns: replacedScopes,
          },
        ],
      },
    },
    {
      // AccessVault seals invitation addresses and is restricted to Access, Notifications, and PealLive.
      files: ["packages/peal-server/src/**"],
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
      // WebhookVault and Webhooks/Issue seal webhook signing secrets and are restricted to Webhooks, Public/WebhooksGroupLive, Jobs, and PealLive.
      files: ["packages/peal-server/src/**"],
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
      // Stack providers wrap distilled SDKs rather than making ad-hoc raw HttpClient requests.
      files: ["packages/peal-stacks/providers/src/**"],
      rules: {
        "no-restricted-imports": [
          "error",
          {
            paths: [
              ...effectFirstPaths,
              {
                name: "effect/unstable/http",
                message:
                  "Use distilled SDK clients instead of raw HttpClient in stack providers.",
              },
              {
                name: "effect/http/HttpClient",
                message:
                  "Use distilled SDK clients instead of raw HttpClient in stack providers.",
              },
            ],
            patterns: replacedScopes,
          },
        ],
      },
    },
    {
      // @alchemy.run/gcp covers GCP cloud infrastructure, not Google Workspace
      // Admin Directory (admin_directory_v1) or Gmail (gmail_v1), which
      // @distilled.cloud/gcp exposes from Google's Discovery APIs.
      files: ["packages/peal-stacks/providers/src/GoogleWorkspace/**"],
      rules: {
        "no-restricted-imports": [
          "error",
          {
            paths: [
              ...effectFirstPaths,
              {
                name: "effect/unstable/http",
                message:
                  "Use distilled SDK clients instead of raw HttpClient in stack providers.",
              },
              {
                name: "effect/http/HttpClient",
                message:
                  "Use distilled SDK clients instead of raw HttpClient in stack providers.",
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
      // Ratchet: removed when Phase 2 replaces App.ts location.assign with Router.push.
      files: ["packages/peal-web/src/App.ts"],
      rules: {
        "peal-design/no-location-assign": "off",
      },
    },
    {
      // Ratchet: removed when Phases 3 & 4 replace AsyncResult.match with Option.match(AsyncResult.value(...)).
      files: [
        "packages/peal-web/src/pages/inbox.ts",
        "packages/peal-web/src/pages/ads.ts",
      ],
      rules: {
        "peal-design/no-async-result-match": "off",
      },
    },
  ],
});
