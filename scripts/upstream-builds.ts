// Keeps Alchemy's and distilled's packages on the newest build of their
// `main` branch. Neither publishes to npm: each serves the builds of its
// pushes from a preview registry (pkg.alchemy.run, pkg.distilled.cloud),
// tagged by commit, and Dependabot does not update dependencies given as
// URLs. This script is what follows them, by hand or from the daily
// workflow (.github/workflows/upstream-builds.yml):
//
//   bun scripts/upstream-builds.ts --check
//     says whether either registry serves a newer build of main than the one
//     the workspace pins, and changes nothing;
//   bun scripts/upstream-builds.ts [--summary <file>] [--no-install]
//     moves every pin to that build, rebuilds the AI tarballs from Alchemy's
//     sources at the same commit (scripts/alchemy-ai-tarballs.ts), records
//     their new hashes in bun.lock, runs `bun install`, and writes the
//     upstream commits in between to <file>;
//   bun scripts/upstream-builds.ts --lock
//     records in bun.lock the hashes of the tarballs in vendor/alchemy-ai
//     as they are, and changes nothing else.
//
// `bun install` keeps the hash bun.lock holds for a local tarball whose
// bytes changed, and a frozen install then refuses the lockfile: the
// tarballs' hashes are written into it here, and `--check` (and the test
// of the repository's own lockfile) fails while they differ.
//
// A pin names a commit (`https://pkg.alchemy.run/alchemy/449ba5c`), which
// always serves the same bytes, and never `branch:main`, whose bytes change
// the day main moves and break the lockfile's integrity. A pin by content
// (`…/-/<sha256>.tgz`) stays one: it is moved to the content that the new
// commit serves. The registries keep a commit's builds a week after a newer
// push, and the newest push of main for good, so a pin left behind for
// longer stops installing: the daily update is what keeps it alive.
//
// A package the workspace waits for (`awaitedPackages`: one that no build of
// main publishes yet) is added to its package.json, pinned like the others,
// by the first update whose build serves it; `--check` counts it as an
// update then.
//
// In GitHub Actions, `--check` writes `update=true|false` to GITHUB_OUTPUT.
import { createHash } from "node:crypto";
import { appendFile, readFile, writeFile } from "node:fs/promises";
import path from "node:path";

import { $, Glob } from "bun";
import { Schema } from "effect";

export const upstreams = ["alchemy", "distilled"] as const;

export type Upstream = (typeof upstreams)[number];

interface Source {
  /** The GitHub repository whose `main` the registry builds. */
  readonly repository: string;
  /** The registry's address. */
  readonly registry: string;
  /** A package every build of main publishes, probed to find the served commits. */
  readonly probe: string;
}

export const sources: Readonly<Record<Upstream, Source>> = {
  alchemy: {
    probe: "alchemy",
    registry: "https://pkg.alchemy.run",
    repository: "alchemy-run/alchemy",
  },
  distilled: {
    probe: "@distilled.cloud/core",
    registry: "https://pkg.distilled.cloud",
    repository: "alchemy-run/distilled",
  },
};

export const upstreamOfRegistry = (registry: string): Upstream | undefined =>
  upstreams.find((upstream) => sources[upstream].registry === registry);

/** A dependency installed from one of the registries. */
export type Pin =
  | {
      readonly kind: "commit";
      readonly upstream: Upstream;
      readonly name: string;
      readonly commit: string;
    }
  | {
      readonly kind: "content";
      readonly upstream: Upstream;
      readonly name: string;
      readonly sha256: string;
    };

/** A named group of a regular expression's match, if it matched. */
export const group = (
  match: RegExpExecArray | null,
  name: string
): string | undefined => match?.groups?.[name];

const pinPattern =
  /^(?<registry>https:\/\/pkg\.(?:alchemy\.run|distilled\.cloud))\/(?<name>(?:@[^/]+\/)?[^/]+)\/(?:-\/(?<sha256>[0-9a-f]{64})\.tgz|(?<commit>[0-9a-f]{7,40})|(?<floating>branch:.+|pr:.+))$/u;

