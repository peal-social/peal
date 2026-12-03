// Decides which of CI's longer jobs a pull request needs, from the files it
// changes and the projects Nx finds affected by them: `bun
// scripts/ci-plan.ts`, with CI_PLAN_BASE (and CI_PLAN_HEAD, HEAD by default),
// or CI_PLAN_FULL=true for every job. It writes one `<job>=true|false` line
// per job to GITHUB_OUTPUT, or to stdout outside Actions.
//
// Nx's project graph follows imports, not the files a package's tests read
// in another package, so each job also names the folders its tests read. A
// change outside every project (the workflows, a root configuration, these
// scripts) runs every job, as the merge queue, the nightly and the manual
// runs do, but for prose, which no long job's tests read.
//
// It also fails, before any job, a pull request that moves the public API's
// document without generating the SDK again, and one that changes what npm
// gets of the n8n node without a new version and its changelog entry.
import { appendFile } from "node:fs/promises";
import path from "node:path";

import { $ } from "bun";
import { Schema } from "effect";

import { nextVersion, sectionOf } from "./release.ts";

export const jobs = ["e2e", "blog", "n8n"] as const;

export type Job = (typeof jobs)[number];

export type Plan = Readonly<Record<Job, boolean>>;

interface Rule {
  /** Whether a change to this project, or to one it depends on, needs the job. */
  readonly project: (name: string) => boolean;
  /** Folders (ending in `/`) and files outside those projects that the job's tests read. */
  readonly paths: readonly string[];
}

const named =
  (...names: readonly string[]) =>
  (name: string): boolean =>
    names.includes(name);

export const rules: Readonly<Record<Job, Rule>> = {
  // The blog's smoke test builds it and runs it against Postgres and the
  // S3 store the development stack starts.
  blog: { paths: [], project: named("peal-blog", "peal-stacks-dev") },
  // The end-to-end run starts the server's local entry (every model in
  // memory) and serves the web app's and the site's builds itself, which
  // peal-e2e names as implicit dependencies: Nx finds it affected by each.
  e2e: { paths: [], project: named("peal-e2e") },
  // The n8n node's run in a real n8n (peal-n8n-e2e), against the server's
  // local entry. It names peal-n8n and peal-server as implicit
  // dependencies, and peal-n8n names the contract: Nx finds it affected by
  // each.
  n8n: { paths: [], project: named("peal-n8n-e2e") },
};

export interface Change {
  /** The files the change adds, modifies or deletes. */
  readonly files: readonly string[];
  /** The projects Nx finds affected by those files. */
  readonly affected: readonly string[];
  /** Every project's root folder. */
  readonly roots: readonly string[];
}

/**
 * The files that belong to no project, which may change any of them. Prose
 * and vendored reference repositories (`.repos/`) are left out: agent
 * instructions, upstream subtrees, the README, the contributing guide and the
 * like, which no target reads. A rule names the one a test reads.
 */
export const outsideProjects = (change: Change): readonly string[] =>
  change.files.filter(
    (file) =>
      !file.endsWith(".md") &&
      !file.startsWith(".repos/") &&
      !change.roots.some((root) => file.startsWith(`${root}/`))
  );

export const everything: Plan = {
  blog: true,
  e2e: true,
  n8n: true,
};

export const plan = (change: Change): Plan => {
  if (outsideProjects(change).length > 0) {
    return everything;
  }

  const needs = (job: Job): boolean =>
    change.affected.some(rules[job].project) ||
    change.files.some((file) =>
      rules[job].paths.some((entry) =>
        entry.endsWith("/") ? file.startsWith(entry) : file === entry
      )
    );

  return {
    blog: needs("blog"),
    e2e: needs("e2e"),
    n8n: needs("n8n"),
  };
};

/** The public API's document, and the SDK's record of the document it was generated from. */
export const contractDocument = "packages/peal-contract/out/openapi.json";
export const sdkRecord = "packages/peal-sdk/src/generated/openapi.sha256";

/**
 * Whether the change moves the public API's document without generating
 * the SDK again (`bun nx run peal-sdk:generate`), which writes the
 * document's digest beside the SDK: the plan then fails, before any job.
 * peal-sdk's own test checks the digest itself.
 */
export const sdkStale = (change: Pick<Change, "files">): boolean =>
  change.files.includes(contractDocument) && !change.files.includes(sdkRecord);

/** The n8n node's folder: its package is released on every version bump. */
export const n8nPackage = "packages/peal-n8n";

/** Its files that npm gets, but for package.json, whose fields are compared. */
const n8nPublishedPaths = [
  `${n8nPackage}/credentials/`,
  `${n8nPackage}/nodes/`,
  `${n8nPackage}/icons/`,
  `${n8nPackage}/README.md`,
  `${n8nPackage}/LICENSE.md`,
];

/** The n8n node's manifest and changelog on one side of a change. */
export interface N8nSide {
  readonly manifest: string;
  readonly changelog: string;
}

