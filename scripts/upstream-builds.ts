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
//     moves every pin to that build, runs `bun install`, and writes the
//     upstream commits in between to <file>.
//
// A pin names a commit (`https://pkg.alchemy.run/alchemy/449ba5c`), which
// always serves the same bytes, and never `branch:main`, whose bytes change
// the day main moves and break the lockfile's integrity. A pin by content
// (`…/-/<sha256>.tgz`) stays one: it is moved to the content that the new
// commit serves. A package that another package of the same build names by
// content is pinned by content (`@alchemy.run/ai`, which `@alchemy.run/pi`
// depends on; `@distilled.cloud/core`), so the workspace installs it once.
// The registries keep a commit's builds a week after a newer
// push, and the newest push of main for good, so a pin left behind for
// longer stops installing: the daily update is what keeps it alive.
//
// A package the workspace waits for (`awaitedPackages`: one that no build of
// main publishes yet) is added to its package.json, pinned like the others,
// by the first update whose build serves it; `--check` counts it as an
// update then.
//
// A package may instead follow the build of an open pull request, for a fix
// Peal needs before it merges: `…/<package>/pr:<number>:<commit>`, as the
// registry's bot gives it in the pull request's preview comment (a short
// commit; the full one, and a bare `pr:<number>`, are not served). It names
// one commit's build, whose content the registry serves by a redirect to
// `-/<sha256>.tgz` as for a commit pin, so bun.lock stays as reproducible,
// and it keeps the pull request's number for the daily run, which asks
// GitHub about it (`--check` says what it found):
//   - open: the pin stays, and follows the pull request's newest preview
//     build when its commit is another;
//   - merged: the package moves to main's newest build, like every other,
//     once that build has the merge and serves the package (until then it
//     stays: the registry keeps the build a week after the merge);
//   - closed without merging: `--check` fails, naming the package and the
//     pull request, and nothing moves until someone pins another build.
//
// In GitHub Actions, `--check` writes `update=true|false` to GITHUB_OUTPUT.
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

/** A dependency installed from the build of an open pull request. */
export interface PrPin {
  readonly kind: "pr";
  readonly upstream: Upstream;
  readonly name: string;
  readonly pr: number;
  readonly commit: string;
}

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
    }
  | PrPin;

/** A named group of a regular expression's match, if it matched. */
export const group = (
  match: RegExpExecArray | null,
  name: string
): string | undefined => match?.groups?.[name];

const pinPattern =
  /^(?<registry>https:\/\/pkg\.(?:alchemy\.run|distilled\.cloud))\/(?<name>(?:@[^/]+\/)?[^/]+)\/(?:-\/(?<sha256>[0-9a-f]{64})\.tgz|(?<commit>[0-9a-f]{7,40})|pr:(?<pr>[0-9]+):(?<prCommit>[0-9a-f]{7,40})|(?<floating>branch:.+|pr:.+))$/u;

/**
 * Reads a dependency's specifier. Anything else than a registry URL is not a
 * pin; a floating tag (`branch:main`, `pr:12`) is refused, since its bytes
 * change under the lockfile, but a pull request's build of one commit
 * (`pr:12:8ef285b`) is a pin.
 */
export const parsePin = (specifier: string): Pin | undefined => {
  const match = pinPattern.exec(specifier);
  const upstream = upstreamOfRegistry(group(match, "registry") ?? "");
  const name = group(match, "name") ?? "";
  const sha256 = group(match, "sha256");
  const pr = group(match, "pr");

  if (upstream === undefined) {
    return undefined;
  }

  if (group(match, "floating") !== undefined) {
    throw new Error(
      `${name} is pinned to ${specifier}: a floating tag changes under the lockfile, pin a commit, or a pull request's build as pr:<number>:<commit>`
    );
  }

  if (pr !== undefined) {
    return {
      commit: group(match, "prCommit") ?? "",
      kind: "pr",
      name,
      pr: Number(pr),
      upstream,
    };
  }

  return sha256 === undefined
    ? { commit: group(match, "commit") ?? "", kind: "commit", name, upstream }
    : { kind: "content", name, sha256, upstream };
};