/**
 * Reads a dependency's specifier. Anything else than a registry URL is not a
 * pin; a floating tag (`branch:main`, `pr:12`) is refused, since its bytes
 * change under the lockfile.
 */
export const parsePin = (specifier: string): Pin | undefined => {
  const match = pinPattern.exec(specifier);
  const upstream = upstreamOfRegistry(group(match, "registry") ?? "");
  const name = group(match, "name") ?? "";
  const sha256 = group(match, "sha256");

  if (upstream === undefined) {
    return undefined;
  }

  if (group(match, "floating") !== undefined) {
    throw new Error(
      `${name} is pinned to ${specifier}: a floating tag changes under the lockfile, pin a commit`
    );
  }

  return sha256 === undefined
    ? { commit: group(match, "commit") ?? "", kind: "commit", name, upstream }
    : { kind: "content", name, sha256, upstream };
};

export const pinUrl = (pin: Pin): string => {
  const { registry } = sources[pin.upstream];

  return pin.kind === "commit"
    ? `${registry}/${pin.name}/${pin.commit}`
    : `${registry}/${pin.name}/-/${pin.sha256}.tgz`;
};

export const dependencySections = [
  "dependencies",
  "devDependencies",
  "optionalDependencies",
  "peerDependencies",
] as const;

const Dependencies = Schema.optional(
  Schema.Record(Schema.String, Schema.String)
);

const ManifestSchema = Schema.Struct({
  dependencies: Dependencies,
  devDependencies: Dependencies,
  optionalDependencies: Dependencies,
  peerDependencies: Dependencies,
});

const decodeManifest = Schema.decodeUnknownSync(
  Schema.fromJsonString(ManifestSchema)
);

/** Every registry pin of one package.json. */
export const pinsOf = (manifestText: string): readonly Pin[] => {
  const manifest = decodeManifest(manifestText);

  return dependencySections.flatMap((section) =>
    Object.values(manifest[section] ?? {}).flatMap((specifier) => {
      const pin = parsePin(specifier);

      return pin === undefined ? [] : [pin];
    })
  );
};

export type Commits = Partial<Record<Upstream, string>>;

/**
 * The commit each upstream is pinned to across the workspace. Every package
 * of one upstream comes from one build, so two commits for one upstream are
 * an error.
 */
export const pinnedCommits = (pins: readonly Pin[]): Commits => {
  const commits: Commits = {};

  for (const upstream of upstreams) {
    const found = new Set(
      pins.flatMap((pin) =>
        pin.upstream === upstream && pin.kind === "commit" ? [pin.commit] : []
      )
    );

    if (found.size > 1) {
      throw new Error(
        `${upstream} is pinned to several commits: ${[...found].join(", ")}`
      );
    }

    for (const commit of found) {
      commits[upstream] = commit;
    }
  }

  return commits;
};

export type ResolveContent = (url: string) => Promise<string>;

/** What a pin becomes once its upstream moves to `commit`. */
export const movePin = async (
  pin: Pin,
  commit: string,
  resolveContent: ResolveContent
): Promise<Pin> => {
  if (pin.kind === "commit") {
    return { ...pin, commit };
  }

  const { registry } = sources[pin.upstream];
  const sha256 = await resolveContent(`${registry}/${pin.name}/${commit}`);

  return { ...pin, sha256 };
};

/**
 * Rewrites the pins of one package.json, as text, so its layout is kept.
 * Returns the text unchanged when nothing moves.
 */
export const rewriteManifest = async (
  manifestText: string,
  commits: Commits,
  resolveContent: ResolveContent
): Promise<string> => {
  const moves = await Promise.all(
    pinsOf(manifestText).map(async (pin) => {
      const commit = commits[pin.upstream];

      const moved =
        commit === undefined ? pin : await movePin(pin, commit, resolveContent);

      return { from: pinUrl(pin), to: pinUrl(moved) };
    })
  );

  let text = manifestText;

  for (const move of moves) {
    text = text.replaceAll(`"${move.from}"`, `"${move.to}"`);
  }

  return text;
};

/**
 * The newest of `commits` (newest first) that the registry serves, or
 * undefined when it serves none of them. Asks one at a time, from the
 * newest, and stops at the first served.
 */
