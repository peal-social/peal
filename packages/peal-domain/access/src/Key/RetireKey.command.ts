import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { KeyId } from "./Key.id.ts";
import { KeyNotFound } from "./KeyNotFound.rejection.ts";
import { KeyRevoked } from "./RevokeKey.command.ts";

/**
 * Revoke a key whose maker no longer stands behind it: they left the
 * workspace, or their account is banned or closed. Internal: the server's
 * session sends it the first time such a key is presented, as it refuses
 * the request; it has no middleware, so only the in-process InternalApi
 * serves it.
 */
export class RetireKey extends Domain.Command(
  "RetireKey",
  {
    input: { keyId: KeyId },
    events: [KeyRevoked],
    rejects: [KeyNotFound],
    reply: { revoked: Schema.Boolean },
  },
  { description: "Revokes an API key whose maker left its workspace or lost their account." },
) {}
