import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { UserId } from "peal-domain-shared/User.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { KeyDigest } from "../Key/Digest.id.ts";
import { KeyId } from "../Key/Key.id.ts";
import { PartnerKey } from "./PartnerKey.aggregate.ts";
import { PartnerScope } from "./Scope.ts";

export const PartnerBearerState = Schema.Union([
  Schema.TaggedStruct("Unknown", {}),
  Schema.TaggedStruct("Active", {
    keyId: KeyId,
    partnerId: WorkspaceId,
    generation: Schema.Int,
    scopes: Schema.Array(PartnerScope),
    permissions: Schema.Array(Schema.String),
    makerId: UserId,
    expiresAt: Schema.NullOr(Schema.DateTimeUtc),
  }),
  Schema.TaggedStruct("Revoked", {}),
]);
export type PartnerBearerState = typeof PartnerBearerState.Type;

/**
 * What the server's session reads of a presented partner key, by its
 * digest: its partner, the opening it was made in, its scopes and
 * permissions, its maker and expiry. Internal: no middleware, so only the
 * in-process InternalApi serves it. Whether the account is still open in
 * that opening is `Tenancy`'s to say.
 */
export class PartnerBearer extends Domain.View(
  "PartnerBearer",
  {
    from: [PartnerKey],
    key: KeyDigest,
    keyOf: {
      PartnerKeyCreated: ({ event }) => event.digest,
      PartnerKeyRevoked: ({ event }) => event.digest,
    },
    state: PartnerBearerState,
    initial: { _tag: "Unknown" },
    evolve: {
      PartnerKeyCreated: (_, e, { source }) => ({
        _tag: "Active" as const,
        keyId: KeyId.make(source.id),
        partnerId: e.workspaceId,
        generation: e.generation,
        scopes: e.scopes,
        permissions: e.permissions,
        makerId: e.makerId,
        expiresAt: e.expiresAt,
      }),
      PartnerKeyRevoked: () => ({ _tag: "Revoked" as const }),
    },
  },
  {
    description:
      "The partner key a digest belongs to: its partner, opening, scopes, permissions, maker and expiry, or that it was revoked.",
  },
) {}