const decodeN8nFields = Schema.decodeUnknownSync(
  Schema.fromJsonString(Schema.Record(Schema.String, Schema.Unknown))
);

const decodeN8nVersion = Schema.decodeUnknownSync(
  Schema.fromJsonString(Schema.Struct({ version: Schema.String }))
);

/** package.json without the fields npm's users never get: its version and its tools. */
const runtimeFields = (manifest: string): string =>
  JSON.stringify(
    Object.entries(decodeN8nFields(manifest))
      .filter(([key]) => key !== "version" && key !== "devDependencies")
      .toSorted(([left], [right]) => left.localeCompare(right))
  );

/** Whether `next` is a newer x.y.z than `current`. */
const isNewer = (next: string, current: string): boolean => {
  try {
    return nextVersion(current, next) === next;
  } catch {
    return false;
  }
};

/**
 * Why the change cannot merge as it is: it changes what npm gets of the n8n
 * node (its code, icons, README, licence, or a field of package.json other
 * than its tools) without a newer version, or it changes the version
 * without making it newer or without that version's changelog entry, which
 * the Release workflow publishes once it is on main (and whose notes it
 * reads). Undefined when it may merge, and for the change that adds the
 * package.
 */
export const n8nUnreleased = (
  change: Pick<Change, "files">,
  base: N8nSide | undefined,
  head: N8nSide
): string | undefined => {
  if (base === undefined) {
    return undefined;
  }

  const { version } = decodeN8nVersion(head.manifest);
  const { version: released } = decodeN8nVersion(base.manifest);

  if (version !== released) {
    if (!isNewer(version, released)) {
      return `${n8nPackage} goes from ${released} to ${version}: a new version must be newer.`;
    }

    return sectionOf(head.changelog, version) === undefined
      ? `${n8nPackage} is now ${version}, and its CHANGELOG.md has no entry for it: write one.`
      : undefined;
  }

  const published =
    change.files.some((file) =>
      n8nPublishedPaths.some((entry) =>
        entry.endsWith("/") ? file.startsWith(entry) : file === entry
      )
    ) || runtimeFields(base.manifest) !== runtimeFields(head.manifest);

  return published
    ? `${n8nPackage} changes what npm gets, and its version is still ${version}: run \`bun scripts/release.ts version peal-n8n <patch|minor|major>\` and write its CHANGELOG.md entry.`
    : undefined;
};

const decodeProjectJson = Schema.decodeUnknownSync(
  Schema.fromJsonString(
    Schema.Struct({
      implicitDependencies: Schema.optional(Schema.Array(Schema.String)),
      name: Schema.String,
    })
  )
);

const DependencyMapSchema = Schema.optional(
  Schema.Record(Schema.String, Schema.String)
);

const decodePackageJson = Schema.decodeUnknownSync(
  Schema.fromJsonString(
    Schema.Struct({
      dependencies: DependencyMapSchema,
      devDependencies: DependencyMapSchema,
      name: Schema.optional(Schema.String),
      optionalDependencies: DependencyMapSchema,
      peerDependencies: DependencyMapSchema,
    })
  )
);

interface WorkspaceProject {
  readonly deps: Set<string>;
  readonly name: string;
  readonly root: string;
}

const lines = (text: string): readonly string[] =>
  text.split("\n").filter((line) => line !== "");

const repoRoot = path.join(import.meta.dirname, "..");

/**
 * Loads the workspace project graph directly from `project.json` and
 * `package.json` without starting Nx (~20 ms instead of ~3 s).
 */
export const loadWorkspaceGraph = async (): Promise<
  ReadonlyMap<string, WorkspaceProject>
> => {
  const projects = new Map<string, WorkspaceProject>();
  const byPackageName = new Map<string, string>();

  const packageManifests = new Map<
    string,
    ReturnType<typeof decodePackageJson>
  >();

  for await (const file of new Bun.Glob("packages/**/project.json").scan({
    cwd: repoRoot,
  })) {
    if (file.includes("/node_modules/")) {
      continue;
    }

    const root = path.dirname(file);

    const project = decodeProjectJson(
      await Bun.file(path.join(repoRoot, file)).text()
    );

    const deps = new Set(project.implicitDependencies);
    projects.set(project.name, { deps, name: project.name, root });

    const manifestPath = path.join(repoRoot, root, "package.json");
    const manifestFile = Bun.file(manifestPath);

    if (await manifestFile.exists()) {
      const manifest = decodePackageJson(await manifestFile.text());
      packageManifests.set(project.name, manifest);

      if (manifest.name !== undefined) {
        byPackageName.set(manifest.name, project.name);
      }
    }
  }

  for (const [projectName, manifest] of packageManifests) {
    const project = projects.get(projectName);

    if (project === undefined) {
      continue;
    }

    const depMaps = [
      manifest.dependencies,
      manifest.devDependencies,
      manifest.peerDependencies,
      manifest.optionalDependencies,
    ];

    for (const depMap of depMaps) {
      if (depMap === undefined) {
        continue;
      }

      for (const depName of Object.keys(depMap)) {
        const target = byPackageName.get(depName);

        if (target !== undefined && target !== projectName) {
          project.deps.add(target);
        }
      }
    }
  }

  return projects;
};

