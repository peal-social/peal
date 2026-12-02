import type { KnipConfig } from "knip";

// Knip finds unused files, dependencies and exports across the Bun
// workspaces. Its plugins find most entry points themselves: the commands
// of each project.json (Nx), Next.js, next-intl, Astro, vitest, oxlint,
// React Email, Drizzle. What follows names the rest: the files a tool loads
// by convention that no plugin knows (Blume, the e2e runner, Alchemy's
// stacks), the scripts the guides say to run by hand, and what is used
// without an import.
//
// `bun run check` (and so CI) runs `knip --files --dependencies`: unused
// files and dependencies, and unlisted or unresolved ones, fail it. Unused
// exports are a backlog, printed by `bun run knip` but not counted, until
// they are cleared and these rules go back to errors.
const config: KnipConfig = {
  rules: { duplicates: "warn", exports: "warn", types: "warn" },
  // A pattern below that matches nothing, or repeats what a plugin finds,
  // fails the run, so this file stays true.
  treatConfigHintsAsErrors: true,
  // The parked package, and those about to be deleted: the development
  // compose stack, the frozen Pulumi project and Ansible.
  ignoreWorkspaces: [
    "packages/peal-load",
    "packages/peal-docker",
    "packages/peal-stacks/pulumi",
    "packages/peal-stacks/ansible",
  ],
  // The docs' components are Astro files, and the docs do not depend on
  // Astro, which turns this on elsewhere.
  compilers: { astro: true },
  // Programs on the machine, not in node_modules: the media tests' ffmpeg
  // and ffprobe, the TLS test's openssl, Proton Pass's command line.
  ignoreBinaries: ["ffmpeg", "ffprobe", "openssl", "pass-cli"],
  workspaces: {
    ".": {
      // The root's scripts and their tests (`bun test ./scripts/` in CI),
      // and peal-skills, which has no package.json of its own.
      entry: [
        "scripts/*.ts",
        "packages/peal-skills/oxlint.config.ts",
        "packages/peal-skills/test/*.test.ts",
      ],
      // Trail-code's hook shim, which Trail writes and runs.
      ignore: [".trail/**"],
      // Effect's language service: `effect-tsgo patch` (scripts/patch-typescript.ts)
      // patches TypeScript with it, and tsconfig.base.json names it as a
      // plugin, `@effect/language-service`.
      ignoreDependencies: ["@effect/tsgo", "@effect/language-service"],
    },
    "packages/peal-blog": {
      // `node server/serve.ts` starts the production build, EmDash loads
      // its live collections from src/live.config.ts, and the smoke test
      // runs from project.json's `smoke` target.
      entry: [
        "server/serve.ts",
        "src/live.config.ts",
        "scripts/*.ts",
        "test/smoke/*.ts",
      ],
      // EmDash's S3 storage imports the presigner, which the blog must
      // install; the fonts come from geist's files by path
      // (peal-ui/src/lib/site/fonts.ts).
      ignoreDependencies: ["@aws-sdk/s3-request-presigner", "geist"],
    },
    "packages/peal-docs": {
      // Blume loads its config, the components it names, and each folder's
      // meta; the scripts are its tests and tools.
      entry: [
        "blume.config.ts",
        "components.ts",
        "components/*.astro",
        "docs/**/meta{,.$}.ts",
        "scripts/*.ts",
      ],
    },
    "packages/peal-e2e": {
      // The e2e runner loads its config and the journeys; the config
      // starts scripts/serve.ts.
      entry: ["e2e.config.ts", "tests/**/*.e2e.ts", "scripts/*.ts"],
    },
    "packages/peal-n8n": {
      // The Release workflow runs n8n's scanner from node_modules/.bin, and
      // n8n-workflow's declarations import `express`, whose types they need.
      ignoreDependencies: ["@n8n/scan-community-package", "@types/express"],
    },
    "packages/peal-n8n-e2e": {
      // `@distilled.cloud/n8n` is awaited: no build of distilled's main
      // serves it yet, and scripts/upstream-builds.ts adds it to
      // package.json once one does. Remove this then.
      ignoreIssues: { "src/n8n.ts": ["unlisted"] },
    },
    "packages/peal-sdk": {
      // The declarations build.ts writes, which import the sources by
      // their .ts names.
      ignore: ["types/**"],
      // hey api's client, as it writes it.
      ignoreIssues: { "src/generated/**": ["exports", "types"] },
    },
    "packages/peal-server": {
      // The scripts its guide runs by hand, k6's included, and the media
      // tests' clean-up after a live run.
      entry: ["scripts/*.{ts,js}", "test/Media/empty-live-prefix.ts"],
      // k6's own modules, which k6 provides.
      ignoreDependencies: [/^k6(?:\/|$)/u],
    },
    "packages/peal-site": {
      entry: ["scripts/*.ts", "src/write-agent-skills.ts"],
      // The fonts come from geist's files by path (peal-ui/src/lib/site/fonts.ts).
      ignoreDependencies: ["geist"],
    },
    // Alchemy runs each stack's alchemy.run.ts; the scripts are run by hand.
    "packages/peal-stacks/*": {
      entry: ["alchemy.run.ts", "scripts/*.ts"],
    },
    "packages/peal-web": {
      entry: ["scripts/*.ts"],
      ignoreFiles: [
        // The control its guide prescribes for a span of days, which no
        // screen has used since the migration (#568).
        "src/components/lists/period-menu.tsx",
        // The watch that reads a workspace's page again once it requires
        // two-step verification, unmounted since the migration (#568):
        // mount it in the workspace's layout, or delete it with
        // src/two-step/refusals.ts.
        "src/components/two-step/refusal-watch.tsx",
      ],
      // next-intl's plugin is called without a path, so it reads
      // src/i18n/request.ts, which Knip finds too.
      ignoreUnresolved: ["./i18n/request.ts"],
      // Effect's language service, a plugin in tsconfig.json (see the root).
      ignoreDependencies: ["@effect/language-service"],
    },
  },
};

export default config;