export const newestServed = async (
  commits: readonly string[],
  isServed: (commit: string) => Promise<boolean>
): Promise<string | undefined> => {
  const [first, ...rest] = commits;

  if (first === undefined) {
    return undefined;
  }

  const served = await isServed(first);

  return served ? first : await newestServed(rest, isServed);
};

export const shortCommit = (commit: string): string => commit.slice(0, 7);

/**
 * A package the workspace uses once its registry serves it in a build of
 * main, and the package.json whose devDependencies then take it.
 */
export interface AwaitedPackage {
  readonly upstream: Upstream;
  readonly name: string;
  readonly manifest: string;
}

// The SDK the n8n node's run in n8n drives n8n with (packages/peal-n8n-e2e,
// a private project, so the published node's manifest never names it),
// which no build of distilled's main has yet: the run skips until it is
// installed. Never pin a pull request's build in its place. Once the daily
// update has added it, an entry here changes nothing and may go.
export const awaitedPackages: readonly AwaitedPackage[] = [
  {
    manifest: "packages/peal-n8n-e2e/package.json",
    name: "@distilled.cloud/n8n",
    upstream: "distilled",
  },
];

/** Whether a package.json names `name` in any of its dependency sections. */
export const names = (manifestText: string, name: string): boolean => {
  const manifest = decodeManifest(manifestText);

  return dependencySections.some(
    (section) => name in (manifest[section] ?? {})
  );
};

/**
 * The package.json with an awaited package added to its devDependencies,
 * pinned at `commit`, in name order, as text so its layout is kept.
 * Unchanged when it names the package already, or has no devDependencies.
 */
export const addAwaited = (
  manifestText: string,
  awaited: AwaitedPackage,
  commit: string
): string => {
  if (names(manifestText, awaited.name)) {
    return manifestText;
  }

  const block =
    /(?<open>"devDependencies": \{\n)(?<entries>(?:(?<indent>[ \t]+)"[^"\n]+": "[^"\n]*",?\n)+)/u.exec(
      manifestText
    );

  const entries = group(block, "entries");

  if (block === null || entries === undefined) {
    return manifestText;
  }

  const indent = group(block, "indent") ?? "    ";
  const line = `${indent}"${awaited.name}": "${sources[awaited.upstream].registry}/${awaited.name}/${commit}"`;

  const lines = entries
    .split("\n")
    .filter((entry) => entry !== "")
    .map((entry) => entry.replace(/,$/u, ""));

  const sorted = [...lines, line].toSorted((left, right) =>
    left.trim().localeCompare(right.trim())
  );

  const start = block.index + (group(block, "open") ?? "").length;

  return `${manifestText.slice(0, start)}${sorted.join(",\n")}\n${manifestText.slice(start + entries.length)}`;
};

export interface UpstreamCommit {
  readonly sha: string;
  readonly title: string;
}

export interface Move {
  readonly upstream: Upstream;
  readonly from: string;
  readonly to: string;
  readonly commits: readonly UpstreamCommit[];
}

/**
 * The scope of a conventional commit's title (`feat(posthog)!: …` is
 * `posthog`), or undefined when it names none.
 */
export const scopeOf = (title: string): string | undefined =>
  group(/^[a-z]+\((?<scope>[^)]+)\)!?:/u.exec(title), "scope");

export interface Listing {
  readonly listed: readonly UpstreamCommit[];
  readonly others: number;
}

/**
 * The commits worth listing. Distilled has one SDK per outside service, and
 * most of its commits regenerate one Peal does not install: those are
 * counted, not named, so the pull request lists what concerns Peal and
 * names no other product. A commit without a scope concerns every SDK.
 */
export const relevant = (move: Move, installed: readonly string[]): Listing => {
  if (move.upstream !== "distilled") {
    return { listed: move.commits, others: 0 };
  }

  const listed = move.commits.filter((commit) => {
    const scope = scopeOf(commit.title);

    return scope === undefined || installed.includes(scope);
  });

  return { listed, others: move.commits.length - listed.length };
};

