import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { UserId } from "peal-domain-shared/User.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { KeyDigest } from "./Digest.id.ts";
import { Key } from "./Key.aggregate.ts";
import { KeyId } from "./Key.id.ts";

export const BearerState = Schema.Union([
  Schema.TaggedStruct("Unknown", {}),
  Schema.TaggedStruct("Active", {
    keyId: KeyId,
    workspaceId: WorkspaceId,
    permissions: Schema.Array(Schema.String),
    makerId: UserId,
    expiresAt: Schema.NullOr(Schema.DateTimeUtc),
  }),
  Schema.TaggedStruct("Revoked", {}),
]);
export type BearerState = typeof BearerState.Type;

/**
 * What the server's session reads of a presented key, by its digest: one
 * read, no write. Internal: no middleware, so only the in-process
 * InternalApi serves it. `RevokeKey` is sent strong, so a revoked key fails
 * from the next request.
 */
export class Bearer extends Domain.View(
  "Bearer",
  {
    from: [Key],
    key: KeyDigest,
    keyOf: {
      KeyCreated: ({ event }) => event.digest,
      KeyRevoked: ({ event }) => event.digest,
    },
    state: BearerState,
    initial: { _tag: "Unknown" },
    evolve: {
      KeyCreated: (_, e, { source }) => ({
        _tag: "Active" as const,
        keyId: KeyId.make(source.id),
        workspaceId: e.workspaceId,
        permissions: e.permissions,
        makerId: e.makerId,
        expiresAt: e.expiresAt,
      }),
      KeyRevoked: () => ({ _tag: "Revoked" as const }),
    },
  },
  {
    description:
      "The key a digest belongs to: its workspace, permissions, maker and expiry, or that it was revoked.",
  },
) {}
