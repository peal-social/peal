// The `peal` npm package's command: it runs the executable of this system,
// which npm installs from one of the package's optional dependencies,
// @peal-social/peal-<os>-<arch> (the release's own executable, unchanged),
// and passes on its arguments, its input and output, and its exit code.
// `scripts/npm-launcher.ts` compiles it, with Effect, into the package's
// bin/peal.js; nothing else of the workspace ships in it.
import { createRequire } from "node:module";
import path from "node:path";

import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import { ChildProcess } from "effect/process";
import { ChildProcessSpawner } from "effect/process/ChildProcessSpawner";

import { LaunchError } from "./LaunchError.ts";

/** The executable's file name in each platform package, by `<os>-<arch>`. */
export const executables: Readonly<Record<string, string>> = {
  "darwin-arm64": "peal",
  "darwin-x64": "peal",
  "linux-arm64": "peal",
  "linux-x64": "peal",
  "win32-x64": "peal.exe",
};

/** Where the other ways to install it are. */
export const installDocs = "https://docs.peal.social/developers/cli#install";

/**
 * The executable for `platform` (`<os>-<arch>`), found from `resolve`, which
 * answers a package's `package.json` path as `require.resolve` does.
 */
export const locate = (
  platform: string,
  resolve: (request: string) => string
): Effect.Effect<string, LaunchError> =>
  Effect.gen(function* () {
    const name = Option.fromNullishOr(executables[platform]);
    if (Option.isNone(name)) {
      return yield* new LaunchError({
        message: `no executable for ${platform}; the releases have macOS, Linux and Windows ones, x64 and arm64.`,
      });
    }
    const manifest = yield* Effect.try({
      try: () => resolve(`@peal-social/peal-${platform}/package.json`),
      catch: () =>
        new LaunchError({
          message: `@peal-social/peal-${platform}, which holds the executable for this system, is not installed: install peal again without --omit=optional or --no-optional.`,
        }),
    });
    return path.join(path.dirname(manifest), "bin", name.value);
  });

/**
 * Runs `executable` with `args`, sharing this process's input and output,
 * and answers its exit code.
 */
export const run = (executable: string, args: ReadonlyArray<string>) =>
  Effect.gen(function* () {
    const spawner = yield* ChildProcessSpawner;
    const handle = yield* spawner.spawn(
      ChildProcess.make(executable, [...args], {
        stdin: "inherit",
        stdout: "inherit",
        stderr: "inherit",
      })
    );
    return Number(yield* handle.exitCode);
  }).pipe(
    Effect.scoped,
    Effect.mapError(
      (error) =>
        new LaunchError({
          message: `could not run ${executable}: ${error.message}`,
        })
    )
  );

/**
 * The command: the executable of this system, run with this process's
 * arguments. It answers the exit code: the executable's, or 1 after saying
 * on stderr what failed and where else to install it.
 */
export const launch = Effect.gen(function* () {
  const { platform, args, resolve } = yield* Effect.sync(() => ({
    platform: `${process.platform}-${process.arch}`,
    args: process.argv.slice(2),
    resolve: createRequire(import.meta.url).resolve,
  }));
  const executable = yield* locate(platform, resolve);
  return yield* run(executable, args);
}).pipe(
  Effect.catchTag("LaunchError", (error) =>
    Effect.sync(() => {
      process.stderr.write(`peal: ${error.message}\nOther ways to install it: ${installDocs}\n`);
      return 1;
    })
  )
);
