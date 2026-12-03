import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { memberWith } from "peal-domain-shared/Permission";
import { Session } from "peal-domain-shared/Session.middleware";
import { UserId } from "peal-domain-shared/User.id";
import { readPartner } from "../Grants.ts";
import { Partner } from "./Partner.aggregate.ts";
import { PartnerKey } from "./PartnerKey.aggregate.ts";
import { PartnerScope } from "./Scope.ts";

/** What the list shows of one partner key: never its secret or its digest. */
export const ListedPartnerKey = Schema.Struct({
  name: Schema.String,
  start: Schema.String,
  scopes: Schema.Array(PartnerScope),
  permissions: Schema.Array(Schema.String),
  makerId: UserId,
  createdAt: Schema.DateTimeUtc,
  expiresAt: Schema.NullOr(Schema.DateTimeUtc),
  revokedAt: Schema.NullOr(Schema.DateTimeUtc),
});
export type ListedPartnerKey = typeof ListedPartnerKey.Type;

/**
 * A partner account's keys, by key id, revoked ones included, of its
 * current opening: closing the account empties the list, as its keys no
 * longer work. Needs partner:read in its home workspace.
 */
export class PartnerKeys extends Domain.View(
  "PartnerKeys",
  {
    from: [Partner, PartnerKey],
    key: Partner,
    keyOf: {
      PartnerKeyCreated: ({ event }) => Partner.ref(event.workspaceId),
      PartnerKeyRevoked: ({ event }) => Partner.ref(event.workspaceId),
    },
    middleware: [Session],
    rejects: [MissingPermission],
    state: Schema.Struct({ keys: Schema.Record(Schema.String, ListedPartnerKey) }),
    initial: { keys: {} },
    evolve: {
      PartnerClosed: () => ({ keys: {} }),
      PartnerKeyCreated: (v, e, { at, source }) => ({
        keys: {
          ...v.keys,
          [source.id]: {
            name: e.name,
            start: e.start,
            scopes: e.scopes,
            permissions: e.permissions,
            makerId: e.makerId,
            createdAt: at,
            expiresAt: e.expiresAt,
            revokedAt: null,
          },
        },
      }),
      PartnerKeyRevoked: (v, _, { at, source }) => {
        const key = v.keys[source.id];
        return key === undefined
          ? v
          : { keys: { ...v.keys, [source.id]: { ...key, revokedAt: at } } };
      },
    },
  },
  {
    description:
      "The keys of the workspace's partner account, by id: each one's name, first characters, scopes, permissions, maker, and when it was created, expires and was revoked. Never a key's secret. Needs partner:read.",
  },
) {}

/** A member of the home workspace with partner:read. */
export const PartnerKeysLive = PartnerKeys.toLayer(
  Effect.succeed(
    Effect.fn(function* (request) {
      yield* memberWith(readPartner, request.key.id);
    }),
  ),
);
