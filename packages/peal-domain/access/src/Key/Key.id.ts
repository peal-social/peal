import * as Schema from "effect/Schema";

/**
 * An API key's id, drawn by whoever issues it: what the audit log names and
 * what revoking takes. Not a secret.
 */
export const KeyId = Schema.String.check(Schema.isPattern(/^key_[A-Za-z0-9_-]{8,64}$/u)).pipe(
  Schema.brand("KeyId"),
);
export type KeyId = typeof KeyId.Type;
