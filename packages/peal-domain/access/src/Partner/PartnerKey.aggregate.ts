import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { memberWith } from "peal-domain-shared/Permission";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { managePartner } from "../Grants.ts";
import { KeyDigest } from "../Key/Digest.id.ts";
import { KeyId } from "../Key/Key.id.ts";
import { PartnerKeyCreated } from "./CreatePartnerKey.command.ts";
import { PartnerKeyNotFound } from "./PartnerKeyNotFound.rejection.ts";
import { PartnerKeyRevoked, RevokePartnerKey } from "./RevokePartnerKey.command.ts";

export const PartnerKeyState = Schema.Union([
  Schema.TaggedStruct("Absent", {}),
  Schema.TaggedStruct("Created", {
    workspaceId: WorkspaceId,
    start: Schema.String,
    digest: KeyDigest,
    revoked: Schema.Boolean,
  }),
]);
export type PartnerKeyState = typeof PartnerKeyState.Type;

/**
 * One partner key, keyed by its id: its partner (by home workspace), its
 * digest and whether it was revoked. `PartnerKeyIssuance` creates it with
 * its digest's claim, which API keys share, so no secret names two keys.
 */
export class PartnerKey extends Domain.Aggregate(
  "PartnerKey",
  {
    id: KeyId,
    state: PartnerKeyState,
    initial: { _tag: "Absent" },
    events: [PartnerKeyCreated],
    commands: [RevokePartnerKey],
    keyOf: (command) => command.keyId,
    decide: {
      RevokePartnerKey: Effect.fn(function* (s, cmd) {
        if (s._tag === "Absent") return yield* PartnerKeyNotFound.make({ keyId: cmd.keyId });
        yield* memberWith(managePartner, s.workspaceId);

        return s.revoked
          ? []
          : [PartnerKeyRevoked.make({ workspaceId: s.workspaceId, digest: s.digest })];
      }),
    },
    evolve: {
      PartnerKeyCreated: (_, e) => ({
        _tag: "Created" as const,
        workspaceId: e.workspaceId,
        start: e.start,
        digest: e.digest,
        revoked: false,
      }),
      PartnerKeyRevoked: (s) => (s._tag === "Created" ? { ...s, revoked: true } : s),
    },
    reply: {
      RevokePartnerKey: (s) => ({ revoked: s._tag === "Created" && s.revoked }),
    },
  },
  { description: "One partner key: its partner, its digest and whether it was revoked." },
) {}
