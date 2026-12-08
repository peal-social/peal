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

import type { JsonObject, JsonValue } from "./json.ts";
import {
  isJsonArray,
  isJsonObject,
  isJsonString,
  parseJsonObject,
} from "./json.ts";
import { nextVersion, sectionOf } from "./semver.ts";

export const jobs = ["e2e", "blog", "n8n"] as const;

export type Job = (typeof jobs)[number];

export type Plan = Readonly<Record<Job, boolean>>;

/**
 * Inputs outside workspace projects that force a full rerun on pull requests
 * (every non-`.md` file outside `packages/` and `.repos/`): root manifests and
 * lockfile (`package.json`, `bun.lock`), build/TS/lint/format/test configs
 * (`nx.json`, `tsconfig*.json`, `oxlint*.ts`, `oxfmt*.ts`, `bunfig.toml`),
 * toolchain pins & hooks (`.bun*-version`, `hk.pkl`), patches (`patches/**`),
 * CI workflows/actions (`.github/**`), and workspace scripts (`scripts/**`).
 * Merge queue, main pushes, nightly schedules, and manual runs always run 100%
 * of every job regardless of changed files.
 */
export const globalRerunInputs = [
  "package.json",
  "bun.lock",
  "nx.json",
  "tsconfig.json",
  "tsconfig.base.json",
  "oxlint.config.ts",
  "oxlint.effect.config.ts",
  "oxfmt.config.ts",
  "oxfmt.effect.config.ts",
  "bunfig.toml",
  ".bun-version",
  ".bun-canary-version",
  "hk.pkl",
  "patches/**",
  "scripts/**",
  ".github/**",
] as const;

export interface SelectionPlan {
  readonly affected: readonly string[];
  readonly blog: boolean;
  readonly build_apps: boolean;
  readonly build_docs: boolean;
  readonly e2e: boolean;
  readonly full: boolean;
  readonly installers: boolean;
  readonly lint_domain: boolean;
  readonly lint_server: boolean;
  readonly lint_stacks: boolean;
  readonly lint_ui: boolean;
  readonly lint_ultracite: boolean;
  readonly lint_web: boolean;
  readonly n8n: boolean;
  readonly test_docs: boolean;
  readonly test_prove: boolean;
  readonly test_server: boolean;
  readonly test_unit: boolean;
  readonly typecheck_docs: boolean;
  readonly typecheck_domain: boolean;
  readonly typecheck_packages: boolean;
  readonly typecheck_server: boolean;
  readonly typecheck_stacks: boolean;
  readonly typecheck_web: boolean;
}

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
  // The n8n node's run in a real n8n (packages/peal-n8n/e2e/n8n.mts), against
  // the server's local entry. peal-n8n names the contract as an implicit
  // dependency, and this rule also runs it when the server changes.
  n8n: { paths: [], project: named("peal-n8n", "peal-server") },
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
      !file.startsWith("packages/peal-stacks/tooling/compose/") &&
      !change.roots.some((root) => file.startsWith(`${root}/`))
  );

export const everything: Plan = {
  blog: true,
  e2e: true,
  n8n: true,
};

const proveProjects = new Set([
  "peal-domain-ads",
  "peal-domain-billing",
  "peal-domain-publishing",
]);

const appBuildProjects = new Set([
  "peal-blog",
  "peal-cli",
  "peal-n8n",
  "peal-sdk",
  "peal-site",
  "peal-web",
]);

const domainLintProjects = new Set([
  "peal-ai",
  "peal-cli",
  "peal-contract",
  "peal-mcp",
]);

const noUnitTestProjects = new Set([
  "peal-docs",
  "peal-e2e",
  "peal-load",
  "peal-server",
]);

const isAlchemyProject = (name: string): boolean =>
  name === "peal-server" ||
  name === "peal-ui" ||
  name === "peal-web" ||
  name.startsWith("peal-domain-") ||
  name.startsWith("peal-stacks-") ||
  domainLintProjects.has(name);

interface CrossPackageRule {
  readonly matches: (file: string) => boolean;
  readonly projects: readonly string[];
}

const cssVarRoots = [
  "packages/peal-web/src/",
  "packages/peal-site/src/styles/",
  "packages/peal-blog/src/styles/",
  "packages/peal-docs/",
] as const;

const seoGuardrailReadmes = new Set([
  "README.md",
  "packages/peal-sdk/README.md",
  "packages/peal-cli/README.md",
  "packages/peal-mcp/README.md",
  "packages/peal-n8n/README.md",
  "packages/peal-skills/README.md",
]);

