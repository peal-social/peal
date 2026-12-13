import * as Domain from "@alchemy.run/domain";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import { notHeld } from "peal-domain-shared/Grants";
import { memberInPerson } from "peal-domain-shared/Permission";
import { managePartner } from "../Grants.ts";
import {
  DigestClaimed,
  InvalidExpiry,
  KeyTaken,
  maxKeyDays,
  PermissionNotGrantable,
} from "../Key/CreateKey.command.ts";
import { Digest } from "../Key/Digest.aggregate.ts";
import { KeyId } from "../Key/Key.id.ts";
import { CreatePartnerKey, PartnerKeyCreated } from "./CreatePartnerKey.command.ts";
import { Partner } from "./Partner.aggregate.ts";
import { PartnerKey } from "./PartnerKey.aggregate.ts";
import { PartnerNotFound } from "./PartnerNotFound.rejection.ts";
import { type PartnerScope, partnerKeyPermissions } from "./Scope.ts";

const one = <S extends { readonly _tag: string }>(state: S | ReadonlyArray<S>): S | undefined =>
  "_tag" in state ? (state as S) : undefined;

/**
 * Create a partner key and claim its digest together, in an open account.
 * A key holds only what a partner key may hold (`partnerKeyPermissions`),
 * and of that only what its maker holds now; it expires within
 * `maxKeyDays` or never.
 */
export class PartnerKeyIssuance extends Domain.Decision(CreatePartnerKey, {
  reads: { key: PartnerKey, digest: Digest, partner: Partner },
  keyOf: (cmd) => ({ key: cmd.keyId, digest: cmd.digest, partner: cmd.workspaceId }),
  decide: Effect.fn(function* ({ key, digest, partner }, cmd, { now }) {
    const maker = yield* memberInPerson(managePartner, cmd.workspaceId);
    const p = partner.state;
    if (p._tag !== "Open") return yield* PartnerNotFound.make();
    const refused = [
      ...notHeld(cmd.permissions, maker.permissions),
      ...cmd.permissions.filter(
        (permission: string) => !partnerKeyPermissions.includes(permission),
      ),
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
        PartnerKeyCreated.make({
          workspaceId: cmd.workspaceId,
          generation: p.generation,
          name: cmd.name,
          start: cmd.start,
          digest: cmd.digest,
          scopes: [...new Set<PartnerScope>(cmd.scopes)].sort(),
          permissions: [...new Set<string>(cmd.permissions)].sort(),
          makerId: maker.userId,
          expiresAt: cmd.expiresAt,
        }),
      ),
      digest.record(DigestClaimed.make({ keyId: key.id })),
    ];
  }),
  reply: (states) => {
    const key = one(states.key);
    const digest = one(states.digest);
    return {
      keyId: digest?._tag === "Claimed" ? digest.keyId : KeyId.make("key_unclaimed"),
      start: key?._tag === "Created" ? key.start : "",
    };
  },
}) {}
