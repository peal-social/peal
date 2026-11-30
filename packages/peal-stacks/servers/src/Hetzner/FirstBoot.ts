import { readFileSync } from "node:fs";

/** The sandbox server's first-boot script, with the keys' line to fill. */
export const firstBootTemplate = readFileSync(new URL("first-boot.yaml", import.meta.url), "utf8");

/** The line of `first-boot.yaml` that the administrators' keys replace. */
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

/** The first-boot script for these administrators' keys. */
export const firstBoot = (keys: ReadonlyArray<string>): string =>
  firstBootTemplate.replace(keysLine, keys.map((key) => `      - "${key}"`).join("\n"));
