import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { Audited } from "peal-domain-shared/Audit.middleware";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { Session } from "peal-domain-shared/Session.middleware";
import { UserId } from "peal-domain-shared/User.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { KeyDigest } from "./Digest.id.ts";
import { KeyId } from "./Key.id.ts";

/** How long an API key may last, at most. */
export const maxKeyDays = 365;

/** A key never holds more than its maker, nor what only a person decides. */
export class PermissionNotGrantable extends Domain.Rejection(
  "PermissionNotGrantable",
  { permissions: Schema.Array(Schema.String) },
  {
    httpApiStatus: 403,
    description:
      "An API key cannot hold these permissions: you do not hold them, or only a person in their own session may use them.",
  },
) {}

/** The expiry is past, or further than a key may last. */
export class InvalidExpiry extends Domain.Rejection(
  "InvalidExpiry",
  { maxDays: Schema.Int },
  {
    httpApiStatus: 400,
    description: "An API key expires in the future, within the number of days given.",
  },
) {}

/** Another key has this id, or this digest: draw again. */
export class KeyTaken extends Domain.Rejection(
  "KeyTaken",
  {},
  { httpApiStatus: 409, description: "Another API key has this id or this secret. Draw another." },
) {}

/** An API key was created for a workspace, acting for the member who made it. */
export class KeyCreated extends Domain.Event("KeyCreated", {
  workspaceId: WorkspaceId,
  name: Schema.String,
  start: Schema.String,
  digest: KeyDigest,
  permissions: Schema.Array(Schema.String),
  makerId: UserId,
  expiresAt: Schema.NullOr(Schema.DateTimeUtc),
}) {}

/** The digest now belongs to a key. */
export class DigestClaimed extends Domain.Event("DigestClaimed", { keyId: KeyId }) {}

/**
 * Create an API key for a workspace. Whoever issues it draws the secret
 * and sends only its SHA-256 (`digest`) and first characters (`start`):
 * the secret is shown to the person once, by the issuer, and the model
 * never holds it. Needs apiKey:create; the key holds only permissions its
 * maker holds, never what only a person decides, and on every request no
 * more than its maker then holds. `Issuance` decides it across the key and
 * its digest.
 */
export class CreateKey extends Domain.Command(
  "CreateKey",
  {
    middleware: [Session, Audited],
    input: {
      keyId: KeyId,
      workspaceId: WorkspaceId,
      name: Schema.NonEmptyString,
      start: Schema.String,
      digest: KeyDigest,
      permissions: Schema.Array(Schema.String),
      expiresAt: Schema.NullOr(Schema.DateTimeUtc),
    },
    events: [KeyCreated, DigestClaimed],
    rejects: [MissingPermission, PermissionNotGrantable, InvalidExpiry, KeyTaken],
    reply: { keyId: KeyId, start: Schema.String },
  },
  {
    description:
      "Creates an API key for the workspace from the SHA-256 of a secret the caller drew. Needs apiKey:create, which owners and admins hold. The key holds the permissions listed, each one its maker holds, and expires within 365 days or never. On every request it holds no more than its maker then does.",
  },
) {}
