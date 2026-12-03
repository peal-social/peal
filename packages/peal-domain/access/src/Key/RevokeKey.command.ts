import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { Audited } from "peal-domain-shared/Audit.middleware";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { Session } from "peal-domain-shared/Session.middleware";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { KeyDigest } from "./Digest.id.ts";
import { KeyId } from "./Key.id.ts";
import { KeyNotFound } from "./KeyNotFound.rejection.ts";

/** The key no longer works. */
export class KeyRevoked extends Domain.Event("KeyRevoked", {
  workspaceId: WorkspaceId,
  digest: KeyDigest,
}) {}

/** Revoke an API key: it stops working at once. Needs apiKey:delete in its workspace. */
export class RevokeKey extends Domain.Command(
  "RevokeKey",
  {
    middleware: [Session, Audited],
    input: { keyId: KeyId },
    events: [KeyRevoked],
    rejects: [MissingPermission, KeyNotFound],
    reply: { revoked: Schema.Boolean },
  },
  {
    description:
      "Revokes an API key, which stops working on the next request. Needs apiKey:delete in the key's workspace, which owners and admins hold. Revoking a revoked key changes nothing.",
  },
) {}
