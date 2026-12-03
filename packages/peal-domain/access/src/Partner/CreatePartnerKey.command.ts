import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { Audited } from "peal-domain-shared/Audit.middleware";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { PersonRequired } from "peal-domain-shared/PersonRequired.rejection";
import { Session } from "peal-domain-shared/Session.middleware";
import { UserId } from "peal-domain-shared/User.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import {
  DigestClaimed,
  InvalidExpiry,
  KeyTaken,
  PermissionNotGrantable,
} from "../Key/CreateKey.command.ts";
import { KeyDigest } from "../Key/Digest.id.ts";
import { KeyId } from "../Key/Key.id.ts";
import { PartnerNotFound } from "./PartnerNotFound.rejection.ts";
import { PartnerScope } from "./Scope.ts";

/** The longest name a partner key takes. */
export const maxPartnerKeyNameLength = 80;

/**
 * A partner key was made, for the partner whose home is `workspaceId`, in
 * the account's `generation`, acting with what its maker holds there.
 */
export class PartnerKeyCreated extends Domain.Event("PartnerKeyCreated", {
  workspaceId: WorkspaceId,
  generation: Schema.Int,
  name: Schema.String,
  start: Schema.String,
  digest: KeyDigest,
  scopes: Schema.Array(PartnerScope),
  permissions: Schema.Array(Schema.String),
  makerId: UserId,
  expiresAt: Schema.NullOr(Schema.DateTimeUtc),
}) {}

/**
 * Make a key for the workspace's partner account: what a product's
 * backend acts with, in the workspaces the partner owns and on the
 * partner's own routes. Whoever issues it draws the secret and sends only
 * its SHA-256 and first characters; the secret is shown to the person
 * once. A person in their own session only, with partner:manage. Its
 * scopes say what it may do with those workspaces; its permissions, what
 * it may do in each, out of `partnerKeyPermissions`, each one its maker
 * holds, and on every request no more than its maker then holds.
 * `PartnerKeyIssuance` decides it across the key, its digest and the
 * account.
 */
export class CreatePartnerKey extends Domain.Command(
  "CreatePartnerKey",
  {
    middleware: [Session, Audited],
    input: {
      keyId: KeyId,
      workspaceId: WorkspaceId,
      name: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(maxPartnerKeyNameLength)),
      start: Schema.String,
      digest: KeyDigest,
      scopes: Schema.Array(PartnerScope),
      permissions: Schema.Array(Schema.String),
      expiresAt: Schema.NullOr(Schema.DateTimeUtc),
    },
    events: [PartnerKeyCreated, DigestClaimed],
    rejects: [
      MissingPermission,
      PersonRequired,
      PartnerNotFound,
      PermissionNotGrantable,
      InvalidExpiry,
      KeyTaken,
    ],
    reply: { keyId: KeyId, start: Schema.String },
  },
  {
    description:
      "Makes a key for the workspace's partner account from the SHA-256 of a secret the caller drew: its scopes on the partner's workspaces, and the permissions it holds in each, which its maker holds. Needs partner:manage, in person. On every request it holds no more than its maker then does; it stops when the account closes.",
  },
) {}
