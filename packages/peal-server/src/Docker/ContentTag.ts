import { createHash } from "node:crypto";
import { join, relative } from "node:path";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import type { PlatformError } from "effect/PlatformError";

/** Every file under `path` (or `path` itself), sorted, so the hash does not depend on the walk. */
const filesOf = (
  path: string,
): Effect.Effect<ReadonlyArray<string>, PlatformError, FileSystem.FileSystem> =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const info = yield* fs.stat(path);
    if (info.type !== "Directory") return [path];
    const names = (yield* fs.readDirectory(path)).toSorted();
    const nested = yield* Effect.forEach(names, (name) => filesOf(join(path, name)));
    return nested.flat();
  });

/**
 * A tag for an image built from these files: the first 16 hex characters of
 * a hash of their paths and contents. A service given `name:tag` rolls over
 * when a file changes, and a deploy that changes none leaves it alone.
 *
 * A `Docker.Image` passed to a service as the resource would roll it by its
 * image id, but the service is then updated, its tasks restarted, on every
 * deploy; and a fixed tag (`latest`) never rolls it at all. The tag carries
 * the change instead.
 */
export const contentTag = (
  ...paths: ReadonlyArray<string>
): Effect.Effect<string, never, FileSystem.FileSystem> =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const hash = createHash("sha256");
    for (const root of paths) {
      for (const file of yield* filesOf(root)) {
        hash.update(relative(root, file));
        hash.update("\0");
        hash.update(yield* fs.readFile(file));
        hash.update("\0");
      }
    }
    return hash.digest("hex").slice(0, 16);
  }).pipe(Effect.orDie);
