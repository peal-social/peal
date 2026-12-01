// The command line's npm package, `@peal-social/cli`: the command on
// Node.js, `src/node.ts` bundled by Bun into one JavaScript file with Effect
// and the domain models' Apis in it, and nothing else to install.
//
//   bun scripts/npm.ts --out <folder> --version <x.y.z>
//
// Writes the package's folder under <out>/@peal-social/cli, ready for
// `npm pack`. The version must be the one package.json carries, which
// `peal --version` prints. npm refuses the bare name `peal`, as too close
// to other packages' names, so the package lives in Peal's organisation
// beside the SDK (`@peal-social/sdk`); its command is `peal`.
import { execFileSync } from "node:child_process";
import { chmodSync, copyFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { parseArgs } from "node:util";

import * as Schema from "effect/Schema";

/** The package people install. */
export const mainPackage = "@peal-social/cli";

/** The oldest Node.js it runs on: `@effect/platform-node`'s own floor. */
export const nodeFloor = ">=22.19.0";

const root = path.join(import.meta.dirname, "..");

const decodeManifest = Schema.decodeUnknownSync(
  Schema.fromJsonString(Schema.Struct({ version: Schema.String }))
);

/** The version packages/peal-cli/package.json carries. */
export const workspaceVersion = (): string =>
  decodeManifest(readFileSync(path.join(root, "package.json"), "utf-8")).version;

/** The package.json npm gets. */
export const mainManifest = (version: string) => ({
  name: mainPackage,
  version,
  description:
    "The command line of Peal, the social media scheduling platform: one subcommand per domain, JSON answers.",
  keywords: ["peal", "cli", "social media", "scheduling"],
  homepage: "https://docs.peal.social/developers/cli",
  bugs: "https://github.com/peal-social/peal/issues",
  license: "Apache-2.0",
  repository: {
    type: "git",
    url: "git+https://github.com/peal-social/peal.git",
    directory: "packages/peal-cli",
  },
  type: "module",
  bin: { peal: "bin/peal.js" },
  files: ["bin/peal.js"],
  engines: { node: nodeFloor },
  publishConfig: { access: "public", provenance: true },
});

const readme = (version: string) => `# @peal-social/cli

The command line of [Peal](https://peal.social), the social media scheduling
platform, version ${version}, on Node.js 22.19 or later.

\`\`\`sh
npx @peal-social/cli --help
npm install --global @peal-social/cli
peal --help
\`\`\`

How to sign in and every command: [docs.peal.social/developers/cli](https://docs.peal.social/developers/cli).
The same command line ships as one executable per system on
[GitHub](https://github.com/peal-social/peal/releases/tag/peal-cli-v${version}),
for Homebrew, Scoop and the install script.

Apache-2.0.
`;

/**
 * Writes the package's folder under `out`: `src/node.ts` bundled for Node.js
 * at bin/peal.js with its shebang, the manifest, the README and the licence.
 * Answers the folder.
 */
export const writePackage = (out: string, version: string) => {
  const current = workspaceVersion();
  if (version !== current) {
    throw new Error(`The package is ${current}, not ${version}: bump packages/peal-cli first`);
  }
  const folder = path.join(out, mainPackage);
  const bin = path.join(folder, "bin", "peal.js");
  mkdirSync(path.dirname(bin), { recursive: true });
  execFileSync(
    "bun",
    [
      "build",
      "--target=node",
      "--format=esm",
      "--minify",
      "--banner",
      "#!/usr/bin/env node",
      "--outfile",
      bin,
      path.join(root, "src", "node.ts"),
    ],
    { cwd: root, stdio: ["ignore", "ignore", "inherit"] }
  );
  chmodSync(bin, 0o755);
  const json = (value: unknown) => `${JSON.stringify(value, null, 2)}\n`;
  writeFileSync(path.join(folder, "package.json"), json(mainManifest(version)));
  writeFileSync(path.join(folder, "README.md"), readme(version));
  copyFileSync(path.join(root, "..", "..", "LICENSE.md"), path.join(folder, "LICENSE.md"));
  return folder;
};

if (import.meta.main === true) {
  const { values } = parseArgs({
    options: {
      out: { type: "string" },
      version: { type: "string" },
    },
  });
  if (values.out === undefined || values.version === undefined) {
    throw new Error("Usage: bun scripts/npm.ts --out <folder> --version <x.y.z>");
  }
  process.stdout.write(`${writePackage(values.out, values.version)}\n`);
}