export const pinUrl = (pin: Pin): string => {
  const { registry } = sources[pin.upstream];

  if (pin.kind === "content") {
    return `${registry}/${pin.name}/-/${pin.sha256}.tgz`;
  }

  return pin.kind === "pr"
    ? `${registry}/${pin.name}/pr:${pin.pr}:${pin.commit}`
    : `${registry}/${pin.name}/${pin.commit}`;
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

/**
 * What a pin of main's builds becomes once its upstream moves to `commit`. A
 * pull request's build stays: only its decision moves it.
 */
export const movePin = async (
  pin: Pin,
  commit: string,
  resolveContent: ResolveContent
): Promise<Pin> => {
  if (pin.kind !== "content") {
    return pin.kind === "commit" ? { ...pin, commit } : pin;
  }

  const { registry } = sources[pin.upstream];
  const sha256 = await resolveContent(`${registry}/${pin.name}/${commit}`);

  return { ...pin, sha256 };
};

/** What GitHub says of the pull request a pin follows. */
export interface PullRequest {
  readonly open: boolean;
  readonly merged: boolean;
  /** The commit of the newest build the registry's bot announced on it. */
  readonly preview: string | undefined;
}

/** What becomes of a pull request's build, with a line saying why. */
export type PrDecision =
  | { readonly action: "keep"; readonly note: string }
  | { readonly action: "move"; readonly note: string; readonly to: Pin }
  | { readonly action: "refuse"; readonly note: string };

/** Whether two commits, short or full, are one. */
const sameCommit = (one: string, other: string): boolean =>
  one.startsWith(other) || other.startsWith(one);

/**
 * Decides what becomes of a pull request's build. `main` is main's newest
 * build when it has the pull request's merge and serves the package, and
 * undefined otherwise.
 */
export const decidePr = (
  pin: PrPin,
  pr: PullRequest,
  main: string | undefined
): PrDecision => {
  const about = `${pin.name}: pull request #${pin.pr}`;

  if (pr.merged) {
    return main === undefined
      ? {
          action: "keep",
          note: `${about} is merged, waiting for a build of main that has it`,
        }
      : {
          action: "move",
          note: `${about} is merged, moves to main's build ${main}`,
          to: {
            commit: main,
            kind: "commit",
            name: pin.name,
            upstream: pin.upstream,
          },
        };
  }

  if (!pr.open) {
    return {
      action: "refuse",
      note: `${pin.name} is pinned to the build of pull request #${pin.pr} of ${sources[pin.upstream].repository}, closed without merging: pin main's build or another pull request's`,
    };
  }

  return pr.preview === undefined || sameCommit(pr.preview, pin.commit)
    ? {
        action: "keep",
        note: `${about} is open, on its newest build ${pin.commit}`,
      }
    : {
        action: "move",
        note: `${about} is open, moves to its newer build ${pr.preview}`,
        to: { ...pin, commit: pr.preview },
      };
};

/** A pull request's build and what becomes of it. */
export interface PrEntry {
  readonly pin: PrPin;
  readonly decision: PrDecision;
}

/** The pull requests' builds that move. */
export const pendingPrs = (entries: readonly PrEntry[]): readonly PrEntry[] =>
  entries.filter((entry) => entry.decision.action === "move");

/** The pull requests' builds that cannot stay, their pull request closed unmerged. */
export const refusedPrs = (entries: readonly PrEntry[]): readonly PrEntry[] =>
  entries.filter((entry) => entry.decision.action === "refuse");

/** Comments on a pull request, as GitHub's API gives them. */
export interface IssueComment {
  readonly body: string;
  readonly updated_at: string;
}

const previewMarker = "<!-- pkg-preview-comment -->";

/**
 * The commit of the newest build the registry's bot announced on pull
 * request `pr`: the last comment it wrote or edited with its marker, and the
 * `pr:<number>:<commit>` it gives there.
 */
export const previewCommit = (
  comments: readonly IssueComment[],
  pr: number
): string | undefined => {
  const newest = comments
    .filter((comment) => comment.body.includes(previewMarker))
    .toSorted((one, other) => one.updated_at.localeCompare(other.updated_at))
    .at(-1);

  const builds = [
    ...(newest?.body ?? "").matchAll(
      /\/pr:(?<pr>[0-9]+):(?<commit>[0-9a-f]{7,40})/gu
    ),
  ];

  return builds
    .flatMap((build) =>
      group(build, "pr") === String(pr) ? [group(build, "commit") ?? ""] : []
    )
    .at(0);
};

/**
 * Rewrites the pins of one package.json, as text, so its layout is kept:
 * each pin of main's builds to `commits`, each pull request's build as
 * `decisions` (by its URL) says. Returns the text unchanged when nothing
 * moves.
 */
export const rewriteManifest = async (
  manifestText: string,
  commits: Commits,
  resolveContent: ResolveContent,
  decisions: ReadonlyMap<string, PrDecision> = new Map()
): Promise<string> => {
  const moves = await Promise.all(
    pinsOf(manifestText).map(async (pin) => {
      const commit = commits[pin.upstream];
      const decision = decisions.get(pinUrl(pin));

      if (pin.kind === "pr") {
        return {
          from: pinUrl(pin),
          to: pinUrl(decision?.action === "move" ? decision.to : pin),
        };
      }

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

/** The section of the pull request's body on the pull requests' builds that move. */
const prSection = (entries: readonly PrEntry[]): string => {
  const lines = pendingPrs(entries).map(({ decision, pin }) => {
    const { repository } = sources[pin.upstream];
    const link = `[#${pin.pr}](https://github.com/${repository}/pull/${pin.pr})`;

    return `- \`${pin.name}\`, from ${link}: ${decision.note.replace(`${pin.name}: pull request #${pin.pr} `, "")}`;
  });

  return lines.length === 0
    ? ""
    : `\n## Pull requests' builds\n\n${lines.join("\n")}\n`;
};

/**
 * The pull request's body: each move with the upstream commits it brings,
 * and the pull requests' builds that move.
 */
export const summary = (
  moves: readonly Move[],
  installed: readonly string[],
  prs: readonly PrEntry[] = []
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

  return `Moves the packages built from these repositories to the newest build of their \`main\` (\`scripts/upstream-builds.ts\`). CI says what broke.\n\n${sections.join("\n")}${prSection(prs)}`;
};

/**
 * The commits pinned, the newest served, and the pull requests' builds with
 * what becomes of them.
 */
export interface State {
  readonly pinned: Commits;
  readonly latest: Commits;
  readonly prs: readonly PrEntry[];
}

/** The upstreams whose pins are behind main's newest build. */
export const behind = (
  state: Pick<State, "latest" | "pinned">
): readonly Upstream[] =>
  upstreams.filter((upstream) => {
    const latest = state.latest[upstream];
    const pinned = state.pinned[upstream];

    return latest !== undefined && pinned !== undefined && latest !== pinned;
  });

export interface Arguments {
  readonly check: boolean;
  readonly install: boolean;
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

const decodePull = Schema.decodeUnknownSync(
  Schema.fromJsonString(
    Schema.Struct({
      merge_commit_sha: Schema.NullOr(Schema.String),
      merged: Schema.Boolean,
      state: Schema.Literals(["open", "closed"]),
    })
  )
);

const decodeComments = Schema.decodeUnknownSync(
  Schema.fromJsonString(
    Schema.Array(
      Schema.Struct({ body: Schema.String, updated_at: Schema.String })
    )
  )
);

const decodeCompareStatus = Schema.decodeUnknownSync(
  Schema.fromJsonString(Schema.Struct({ status: Schema.String }))
);

const commentsPage = 100;

/** Every comment on a pull request, a page at a time. */
const pullComments = async (
  repository: string,
  pr: number,
  page = 1
): Promise<readonly IssueComment[]> => {
  const comments = decodeComments(
    await github(
      `https://api.github.com/repos/${repository}/issues/${pr}/comments?per_page=${commentsPage}&page=${page}`
    )
  );

  return comments.length < commentsPage
    ? comments
    : [...comments, ...(await pullComments(repository, pr, page + 1))];
};

/** Whether `commit` holds `ancestor`: it is `ancestor` or comes after it. */
const holds = async (
  repository: string,
  ancestor: string,
  commit: string
): Promise<boolean> => {
  const { status } = decodeCompareStatus(
    await github(
      `https://api.github.com/repos/${repository}/compare/${ancestor}...${commit}`
    )
  );

  return status === "ahead" || status === "identical";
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

/**
 * What becomes of each pull request's build the workspace pins: GitHub says
 * whether its pull request is open or merged and which build it announced
 * last, and the registry whether main's newest build serves the package.
 */
const prEntries = async (
  pins: readonly Pin[],
  latest: Commits
): Promise<readonly PrEntry[]> => {
  const prPins = [
    ...new Map(
      pins.flatMap((pin) => (pin.kind === "pr" ? [[pinUrl(pin), pin]] : []))
    ).values(),
  ];

  return await Promise.all(
    prPins.map(async (pin): Promise<PrEntry> => {
      const { registry, repository } = sources[pin.upstream];

      const pull = decodePull(
        await github(
          `https://api.github.com/repos/${repository}/pulls/${pin.pr}`
        )
      );

      const preview = previewCommit(
        await pullComments(repository, pin.pr),
        pin.pr
      );

      const newest = latest[pin.upstream];

      const mainHasIt =
        pull.merged &&
        newest !== undefined &&
        pull.merge_commit_sha !== null &&
        (await holds(repository, pull.merge_commit_sha, newest)) &&
        (await tagTarget(`${registry}/${pin.name}/${newest}`)) !== undefined;

      const pr = { merged: pull.merged, open: pull.state === "open", preview };

      return {
        decision: decidePr(pin, pr, mainHasIt ? newest : undefined),
        pin,
      };
    })
  );
};

const readState = async (): Promise<State> => {
  const pins = await workspacePins(root);
  const pinned = pinnedCommits(pins);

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

  return {
    latest,
    pinned,
    prs: await prEntries(pins, latest),
  };
};

const describe = (state: State): string =>
  [
    ...upstreams.map(
      (upstream) =>
        `${upstream}: pinned ${state.pinned[upstream] ?? "nothing"}, newest build of main ${state.latest[upstream] ?? "none served"}`
    ),
    ...state.prs.map((entry) => entry.decision.note),
  ].join("\n");

/** What moves: the upstreams behind main, and the pull requests' builds that move. */
const outdated = (state: State): readonly string[] => [
  ...behind(state),
  ...pendingPrs(state.prs).map(
    (entry) => `${entry.pin.name} (pull request #${entry.pin.pr})`
  ),
];

const movePins = async (state: State): Promise<void> => {
  const files = await manifestFiles(root);

  const decisions = new Map(
    state.prs.map((entry) => [pinUrl(entry.pin), entry.decision])
  );

  await Promise.all(
    files.map(async (file) => {
      const absolute = path.join(root, file);
      const before = await readFile(absolute, "utf-8");

      const after = await rewriteManifest(
        before,
        state.latest,
        resolveContent,
        decisions
      );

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

  await writeFile(file, summary(moves, installed, state.prs));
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

  if (options.install) {
    await $`bun install`.cwd(root);
  }

  if (options.summary !== undefined) {
    await writeSummary(state, options.summary);
  }
};

const main = async (): Promise<void> => {
  const options = parseArguments(process.argv.slice(2));

  const state = await readState();
  const served = await awaitedServed(state);

  const late = [
    ...outdated(state),
    ...served.map((awaited) => `${awaited.name} (now served)`),
  ];

  const refused = refusedPrs(state.prs);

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
        : `An update exists for ${late.join(", ")}.\n`
    );

    if (refused.length > 0) {
      process.stderr.write(
        `${refused.map((entry) => entry.decision.note).join("\n")}\n`
      );
      process.exitCode = 1;
    }

    const output = environment.GITHUB_OUTPUT ?? "";

    if (output !== "") {
      await appendFile(output, `update=${late.length > 0}\n`);
    }

    return;
  }

  if (refused.length > 0) {
    throw new Error(refused.map((entry) => entry.decision.note).join("\n"));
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