/** The pull request's body: each move with the upstream commits it brings. */
export const summary = (
  moves: readonly Move[],
  installed: readonly string[]
): string => {
  const sections = moves.map((move) => {
    const { repository } = sources[move.upstream];
    const compare = `https://github.com/${repository}/compare/${move.from}...${move.to}`;
    const { listed, others } = relevant(move, installed);

    const lines = listed.map(
      (commit) =>
        `- [\`${shortCommit(commit.sha)}\`](https://github.com/${repository}/commit/${commit.sha}) ${commit.title}`
    );

    const counted =
      others > 0
        ? [
            `- and ${others} ${others === 1 ? "commit" : "commits"} for SDKs Peal does not install`,
          ]
        : [];

    const all = [...lines, ...counted];
    const list = all.length === 0 ? "- (no commit listed)" : all.join("\n");

    return `## ${move.upstream}: \`${move.from}\` to \`${move.to}\`\n\n[${repository} compare](${compare})\n\n${list}\n`;
  });

  return `Moves the packages built from these repositories to the newest build of their \`main\` (\`scripts/upstream-builds.ts\`). CI says what broke.\n\n${sections.join("\n")}`;
};

/** The commits pinned, the newest served, and the AI tarballs' commit. */
export interface State {
  readonly pinned: Commits;
  readonly latest: Commits;
  readonly tarballs: string | undefined;
}

/** The upstreams whose pins, or whose tarballs, are behind main's newest build. */
export const behind = (state: State): readonly Upstream[] =>
  upstreams.filter((upstream) => {
    const latest = state.latest[upstream];
    const pinned = state.pinned[upstream];

    if (latest === undefined || pinned === undefined) {
      return false;
    }

    const tarballsBehind =
      upstream === "alchemy" &&
      state.tarballs !== undefined &&
      shortCommit(state.tarballs) !== latest;

    return latest !== pinned || tarballsBehind;
  });

/** A tarball's hash as bun.lock records it: its SHA-512, in base64. */
export const tarballIntegrity = (bytes: Uint8Array): string =>
  `sha512-${createHash("sha512").update(bytes).digest("base64")}`;

// One package of bun.lock installed from vendor/alchemy-ai, on one line:
// its key, its name and the tarball's path from the package that names it,
// what it depends on, and its hash last.
const lockedTarball =
  /^(?<head>\s*"[^"]+": \["[^"@]*@?[^"@]*@(?:\.{1,2}\/)+vendor\/alchemy-ai\/(?<file>[^"/]+\.tgz)",.*")(?<integrity>sha512-[A-Za-z0-9+/=]+)(?<tail>"\],?)$/gmu;

/** The hash bun.lock records for each vendored tarball, by its file name. */
export const tarballsInLock = (
  lock: string
): Readonly<Record<string, string>> =>
  Object.fromEntries(
    [...lock.matchAll(lockedTarball)].flatMap((match) => {
      const file = group(match, "file");
      const integrity = group(match, "integrity");

      return file === undefined || integrity === undefined
        ? []
        : [[file, integrity]];
    })
  );

/** bun.lock with each vendored tarball's hash replaced by `integrities`' for its file. */
export const withTarballIntegrities = (
  lock: string,
  integrities: Readonly<Record<string, string>>
): string =>
  lock.replaceAll(lockedTarball, (line: string) => {
    const match = new RegExp(lockedTarball.source, "u").exec(line);
    const integrity = integrities[group(match, "file") ?? ""];

    return integrity === undefined
      ? line
      : `${group(match, "head") ?? ""}${integrity}${group(match, "tail") ?? ""}`;
  });

/** The vendored tarballs whose recorded hash is not the one `integrities` gives. */
export const staleTarballs = (
  lock: string,
  integrities: Readonly<Record<string, string>>
): readonly string[] =>
  Object.entries(tarballsInLock(lock))
    .filter(([file, integrity]) => integrities[file] !== integrity)
    .map(([file]) => file)
    .toSorted();

export interface Arguments {
  readonly check: boolean;
  readonly install: boolean;
  readonly lock: boolean;
  readonly summary: string | undefined;
}

