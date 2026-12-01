import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";
import * as Output from "alchemy/Output";
import * as Effect from "effect/Effect";
import { ShippedImage } from "peal-server/Docker/ShippedImage";

/** The repository's root: the images of `packages/peal-docker` build from it (`.dockerignore` there). */
export const repositoryRoot = fileURLToPath(new URL("../../../../", import.meta.url));

/**
 * A tag for an image built from parts of the repository: a hash of the
 * committed trees of `paths` (Git's own hashes, `HEAD:<path>`) and of the
 * build arguments. A deploy of the same commit with the same settings
 * builds nothing; one that changes a file under `paths` builds again.
 * Uncommitted changes do not move it: a server's stage deploys commits.
 */
export const treeTag = (paths: ReadonlyArray<string>, args: Readonly<Record<string, string>>): string => {
  const hash = createHash("sha256");
  for (const path of paths) {
    hash.update(execFileSync("git", ["rev-parse", `HEAD:${path}`], { cwd: repositoryRoot, encoding: "utf8" }).trim());
    hash.update("\0");
  }
  for (const [key, value] of Object.entries(args).toSorted(([a], [b]) => a.localeCompare(b))) {
    hash.update(`${key}=${value}\0`);
  }
  return hash.digest("hex").slice(0, 16);
};

/**
 * An image of `packages/peal-docker/<name>.Dockerfile`, built from the
 * repository's root with `args`, tagged by {@link treeTag} of the packages
 * it is built from. Built on the deploying machine and sent to a server's
 * engine, never built on a server (`peal-server/Docker/ShippedImage`):
 * compiling the web app, the site, the docs or the blog there takes the
 * memory its running stack needs. Build arguments are not secret: an
 * image's history shows them.
 */
export const RepositoryImage = (
  id: string,
  name: string,
  paths: ReadonlyArray<string>,
  args: Readonly<Record<string, string>> = {},
  // Arguments known only once the deploy runs (another stack's outputs):
  // given to the build, outside the tag.
  lateArgs: Readonly<Record<string, Output.Output<string>>> = {},
) =>
  Effect.gen(function* () {
    return yield* ShippedImage(id, {
      tag: treeTag([`packages/peal-docker/${name}.Dockerfile`, ...paths], args),
      build: {
        context: repositoryRoot,
        dockerfile: `${repositoryRoot}packages/peal-docker/${name}.Dockerfile`,
        args: { ...args, ...lateArgs } as Record<string, string>,
      },
    });
  });
