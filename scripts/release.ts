// Releases the packages Peal publishes on their own, each with its own
// version and changelog, independent of the app's: the TypeScript SDK
// (`peal-sdk`, on npm as `@peal-social/sdk`), the command line (`peal-cli`, as binaries on a
// GitHub release), the n8n node (`peal-n8n`, on npm as
// `@peal-social/n8n-nodes-peal`), and the agent skills / plugin manifests
// (`peal-skills`, published to ClawHub and the Official MCP Registry). Nothing
// is pushed to main from a workflow: a version is chosen in a pull request,
// which merges through the queue like any other, and the release workflow
// (.github/workflows/release.yml) publishes on main what has no release yet.
//
//   bun scripts/release.ts version <peal-sdk|peal-cli|peal-n8n|peal-skills> <patch|minor|major|x.y.z>
//     writes the new version to the package's manifest (and any mirrored
//     plugin/registry manifests), and its entry, the commits that touched the
//     package since its last release, at the top of its CHANGELOG.md, to edit
//     before the pull request;
//   bun scripts/release.ts plan
//     says which packages carry a version without a release tag on origin
//     (`<package>-v<version>`); in GitHub Actions it writes
//     `<package>=true|false` and `<package>-version=<version>` to
//     GITHUB_OUTPUT. It fails while a version has no changelog entry;
//   bun scripts/release.ts notes <peal-sdk|peal-cli|peal-n8n|peal-skills>
//     prints the changelog entry of the package's version: the release's
//     notes.
import { appendFile, readFile, writeFile } from "node:fs/promises";
import path from "node:path";

import { $ } from "bun";
import { Schema } from "effect";

/** A package released on its own, with the folder that holds it. */
export interface Releasable {
  readonly name: "peal-sdk" | "peal-cli" | "peal-n8n" | "peal-skills";
  readonly directory: string;
  readonly manifest?: string;
  readonly mirrorJsonManifests?: readonly string[];
  readonly mirrorFrontmatter?: readonly string[];
  readonly syncWellKnownSkills?: boolean;
}

export const releasables: readonly Releasable[] = [
  { directory: "packages/peal-sdk", name: "peal-sdk" },
  { directory: "packages/peal-cli", name: "peal-cli" },
  { directory: "packages/peal-n8n", name: "peal-n8n" },
  {
    directory: "packages/peal-skills",
    manifest: "plugin.json",
    mirrorFrontmatter: ["skills/peal/SKILL.md"],
    mirrorJsonManifests: [
      ".claude-plugin/plugin.json",
      ".cursor-plugin/plugin.json",
      ".codex-plugin/plugin.json",
      "server.json",
    ],
    name: "peal-skills",
    syncWellKnownSkills: true,
  },
];

export const releasableNamed = (name: string): Releasable => {
  const found = releasables.find((releasable) => releasable.name === name);

  if (found === undefined) {
    throw new Error(
      `"${name}" is not released on its own: peal-sdk, peal-cli, peal-n8n or peal-skills`
    );
  }

  return found;
};

/** The tag, and the GitHub release, of a package's version. */
export const tagOf = (name: string, version: string): string =>
  `${name}-v${version}`;

const versionPattern = /^(?<major>\d+)\.(?<minor>\d+)\.(?<patch>\d+)$/u;

const partsOf = (version: string): readonly [number, number, number] => {
  const groups = versionPattern.exec(version)?.groups;

  if (groups === undefined) {
    throw new Error(`${version} is not x.y.z`);
  }

  return [
    Number(groups["major"]),
    Number(groups["minor"]),
    Number(groups["patch"]),
  ];
};

const newer = (
  next: readonly [number, number, number],
  current: readonly [number, number, number]
): boolean => {
  for (const index of [0, 1, 2] as const) {
    if (next[index] !== current[index]) {
      return next[index] > current[index];
    }
  }

  return false;
};

/** The version `spec` (`patch`, `minor`, `major` or `x.y.z`) gives after `current`. */
export const nextVersion = (current: string, spec: string): string => {
  const [major, minor, patch] = partsOf(current);

  if (spec === "patch") {
    return `${major}.${minor}.${patch + 1}`;
  }

  if (spec === "minor") {
    return `${major}.${minor + 1}.0`;
  }

  if (spec === "major") {
    return `${major + 1}.0.0`;
  }

  if (!versionPattern.test(spec)) {
    throw new Error(
      `Cannot release ${spec}: give patch, minor, major or x.y.z`
    );
  }

  if (!newer(partsOf(spec), [major, minor, patch])) {
    throw new Error(`${spec} is not newer than ${current}`);
  }

  return spec;
};

