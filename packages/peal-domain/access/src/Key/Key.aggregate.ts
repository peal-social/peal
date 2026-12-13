import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { memberWith } from "peal-domain-shared/Permission";
import { UserId } from "peal-domain-shared/User.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { deleteKeys } from "../Grants.ts";
import { KeyCreated } from "./CreateKey.command.ts";
import { KeyDigest } from "./Digest.id.ts";
import { KeyId } from "./Key.id.ts";
import { KeyNotFound } from "./KeyNotFound.rejection.ts";
import { RetireKey } from "./RetireKey.command.ts";
import { KeyRevoked, RevokeKey } from "./RevokeKey.command.ts";

const Created = Schema.TaggedStruct("Created", {
  workspaceId: WorkspaceId,
  start: Schema.String,
  digest: KeyDigest,
  makerId: UserId,
  revoked: Schema.Boolean,
});

export const KeyState = Schema.Union([Schema.TaggedStruct("Absent", {}), Created]);
export type KeyState = typeof KeyState.Type;

/**
 * One API key, keyed by its id: its workspace, its digest, who made it and
 * whether it was revoked. `Issuance` creates it with its digest's claim.
 */
export class Key extends Domain.Aggregate(
  "Key",
  {
    id: KeyId,
    state: KeyState,
    initial: { _tag: "Absent" },
    events: [KeyCreated],
    commands: [RevokeKey, RetireKey],
    keyOf: (command) => command.keyId,
    decide: {
      RevokeKey: Effect.fn(function* (s, cmd) {
        if (s._tag === "Absent") return yield* KeyNotFound.make({ keyId: cmd.keyId });
        yield* memberWith(deleteKeys, s.workspaceId);

        return s.revoked ? [] : [KeyRevoked.make({ workspaceId: s.workspaceId, digest: s.digest })];
      }),
      RetireKey: Effect.fn(function* (s, cmd) {
        if (s._tag === "Absent") return yield* KeyNotFound.make({ keyId: cmd.keyId });

        return s.revoked ? [] : [KeyRevoked.make({ workspaceId: s.workspaceId, digest: s.digest })];
      }),
    },
    evolve: {
      KeyCreated: (_, e) => ({
        _tag: "Created" as const,
        workspaceId: e.workspaceId,
        start: e.start,
        digest: e.digest,
        makerId: e.makerId,
        revoked: false,
      }),
      KeyRevoked: (s) => (s._tag === "Created" ? { ...s, revoked: true } : s),
    },
    reply: {
      RevokeKey: (s) => ({ revoked: s._tag === "Created" && s.revoked }),
      RetireKey: (s) => ({ revoked: s._tag === "Created" && s.revoked }),
    },
  },
  { description: "One API key: its workspace, its digest, its maker and whether it was revoked." },
) {}
