import * as NodePath from "@effect/platform-node/NodePath";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";

/**
 * Files a deploy writes on the deploying machine for an image to copy:
 * the collector's configuration, the door's Caddyfile, a Dockerfile. An
 * image's `COPY` keeps a file's mode, and a service that runs as its own
 * user (the collector; Grafana, when the stack ran one) cannot read one
 * only its owner may. A file's mode at
 * creation is the operator's umask's: production's cutover deploy ran
 * under `umask 077`, wrote Grafana's data sources 600, and Grafana
 * crash-looped on "permission denied" (2026-12-01). So each is given its
 * mode explicitly, whatever the umask: folders 755, files 644. Nothing
 * here is a secret: a secret goes in a service's environment, never in an
 * image.
 */
export const sharedFolderMode = 0o755;
export const sharedFileMode = 0o644;

/** A folder and the folders above it that this makes, readable by every user. */
export const sharedFolder = Effect.fn("sharedFolder")(
  function* (path: string) {
    const fs = yield* FileSystem.FileSystem;
    const { dirname } = yield* Path.Path;
    // The folders missing before the call, from `path` up: the ones it makes.
    const missing: Array<string> = [];
    for (
      let folder = path;
      dirname(folder) !== folder && !(yield* fs.exists(folder));
      folder = dirname(folder)
    )
      missing.push(folder);
    yield* fs.makeDirectory(path, { recursive: true });
    for (const folder of missing) yield* fs.chmod(folder, sharedFolderMode);
    yield* fs.chmod(path, sharedFolderMode);

    return path;
  },
  Effect.provide(NodePath.layer),
  Effect.orDie,
);

/** A file of `text`, readable by every user. */
export const writeShared = Effect.fn("writeShared")(function* (path: string, text: string) {
  const fs = yield* FileSystem.FileSystem;
  yield* fs.writeFileString(path, text);
  yield* fs.chmod(path, sharedFileMode);
}, Effect.orDie);

/** A copy of `from`, readable by every user. */
export const copyShared = Effect.fn("copyShared")(function* (from: string, to: string) {
  const fs = yield* FileSystem.FileSystem;
  yield* fs.copyFile(from, to);
  yield* fs.chmod(to, sharedFileMode);
}, Effect.orDie);
