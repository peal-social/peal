// Exports the last 6 months of git numstat history (scoped to `packages/` and
// `scripts/`, excluding generated SDK & legacy vendored subtrees) into a
// `fallow-churn/v1` JSON file inside `.fallow/`.
//
// On `filter: blob:none` partial clones, Fallow's built-in `git log --numstat`
// walks every historical commit (including 163k+ `.repos/` / `repos/` blobs)
// and triggers hundreds of serial promisor HTTPS fetches (65-300s+). This
// script prefetches missing blobs in ONE packfile when cold, and updates
// incrementally from `.fallow/churn-meta.json` (`<headSha>..HEAD`) when warm
// (< 0.1s), giving exact HEAD churn for PRs, merge_group, and main alike.
//
// Usage:
//   bun scripts/fallow-churn.ts [.fallow/churn.json]
import { existsSync, mkdirSync, readFileSync } from "node:fs";
import path from "node:path";

import { Schema } from "effect";

const ChurnEventSchema = Schema.Struct({
  added: Schema.Number,
  author: Schema.String,
  commit: Schema.String,
  deleted: Schema.Number,
  path: Schema.String,
  timestamp: Schema.Number,
});

const ChurnFileSchema = Schema.Struct({
  events: Schema.Array(ChurnEventSchema),
  schema: Schema.Literal("fallow-churn/v1"),
});

const ChurnMetaSchema = Schema.Struct({
  headSha: Schema.String,
  schema: Schema.Literal("fallow-churn-meta/v1"),
});

type ChurnEvent = typeof ChurnEventSchema.Type;

interface CommitMeta {
  readonly author: string;
  readonly commit: string;
  readonly timestamp: number;
}

export interface SyncChurnResult {
  readonly added: number;
  readonly mode: "cold" | "incremental" | "up-to-date";
  readonly total: number;
}

const repoRoot = path.join(import.meta.dirname, "..");

const defaultPathspecs = [
  "packages",
  "scripts",
  ":(exclude)packages/peal-sdk",
  ":(exclude)packages/acme-*",
] as const;

const maxAgeSeconds = 185 * 24 * 60 * 60;

const decodeChurnFile = Schema.decodeUnknownSync(
  Schema.fromJsonString(ChurnFileSchema)
);

const decodeChurnMeta = Schema.decodeUnknownSync(
  Schema.fromJsonString(ChurnMetaSchema)
);

interface GitRunResult {
  readonly exitCode: number;
  readonly stderr: string;
  readonly stdout: string;
}

const runGit = (
  args: readonly string[],
  cwd: string,
  stdinText?: string
): GitRunResult => {
  const proc = Bun.spawnSync(["git", ...args], {
    cwd,
    stderr: "pipe",
    stdin:
      stdinText === undefined ? undefined : new TextEncoder().encode(stdinText),
    stdout: "pipe",
  });

  return {
    exitCode: proc.exitCode,
    stderr: proc.stderr.toString("utf-8"),
    stdout: proc.stdout.toString("utf-8"),
  };
};

const parseCommitHeader = (line: string): CommitMeta => {
  const [commit = "", author = "", ts = "0"] = line.slice(10).split("\t");

  return { author, commit, timestamp: Number(ts) };
};

const parseNumstatLine = (
  line: string,
  meta: CommitMeta
): ChurnEvent | undefined => {
  const match = /^(?<added>\d+)\t(?<deleted>\d+)\t(?<file>.+)$/u.exec(line);
  const groups = match?.groups;

  if (groups === undefined) {
    return undefined;
  }

  return {
    added: Number(groups["added"]),
    author: meta.author,
    commit: meta.commit,
    deleted: Number(groups["deleted"]),
    path: groups["file"] ?? "",
    timestamp: meta.timestamp,
  };
};

const collectEvents = (gitOutput: string): readonly ChurnEvent[] => {
  const events: ChurnEvent[] = [];
  let current: CommitMeta = { author: "", commit: "", timestamp: 0 };

  for (const line of gitOutput.split("\n")) {
    if (line.startsWith("__COMMIT__")) {
      current = parseCommitHeader(line);
    } else {
      const event = parseNumstatLine(line, current);

      if (event !== undefined) {
        events.push(event);
      }
    }
  }

  return events;
};

const metaPathFor = (churnPath: string): string =>
  path.join(path.dirname(churnPath), "churn-meta.json");

