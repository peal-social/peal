// Compiles `peal` into one executable with Bun, minified, with no sourcemap
// beside it (Bun 1.4 writes a compiled executable's map to a file of its
// own, which a release would have to ship):
//
//   bun scripts/build.ts
//     this machine's, at dist/peal (dist/peal.exe on Windows);
//   bun scripts/build.ts --target linux-x64 [--target …]
//     the release's, at dist/peal-<os>-<arch> (.exe for Windows), from any
//     machine. The release workflow builds macOS's on macOS, where Bun signs
//     them, and the others on Linux.
import * as NodeRuntime from "@effect/platform-node/NodeRuntime";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as ChildProcess from "effect/process/ChildProcess";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";
import { ScriptFailed } from "./ScriptFailed.ts";

/** The release's executables, by name, and the Bun target each is built for. */
export const targets = {
  "darwin-arm64": "bun-darwin-arm64",
  "darwin-x64": "bun-darwin-x64",
  "linux-arm64": "bun-linux-arm64",
  "linux-x64": "bun-linux-x64-baseline",
  "windows-x64": "bun-windows-x64-baseline",
} as const;

type Target = keyof typeof targets;

const isTarget = (name: string): name is Target => Object.hasOwn(targets, name);

const requested = process.argv
  .slice(2)
  .flatMap((argument, index, all) => (all[index - 1] === "--target" ? [argument] : []));

Effect.gen(function* () {
  const path = yield* Path.Path;
  const root = path.join(import.meta.dirname, "..");
  const unknown = requested.filter((name) => !isTarget(name));
  if (unknown.length > 0) {
    return yield* ScriptFailed.make({
      message: `Unknown target ${unknown.join(", ")}: ${Object.keys(targets).join(", ")}`,
    });
  }

  const builds = requested.filter(isTarget).map((name) => ({
    outfile: `peal-${name}${name.startsWith("windows") ? ".exe" : ""}`,
    target: [`--target=${targets[name]}`],
  }));

  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  for (const { outfile, target } of builds.length === 0
    ? [{ outfile: "peal", target: [] }]
    : builds) {
    const code = yield* spawner.exitCode(
      ChildProcess.make(
        "bun",
        [
          "build",
          "--compile",
          "--minify",
          ...target,
          "--outfile",
          path.join(root, "dist", outfile),
          path.join(root, "src", "bin.ts"),
        ],
        { cwd: root, stdin: "inherit", stdout: "inherit", stderr: "inherit" },
      ),
    );
    if (code !== 0) return yield* ScriptFailed.make({ message: `bun build exited with ${code}` });
  }

  // Bun leaves its working copy of the Bun executable
  // (`.<hash>-00000000.bun-build`, about 90 MB) in the working directory when
  // that executable is read-only, as Homebrew installs it. Remove it, so copies
  // neither pile up nor change the inputs Nx hashes.
  const fs = yield* FileSystem.FileSystem;
  for (const leftover of (yield* fs.readDirectory(root)).filter((file) =>
    file.endsWith(".bun-build"),
  )) {
    yield* fs.remove(path.join(root, leftover), { force: true });
  }
}).pipe(Effect.provide(NodeServices.layer), NodeRuntime.runMain);
