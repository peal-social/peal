import * as NodePath from "@effect/platform-node/NodePath";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import type { PlatformError } from "effect/PlatformError";
import * as Hashes from "../Hashes.ts";

/** Every file under `path` (or `path` itself), sorted, so the hash does not depend on the walk. */
const filesOf = (
  path: string,
): Effect.Effect<ReadonlyArray<string>, PlatformError, FileSystem.FileSystem | Path.Path> =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const { join } = yield* Path.Path;
    const info = yield* fs.stat(path);
    if (info.type !== "Directory") return [path];
    const names = (yield* fs.readDirectory(path)).toSorted();
    const nested = yield* Effect.forEach(names, (name) => filesOf(join(path, name)), {
      concurrency: 1,
    });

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
    const { relative } = yield* Path.Path;
    const encoder = new TextEncoder();
    const separator = encoder.encode("\0");
    // Every path and content, each followed by a NUL, hashed as one run of bytes.
    const parts: Array<Uint8Array> = [];
    for (const root of paths) {
      for (const file of yield* filesOf(root)) {
        parts.push(
          encoder.encode(relative(root, file)),
          separator,
          yield* fs.readFile(file),
          separator,
        );
      }
    }

    const bytes = new Uint8Array(parts.reduce((total, part) => total + part.byteLength, 0));
    let offset = 0;
    for (const part of parts) {
      bytes.set(part, offset);
      offset += part.byteLength;
    }
    return (yield* Hashes.sha256Hex(bytes)).slice(0, 16);
  }).pipe(Effect.provide(NodePath.layer), Effect.orDie);
