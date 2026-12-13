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
import { parseArgs } from "node:util";
import * as NodeRuntime from "@effect/platform-node/NodeRuntime";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as Console from "effect/Console";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as ChildProcess from "effect/process/ChildProcess";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";
import * as Schema from "effect/Schema";
import { ScriptFailed } from "./ScriptFailed.ts";

/** The package people install. */
export const mainPackage = "@peal-social/cli";

/** The oldest Node.js it runs on: `@effect/platform-node`'s own floor. */
export const nodeFloor = ">=22.19.0";

/** The package's folder, packages/peal-cli, and the `Path` service to join under it. */
const located = Effect.gen(function* () {
  const path = yield* Path.Path;

  return { path, root: path.join(import.meta.dirname, "..") };
});

const decodeManifest = Schema.decodeUnknownEffect(
  Schema.fromJsonString(Schema.Struct({ version: Schema.String })),
);

/** The version packages/peal-cli/package.json carries. */
export const workspaceVersion = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const { path, root } = yield* located;
  const rawManifest = yield* fs.readFileString(path.join(root, "package.json"));
  const manifest = yield* decodeManifest(rawManifest);

  return manifest.version;
});

/** The package.json npm gets. */
export const mainManifest = (version: string) => ({
  name: mainPackage,
  version,
  description:
    "Official CLI for Peal, the open-source social media scheduling and unified API platform: one subcommand per domain, structured JSON output.",
  keywords: [
    "peal",
    "cli",
    "social-media",
    "social-media-api",
    "social-media-scheduling",
    "scheduling",
    "automation",
    "ai-agents",
    "mcp",
  ],
  homepage: "https://peal.social/cli/",
  bugs: "https://github.com/peal-social/peal/issues",
  license: "AGPL-3.0-only",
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

How to sign in and every command: [peal.social/cli](https://peal.social/cli/) and [docs.peal.social/peal-api/cli](https://docs.peal.social/peal-api/cli).
Works with Peal Cloud (first 2 connected accounts free, see [peal.social/pricing](https://peal.social/pricing/)) or any self-hosted Peal server.
Also pair with [AI agents & MCP](https://peal.social/agents/) and the [2026 Platform Specs & Limits Reference](https://peal.social/platform-specs/).
The same command line ships as one executable per system on
[GitHub](https://github.com/peal-social/peal/releases/tag/peal-cli-v${version}),
for Homebrew, Scoop and the install script.

AGPL-3.0-only, in LICENSE.md.
`;

/**
 * Writes the package's folder under `out`: `src/node.ts` bundled for Node.js
 * at bin/peal.js with its shebang, the manifest, the README and the licence.
 * Answers the folder.
 */
export const writePackage = (out: string, version: string) =>
  Effect.gen(function* () {
    const current = yield* workspaceVersion;
    if (version !== current) {
      return yield* ScriptFailed.make({
        message: `The package is ${current}, not ${version}: bump packages/peal-cli first`,
      });
    }
    const fs = yield* FileSystem.FileSystem;
    const { path, root } = yield* located;
    const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
    const folder = path.join(out, mainPackage);
    const bin = path.join(folder, "bin", "peal.js");
    yield* fs.makeDirectory(path.dirname(bin), { recursive: true });
    const built = yield* spawner.exitCode(
      ChildProcess.make(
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
        { cwd: root, stdin: "ignore", stdout: "ignore", stderr: "inherit" },
      ),
    );
    if (built !== 0) {
      return yield* ScriptFailed.make({ message: `bun build exited with ${built}` });
    }
    yield* fs.chmod(bin, 0o755);
    const json = (value: ReturnType<typeof mainManifest>) => `${JSON.stringify(value, null, 2)}\n`;
    yield* fs.writeFileString(path.join(folder, "package.json"), json(mainManifest(version)));
    yield* fs.writeFileString(path.join(folder, "README.md"), readme(version));
    yield* fs.copyFile(path.join(root, "..", "..", "LICENSE.md"), path.join(folder, "LICENSE.md"));

    return folder;
  });

if (import.meta.main === true) {
  const { values } = parseArgs({
    options: {
      out: { type: "string" },
      version: { type: "string" },
    },
  });
  const { out, version } = values;
  (out === undefined || version === undefined
    ? Effect.fail(
        ScriptFailed.make({
          message: "Usage: bun scripts/npm.ts --out <folder> --version <x.y.z>",
        }),
      )
    : writePackage(out, version).pipe(Effect.flatMap(Console.log))
  ).pipe(Effect.provide(NodeServices.layer), NodeRuntime.runMain);
}
