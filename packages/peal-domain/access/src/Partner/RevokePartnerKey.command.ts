import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { Audited } from "peal-domain-shared/Audit.middleware";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { Session } from "peal-domain-shared/Session.middleware";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { KeyDigest } from "../Key/Digest.id.ts";
import { KeyId } from "../Key/Key.id.ts";
import { PartnerKeyNotFound } from "./PartnerKeyNotFound.rejection.ts";

/** The partner key no longer works. */
export class PartnerKeyRevoked extends Domain.Event("PartnerKeyRevoked", {
  workspaceId: WorkspaceId,
  digest: KeyDigest,
}) {}

/** Revoke a partner key: it stops working at once. Needs partner:manage in the partner's home workspace. */
export class RevokePartnerKey extends Domain.Command(
  "RevokePartnerKey",
  {
    middleware: [Session, Audited],
    input: { keyId: KeyId },
    events: [PartnerKeyRevoked],
    rejects: [MissingPermission, PartnerKeyNotFound],
    reply: { revoked: Schema.Boolean },
  },
  {
    description:
      "Revokes a partner key, which stops working on the next request. Needs partner:manage in the partner's home workspace. Revoking a revoked key changes nothing.",
  },
) {}
