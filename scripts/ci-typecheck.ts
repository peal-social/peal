// Runs workspace typechecks in bounded-memory CI shards so peak-RAM projects
// (`peal-server` ~8 GB, `peal-web` ~6 GB, `peal-stacks-app` ~7.5 GB) never
// share a 16 GB runner, while domain and package projects run in parallel.
//
// Usage:
//   bun scripts/ci-typecheck.ts --part=server
//   bun scripts/ci-typecheck.ts --part=web
//   bun scripts/ci-typecheck.ts --part=stacks
//   bun scripts/ci-typecheck.ts --part=domain
//   bun scripts/ci-typecheck.ts --part=packages
//   bun scripts/ci-typecheck.ts --part=domain --projects=peal-domain-shared
import { Schema } from "effect";

import { loadWorkspaceGraph } from "./ci-plan.ts";

export const typecheckParts = [
  "server",
  "web",
  "stacks",
  "domain",
  "docs",
  "packages",
] as const;

export type TypecheckPart = (typeof typecheckParts)[number];

export interface TypecheckPartition {
  readonly docs: readonly string[];
  readonly domain: readonly string[];
  readonly packages: readonly string[];
  readonly server: readonly string[];
  readonly stacks: readonly string[];
  readonly web: readonly string[];
}

const ProjectConfigSchema = Schema.fromJsonString(
  Schema.Struct({
    tags: Schema.optional(Schema.Array(Schema.String)),
    targets: Schema.optional(Schema.Record(Schema.String, Schema.Unknown)),
  })
);

const decodeProjectConfig = Schema.decodeUnknownSync(ProjectConfigSchema);

const isTypecheckPart = (value: string): value is TypecheckPart =>
  typecheckParts.some((part) => part === value);

const flagValue = (prefix: string): string | undefined =>
  process.argv.find((arg) => arg.startsWith(prefix))?.slice(prefix.length);

/** Discovers every non-parked workspace project that defines a `typecheck` target. */
export const discoverTypecheckProjects = async (): Promise<
  readonly string[]
> => {
  const graph = await loadWorkspaceGraph();

  const entries = await Promise.all(
    [...graph.entries()].map(async ([name, node]) => {
      const config = decodeProjectConfig(
        await Bun.file(`${node.root}/project.json`).text()
      );

      const isParked = config.tags?.includes("parked") ?? false;

      const hasTypecheck =
        config.targets !== undefined && "typecheck" in config.targets;

      return !isParked && hasTypecheck ? [name] : [];
    })
  );

  return entries.flat().toSorted();
};

/** Partitions all typecheck projects into the five bounded-memory CI shards. */
export const partitionTypecheckProjects = (
  projects: readonly string[]
): TypecheckPartition => {
  const server: string[] = [];
  const web: string[] = [];
  const stacks: string[] = [];
  const domain: string[] = [];
  const docs: string[] = [];
  const packages: string[] = [];

  for (const name of projects) {
    if (name === "peal-server") {
      server.push(name);
    } else if (name === "peal-web") {
      web.push(name);
    } else if (name === "peal-docs") {
      docs.push(name);
    } else if (name.startsWith("peal-stacks-")) {
      stacks.push(name);
    } else if (name.startsWith("peal-domain-")) {
      domain.push(name);
    } else {
      packages.push(name);
    }
  }

  return { docs, domain, packages, server, stacks, web };
};

const parallelByPart: Record<TypecheckPart, string> = {
  docs: "1",
  domain: "4",
  packages: "8",
  server: "1",
  stacks: "4",
  web: "1",
};

const orderProjects = (
  part: TypecheckPart,
  projects: readonly string[]
): readonly string[] =>
  part === "packages" && projects.includes("peal-docs")
    ? ["peal-docs", ...projects.filter((name) => name !== "peal-docs")]
    : projects;

const run = (cmd: readonly string[]): number => {
  const result = Bun.spawnSync([...cmd], {
    env: { ...process.env, NX_TUI: "false" },
    stderr: "inherit",
    stdout: "inherit",
  });

  return result.exitCode;
};

const main = async (): Promise<void> => {
  const partArg = flagValue("--part=");

  if (partArg === undefined || !isTypecheckPart(partArg)) {
    throw new Error(
      `Missing or invalid --part. Expected one of: ${typecheckParts.join(", ")}`
    );
  }

  const projectsArg = flagValue("--projects=");
  const includeRoot = flagValue("--include-root=") !== "false";

  const allProjects = await discoverTypecheckProjects();
  const partition = partitionTypecheckProjects(allProjects);
  let selected = partition[partArg];

  if (projectsArg !== undefined && projectsArg.trim() !== "") {
    const wanted = new Set(
      projectsArg
        .split(",")
        .map((entry) => entry.trim())
        .filter((entry) => entry !== "")
    );

    selected = selected.filter((name) => wanted.has(name));
  }

  if (selected.length === 0 && !(partArg === "packages" && includeRoot)) {
    process.stderr.write(`No typecheck projects matched shard "${partArg}".\n`);

    return;
  }

  const patchExit = run([
    process.execPath,
    "scripts/patch-typescript.ts",
    "--strict",
  ]);

  if (patchExit !== 0) {
    process.exitCode = patchExit;

    return;
  }

  if (partArg === "packages" && includeRoot) {
    const rootExit = run([
      "./node_modules/.bin/tsrs",
      "--noEmit",
      "--fast",
      "-p",
      ".",
    ]);

    if (rootExit !== 0) {
      process.exitCode = rootExit;

      return;
    }
  }

  if (selected.length === 0) {
    return;
  }

  if (partArg === "stacks") {
    // `peal-stacks-app` peaks at ~7.5 GB RSS; run it solo before the smaller stacks.
    if (selected.includes("peal-stacks-app")) {
      const appExit = run([
        process.execPath,
        "nx",
        "run",
        "peal-stacks-app:typecheck",
      ]);

      if (appExit !== 0) {
        process.exitCode = appExit;

        return;
      }
    }

    const otherStacks = selected.filter((name) => name !== "peal-stacks-app");

    if (otherStacks.length > 0) {
      process.exitCode = run([
        process.execPath,
        "nx",
        "run-many",
        "-t",
        "typecheck",
        `--projects=${otherStacks.join(",")}`,
        "--parallel=4",
      ]);
    }

    return;
  }

  const ordered = orderProjects(partArg, selected);

  process.exitCode = run([
    process.execPath,
    "nx",
    "run-many",
    "-t",
    "typecheck",
    `--projects=${ordered.join(",")}`,
    `--parallel=${parallelByPart[partArg]}`,
  ]);
};

if (import.meta.main) {
  await main();
}
