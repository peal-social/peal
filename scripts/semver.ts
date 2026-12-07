// Pure semver and CHANGELOG section helpers shared by `scripts/release.ts`
// and `scripts/ci-plan.ts`. Kept dependency-free so `scripts/ci-plan.ts` can
// run on CI before `node_modules` is restored.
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
