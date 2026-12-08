import * as Bundle from "alchemy/Bundle/Bundle";
import { NODE_PTY_PACKAGE } from "alchemy/Runtime/TerminalNode";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import { runtimeDockerfileText } from "peal-server/Docker/Runtime";
import { bootScript } from "./SecretBoot.ts";

const VIRTUAL_CLUSTER_ENTITIES = "virtual:cluster-entities";

const quoteJson = (value: string): string =>
  `"${value.replaceAll("\\", "\\\\").replaceAll('"', '\\"')}"`;

/** Resolves Alchemy's Effect Cluster runner entry (`internal/runner.ts` or `.js`). */
const clusterRunnerEntry = (path: Path.Path): Effect.Effect<string> =>
  Effect.gen(function* () {
    const indexUrl = new URL(import.meta.resolve("@alchemy.run/effect-cluster"));
    const file = indexUrl.pathname.endsWith(".ts")
      ? "./internal/runner.ts"
      : "./internal/runner.js";
    return yield* path.fromFileUrl(new URL(file, indexUrl)).pipe(Effect.orDie);
  });

/** Resolves Alchemy's Node container platform module for `PealApi`. */
const containerNodePlatformPath = (path: Path.Path): Effect.Effect<string> => {
  const resolved = import.meta.resolve("alchemy/Runtime/ContainerNode");
  return resolved.startsWith("file:")
    ? path.fromFileUrl(new URL(resolved)).pipe(Effect.orDie)
    : Effect.succeed(resolved);
};

const apiBootstrap =
  (platformPath: string) =>
  (importPath: string): string =>
    [
      'import { bootstrap } from "alchemy/Runtime/ContainerProcess";',
      `import * as platform from ${quoteJson(platformPath)};`,
      `import { default as entrypoint } from ${quoteJson(importPath)};`,
      "",
      'await bootstrap(entrypoint, platform, "server");',
      "",
    ].join("\n");

/**
 * Virtual module matching `@alchemy.run/effect-cluster`'s `PoolHost`: imports
 * Peal's `RunnerProcess` (`Peal.ts`) plus every cron registered in `Crons.ts`.
 */
const clusterEntitiesPlugin = (pealEntityPath: string, cronsPath: string) => {
  const source = [
    `import Peal from ${quoteJson(pealEntityPath)};`,
    `import { crons } from ${quoteJson(cronsPath)};`,
    'export default [{ name: "Peal", value: Peal }, ...crons.map((value, index) => ({ name: "Cron" + index, value }))];',
  ].join("\n");
  return {
    name: "peal-cluster-entities",
    resolveId: (id: string) =>
      id === VIRTUAL_CLUSTER_ENTITIES ? `\0${VIRTUAL_CLUSTER_ENTITIES}` : null,
    load: (id: string) => (id === `\0${VIRTUAL_CLUSTER_ENTITIES}` ? source : null),
  };
};

export interface ServiceDockerfileSpec {
  readonly runtimeBase: string;
  readonly title: string;
  readonly description: string;
  readonly version: string;
  readonly revision: string;
  readonly envLines: ReadonlyArray<string>;
  readonly expose: string;
  readonly healthUrl: string;
}

/** Renders a non-root service Dockerfile built over Peal's shared runtime base. */
export const renderServiceDockerfile = (spec: ServiceDockerfileSpec): string =>
  [
    spec.runtimeBase.trimEnd(),
    "WORKDIR /app",
    "COPY --chmod=644 bundle/ /app/",
    "COPY --chmod=644 boot.mjs /app/boot.mjs",
    ...spec.envLines,
    `EXPOSE ${spec.expose}`,
    `LABEL org.opencontainers.image.title=${quoteJson(spec.title)} \\`,
    `      org.opencontainers.image.description=${quoteJson(spec.description)} \\`,
    '      org.opencontainers.image.source="https://github.com/peal-social/peal" \\',
    '      org.opencontainers.image.url="https://docs.peal.social/peal-api/self-hosting" \\',
    `      org.opencontainers.image.version=${quoteJson(spec.version)} \\`,
    `      org.opencontainers.image.revision=${quoteJson(spec.revision)} \\`,
    '      org.opencontainers.image.licenses="AGPL-3.0-only"',
    "USER node",
    `HEALTHCHECK --interval=10s --timeout=5s --start-period=30s --retries=3 CMD ["node", "-e", "fetch(\\"${spec.healthUrl}\\").then((r) => process.exit(r.ok ? 0 : 1), () => process.exit(1))"]`,
    'ENTRYPOINT ["node", "/app/boot.mjs"]',
    "",
  ].join("\n");

