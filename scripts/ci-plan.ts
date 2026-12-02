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
import { appendFile, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import { $ } from "bun";
import { Schema } from "effect";

import { nextVersion, sectionOf } from "./release.ts";

export const jobs = ["ansible", "e2e", "blog", "n8n"] as const;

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

// The development stack's compose file, which the blog's smoke test starts.
const compose = "packages/peal-docker/compose.yaml";

export const rules: Readonly<Record<Job, Rule>> = {
  ansible: {
    // The release, backup and tunnel tests read the compose files, the
    // server's catalogue, the emails' pictures, the web app's routes and
    // icons, the Geist fonts peal-ui installs, the Pulumi stack and who the
    // legal pages name, and run the site's changelog generator.
    paths: [
      "packages/peal-docker/",
      "packages/peal-emails/src/assets/",
      "packages/peal-server/",
      "packages/peal-ui/package.json",
      "packages/peal-web/",
      "packages/peal-stacks/pulumi/",
      "packages/peal-site/scripts/changelog.ts",
      "packages/peal-site/src/changelog/",
      "packages/peal-site/src/content/legal/",
    ],
    project: named("peal-stacks-ansible"),
  },
  // The blog's smoke test builds it and runs it against Postgres and the
  // S3 store the compose file starts.
  blog: { paths: [compose], project: named("peal-blog") },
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
 * is left out: agent instructions, which no target reads, the README, the
 * contributing guide and the like. A rule names the one a test reads.
 */
export const outsideProjects = (change: Change): readonly string[] =>
  change.files.filter(
    (file) =>
      !file.endsWith(".md") &&
      !change.roots.some((root) => file.startsWith(`${root}/`))
  );

export const everything: Plan = {
  ansible: true,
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
    ansible: needs("ansible"),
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

const decodeNames = Schema.decodeUnknownSync(
  Schema.fromJsonString(Schema.Array(Schema.String))
);

const decodeGraph = Schema.decodeUnknownSync(
  Schema.fromJsonString(
    Schema.Struct({
      graph: Schema.Struct({
        nodes: Schema.Record(
          Schema.String,
          Schema.Struct({ data: Schema.Struct({ root: Schema.String }) })
        ),
      }),
    })
  )
);

const lines = (text: string): readonly string[] =>
  text.split("\n").filter((line) => line !== "");

const projectRoots = async (): Promise<readonly string[]> => {
  const folder = await mkdtemp(path.join(tmpdir(), "ci-plan-"));

  try {
    const file = path.join(folder, "graph.json");
    await $`bun nx graph --file=${file}`.quiet();
    const { graph } = decodeGraph(await Bun.file(file).text());

    return Object.values(graph.nodes).map((node) => node.data.root);
  } finally {
    await rm(folder, { force: true, recursive: true });
  }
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

  const affected = decodeNames(
    await $`bun nx show projects --affected --base=${mergeBase} --head=${head} --json`.text()
  );

  return { affected, files, roots: await projectRoots() };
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