/**
 * Projects directly touched by `files` plus every project that transitively
 * depends on them in the workspace graph.
 */
export const affectedProjects = (
  projects: ReadonlyMap<string, WorkspaceProject>,
  files: readonly string[]
): readonly string[] => {
  const reverse = new Map<string, string[]>();

  for (const project of projects.values()) {
    for (const dep of project.deps) {
      const dependents = reverse.get(dep) ?? [];
      dependents.push(project.name);
      reverse.set(dep, dependents);
    }
  }

  const visited = new Set<string>();
  const queue: string[] = [];

  for (const project of projects.values()) {
    const prefix = `${project.root}/`;

    if (files.some((file) => file.startsWith(prefix))) {
      visited.add(project.name);
      queue.push(project.name);
    }
  }

  while (queue.length > 0) {
    const current = queue.shift();

    if (current === undefined) {
      break;
    }

    for (const dependent of reverse.get(current) ?? []) {
      if (!visited.has(dependent)) {
        visited.add(dependent);
        queue.push(dependent);
      }
    }
  }

  return [...visited].toSorted();
};

/**
 * A file's text at a commit, or undefined when the commit has no such file.
 * Anything else git fails at (an unknown commit, a shallow clone without
 * it) throws: the plan fails rather than pass a change it could not read.
 */
export const fileAt = async (
  commit: string,
  file: string
): Promise<string | undefined> => {
  const listed = await $`git ls-tree --name-only ${commit} -- ${file}`
    .quiet()
    .nothrow();

  if (listed.exitCode !== 0) {
    throw new Error(
      `git could not list ${file} at ${commit}: ${listed.stderr.toString().trim()}`
    );
  }

  if (listed.text().trim() === "") {
    return undefined;
  }

  return await $`git show ${`${commit}:${file}`}`.quiet().text();
};

/** The n8n node's manifest and changelog at a commit, if it has the package. */
const n8nSideAt = async (commit: string): Promise<N8nSide | undefined> => {
  const manifest = await fileAt(commit, `${n8nPackage}/package.json`);

  return manifest === undefined
    ? undefined
    : {
        changelog: (await fileAt(commit, `${n8nPackage}/CHANGELOG.md`)) ?? "",
        manifest,
      };
};

const mergeBaseOf = async (base: string, head: string): Promise<string> => {
  const commit = await $`git merge-base ${base} ${head}`.text();

  return commit.trim();
};

const readChange = async (base: string, head: string): Promise<Change> => {
  const mergeBase = await mergeBaseOf(base, head);

  const files = lines(
    await $`git diff --name-only ${mergeBase} ${head}`.text()
  );

  const projects = await loadWorkspaceGraph();
  const roots = [...projects.values()].map((project) => project.root);

  return { affected: affectedProjects(projects, files), files, roots };
};

const decodeEnvironment = Schema.decodeUnknownSync(
  Schema.Struct({
    CI_PLAN_BASE: Schema.optional(Schema.String),
    CI_PLAN_FULL: Schema.optional(Schema.String),
    CI_PLAN_HEAD: Schema.optional(Schema.String),
    GITHUB_OUTPUT: Schema.optional(Schema.String),
  })
);

const main = async (): Promise<void> => {
  const environment = decodeEnvironment(process.env);
  const base = environment.CI_PLAN_BASE ?? "";
  const full = environment.CI_PLAN_FULL === "true" || base === "";

  const change = full
    ? undefined
    : await readChange(base, environment.CI_PLAN_HEAD ?? "HEAD");

  if (change !== undefined && sdkStale(change)) {
    process.stderr.write(
      `${contractDocument} changed and the SDK was not generated again: run \`bun nx run peal-sdk:generate\` and commit packages/peal-sdk/src/generated.\n`
    );
    process.exit(1);
  }

  const head = environment.CI_PLAN_HEAD ?? "HEAD";
  const n8nHead = change === undefined ? undefined : await n8nSideAt(head);

  const unreleased =
    change === undefined || n8nHead === undefined
      ? undefined
      : n8nUnreleased(
          change,
          await n8nSideAt(await mergeBaseOf(base, head)),
          n8nHead
        );

  if (unreleased !== undefined) {
    process.stderr.write(`${unreleased}\n`);
    process.exit(1);
  }

  const result = change === undefined ? everything : plan(change);
  const output = jobs.map((job) => `${job}=${result[job]}\n`).join("");

  if (change !== undefined) {
    const outside = outsideProjects(change);
    process.stderr.write(
      outside.length > 0
        ? `Every job: these files belong to no project:\n${outside.join("\n")}\n`
        : `Affected projects: ${change.affected.join(", ") || "none"}\n`
    );
  }

  const target = environment.GITHUB_OUTPUT;
  await (target === undefined
    ? Promise.resolve(process.stdout.write(output))
    : appendFile(target, output));
};

if (import.meta.main) {
  await main();
}
