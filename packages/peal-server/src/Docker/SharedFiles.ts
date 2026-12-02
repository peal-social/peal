import { chmodSync, copyFileSync, mkdirSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";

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
export const sharedFolder = (path: string): string => {
  const made = mkdirSync(path, { recursive: true });
  if (made !== undefined) {
    // Each folder made, from the first one up to `path`.
    for (let folder = path; folder.length >= made.length; folder = dirname(folder)) {
      chmodSync(folder, sharedFolderMode);
      if (folder === made) break;
    }
  }
  chmodSync(path, sharedFolderMode);
  return path;
};

/** A file of `text`, readable by every user. */
export const writeShared = (path: string, text: string): void => {
  writeFileSync(path, text);
  chmodSync(path, sharedFileMode);
};

/** A copy of `from`, readable by every user. */
export const copyShared = (from: string, to: string): void => {
  copyFileSync(from, to);
  chmodSync(to, sharedFileMode);
};