const crossPackageFileRules: readonly CrossPackageRule[] = [
  {
    matches: (file) => file === "packages/peal-ui/src/lib/design-tokens.ts",
    projects: ["peal-emails", "peal-ui"],
  },
  {
    matches: (file) =>
      file === "packages/peal-web/vite.config.ts" ||
      (file.startsWith("packages/") && file.endsWith("/package.json")),
    projects: ["peal-stacks-app"],
  },
  {
    matches: (file) =>
      file.startsWith("packages/peal-stacks/stages/app/") ||
      file === "packages/peal-web/src/instrumentation.ts" ||
      file === "packages/peal-stacks/stages/telemetry/src/Dashboards.ts" ||
      file === "packages/peal-stacks/global/uptime/src/Uptime.ts",
    projects: ["peal-server"],
  },
  {
    matches: (file) => file.startsWith("packages/peal-docs/docs/"),
    projects: ["peal-ui", "peal-site"],
  },
  {
    matches: (file) =>
      file.startsWith("packages/peal-stacks/stages/app/docker/") ||
      file.startsWith("packages/peal-stacks/tooling/compose/"),
    projects: [
      "peal-stacks-app",
      "peal-stacks-app-images",
      "peal-stacks-environment",
    ],
  },
  {
    matches: (file) =>
      file === "packages/peal-web/public/robots.txt" ||
      seoGuardrailReadmes.has(file),
    projects: ["peal-site"],
  },
  {
    matches: (file) =>
      file === "packages/peal-server/src/ProductAnalytics/ProductEvent.ts",
    projects: ["peal-ui", "peal-web"],
  },
  {
    matches: (file) =>
      file === "DESIGN.md" ||
      file === "INTERACTIONS.md" ||
      file.startsWith("packages/peal-site/src/content/legal/") ||
      (file.endsWith(".css") &&
        cssVarRoots.some((prefix) => file.startsWith(prefix))),
    projects: ["peal-ui"],
  },
];

/**
 * Cross-package file reads that tests perform directly from disk without a
 * package import (audited across `packages/**\/test/`).
 */
const extraAffectedForFiles = (files: readonly string[]): readonly string[] => {
  const extra = new Set<string>();

  for (const file of files) {
    for (const rule of crossPackageFileRules) {
      if (rule.matches(file)) {
        for (const project of rule.projects) {
          extra.add(project);
        }
      }
    }
  }

  return [...extra];
};

export const fullSelection: SelectionPlan = {
  affected: [],
  blog: true,
  build_apps: true,
  build_docs: true,
  e2e: true,
  full: true,
  installers: true,
  lint_domain: true,
  lint_server: true,
  lint_stacks: true,
  lint_ui: true,
  lint_ultracite: true,
  lint_web: true,
  n8n: true,
  test_docs: true,
  test_prove: true,
  test_server: true,
  test_unit: true,
  typecheck_docs: true,
  typecheck_domain: true,
  typecheck_packages: true,
  typecheck_server: true,
  typecheck_stacks: true,
  typecheck_web: true,
};

/**
 * Computes fine-grained PR job & project selection from `change`. Any file
 * outside workspace projects (except prose `.md` and `.repos/`) triggers a full
 * rerun (`full: true`).
 */