export const parseArguments = (argv: readonly string[]): Arguments => {
  const index = argv.indexOf("--summary");
  const file = index === -1 ? undefined : argv[index + 1];

  if (index !== -1 && (file === undefined || file.startsWith("--"))) {
    throw new Error("--summary needs a file");
  }

  return {
    check: argv.includes("--check"),
    install: !argv.includes("--no-install"),
    lock: argv.includes("--lock"),
    summary: file,
  };
};

// The I/O below talks to GitHub's API and the registries.

const decodeEnvironment = Schema.decodeUnknownSync(
  Schema.Struct({
    GH_TOKEN: Schema.optional(Schema.String),
    GITHUB_OUTPUT: Schema.optional(Schema.String),
    GITHUB_TOKEN: Schema.optional(Schema.String),
  })
);

const environment = decodeEnvironment(process.env);

const githubHeaders = (): Headers => {
  const headers = new Headers({
    accept: "application/vnd.github+json",
    "user-agent": "upstream-builds",
  });

  const token = environment.GITHUB_TOKEN ?? environment.GH_TOKEN ?? "";

  if (token !== "") {
    headers.set("authorization", `Bearer ${token}`);
  }

  return headers;
};

const CommitsSchema = Schema.Array(
  Schema.Struct({
    commit: Schema.Struct({ message: Schema.String }),
    sha: Schema.String,
  })
);

const decodeCommits = Schema.decodeUnknownSync(
  Schema.fromJsonString(CommitsSchema)
);

const decodeCompare = Schema.decodeUnknownSync(
  Schema.fromJsonString(Schema.Struct({ commits: CommitsSchema }))
);

const toUpstreamCommit = (entry: {
  readonly sha: string;
  readonly commit: { readonly message: string };
}): UpstreamCommit => ({
  sha: entry.sha,
  title: entry.commit.message.split("\n")[0] ?? "",
});

/** The body of one of GitHub API's answers, as JSON text. */
const github = async (url: string): Promise<string> => {
  const response = await fetch(url, { headers: githubHeaders() });

  if (!response.ok) {
    throw new Error(`${url} answered ${response.status}`);
  }

  return await response.text();
};

/** The newest commits of main, newest first. */
const mainCommits = async (upstream: Upstream): Promise<readonly string[]> => {
  const { repository } = sources[upstream];

  const entries = decodeCommits(
    await github(
      `https://api.github.com/repos/${repository}/commits?sha=main&per_page=50`
    )
  );

  return entries.map((entry) => entry.sha);
};

const commitsBetween = async (
  upstream: Upstream,
  from: string,
  to: string
): Promise<readonly UpstreamCommit[]> => {
  const { repository } = sources[upstream];

  const { commits } = decodeCompare(
    await github(
      `https://api.github.com/repos/${repository}/compare/${from}...${to}`
    )
  );

  return commits.map(toUpstreamCommit).toReversed();
};

/** Where a registry's tag points: the content's sha256, or undefined. */
export const tagTarget = async (url: string): Promise<string | undefined> => {
  const response = await fetch(url, { method: "HEAD", redirect: "manual" });
  const location = response.headers.get("location");

  if (response.status !== 302 || location === null) {
    return undefined;
  }

  return group(/\/-\/(?<sha256>[0-9a-f]{64})\.tgz$/u.exec(location), "sha256");
};

const resolveContent: ResolveContent = async (url) => {
  const sha256 = await tagTarget(url);

  if (sha256 === undefined) {
    throw new Error(`${url} is not served`);
  }

  return sha256;
};

const root = path.resolve(import.meta.dirname, "..");

const decodeRoot = Schema.decodeUnknownSync(
  Schema.fromJsonString(
    Schema.Struct({ workspaces: Schema.Array(Schema.String) })
  )
);

/** The root package.json and every workspace's, relative to `directory`. */
export const manifestFiles = async (
  directory: string
): Promise<readonly string[]> => {
  const rootManifest = await readFile(
    path.join(directory, "package.json"),
    "utf-8"
  );

  const { workspaces } = decodeRoot(rootManifest);

  const found = await Promise.all(
    workspaces.map(
      async (workspace) =>
        await Array.fromAsync(
          new Glob(`${workspace}/package.json`).scan({
            cwd: directory,
            onlyFiles: true,
          })
        )
    )
  );

  const files = found.flat().filter((file) => !file.includes("node_modules"));

  return [...new Set(["package.json", ...files])].toSorted();
};

