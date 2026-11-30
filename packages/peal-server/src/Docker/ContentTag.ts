import { createHash } from "node:crypto";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";

/** Every file under `path` (or `path` itself), sorted, so the hash does not depend on the walk. */
const filesOf = (path: string): ReadonlyArray<string> =>
  statSync(path).isDirectory()
    ? readdirSync(path)
        .toSorted()
        .flatMap((name) => filesOf(join(path, name)))
    : [path];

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
export const contentTag = (...paths: ReadonlyArray<string>): string => {
  const hash = createHash("sha256");
  for (const root of paths) {
    for (const file of filesOf(root)) {
      hash.update(relative(root, file));
      hash.update("\0");
      hash.update(readFileSync(file));
      hash.update("\0");
    }
  }
  return hash.digest("hex").slice(0, 16);
};
