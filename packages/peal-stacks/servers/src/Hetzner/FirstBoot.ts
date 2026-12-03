import { fileURLToPath } from "node:url";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import { dockerPackageSpecs, forRelease, type HostFile, sharedFiles } from "../Host/Baseline.ts";

/**
 * The first-boot scripts a server is built with, by revision: `next`
 * (`first-boot.yaml`) is what the next build runs, and each dated one is
 * the script, byte for byte, a running server was built or adopted with
 * (`first-boot.<date>.yaml`). A server's settings name its revision
 * (`HetznerSettings.firstBoot`).
 *
 * Alchemy's Hetzner provider replaces a server whose `userData` differs
 * from the one its state holds (cloud-init runs once), and has no way to
 * keep a property out of its diff. So a running server keeps sending the
 * script it was built with, and a change to `first-boot.yaml` plans no
 * replacement; the rebuild that takes it is the settings' move to `next`
 * (AGENTS.md, "What a first boot cannot keep up"). A dated file is never
 * edited: its bytes are what the state compares.
 */
export const firstBootRevisions = {
  next: "first-boot.yaml",
  "2026-11-30": "first-boot.2026-11-30.yaml",
} as const;

export type FirstBootRevision = keyof typeof firstBootRevisions;

/** Where a revision's script, with the keys' line to fill, is kept. */
export const firstBootFile = (revision: FirstBootRevision): string =>
  fileURLToPath(new URL(firstBootRevisions[revision], import.meta.url));

/**
 * A revision's script, with the keys' line to fill: a file of the stack's
 * own, missing only from a broken checkout.
 */
export const firstBootTemplate = Effect.fn("firstBootTemplate")(function* (
  revision: FirstBootRevision,
) {
  const fs = yield* FileSystem.FileSystem;
  return yield* fs.readFileString(firstBootFile(revision));
}, Effect.orDie);

/** The line of the script that the administrators' keys replace. */
const keysLine = /^\{\{ADMIN_SSH_PUBLIC_KEYS\}\}$/m;

/**
 * The public keys of `PEAL_ADMIN_SSH_PUBLIC_KEYS`, one per line, as the
 * script's `ssh_authorized_keys` list. A key holds no quote or line break;
 * one that does is refused rather than written into the YAML.
 */
export const publicKeysOf = (setting: string): ReadonlyArray<string> => {
  const keys = setting
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line !== "");
  for (const key of keys) {
    if (!/^(ssh-ed25519|ecdsa-sha2-nistp256|ssh-rsa) [A-Za-z0-9+/=]+( [^"\\]*)?$/.test(key)) {
      throw new Error("PEAL_ADMIN_SSH_PUBLIC_KEYS holds a line that is not an OpenSSH public key.");
    }
  }
  if (keys.length === 0)
    throw new Error("PEAL_ADMIN_SSH_PUBLIC_KEYS names no key: the server would let no one in.");
  return keys;
};

/** The system the first boot's image runs: Docker's pins name its release. */
export const firstBootRelease = { version: "24.04", codename: "noble" } as const;

/** A file as a `write_files` entry of the script, its content a literal block. */
export const writeFileEntry = (file: HostFile): string =>
  [
    `  - path: ${file.path}`,
    `    permissions: "0${file.mode}"`,
    ...(file.owner === "root" && file.group === "root"
      ? []
      : [`    owner: "${file.owner}:${file.group}"`]),
    "    content: |",
    ...forRelease(file, firstBootRelease)
      .replace(/\n$/u, "")
      .split("\n")
      .map((line) => (line === "" ? "" : `      ${line}`)),
  ].join("\n");

/**
 * A revision's first-boot script for these administrators' keys. The next
 * one takes the files every server holds and Docker's pinned packages
 * from the baseline (`src/Host/Baseline.ts`), which production's
 * configuration applies too; a dated one holds them written out, as built.
 */
export const firstBoot = (keys: ReadonlyArray<string>, revision: FirstBootRevision = "next") =>
  firstBootTemplate(revision).pipe(Effect.map((template) => filledFirstBoot(template, keys)));

/** A first-boot template (`firstBootTemplate`) filled for these administrators' keys. */
export const filledFirstBoot = (template: string, keys: ReadonlyArray<string>): string =>
  template
    // Replacers, never replacement strings, in which `$` would be read as a pattern.
    .replace(keysLine, () => keys.map((key) => `      - "${key}"`).join("\n"))
    .replace(/^\{\{BASELINE_FILES\}\}$/mu, () => sharedFiles.map(writeFileEntry).join("\n"))
    .replace("{{DOCKER_PACKAGES}}", () =>
      dockerPackageSpecs(`~ubuntu.${firstBootRelease.version}~${firstBootRelease.codename}`).join(
        " ",
      ),
    );
