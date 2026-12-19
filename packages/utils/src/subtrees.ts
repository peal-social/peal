// Syncs the vendored upstream repositories under .repos/vendor/ (git subtrees)
// to the exact release tags pinned in this workspace's package.json files.
// Placing subtrees under a `vendor/` segment matches GitHub's dependency graph
// exclusion regex `(^|/)vendors?/`, preventing Dependabot security alerts and
// keeping vendored manifests out of GitHub's 150-manifest repository cap.
// Run `bun run subtrees` to pull any out-of-date subtree, or
// `bun run subtrees -- --check` to report drift without modifying git.
import path from "node:path";

import { $, Glob } from "bun";
import { Schema } from "effect";

import { REPO_ROOT } from "./lib/repo.ts";

export interface Subtree {
  /** Short name and folder under .repos/vendor/. */
  readonly name: string;
  /** Workspace dependency whose pinned version chooses the upstream tag. */
  readonly packageName: string;
  /** Git subtree prefix relative to the repository root. */
  readonly prefix: string;
  /** Upstream git URL. */
  readonly repository: string;
  /** Maps the pinned npm version to the upstream git tag. */
  readonly tag: (version: string) => string;
}

export const subtrees: readonly Subtree[] = [
  {
    name: "alchemy",
    packageName: "alchemy",
    prefix: ".repos/vendor/alchemy",
    repository: "https://github.com/alchemy-run/alchemy.git",
    tag: (version) => `v${version}`,
  },
  {
    name: "effect",
    packageName: "effect",
    prefix: ".repos/vendor/effect",
    repository: "https://github.com/Effect-TS/effect.git",
    tag: (version) => `effect@${version}`,
  },
  {
    name: "distilled",
    packageName: "@distilled.cloud/core",
    prefix: ".repos/vendor/distilled",
    repository: "https://github.com/alchemy-run/distilled.git",
    tag: (version) => `v${version}`,
  },
];

const DependenciesSchema = Schema.Record(Schema.String, Schema.String);

const decodeManifest = Schema.decodeUnknownSync(
  Schema.fromJsonString(
    Schema.Struct({
      dependencies: Schema.optional(DependenciesSchema),
      devDependencies: Schema.optional(DependenciesSchema),
    })
  )
);

const SEMVER_VERSION = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/u;
const SUBTREE_DIR = /^git-subtree-dir:\s*(?<dir>.+?)\/*\s*$/u;
const SUBTREE_MAINLINE = /^git-subtree-mainline:\s*[0-9a-f]{40}\s*$/u;
const SUBTREE_SPLIT = /^git-subtree-split:\s*(?<sha>[0-9a-f]{40})\s*$/u;

/** Extracts the upstream commit SHA recorded by the latest git-subtree commit. */
export const parseSubtreeSplit = (
  logOutput: string,
  prefix?: string
): string | null => {
  const targetDir = prefix?.replace(/\/+$/u, "");
  let matchedDir = targetDir === undefined;

  for (const line of logOutput.split("\n")) {
    const trimmed = line.trim();
    const dirMatch = SUBTREE_DIR.exec(trimmed);

    if (dirMatch !== null) {
      matchedDir =
        targetDir === undefined || dirMatch.groups?.["dir"] === targetDir;
      continue;
    }

    if (matchedDir) {
      const splitMatch = SUBTREE_SPLIT.exec(trimmed);

      if (splitMatch !== null) {
        return splitMatch.groups?.["sha"] ?? null;
      }

      if (trimmed.length > 0 && !SUBTREE_MAINLINE.test(trimmed)) {
        matchedDir = targetDir === undefined;
      }
    }
  }

  return null;
};

/**
 * Resolves the commit SHA a tag points to from `git ls-remote` output.
 * Annotated tags emit both `refs/tags/<tag>` (the tag object) and
 * `refs/tags/<tag>^{}` (the target commit); lightweight tags emit only the first.
 */
export const parseRemoteTagCommit = (
  lsRemoteOutput: string,
  tag: string
): string | null => {
  const peeledRef = `refs/tags/${tag}^{}`;
  const directRef = `refs/tags/${tag}`;
  let directSha: string | null = null;

  for (const rawLine of lsRemoteOutput.split("\n")) {
    const line = rawLine.trim();

    if (line.length === 0) {
      continue;
    }

    const [sha, ref] = line.split(/\s+/u);

    if (sha === undefined || ref === undefined) {
      continue;
    }

    if (ref === peeledRef) {
      return sha;
    }

    if (ref === directRef) {
      directSha = sha;
    }
  }

  return directSha;
};

