import * as ProtonPass from "@alchemy.run/proton-pass";

/**
 * Where the Servers stack's settings from outside Git are kept: references
 * into the owner's Proton Pass vault "Peal", which Alchemy's Proton Pass
 * provider resolves through `pass-cli` (signed in with `pass-cli login`)
 * into the stack's config and nowhere else. No value here is a secret; a
 * reference names where one is kept (AGENTS.md).
 */
export const ProtonPassSecrets = ProtonPass.SecretReferences({
  references: {
    // The administrators' public keys, one per line, which the stack makes
    // `ops`'s authorized keys (any other is revoked) and registers at the
    // hosting provider. Public, kept out of Git; both stages share them.
    PEAL_ADMIN_SSH_PUBLIC_KEYS:
      "pass://Peal/Admin SSH keys · production/PEAL_ADMIN_SSH_PUBLIC_KEYS",
  },
});
