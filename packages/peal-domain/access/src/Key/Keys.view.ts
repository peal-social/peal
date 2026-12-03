import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { memberWith } from "peal-domain-shared/Permission";
import { Session } from "peal-domain-shared/Session.middleware";
import { UserId } from "peal-domain-shared/User.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { readKeys } from "../Grants.ts";
import { Key } from "./Key.aggregate.ts";

/** What a workspace's list shows of one key: never its secret or its digest. */
export const Listed = Schema.Struct({
  name: Schema.String,
  start: Schema.String,
  permissions: Schema.Array(Schema.String),
  makerId: UserId,
  createdAt: Schema.DateTimeUtc,
  expiresAt: Schema.NullOr(Schema.DateTimeUtc),
  revokedAt: Schema.NullOr(Schema.DateTimeUtc),
});
export type Listed = typeof Listed.Type;

/** A workspace's API keys, by key id, revoked ones included. */
export class Keys extends Domain.View(
  "Keys",
  {
    from: [Key],
    key: WorkspaceId,
    keyOf: {
      KeyCreated: ({ event }) => event.workspaceId,
      KeyRevoked: ({ event }) => event.workspaceId,
    },
    middleware: [Session],
    rejects: [MissingPermission],
    state: Schema.Struct({ keys: Schema.Record(Schema.String, Listed) }),
    initial: { keys: {} },
    evolve: {
      KeyCreated: (v, e, { at, source }) => ({
        keys: {
          ...v.keys,
          [source.id]: {
            name: e.name,
            start: e.start,
            permissions: e.permissions,
            makerId: e.makerId,
            createdAt: at,
            expiresAt: e.expiresAt,
            revokedAt: null,
          },
        },
      }),
      KeyRevoked: (v, _, { at, source }) => {
        const key = v.keys[source.id];
        return key === undefined
          ? v
          : { keys: { ...v.keys, [source.id]: { ...key, revokedAt: at } } };
      },
    },
  },
  {
    description:
      "The workspace's API keys by id: each one's name, first characters, permissions, maker, and when it was created, expires and was revoked. Never a key's secret. Needs apiKey:read, which owners and admins hold.",
  },
) {}

/** A member of that workspace with apiKey:read. */
export const KeysLive = Keys.toLayer(
  Effect.succeed(
    Effect.fn(function* (request) {
      yield* memberWith(readKeys, request.key);
    }),
  ),
);