/** Reads the exact pinned version of a package from workspace manifests. */
export const pinnedVersion = async (
  root: string,
  packageName: string
): Promise<string | null> => {
  const manifestPaths = [
    "package.json",
    ...(await Array.fromAsync(
      new Glob("packages/*/package.json").scan({ cwd: root })
    )),
    ...(await Array.fromAsync(
      new Glob("packages/*/*/package.json").scan({ cwd: root })
    )),
  ].toSorted();

  const manifests = await Promise.all(
    manifestPaths.map(async (relativePath) =>
      decodeManifest(await Bun.file(path.join(root, relativePath)).text())
    )
  );

  for (const manifest of manifests) {
    const raw =
      manifest.dependencies?.[packageName] ??
      manifest.devDependencies?.[packageName];

    if (raw !== undefined && SEMVER_VERSION.test(raw)) {
      return raw;
    }
  }

  return null;
};

const currentSubtreeSplit = async (
  root: string,
  prefix: string
): Promise<string | null> => {
  const escapedPrefix = prefix.replaceAll(".", "\\.");

  const output =
    await $`git -C ${root} log --grep=${`^git-subtree-dir: ${escapedPrefix}$`} -n 1 --format=%B`.text();

  return parseSubtreeSplit(output, prefix);
};

const remoteTagCommit = async (
  repository: string,
  tag: string
): Promise<string | null> => {
  const output =
    await $`git ls-remote ${repository} ${`refs/tags/${tag}`} ${`refs/tags/${tag}^{}`}`.text();

  return parseRemoteTagCommit(output, tag);
};

interface PendingUpdate {
  readonly current: string | null;
  readonly subtree: Subtree;
  readonly tag: string;
  readonly target: string;
}

const inspectSubtree = async (
  root: string,
  subtree: Subtree
): Promise<PendingUpdate | null> => {
  const version = await pinnedVersion(root, subtree.packageName);

  if (version === null) {
    process.stdout.write(
      `skip   ${subtree.name}: ${subtree.packageName} not pinned\n`
    );

    return null;
  }

  const tag = subtree.tag(version);

  const [current, target] = await Promise.all([
    currentSubtreeSplit(root, subtree.prefix),
    remoteTagCommit(subtree.repository, tag),
  ]);

  if (target === null) {
    throw new Error(
      `Upstream tag ${tag} not found in ${subtree.repository} for ${subtree.name}`
    );
  }

  if (current === target) {
    process.stdout.write(`ok     ${subtree.name} ${tag}\n`);

    return null;
  }

  return { current, subtree, tag, target };
};

const stripGitlinks = async (
  root: string,
  prefix: string
): Promise<boolean> => {
  const output = await $`git -C ${root} ls-files --stage ${prefix}`.text();

  const gitlinks = output
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line.startsWith("160000 "))
    .map((line) => line.split("\t")[1])
    .filter((file): file is string => file !== undefined && file.length > 0);

  if (gitlinks.length === 0) {
    return false;
  }

  await $`git -C ${root} rm -r --quiet -- ${gitlinks}`;

  return true;
};

const pullSubtree = async (
  root: string,
  update: PendingUpdate
): Promise<void> => {
  const { subtree, tag } = update;

  process.stdout.write(`pull   ${subtree.name} ${tag}\n`);

  await $`git -C ${root} subtree pull --prefix=${subtree.prefix} ${subtree.repository} ${tag} --squash -m ${`chore(repos): update ${subtree.name} subtree to ${tag}`}`;

  // Upstream repos may contain nested submodule gitlinks (mode 160000) without
  // entries in Peal's root .gitmodules, which breaks `git submodule foreach`
  // (including actions/checkout). Remove them from the pulled tree.
  if (await stripGitlinks(root, subtree.prefix)) {
    await $`git -C ${root} commit --amend --no-edit`;
  }
};

const pullAllSequentially = async (
  root: string,
  updates: readonly PendingUpdate[],
  index = 0
): Promise<void> => {
  const update = updates[index];

  if (update === undefined) {
    return;
  }

  await pullSubtree(root, update);
  await pullAllSequentially(root, updates, index + 1);
};

const syncAll = async (root: string, checkOnly: boolean): Promise<boolean> => {
  const results = await Promise.all(
    subtrees.map(async (subtree) => await inspectSubtree(root, subtree))
  );

  const pending = results.filter(
    (entry): entry is PendingUpdate => entry !== null
  );

  if (pending.length === 0) {
    return true;
  }

  if (checkOnly) {
    for (const { current, subtree, tag, target } of pending) {
      process.stdout.write(
        `stale  ${subtree.name} ${tag} (${current?.slice(0, 10) ?? "none"} -> ${target.slice(0, 10)})\n`
      );
    }

    return false;
  }

  // Subtree pulls mutate the git index and history, so run sequentially.
  await pullAllSequentially(root, pending);

  return true;
};

if (import.meta.main) {
  const root = REPO_ROOT;
  const checkOnly = process.argv.includes("--check");
  const ok = await syncAll(root, checkOnly);

  if (!ok) {
    process.exitCode = 1;
  }
}