export const selectionFor = (change: Change): SelectionPlan => {
  if (outsideProjects(change).length > 0) {
    return fullSelection;
  }

  const longJobs = plan(change);

  const affected = [
    ...new Set([...change.affected, ...extraAffectedForFiles(change.files)]),
  ]
    .filter((name) => name !== "peal-load")
    .toSorted();

  const has = (predicate: (name: string) => boolean): boolean =>
    affected.some(predicate);

  return {
    affected,
    blog: longJobs.blog,
    build_apps: has((name) => appBuildProjects.has(name)),
    build_docs: affected.includes("peal-docs"),
    e2e: longJobs.e2e,
    full: false,
    installers: affected.includes("peal-cli"),
    lint_domain: has(
      (name) => name.startsWith("peal-domain-") || domainLintProjects.has(name)
    ),
    lint_server: affected.includes("peal-server"),
    lint_stacks: has((name) => name.startsWith("peal-stacks-")),
    lint_ui: affected.includes("peal-ui"),
    lint_ultracite: has((name) => !isAlchemyProject(name)),
    lint_web: affected.includes("peal-web"),
    n8n: longJobs.n8n,
    test_docs: affected.includes("peal-docs"),
    test_prove: has((name) => proveProjects.has(name)),
    test_server: affected.includes("peal-server"),
    test_unit: has((name) => !noUnitTestProjects.has(name)),
    typecheck_docs: affected.includes("peal-docs"),
    typecheck_domain: has((name) => name.startsWith("peal-domain-")),
    typecheck_packages: has(
      (name) =>
        name !== "peal-server" &&
        name !== "peal-web" &&
        name !== "peal-docs" &&
        !name.startsWith("peal-stacks-") &&
        !name.startsWith("peal-domain-")
    ),
    typecheck_server: affected.includes("peal-server"),
    typecheck_stacks: has((name) => name.startsWith("peal-stacks-")),
    typecheck_web: affected.includes("peal-web"),
  };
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

const optionalStringArray = (
  value: JsonValue | undefined,
  label: string
): readonly string[] | undefined => {
  if (value === undefined) {
    return undefined;
  }

  if (!isJsonArray(value)) {
    throw new TypeError(`${label} must be an array of strings`);
  }

  const out: string[] = [];

  for (const item of value) {
    if (!isJsonString(item)) {
      throw new TypeError(`${label} must contain only strings`);
    }

    out.push(item);
  }

  return out;
};

const optionalStringMap = (
  value: JsonValue | undefined,
  label: string
): Readonly<Record<string, string>> | undefined => {
  if (value === undefined) {
    return undefined;
  }

  if (!isJsonObject(value)) {
    throw new TypeError(`${label} must be a string record`);
  }

  const out: Record<string, string> = {};

  for (const [key, entry] of Object.entries(value)) {
    if (!isJsonString(entry)) {
      throw new TypeError(`${label}.${key} must be a string`);
    }

    out[key] = entry;
  }

  return out;
};

const decodeN8nFields = (text: string): JsonObject =>
  parseJsonObject(text, "n8n package.json");

interface DecodedN8nVersion {
  readonly version: string;
}

const decodeN8nVersion = (text: string): DecodedN8nVersion => {
  const { version } = parseJsonObject(text, "n8n package.json");

  if (!isJsonString(version)) {
    throw new TypeError("n8n package.json must have a string version");
  }

  return { version };
};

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

interface DecodedProjectJson {
  readonly implicitDependencies?: readonly string[];
  readonly name: string;
}

const decodeProjectJson = (text: string): DecodedProjectJson => {
  const { implicitDependencies: rawDeps, name } = parseJsonObject(
    text,
    "project.json"
  );

  if (!isJsonString(name)) {
    throw new TypeError("project.json must have a string name");
  }

  const implicitDependencies = optionalStringArray(
    rawDeps,
    "project.json implicitDependencies"
  );

  return implicitDependencies === undefined
    ? { name }
    : { implicitDependencies, name };
};

interface DecodedPackageJson {
  readonly dependencies: Readonly<Record<string, string>> | undefined;
  readonly devDependencies: Readonly<Record<string, string>> | undefined;
  readonly name: string | undefined;
  readonly optionalDependencies: Readonly<Record<string, string>> | undefined;
  readonly peerDependencies: Readonly<Record<string, string>> | undefined;
}

const decodePackageJson = (text: string): DecodedPackageJson => {
  const fields = parseJsonObject(text, "package.json");
  const nameValue = fields["name"];

  if (nameValue !== undefined && !isJsonString(nameValue)) {
    throw new TypeError("package.json name must be a string");
  }

  return {
    dependencies: optionalStringMap(
      fields["dependencies"],
      "package.json dependencies"
    ),
    devDependencies: optionalStringMap(
      fields["devDependencies"],
      "package.json devDependencies"
    ),
    name: nameValue,
    optionalDependencies: optionalStringMap(
      fields["optionalDependencies"],
      "package.json optionalDependencies"
    ),
    peerDependencies: optionalStringMap(
      fields["peerDependencies"],
      "package.json peerDependencies"
    ),
  };
};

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

interface PlanEnvironment {
  readonly CI_PLAN_BASE: string | undefined;
  readonly CI_PLAN_FULL: string | undefined;
  readonly CI_PLAN_HEAD: string | undefined;
  readonly GITHUB_OUTPUT: string | undefined;
}

const readEnvironment = (): PlanEnvironment => ({
  CI_PLAN_BASE: process.env["CI_PLAN_BASE"],
  CI_PLAN_FULL: process.env["CI_PLAN_FULL"],
  CI_PLAN_HEAD: process.env["CI_PLAN_HEAD"],
  GITHUB_OUTPUT: process.env["GITHUB_OUTPUT"],
});

const main = async (): Promise<void> => {
  const environment = readEnvironment();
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

  const selection = change === undefined ? fullSelection : selectionFor(change);

  const outputLines = [
    `full=${selection.full}`,
    `affected=${selection.affected.join(",")}`,
    `e2e=${selection.e2e}`,
    `blog=${selection.blog}`,
    `n8n=${selection.n8n}`,
    `test_unit=${selection.test_unit}`,
    `test_server=${selection.test_server}`,
    `test_docs=${selection.test_docs}`,
    `test_prove=${selection.test_prove}`,
    `typecheck_server=${selection.typecheck_server}`,
    `typecheck_web=${selection.typecheck_web}`,
    `typecheck_stacks=${selection.typecheck_stacks}`,
    `typecheck_docs=${selection.typecheck_docs}`,
    `typecheck_domain=${selection.typecheck_domain}`,
    `typecheck_packages=${selection.typecheck_packages}`,
    `build_docs=${selection.build_docs}`,
    `build_apps=${selection.build_apps}`,
    `lint_ultracite=${selection.lint_ultracite}`,
    `lint_server=${selection.lint_server}`,
    `lint_ui=${selection.lint_ui}`,
    `lint_web=${selection.lint_web}`,
    `lint_domain=${selection.lint_domain}`,
    `lint_stacks=${selection.lint_stacks}`,
    `installers=${selection.installers}`,
  ];

  const output = `${outputLines.join("\n")}\n`;

  if (change !== undefined) {
    const outside = outsideProjects(change);
    process.stderr.write(
      outside.length > 0
        ? `Every job: these files belong to no project:\n${outside.join("\n")}\n`
        : `Affected projects: ${selection.affected.join(", ") || "none"}\n`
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