/** Every registry pin of the workspace. */
export const workspacePins = async (
  directory: string
): Promise<readonly Pin[]> => {
  const files = await manifestFiles(directory);

  const texts = await Promise.all(
    files.map(
      async (file) => await readFile(path.join(directory, file), "utf-8")
    )
  );

  return texts.flatMap(pinsOf);
};

/** Where the AI tarballs are, with the Alchemy commit they were built from. */
export const tarballsFolder = "vendor/alchemy-ai";

const decodeTarballs = Schema.decodeUnknownSync(
  Schema.fromJsonString(Schema.Struct({ commit: Schema.String }))
);

const tarballCommit = async (): Promise<string | undefined> => {
  const text = await readFile(
    path.join(root, tarballsFolder, "manifest.json"),
    "utf-8"
  ).catch(() => "");

  return text === "" ? undefined : decodeTarballs(text).commit;
};

const latestServed = async (
  upstream: Upstream
): Promise<string | undefined> => {
  const { registry, probe } = sources[upstream];
  const commits = await mainCommits(upstream);

  const served = await newestServed(
    commits,
    async (commit) =>
      (await tagTarget(`${registry}/${probe}/${shortCommit(commit)}`)) !==
      undefined
  );

  return served === undefined ? undefined : shortCommit(served);
};

const readState = async (): Promise<State> => {
  const pinned = pinnedCommits(await workspacePins(root));

  const [alchemy, distilled] = await Promise.all([
    latestServed("alchemy"),
    latestServed("distilled"),
  ]);

  const latest: Commits = {};

  if (alchemy !== undefined) {
    latest.alchemy = alchemy;
  }

  if (distilled !== undefined) {
    latest.distilled = distilled;
  }

  return { latest, pinned, tarballs: await tarballCommit() };
};

const describe = (state: State): string =>
  [
    ...upstreams.map(
      (upstream) =>
        `${upstream}: pinned ${state.pinned[upstream] ?? "nothing"}, newest build of main ${state.latest[upstream] ?? "none served"}`
    ),
    `AI tarballs: built from ${state.tarballs ?? "nothing"}`,
  ].join("\n");

/** The hashes of the tarballs in `directory`'s vendor/alchemy-ai that its bun.lock names, as they are on disk. */
export const tarballHashes = async (
  directory: string,
  lock: string
): Promise<Readonly<Record<string, string>>> => {
  const hashes = await Promise.all(
    Object.keys(tarballsInLock(lock)).map(
      async (file): Promise<readonly [string, string]> => [
        file,
        tarballIntegrity(
          await readFile(path.join(directory, tarballsFolder, file))
        ),
      ]
    )
  );

  return Object.fromEntries(hashes);
};

const lockFile = path.join(root, "bun.lock");

/** The vendored tarballs bun.lock records with another hash than their file's. */
const lockBehind = async (): Promise<readonly string[]> => {
  const lock = await readFile(lockFile, "utf-8");

  return staleTarballs(lock, await tarballHashes(root, lock));
};

/** Records in bun.lock the hashes of the tarballs as they are. */
const refreshLock = async (): Promise<void> => {
  const lock = await readFile(lockFile, "utf-8");

  const refreshed = withTarballIntegrities(
    lock,
    await tarballHashes(root, lock)
  );

  if (refreshed !== lock) {
    await writeFile(lockFile, refreshed);
    process.stderr.write("Recorded the AI tarballs' hashes in bun.lock\n");
  }
};

const movePins = async (state: State): Promise<void> => {
  const files = await manifestFiles(root);

  await Promise.all(
    files.map(async (file) => {
      const absolute = path.join(root, file);
      const before = await readFile(absolute, "utf-8");
      const after = await rewriteManifest(before, state.latest, resolveContent);

      if (after !== before) {
        await writeFile(absolute, after);
        process.stderr.write(`Moved the pins of ${file}\n`);
      }
    })
  );
};

