import type { Input } from "alchemy/Input";
import type * as Output from "alchemy/Output";
import * as Digest from "effect/crypto/Digest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as ChildProcess from "effect/process/ChildProcess";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";
import * as Stream from "effect/Stream";
import { ShippedImage } from "peal-server/Docker/ShippedImage";
import { findRepositoryRoot } from "peal-stacks-topology";

/** The repository's root: the images in `stages/app/docker` build from it (`.dockerignore` there). */
export const repositoryRoot = findRepositoryRoot();

/** What every build from the root reads besides its Dockerfile's `COPY` lines: which files the context leaves out. */
const contextFiles = [".dockerignore"];

/**
 * The paths a Dockerfile copies from the build context: every source of
 * each `COPY` that does not copy from a stage or an image (`--from`), its
 * flags and its destination left out, a line continued with `\` read
 * whole. An `ADD`, or a `COPY` in JSON form, which this reading would get
 * wrong, is refused: a Dockerfile of `packages/peal-docker` uses neither.
 */
export const copiedPaths = (dockerfile: string): ReadonlyArray<string> => {
  const instructions = dockerfile
    .replaceAll(/\\\r?\n/gu, " ")
    .split(/\r?\n/u)
    .map((line) => line.trim())
    .filter((line) => line !== "" && !line.startsWith("#"));
  const paths = new Set<string>();
  for (const instruction of instructions) {
    const [keyword = "", ...words] = instruction.split(/\s+/u);
    const upper = keyword.toUpperCase();
    if (upper === "ADD" || (upper === "COPY" && words[0]?.startsWith("[") === true)) {
      throw new Error(`An image's tag reads only plain COPY lines; refused: ${instruction}`);
    }
    if (upper === "COPY" && !words.some((word) => word.startsWith("--from="))) {
      const sources = words.filter((word) => !word.startsWith("--")).slice(0, -1);
      for (const source of sources) paths.add(source.replace(/\/+$/u, ""));
    }
  }
  return [...paths].toSorted();
};

/**
 * What `git` writes on its standard output, run in `root` with `args`;
 * its error stream goes to the operator's. A run that fails, or exits
 * other than 0, stops the deploy.
 */
export const gitOutput = (args: ReadonlyArray<string>, root: string = repositoryRoot) =>
  Effect.gen(function* () {
    const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
    const child = yield* spawner.spawn(
      ChildProcess.make("git", args, {
        cwd: root,
        stdin: "ignore",
        stdout: "pipe",
        stderr: "inherit",
      }),
    );
    const [stdout, code] = yield* Effect.all(
      [child.stdout.pipe(Stream.decodeText, Stream.mkString), child.exitCode],
      { concurrency: "unbounded" },
    );
    if (code !== 0) return yield* Effect.die(new Error(`git ${args.join(" ")} exited ${code}`));

    return stdout;
  }).pipe(Effect.scoped, Effect.orDie);

/**
 * The paths among `paths` that differ from `HEAD` in the working tree:
 * changed, staged or new, as `git status` lists them (files Git ignores
 * left out).
 */
export const uncommittedPaths = (paths: ReadonlyArray<string>, root: string = repositoryRoot) =>
  gitOutput(["status", "--porcelain=v1", "-z", "--untracked-files=all", "--", ...paths], root).pipe(
    Effect.map((status): ReadonlyArray<string> =>
      status
        .split("\0")
        .filter((entry) => entry.length > 3)
        .map((entry) => entry.slice(3)),
    ),
  );

/**
 * A tag for an image built from parts of the repository: a hash of the
 * committed trees of `paths` (Git's own hashes, `HEAD:<path>`) and of the
 * build arguments. A deploy of the same commit with the same settings
 * builds nothing; one that changes a file under `paths` builds again.
 */
export const treeTag = Effect.fn("treeTag")(function* (
  paths: ReadonlyArray<string>,
  args: Readonly<Record<string, string>>,
  root: string = repositoryRoot,
) {
  const parts: Array<string> = [];
  for (const path of paths) {
    parts.push(`${(yield* gitOutput(["rev-parse", `HEAD:${path}`], root)).trim()}\0`);
  }
  for (const [key, value] of Object.entries(args).toSorted(([a], [b]) => a.localeCompare(b))) {
    parts.push(`${key}=${value}\0`);
  }
  const hex = yield* Effect.flatMap(Digest.Digest, (digest) =>
    digest.digestHex(Digest.sha256, new TextEncoder().encode(parts.join(""))),
  ).pipe(Effect.provide(Digest.layerWebCrypto));

  return hex.slice(0, 16);
});

/**
 * What an image of `packages/peal-docker/<name>.Dockerfile` is built from:
 * the Dockerfile, the context's `.dockerignore` and every path it copies
 * (the root's `package.json`, `bun.lock`, `patches` and
 * `tsconfig.base.json` among them), read from its `COPY` lines so the tag
 * follows the Dockerfile.
 */
export const imageSources = Effect.fn("imageSources")(function* (
  name: string,
  root: string = repositoryRoot,
) {
  const fs = yield* FileSystem.FileSystem;
  const dockerfile = `packages/peal-stacks/stages/app/docker/${name}.Dockerfile`;
  const text = yield* fs.readFileString(`${root}${dockerfile}`).pipe(Effect.orDie);

  const sources: ReadonlyArray<string> = [dockerfile, ...contextFiles, ...copiedPaths(text)];
  return sources;
});

/**
 * An image of `packages/peal-docker/<name>.Dockerfile`, built from the
 * repository's root with `args`, tagged by {@link treeTag} of what it is
 * built from ({@link imageSources}). Built on the deploying machine and
 * sent to a server's engine, never built on a server
 * (`peal-server/Docker/ShippedImage`): compiling the web app, the site, the
 * docs or the blog there takes the memory its running stack needs. Build
 * arguments are not secret: an image's history shows them.
 *
 * A server's stage deploys commits: the tag names `HEAD`'s trees, while
 * the build reads the working tree. A stage whose image sources hold
 * uncommitted changes is refused, rather than shipping them under a tag
 * that says otherwise, or not shipping them at all when the tag is one the
 * server already holds.
 */
export const RepositoryImage = (
  id: string,
  name: string,
  args: Readonly<Record<string, string>> = {},
  // Arguments known only once the deploy runs (another stack's outputs, or
  // per-deploy release labels): given to the build, outside the tag.
  lateArgs: Readonly<Record<string, Input<string>>> = {},
  // Extra `docker build` options (for instance BuildKit `--secret` mounts).
  options?: ReadonlyArray<string>,
  // Prerequisite output that must settle before shipping (e.g. `ServerPrePrune`).
  after?: Output.Output<unknown>,
) =>
  Effect.gen(function* () {
    const sources = yield* imageSources(name);
    const uncommitted = yield* uncommittedPaths(sources);
    if (uncommitted.length > 0) {
      return yield* Effect.die(
        new Error(
          `The ${name} image builds from uncommitted changes (${uncommitted.join(", ")}): commit them, or set them aside, and deploy again.`,
        ),
      );
    }
    return yield* ShippedImage(id, {
      tag: yield* treeTag(sources, args),
      build: {
        context: repositoryRoot,
        dockerfile: `${repositoryRoot}packages/peal-stacks/stages/app/docker/${name}.Dockerfile`,
        args: { ...args, ...lateArgs },
        ...(options === undefined ? {} : { options }),
      },
      ...(after === undefined ? {} : { after }),
    });
  });