const readCachedChurn = (
  churnPath: string
):
  | { readonly events: readonly ChurnEvent[]; readonly headSha: string }
  | undefined => {
  const metaPath = metaPathFor(churnPath);

  if (!existsSync(churnPath) || !existsSync(metaPath)) {
    return undefined;
  }

  try {
    const meta = decodeChurnMeta(readFileSync(metaPath, "utf-8"));
    const data = decodeChurnFile(readFileSync(churnPath, "utf-8"));

    return { events: data.events, headSha: meta.headSha };
  } catch {
    return undefined;
  }
};

const prefetchMissingBlobs = (
  cwd: string,
  revArgs: readonly string[],
  pathspecs: readonly string[]
): void => {
  const revList = runGit(
    [
      "rev-list",
      "--objects",
      "--missing=print",
      ...revArgs,
      "--",
      ...pathspecs,
    ],
    cwd
  );

  if (revList.exitCode !== 0) {
    return;
  }

  const missingOids = revList.stdout
    .split("\n")
    .filter((line) => line.startsWith("?"))
    .map((line) => line.slice(1).split(" ", 1)[0] ?? "")
    .filter((oid) => oid !== "");

  if (missingOids.length === 0) {
    return;
  }

  runGit(
    ["fetch", "origin", "--no-tags", "--no-write-fetch-head", "--stdin"],
    cwd,
    `${missingOids.join("\n")}\n`
  );
};

const readNumstatEvents = (
  cwd: string,
  revArgs: readonly string[],
  pathspecs: readonly string[]
): readonly ChurnEvent[] => {
  prefetchMissingBlobs(cwd, revArgs, pathspecs);

  const log = runGit(
    [
      "log",
      "--no-renames",
      "--numstat",
      "--format=__COMMIT__%H\t%ae\t%ct",
      ...revArgs,
      "--",
      ...pathspecs,
    ],
    cwd
  );

  if (log.exitCode !== 0) {
    throw new Error(`git log failed (${log.exitCode}): ${log.stderr}`);
  }

  return collectEvents(log.stdout);
};

const isAncestor = (
  cwd: string,
  ancestor: string,
  descendant: string
): boolean =>
  runGit(["merge-base", "--is-ancestor", ancestor, descendant], cwd)
    .exitCode === 0;

export const syncFallowChurn = async (
  outputPath: string,
  cwd: string = repoRoot,
  pathspecs: readonly string[] = defaultPathspecs
): Promise<SyncChurnResult> => {
  const head = runGit(["rev-parse", "HEAD"], cwd);

  if (head.exitCode !== 0) {
    throw new Error(`git rev-parse HEAD failed: ${head.stderr}`);
  }

  const headSha = head.stdout.trim();
  const cached = readCachedChurn(outputPath);

  if (cached !== undefined && cached.headSha === headSha) {
    return { added: 0, mode: "up-to-date", total: cached.events.length };
  }

  const incremental =
    cached !== undefined && isAncestor(cwd, cached.headSha, headSha);

  const newEvents = readNumstatEvents(
    cwd,
    incremental
      ? [`${cached.headSha}..${headSha}`]
      : ["--since=6 months ago", headSha],
    pathspecs
  );

  const cutoff = Math.floor(Date.now() / 1000) - maxAgeSeconds;

  const events = incremental
    ? [
        ...newEvents,
        ...cached.events.filter((event) => event.timestamp >= cutoff),
      ]
    : newEvents;

  mkdirSync(path.dirname(outputPath), { recursive: true });

  await Promise.all([
    Bun.write(
      outputPath,
      JSON.stringify({ events, schema: "fallow-churn/v1" })
    ),
    Bun.write(
      metaPathFor(outputPath),
      JSON.stringify({ headSha, schema: "fallow-churn-meta/v1" })
    ),
  ]);

  return {
    added: newEvents.length,
    mode: incremental ? "incremental" : "cold",
    total: events.length,
  };
};

if (import.meta.main) {
  const outputPath = path.resolve(
    repoRoot,
    process.argv[2] ?? ".fallow/churn.json"
  );

  const result = await syncFallowChurn(outputPath);

  process.stderr.write(
    `Fallow churn (${result.mode}): ${result.total} events (+${result.added}) in ${path.relative(repoRoot, outputPath)}\n`
  );
}
