import { strict } from "@effect/tsgo/oxlint-presets";
import { defineConfig } from "oxlint";
import antiSlop from "ultracite/oxlint/anti-slop";

// The lint of the packages built on Alchemy and Effect (`alchemyPackages` in
// oxfmt.config.ts), run by `bun run check` (scripts/lint-effect.ts) as
// `effect-tsgo --tsrs-lint oxlint`: Oxlint with the `effecttsgo` rules of
// Effect's language service, its type-aware rules on tsrs. It starts from
// Alchemy's own repository's oxlint.config.ts and Effect's `strict` preset.
// Peal adds the imports below: Effect, Alchemy and distilled before
// anything else.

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
const stacks = ["packages/peal-stacks/**"];

const tests = [
  "**/test/**",
  "**/*.test.ts",
  "**/*.prove.test.ts",
  "**/*.tear.ts",
  "**/*.tear.tsx",
  "**/*.system.ts",
];

export default defineConfig({
  extends: [strict],
  options: {
    reportUnusedDisableDirectives: "error",
    typeAware: true,
    typeCheck: false,
  },
  plugins: ["import", "effecttsgo", "typescript", "node", "unicorn", "oxc"],
  jsPlugins: ["./scripts/oxlint-peal-design.ts", ...(antiSlop.jsPlugins ?? [])],
  ignorePatterns: ["**/node_modules/**", "**/dist/**", "**/drizzle/**"],
  rules: {
    "peal-design/keep-effect-import-names": "error",
    "peal-design/no-design-drift": "error",
    "peal-design/no-location-assign": "error",
    "peal-design/no-async-result-match": "error",
    "peal-design/use-null-for-empty-model": "error",
    "oxc/no-accumulating-spread": "error",
    "anti-slop/no-array-filter-map": "error",
    "anti-slop/no-chained-type-assertions": "error",
    "anti-slop/no-known-value-widening": "error",
    "anti-slop/no-unknown-parameters": "error",
    "anti-slop/no-unsafe-dictionary-type": "error",
    "anti-slop/no-module-mocking": "error",
    "anti-slop/no-object-parameters": "error",
    "anti-slop/no-reduce-accumulator-copy": "error",
    "anti-slop/no-reflect-apply": "error",
    "anti-slop/no-reflect-get": "error",
    "anti-slop/no-runtime-typeof": ["error", { allowInTypeGuards: true }],
    "anti-slop/no-unknown-type-aliases": "error",
    "anti-slop/no-widen-then-assert": "error",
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

    // Effect's rules: the `strict` preset above turns every rule Effect
    // enables by default into an error. These opt-in rules (defaultSeverity
    // "off" in @effect/tsgo, so excluded from `strict`) are errors too.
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

    // Effect's opt-in rules left off:
    // - Native `Array`, `String`, `Number` and `Object` members are not Effect's
    //   (`prefer-effect-array`, `-string`, `-number`, `-record`): the rules
    //   themselves warn that Effect's counterparts differ (holes, copies, return
    //   types) or are purely stylistic.
    // - `no-static-layer-on-service`: Effect UI's `Command.define` convention
    //   attaches `static readonly layer = this.toLayer(...)` to command classes.
    // - `api-stability-leak` and `missing-pipeable-signature` guard the
    //   public surface of a published Effect library; Peal's packages are an
    //   application and its internal libraries.
    // - `prefer-schema-over-json` is deprecated for `global-json-in-effect`.
    //   `global-json` would refuse `JSON` in synchronous code, where the only
    //   Schema replacement is the `*Sync` API that `schema-sync` refuses.
    // - `strict-boolean-expressions` repeats TypeScript's rule of that name.
    // - `deterministic-keys` derives a service's key from its file path;
    //   Peal's keys are `Peal/<area>/<name>`, which moving a file keeps.
    // - `strict-effect-provide`: layers built per call from runtime data (a
    //   grant's token, a stage's settings) are provided where they are made,
    //   as in Alchemy.
    // - `async-function` and `yield-in-call-argument`: async functions
    //   implement the Promise contracts of Better Auth, Vite and the browser,
    //   and a `yield*` in a call's argument is only a matter of layout.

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
      // Alchemy's convention: `XProvider()`, `providers()` and the other
      // Layer factories of a stack stay functions. They are the API Alchemy's
      // own packages expose, return a fresh Layer per call, and build nothing
      // when imported.
      files: stacks,
      rules: { "effecttsgo/lazy-effect": "off" },
    },
    {
      // The in-memory doubles of a model's stores, for stories and tests, are
      // factories (`memoryPostIndex()`): each call is a fresh store, which a
      // test hands to several layers when they must share it.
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
      // A model's external systems (`Domain.ExternalSystem`): Alchemy
      // Domain's runtime context is in every method by design, provided by
      // the runtime that calls them.
      files: ["packages/peal-domain/*/src/**/*.external.ts"],
      rules: { "effecttsgo/leaking-requirements": "off" },
    },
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
      // Tests build fixtures with the clock, random ids, JSON and the
      // environment of the test run, drive Node's and Bun's APIs directly, and
      // erase the types of what they host.
      files: tests,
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
        "packages/peal-stacks/stages/app/scripts/keep-secrets.ts",
        "packages/peal-stacks/stages/app/scripts/restore-drill.ts",
        "packages/peal-stacks/stages/app/docker/config/docs/serve.ts",
      ],
      rules: {
        "no-restricted-imports": "off",
        "effecttsgo/global-console": "off",
        "effecttsgo/node-builtin-import": "off",
        "effecttsgo/process-env": "off",
        "effecttsgo/schema-sync": "off",
      },
    },
    {
      // The web app's Node HTTP server streams static files and proxies `/api`
      // and WebSockets directly, its deadline covering the whole streamed
      // body; its scripts and peal-ui's email-art generator run standalone
      // under Node/Bun.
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
      // Node's own modules where Effect has no counterpart for what they do:
      // - Transport connects to the address the outbound guard checked while
      //   it names the host for TLS, which Effect's HttpClient cannot pin.
      // - Dev hands Node's `createServer` to `NodeHttpServer.layer`.
      // - Snapchat encrypts a video part by part with one AES-CBC stream;
      //   `effect/crypto`'s Cipher encrypts a whole message at once.
      // - The stage settings, the stage secrets' formats (Alchemy's
      //   synchronous `Output.map`) and Bluesky's DPoP keys hash, derive and
      //   sign synchronously; Effect's SHA-256, ECDH and ES256 are WebCrypto's,
      //   which is asynchronous only.
      files: [
        "packages/peal-server/src/Dev.ts",
        "packages/peal-server/src/Docker/Settings.ts",
        "packages/peal-server/src/Docker/StageSecrets.ts",
        "packages/peal-server/src/Outbound/Transport.ts",
        "packages/peal-server/src/Platforms/Bluesky/Dpop.ts",
        "packages/peal-server/src/Platforms/Snapchat/SnapchatAdapter.ts",
      ],
      rules: { "effecttsgo/node-builtin-import": "off" },
    },
    {
      // The sites' scripts under a size budget (peal-e2e's
      // site-measurement-layout test): the island bootloader, and the consent
      // check and notice every page loads, carry no Effect runtime.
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
      // The sites' SEO check, which their tests call synchronously; Effect's
      // SHA-256 is WebCrypto's, which is asynchronous only.
      files: ["packages/peal-ui/src/lib/site/seo-hygiene.ts"],
      rules: { "effecttsgo/node-builtin-import": "off" },
    },
    {
      // The external canary is a Cloudflare Worker with no dependencies: the
      // monitor of last resort bundles nothing it could fail to load.
      files: ["packages/peal-stacks/global/uptime/src/CanaryWorker.ts"],
      rules: {
        "effecttsgo/global-timers": "off",
        "effecttsgo/new-promise": "off",
      },
    },
    {
      // k6 load scripts run in k6's JavaScript runtime, not Node or Effect.
      files: ["**/*.k6.js"],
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
      files: ["packages/peal-stacks/lib/providers/src/**"],
      rules: {
        "no-restricted-imports": [
          "error",
          {
            paths: [
              ...effectFirstPaths,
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
      files: ["packages/peal-stacks/lib/providers/src/GoogleWorkspace/**"],
      rules: {
        "no-restricted-imports": [
          "error",
          {
            paths: [
              ...effectFirstPaths,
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
      // Temporary during `feat/web-rewrite`: `packages/peal-ui` and
      // `packages/peal-web` are being rewritten on `feat/web-rewrite`, so defer
      // newly rolled-out anti-slop rules here to avoid churn and rebase
      // conflicts on deleted legacy files. Remove this override when rebasing
      // `feat/web-rewrite` so the rewritten packages enforce every rule too.
      files: ["packages/peal-ui/**", "packages/peal-web/**"],
      rules: {
        "anti-slop/no-array-filter-map": "off",
        "anti-slop/no-chained-type-assertions": "off",
        "anti-slop/no-known-value-widening": "off",
        "anti-slop/no-unknown-parameters": "off",
        "anti-slop/no-unsafe-dictionary-type": "off",
        "anti-slop/no-runtime-typeof": "off",
      },
    },
    {
      // Three single-line upstream / type-erasure boundaries where TypeScript
      // has no safe overlap without an intermediate `unknown`:
      // - `Telemetry.ts`: `@distilled.cloud/axiom` types `customWebhook.url` and
      //   `.body` as `string` while runtime `unwrapRedactedDeep` unwraps `Redacted`.
      // - `ToolCatalog.ts`: `@alchemy.run/domain/Ai`'s `ApiToolkit` returns
      //   `Toolkit<Record<string, Tool.Any>>`, whose `Tool.Any` leaks `any` into
      //   `built.handle`'s Effect requirements channel.
      // - `PealLive.ts`: `hostPeal` erases `RP | RS` on `shared` and restores it
      //   via `outward` so 17 hosted models typecheck on concrete services instead
      //   of blowing up generic `Layer` instantiation time.
      files: [
        "packages/peal-mcp/src/ToolCatalog.ts",
        "packages/peal-server/src/PealLive.ts",
        "packages/peal-stacks/stages/telemetry/src/Telemetry.ts",
      ],
      rules: {
        "anti-slop/no-chained-type-assertions": "off",
      },
    },
  ],
});
