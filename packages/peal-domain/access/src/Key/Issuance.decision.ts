import * as Domain from "@alchemy.run/domain";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import { notHeld } from "peal-domain-shared/Grants";
import { memberWith } from "peal-domain-shared/Permission";
import { createKeys, personOnly } from "../Grants.ts";
import {
  CreateKey,
  DigestClaimed,
  InvalidExpiry,
  KeyCreated,
  KeyTaken,
  maxKeyDays,
  PermissionNotGrantable,
} from "./CreateKey.command.ts";
import { Digest } from "./Digest.aggregate.ts";
import { Key } from "./Key.aggregate.ts";
import { KeyId } from "./Key.id.ts";

// The decision reads one instance of each: its state, as the reply sees it.
const one = <S extends { readonly _tag: string }>(state: S | ReadonlyArray<S>): S | undefined =>
  "_tag" in state ? (state as S) : undefined;

/**
 * Create a key and claim its digest together: both are recorded, or
 * neither. A key holds only what its maker holds now, never what only a
 * person decides, and expires within `maxKeyDays` or never.
 */
export class Issuance extends Domain.Decision(CreateKey, {
  reads: { key: Key, digest: Digest },
  keyOf: (cmd) => ({ key: cmd.keyId, digest: cmd.digest }),
  decide: Effect.fn(function* ({ key, digest }, cmd, { now }) {
    const maker = yield* memberWith(createKeys, cmd.workspaceId);
    const refused = [
      ...notHeld(cmd.permissions, maker.permissions),
      ...cmd.permissions.filter((permission: string) => personOnly.includes(permission)),
    ];
    if (refused.length > 0)
      return yield* PermissionNotGrantable.make({ permissions: [...new Set(refused)] });
    if (
      cmd.expiresAt !== null &&
      (!DateTime.isGreaterThan(cmd.expiresAt, now) ||
        DateTime.isGreaterThan(cmd.expiresAt, DateTime.add(now, { days: maxKeyDays })))
    ) {
      return yield* InvalidExpiry.make({ maxDays: maxKeyDays });
    }
    if (key.state._tag !== "Absent" || digest.state._tag !== "Free") return yield* KeyTaken.make();

    return [
      key.record(
        KeyCreated.make({
          workspaceId: cmd.workspaceId,
          name: cmd.name,
          start: cmd.start,
          digest: cmd.digest,
          permissions: [...new Set<string>(cmd.permissions)].sort(),
          makerId: maker.userId,
          expiresAt: cmd.expiresAt,
        }),
      ),
      digest.record(DigestClaimed.make({ keyId: key.id })),
    ];
  }),
  // The states after the events: the digest names the key, the key its start.
  reply: (states) => {
    const key = one(states.key);
    const digest = one(states.digest);
    return {
      keyId: digest?._tag === "Claimed" ? digest.keyId : KeyId.make("key_unclaimed"),
      start: key?._tag === "Created" ? key.start : "",
    };
  },
}) {}