const headingOf = (version: string): string => `## ${version}`;

/** The entry of `version` in a changelog, without its heading, if it has one. */
export const sectionOf = (
  changelog: string,
  version: string
): string | undefined => {
  const lines = changelog.split("\n");
  const start = lines.indexOf(headingOf(version));

  if (start === -1) {
    return undefined;
  }

  const rest = lines.slice(start + 1);
  const end = rest.findIndex((line) => line.startsWith("## "));

  return (end === -1 ? rest : rest.slice(0, end)).join("\n").trim();
};

/** The changelog with an entry for `version` above the newest one. */
export const withSection = (
  changelog: string,
  version: string,
  lines: readonly string[]
): string => {
  if (sectionOf(changelog, version) !== undefined) {
    throw new Error(`The changelog has an entry for ${version} already`);
  }

  const entry = `${headingOf(version)}\n\n${lines.join("\n")}\n`;
  const newest = changelog.search(/^## /mu);

  return newest === -1
    ? `${changelog.trimEnd()}\n\n${entry}`
    : `${changelog.slice(0, newest)}${entry}\n${changelog.slice(newest)}`;
};

const order = (subject: string): number => {
  if (/^feat(?:\(|!|:)/u.test(subject)) {
    return 0;
  }

  return /^fix(?:\(|!|:)/u.test(subject) ? 1 : 2;
};

/** A changelog entry's lines from commit subjects: features, fixes, then the rest. */
export const changesFrom = (subjects: readonly string[]): readonly string[] =>
  subjects.length === 0
    ? ["- No change but the version."]
    : subjects
        .map((subject, index) => ({ index, subject }))
        .toSorted(
          (left, right) =>
            order(left.subject) - order(right.subject) ||
            left.index - right.index
        )
        .map(({ subject }) => `- ${subject}`);

/** The packages whose version has no release tag yet. */
export const pending = (
  packages: readonly { readonly name: string; readonly version: string }[],
  tags: ReadonlySet<string>
): readonly string[] =>
  packages.flatMap(({ name, version }) =>
    tags.has(tagOf(name, version)) ? [] : [name]
  );

export type ReleaseArguments =
  | { readonly command: "plan" }
  | { readonly command: "notes"; readonly name: Releasable["name"] }
  | {
      readonly command: "version";
      readonly name: Releasable["name"];
      readonly spec: string;
    };

const usage =
  "Usage: bun scripts/release.ts version <package> <patch|minor|major|x.y.z> | plan | notes <package>";

export const parseReleaseArguments = (
  argv: readonly string[]
): ReleaseArguments => {
  const [command, name, spec] = argv;

  if (command === "plan" && argv.length === 1) {
    return { command };
  }

  if (command === "notes" && name !== undefined && argv.length === 2) {
    return { command, name: releasableNamed(name).name };
  }

  if (
    command === "version" &&
    name !== undefined &&
    spec !== undefined &&
    argv.length === 3
  ) {
    return { command, name: releasableNamed(name).name, spec };
  }

  throw new Error(usage);
};

const root = path.resolve(import.meta.dirname, "..");

const decodeManifest = Schema.decodeUnknownSync(
  Schema.fromJsonString(Schema.Struct({ version: Schema.String }))
);

const decodeEnvironment = Schema.decodeUnknownSync(
  Schema.Struct({ GITHUB_OUTPUT: Schema.optional(Schema.String) })
);

const manifestPath = (releasable: Releasable): string =>
  path.join(root, releasable.directory, releasable.manifest ?? "package.json");

const changelogPath = (releasable: Releasable): string =>
  path.join(root, releasable.directory, "CHANGELOG.md");

const versionOf = async (releasable: Releasable): Promise<string> =>
  decodeManifest(await readFile(manifestPath(releasable), "utf-8")).version;

/** The release tags origin has, so a plan reads the truth, not a local clone. */
const releaseTags = async (): Promise<ReadonlySet<string>> => {
  const listing =
    await $`git ls-remote --tags --refs origin ${"refs/tags/peal-*"}`
      .cwd(root)
      .text();

  return new Set(
    listing
      .split("\n")
      .map((line) => line.split("refs/tags/")[1]?.trim() ?? "")
      .filter((tag) => tag !== "")
  );
};

const plan = async (): Promise<void> => {
  const packages = await Promise.all(
    releasables.map(async (releasable) => ({
      changelog: await readFile(changelogPath(releasable), "utf-8"),
      name: releasable.name,
      version: await versionOf(releasable),
    }))
  );

  const missing = packages.filter(
    ({ changelog, version }) => sectionOf(changelog, version) === undefined
  );

  if (missing.length > 0) {
    throw new Error(
      missing
        .map(
          ({ name, version }) =>
            `${name} ${version} has no entry in its CHANGELOG.md`
        )
        .join("\n")
    );
  }

  const due = new Set(pending(packages, await releaseTags()));

  const lines = packages.flatMap(({ name, version }) => [
    `${name}=${due.has(name)}`,
    `${name}-version=${version}`,
  ]);

  process.stdout.write(`${lines.join("\n")}\n`);

  const output = decodeEnvironment(process.env).GITHUB_OUTPUT ?? "";

  if (output !== "") {
    await appendFile(output, `${lines.join("\n")}\n`);
  }
};

const notes = async (releasable: Releasable): Promise<void> => {
  const version = await versionOf(releasable);

  const entry = sectionOf(
    await readFile(changelogPath(releasable), "utf-8"),
    version
  );

  if (entry === undefined) {
    throw new Error(`${releasable.name} ${version} has no changelog entry`);
  }

  process.stdout.write(`${entry}\n`);
};

/** The subjects of the commits that touched the package since `tag`, oldest first. */
const subjectsSince = async (
  releasable: Releasable,
  tag: string
): Promise<readonly string[]> => {
  const known = await $`git tag --list ${tag}`.cwd(root).text();
  const range = known.trim() === "" ? [] : [`${tag}..HEAD`];

  const log =
    await $`git log --reverse --no-merges --format=%s ${range} -- ${releasable.directory}`
      .cwd(root)
      .text();

  return log.split("\n").filter((subject) => subject.trim() !== "");
};

const version = async (releasable: Releasable, spec: string): Promise<void> => {
  const current = await versionOf(releasable);
  const next = nextVersion(current, spec);
  const manifest = await readFile(manifestPath(releasable), "utf-8");

  await writeFile(
    manifestPath(releasable),
    manifest.replace(`"version": "${current}"`, `"version": "${next}"`)
  );

  await Promise.all(
    (releasable.mirrorJsonManifests ?? []).map(async (relative) => {
      const file = path.join(root, releasable.directory, relative);
      const text = await readFile(file, "utf-8");

      await writeFile(
        file,
        text.replace(`"version": "${current}"`, `"version": "${next}"`)
      );
    })
  );

  await Promise.all(
    (releasable.mirrorFrontmatter ?? []).map(async (relative) => {
      const file = path.join(root, releasable.directory, relative);
      const text = await readFile(file, "utf-8");

      await writeFile(
        file,
        text.replace(`version: "${current}"`, `version: "${next}"`)
      );
    })
  );

  if (releasable.syncWellKnownSkills === true) {
    const syncScript = path.join(
      root,
      "packages",
      "peal-site",
      "src",
      "write-agent-skills.ts"
    );

    await $`bun ${syncScript}`.cwd(root);
  }

  const subjects = await subjectsSince(
    releasable,
    tagOf(releasable.name, current)
  );

  const changelog = await readFile(changelogPath(releasable), "utf-8");

  await writeFile(
    changelogPath(releasable),
    withSection(changelog, next, changesFrom(subjects))
  );

  process.stdout.write(
    `${releasable.name} ${current} -> ${next}: edit ${path.join(releasable.directory, "CHANGELOG.md")} for its readers, then open the pull request.\n`
  );
};

const main = async (): Promise<void> => {
  const parsed = parseReleaseArguments(process.argv.slice(2));

  if (parsed.command === "plan") {
    await plan();

    return;
  }

  if (parsed.command === "notes") {
    await notes(releasableNamed(parsed.name));

    return;
  }

  await version(releasableNamed(parsed.name), parsed.spec);
};

if (import.meta.main) {
  await main();
}
