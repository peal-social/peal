import { readFileSync } from "node:fs";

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

/** A revision's script, with the keys' line to fill. */
export const firstBootTemplate = (revision: FirstBootRevision): string =>
  readFileSync(new URL(firstBootRevisions[revision], import.meta.url), "utf8");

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
  if (keys.length === 0) throw new Error("PEAL_ADMIN_SSH_PUBLIC_KEYS names no key: the server would let no one in.");
  return keys;
};

/** A revision's first-boot script for these administrators' keys. */
export const firstBoot = (keys: ReadonlyArray<string>, revision: FirstBootRevision = "next"): string =>
  firstBootTemplate(revision).replace(keysLine, keys.map((key) => `      - "${key}"`).join("\n"));
