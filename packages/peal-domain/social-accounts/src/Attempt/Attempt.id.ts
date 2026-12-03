import * as Schema from "effect/Schema";

/**
 * A sign-in in progress, as the platform's callback names it: the SHA-256
 * (hex) of the `state` the server drew and sent to the platform. The state
 * itself, and the PKCE verifier or the client's saved state that go with
 * it, stay with the server (the verifier in the `Tokens` store, encrypted).
 */
export const AttemptId = Schema.String.check(Schema.isPattern(/^[0-9a-f]{64}$/u)).pipe(
  Schema.brand("AttemptId"),
);
export type AttemptId = typeof AttemptId.Type;
