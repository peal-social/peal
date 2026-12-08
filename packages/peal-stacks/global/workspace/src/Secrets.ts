import * as ProtonPass from "@alchemy.run/proton-pass";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Effect from "effect/Effect";

/**
 * The Workspace stack's plain settings as a source of `Config`: the Google
 * Workspace admin the service account impersonates through Domain-Wide
 * Delegation. Not a secret.
 */
export const PlainSettings = ConfigProvider.layerAdd(
  Effect.succeed(
    ConfigProvider.fromEnv({ env: { GOOGLE_WORKSPACE_SUBJECT: "hello@peal.social" } }),
  ),
  { asPrimary: true },
);

/**
 * Where the Workspace stack's secrets are kept: references into the owner's
 * Proton Pass vault "Peal", which Alchemy's Proton Pass provider resolves
 * through `pass-cli` (signed in with `pass-cli login`) into the stack's
 * config and nowhere else. No value here is a secret; a reference names
 * where one is kept (AGENTS.md).
 */
export const ProtonPassSecrets = ProtonPass.SecretReferences({
  references: {
    // GCP service account key JSON with Domain-Wide Delegation enabled for
    // the Admin Directory and Gmail scopes.
    GOOGLE_WORKSPACE_SERVICE_ACCOUNT_JSON:
      "pass://Peal/Workspace stack · peal/GOOGLE_WORKSPACE_SERVICE_ACCOUNT_JSON",
    // The owner's centralized personal address Workspace mail is forwarded to.
    PEAL_OWNER_EMAIL: "pass://Peal/Account stack · peal/PEAL_OWNER_EMAIL",
  },
});
