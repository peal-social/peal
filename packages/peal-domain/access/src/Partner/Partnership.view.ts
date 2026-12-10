import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { memberWith } from "peal-domain-shared/Permission";
import { Session } from "peal-domain-shared/Session.middleware";
import { readPartner } from "../Grants.ts";
import { Partner } from "./Partner.aggregate.ts";

/** One workspace the partner owns, as its people see it. */
export const Customer = Schema.Struct({
  name: Schema.String,
  externalId: Schema.NullOr(Schema.String),
  addedAt: Schema.DateTimeUtc,
});
export type Customer = typeof Customer.Type;

export const PartnershipState = Schema.Union([
  Schema.TaggedStruct("Absent", {}),
  Schema.TaggedStruct("Open", {
    name: Schema.String,
    logoUrl: Schema.NullOr(Schema.String),
    accentColor: Schema.NullOr(Schema.String),
    returnOrigins: Schema.Array(Schema.String),
    connectOrigin: Schema.String.pipe(Schema.NullOr, Schema.optionalKey),
    customers: Schema.Record(Schema.String, Customer),
  }),
  Schema.TaggedStruct("Closed", {}),
]);
export type PartnershipState = typeof PartnershipState.Type;

type Open = Extract<PartnershipState, { readonly _tag: "Open" }>;
const whileOpen = (v: PartnershipState, f: (open: Open) => Open): PartnershipState =>
  v._tag === "Open" ? f(v) : v;

/**
 * A workspace's partner account as its people read it: what its customers
 * see of it, where its hosted pages may send them back, and the
 * workspaces it owns by id, each with its name when made and the
 * partner's own id for it. Needs partner:read in that workspace.
 */
export class Partnership extends Domain.View(
  "Partnership",
  {
    from: [Partner],
    key: Partner,
    middleware: [Session],
    rejects: [MissingPermission],
    state: PartnershipState,
    initial: { _tag: "Absent" },
    evolve: {
      PartnerOpened: (_, e) => ({
        _tag: "Open" as const,
        name: e.name,
        logoUrl: null,
        accentColor: null,
        returnOrigins: [],
        customers: {},
      }),
      PartnerChanged: (v, e) =>
        whileOpen(v, (p) => ({
          ...p,
          name: e.name,
          logoUrl: e.logoUrl,
          accentColor: e.accentColor,
          returnOrigins: e.returnOrigins,
          ...(e.connectOrigin === undefined ? {} : { connectOrigin: e.connectOrigin }),
        })),
      PartnerClosed: () => ({ _tag: "Closed" as const }),
      CustomerAdded: (v, e, { at }) =>
        whileOpen(v, (p) => ({
          ...p,
          customers: {
            ...p.customers,
            [e.workspaceId]: { name: e.name, externalId: e.externalId, addedAt: at },
          },
        })),
      CustomerOffboarded: (v, e) =>
        whileOpen(v, (p) => ({
          ...p,
          customers: Object.fromEntries(
            Object.entries(p.customers).filter(([id]) => id !== e.workspaceId),
          ),
        })),
    },
  },
  {
    description:
      "The workspace's partner account, if it has one: its name, logo, accent colour and return origins, and the workspaces it owns by id, each with its name and the partner's own id for it. Needs partner:read, which owners and admins hold.",
  },
) {}

/** A member of that workspace with partner:read. */
export const PartnershipLive = Partnership.toLayer(
  Effect.succeed(
    Effect.fn(function* (request) {
      yield* memberWith(readPartner, request.key.id);
    }),
  ),
);