const writeSummary = async (state: State, file: string): Promise<void> => {
  const changed = upstreams.flatMap((upstream) => {
    const from = state.pinned[upstream];
    const to = state.latest[upstream];

    return from !== undefined && to !== undefined && from !== to
      ? [{ from, to, upstream }]
      : [];
  });

  const moves = await Promise.all(
    changed.map(async (move) => ({
      ...move,
      commits: await commitsBetween(move.upstream, move.from, move.to),
    }))
  );

  const pins = await workspacePins(root);

  const installed = [
    "core",
    ...new Set(
      pins
        .filter((pin) => pin.upstream === "distilled")
        .map((pin) => pin.name.replace(/^@distilled\.cloud\//u, ""))
    ),
  ];

  await writeFile(file, summary(moves, installed));
};

/**
 * The awaited packages their manifest does not name yet that the registry
 * serves at the newest build of their upstream's main.
 */
const awaitedServed = async (
  state: State
): Promise<readonly AwaitedPackage[]> => {
  const found = await Promise.all(
    awaitedPackages.map(async (awaited) => {
      const commit = state.latest[awaited.upstream];
      const text = await readFile(path.join(root, awaited.manifest), "utf-8");

      if (commit === undefined || names(text, awaited.name)) {
        return [];
      }

      const { registry } = sources[awaited.upstream];
      const served = await tagTarget(`${registry}/${awaited.name}/${commit}`);

      return served === undefined ? [] : [awaited];
    })
  );

  return found.flat();
};

/** Adds each awaited package the registry now serves to its manifest. */
const addServed = async (
  state: State,
  served: readonly AwaitedPackage[]
): Promise<void> => {
  const manifests = [...new Set(served.map((awaited) => awaited.manifest))];

  await Promise.all(
    manifests.map(async (manifest) => {
      const file = path.join(root, manifest);
      const before = await readFile(file, "utf-8");

      let after = before;

      for (const awaited of served) {
        if (awaited.manifest === manifest) {
          after = addAwaited(
            after,
            awaited,
            state.latest[awaited.upstream] ?? ""
          );
        }
      }

      await writeFile(file, after);
      process.stderr.write(`Added the awaited packages to ${manifest}\n`);
    })
  );
};

const update = async (
  state: State,
  served: readonly AwaitedPackage[],
  options: Arguments
): Promise<void> => {
  await movePins(state);
  await addServed(state, served);

  const { alchemy } = state.latest;

  if (
    alchemy !== undefined &&
    (state.tarballs === undefined || shortCommit(state.tarballs) !== alchemy)
  ) {
    await $`bun ${path.join(root, "scripts/alchemy-ai-tarballs.ts")} --commit ${alchemy}`.cwd(
      root
    );
    await refreshLock();
  }

  if (options.install) {
    await $`bun install`.cwd(root);
  }

  if (options.summary !== undefined) {
    await writeSummary(state, options.summary);
  }
};

const main = async (): Promise<void> => {
  const options = parseArguments(process.argv.slice(2));

  if (options.lock) {
    await refreshLock();

    return;
  }

  const state = await readState();
  const served = await awaitedServed(state);

  const late = [
    ...behind(state),
    ...served.map((awaited) => `${awaited.name} (now served)`),
  ];

  process.stderr.write(`${describe(state)}\n`);

  for (const awaited of awaitedPackages) {
    process.stderr.write(
      `Awaited ${awaited.name}: ${served.includes(awaited) ? "served, to add" : "not served at main's newest build, or already added"}\n`
    );
  }

  if (options.check) {
    process.stdout.write(
      late.length === 0
        ? "Up to date.\n"
        : `An update exists for ${late.join(" and ")}.\n`
    );

    const output = environment.GITHUB_OUTPUT ?? "";

    if (output !== "") {
      await appendFile(output, `update=${late.length > 0}\n`);
    }

    const stale = await lockBehind();

    if (stale.length > 0) {
      process.stderr.write(
        `bun.lock records other hashes than ${stale.join(" and ")}: run bun scripts/upstream-builds.ts --lock\n`
      );
      process.exitCode = 1;
    }

    return;
  }

  if (late.length === 0) {
    process.stdout.write("Up to date: nothing to move.\n");

    return;
  }

  await update(state, served, options);
};

if (import.meta.main) {
  await main();
}