/**
 * Bundles `PealApi` and the Effect Cluster runner with Alchemy's bundler and
 * writes Docker build contexts (`<context>/api` and `<context>/runner`).
 */
export const writeAppImageContexts = (options: {
  readonly context: string;
  readonly version: string;
  readonly revision: string;
  readonly renderDockerfile: (spec: ServiceDockerfileSpec) => string;
}) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const virtualEntryPlugin = yield* Bundle.virtualEntryPlugin;
    const runtimeBase = yield* runtimeDockerfileText;

    const repoRoot = yield* path
      .fromFileUrl(new URL("../../../../../", import.meta.url))
      .pipe(Effect.orDie);
    const serverRoot = path.join(repoRoot, "packages/peal-server");
    const apiMainPath = path.join(serverRoot, "src/Docker/PealApi.ts");
    const pealEntityPath = path.join(serverRoot, "src/Docker/Peal.ts");
    const cronsPath = path.join(serverRoot, "src/Docker/Crons.ts");
    const platformPath = yield* containerNodePlatformPath(path);
    const runnerEntry = yield* clusterRunnerEntry(path);

    const apiDir = path.join(options.context, "api");
    const apiBundleDir = path.join(apiDir, "bundle");
    yield* fs.remove(apiDir, { recursive: true, force: true });
    yield* fs.makeDirectory(apiBundleDir, { recursive: true });

    yield* Bundle.build(
      {
        input: apiMainPath,
        cwd: serverRoot,
        platform: "node",
        external: [NODE_PTY_PACKAGE],
        resolve: { conditionNames: [...Bundle.NODE_CONDITION_NAMES] },
        plugins: [virtualEntryPlugin(apiBootstrap(platformPath))],
      },
      {
        dir: apiBundleDir,
        format: "esm",
        sourcemap: false,
        minify: false,
        entryFileNames: "index.mjs",
        chunkFileNames: "[name]-[hash].mjs",
      },
    );
    yield* fs.writeFileString(path.join(apiDir, "boot.mjs"), bootScript("./index.mjs"));
    yield* fs.writeFileString(
      path.join(apiDir, "Dockerfile"),
      options.renderDockerfile({
        runtimeBase,
        title: "peal-api",
        description: "Peal HTTP API, auth, MCP, and domain RPC service",
        version: options.version,
        revision: options.revision,
        envLines: ["ENV PORT=3000"],
        expose: "3000",
        healthUrl: "http://127.0.0.1:3000/api/health",
      }),
    );

    const runnerDir = path.join(options.context, "runner");
    const runnerBundleDir = path.join(runnerDir, "bundle");
    yield* fs.remove(runnerDir, { recursive: true, force: true });
    yield* fs.makeDirectory(runnerBundleDir, { recursive: true });

    yield* Bundle.build(
      {
        input: runnerEntry,
        cwd: serverRoot,
        platform: "node",
        external: [NODE_PTY_PACKAGE],
        resolve: { conditionNames: [...Bundle.NODE_CONDITION_NAMES] },
        plugins: [clusterEntitiesPlugin(pealEntityPath, cronsPath)],
      },
      {
        dir: runnerBundleDir,
        format: "esm",
        sourcemap: false,
        minify: false,
        entryFileNames: "runner.mjs",
        codeSplitting: false,
      },
    );
    yield* fs.writeFileString(path.join(runnerDir, "boot.mjs"), bootScript("./runner.mjs"));
    yield* fs.writeFileString(
      path.join(runnerDir, "Dockerfile"),
      options.renderDockerfile({
        runtimeBase,
        title: "peal-runner",
        description:
          "Peal Effect Cluster runner hosting domain models, workflows, and scheduled jobs",
        version: options.version,
        revision: options.revision,
        envLines: [],
        expose: "34431 34500",
        healthUrl: "http://127.0.0.1:34500/health",
      }),
    );

    return { apiDir, runnerDir, webDir: repoRoot };
  });
