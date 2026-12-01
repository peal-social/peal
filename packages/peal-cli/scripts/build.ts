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
import { execFileSync } from "node:child_process";
import { readdirSync, rmSync } from "node:fs";
import path from "node:path";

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

const root = path.join(import.meta.dirname, "..");

const requested = process.argv
  .slice(2)
  .flatMap((argument, index, all) =>
    all[index - 1] === "--target" ? [argument] : []
  );

const unknown = requested.filter((name) => !isTarget(name));

if (unknown.length > 0) {
  throw new Error(
    `Unknown target ${unknown.join(", ")}: ${Object.keys(targets).join(", ")}`
  );
}

const builds = requested.filter(isTarget).map((name) => ({
  outfile: `peal-${name}${name.startsWith("windows") ? ".exe" : ""}`,
  target: [`--target=${targets[name]}`],
}));

for (const { outfile, target } of builds.length === 0
  ? [{ outfile: "peal", target: [] }]
  : builds) {
  execFileSync(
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
    { cwd: root, stdio: "inherit" }
  );
}

// Bun leaves its working copy of the Bun executable
// (`.<hash>-00000000.bun-build`, about 90 MB) in the working directory when
// that executable is read-only, as Homebrew installs it. Remove it, so copies
// neither pile up nor change the inputs Nx hashes.
for (const leftover of readdirSync(root).filter((file) =>
  file.endsWith(".bun-build")
)) {
  rmSync(path.join(root, leftover), { force: true });
}
