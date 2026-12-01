// The command line's npm packages, made from a release's executables:
//
//   bun scripts/npm.ts --from <release folder> --launcher <peal.js> --out <folder> --version <x.y.z>
//
// `@peal-social/cli` (`npx @peal-social/cli`, `npm install -g @peal-social/cli`),
// whose command `peal` (npm/Launcher.ts,
// compiled by scripts/npm-launcher.ts into the file `--launcher` names)
// runs the executable of the system it is installed on, which npm takes
// from one of its optional dependencies, `@peal-social/peal-<os>-<arch>`,
// one per executable, each limited to its system by `os`, `cpu` and, on
// Linux, `libc`. Each package's folder is written under <out>/<name>, ready
// for `npm pack`; the executables are the release's, byte for byte, which
// the release folder's SHA256SUMS must name.
import { createHash } from "node:crypto";
import {
  chmodSync,
  copyFileSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";
import { parseArgs } from "node:util";

/** The release's executables, by npm's names for their system. */
export const platforms = [
  { os: "darwin", cpu: "arm64", asset: "peal-darwin-arm64", file: "peal" },
  { os: "darwin", cpu: "x64", asset: "peal-darwin-x64", file: "peal" },
  { os: "linux", cpu: "arm64", asset: "peal-linux-arm64", file: "peal" },
  { os: "linux", cpu: "x64", asset: "peal-linux-x64", file: "peal" },
  { os: "win32", cpu: "x64", asset: "peal-windows-x64.exe", file: "peal.exe" },
] as const;

export type Platform = (typeof platforms)[number];

/**
 * The package people install. npm refuses the bare name `peal`, as too
 * close to other packages' names, so it lives in Peal's organisation, beside
 * the SDK (`@peal-social/sdk`); its command is still `peal`.
 */
export const mainPackage = "@peal-social/cli";

/** A platform's package name. */
export const platformPackage = ({ os, cpu }: Platform) =>
  `@peal-social/peal-${os}-${cpu}`;

const common = {
  homepage: "https://docs.peal.social/developers/cli",
  bugs: "https://github.com/peal-social/peal/issues",
  license: "Apache-2.0",
  repository: {
    type: "git",
    url: "git+https://github.com/peal-social/peal.git",
    directory: "packages/peal-cli",
  },
  publishConfig: { access: "public", provenance: true },
} as const;

/** The package.json of a platform's package. */
export const platformManifest = (platform: Platform, version: string) => ({
  name: platformPackage(platform),
  version,
  description: `The peal command line's executable for ${platform.os} ${platform.cpu}, which the peal package runs.`,
  ...common,
  os: [platform.os],
  cpu: [platform.cpu],
  ...(platform.os === "linux" ? { libc: ["glibc"] } : {}),
  files: [`bin/${platform.file}`],
  preferUnplugged: true,
});

/** The package.json of `@peal-social/cli`, the package people install. */
export const mainManifest = (version: string) => ({
  name: mainPackage,
  version,
  description:
    "The command line of Peal, the social media scheduling platform: one subcommand per domain, JSON answers.",
  keywords: ["peal", "cli", "social media", "scheduling"],
  ...common,
  type: "module",
  bin: { peal: "bin/peal.js" },
  files: ["bin/peal.js"],
  engines: { node: ">=22.19.0" },
  optionalDependencies: Object.fromEntries(
    platforms.map((platform) => [platformPackage(platform), version])
  ),
});

const readme = (version: string) => `# @peal-social/cli

The command line of [Peal](https://peal.social), the social media scheduling
platform, version ${version}.

\`\`\`sh
npx @peal-social/cli --help
npm install --global @peal-social/cli
\`\`\`

npm installs the executable for your system from one of this package's
optional dependencies (\`@peal-social/peal-<os>-<arch>\`): the same file as
the release's on [GitHub](https://github.com/peal-social/peal/releases/tag/peal-cli-v${version}).
How to sign in and every command: [docs.peal.social/developers/cli](https://docs.peal.social/developers/cli).

Apache-2.0.
`;

/** The checksums SHA256SUMS lists, by file name. */
export const readChecksums = (text: string): ReadonlyMap<string, string> =>
  new Map(
    text
      .split("\n")
      .map((line) => line.trim().split(/\s+/u))
      .filter((fields) => fields.length === 2)
      .map(([sum = "", file = ""]) => [file.replace(/^\*/u, ""), sum])
  );

const sha256 = (file: string) =>
  createHash("sha256").update(readFileSync(file)).digest("hex");

/**
 * Writes every package's folder under `out`, from the release folder `from`
 * and the compiled launcher (scripts/npm-launcher.ts).
 */
export const writePackages = (
  from: string,
  launcher: string,
  out: string,
  version: string
) => {
  const checksums = readChecksums(
    readFileSync(path.join(from, "SHA256SUMS"), "utf-8")
  );
  const json = (value: unknown) => `${JSON.stringify(value, null, 2)}\n`;
  const licence = path.join(import.meta.dirname, "..", "..", "..", "LICENSE.md");
  const written: string[] = [];

  for (const platform of platforms) {
    const source = path.join(from, platform.asset);
    const expected = checksums.get(platform.asset);
    if (expected === undefined || sha256(source) !== expected) {
      throw new Error(`${platform.asset} does not match the release's SHA256SUMS`);
    }
    const folder = path.join(out, platformPackage(platform));
    mkdirSync(path.join(folder, "bin"), { recursive: true });
    copyFileSync(source, path.join(folder, "bin", platform.file));
    chmodSync(path.join(folder, "bin", platform.file), 0o755);
    writeFileSync(path.join(folder, "package.json"), json(platformManifest(platform, version)));
    copyFileSync(licence, path.join(folder, "LICENSE.md"));
    written.push(folder);
  }

  const main = path.join(out, mainPackage);
  mkdirSync(path.join(main, "bin"), { recursive: true });
  copyFileSync(launcher, path.join(main, "bin", "peal.js"));
  chmodSync(path.join(main, "bin", "peal.js"), 0o755);
  writeFileSync(path.join(main, "package.json"), json(mainManifest(version)));
  writeFileSync(path.join(main, "README.md"), readme(version));
  copyFileSync(licence, path.join(main, "LICENSE.md"));
  written.push(main);

  return written;
};

if (import.meta.main === true) {
  const { values } = parseArgs({
    options: {
      from: { type: "string" },
      launcher: { type: "string" },
      out: { type: "string" },
      version: { type: "string" },
    },
  });
  if (
    values.from === undefined ||
    values.launcher === undefined ||
    values.out === undefined ||
    values.version === undefined
  ) {
    throw new Error(
      "Usage: bun scripts/npm.ts --from <release folder> --launcher <peal.js> --out <folder> --version <x.y.z>"
    );
  }
  for (const folder of writePackages(values.from, values.launcher, values.out, values.version)) {
    process.stdout.write(`${folder}\n`);
  }
}
