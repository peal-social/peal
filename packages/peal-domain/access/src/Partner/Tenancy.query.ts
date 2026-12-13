import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { Partner } from "./Partner.aggregate.ts";

/**
 * A partner account as the server acts for its keys: open in which
 * opening, where its hosted pages may send people back, and the workspaces
 * it owns, each with the partner's own id for it; or not open.
 */
export const Tenant = Schema.Union([
  Schema.TaggedStruct("Open", {
    generation: Schema.Int,
    name: Schema.String,
    logoUrl: Schema.NullOr(Schema.String),
    accentColor: Schema.NullOr(Schema.String),
    returnOrigins: Schema.Array(Schema.String),
    connectOrigin: Schema.String.pipe(Schema.NullOr, Schema.optionalKey),
    customers: Schema.Record(Schema.String, Schema.NullOr(Schema.String)),
  }),
  Schema.TaggedStruct("NotOpen", {}),
]);
export type Tenant = typeof Tenant.Type;

/**
 * Read a partner account by its home workspace, as the session judges a
 * partner key and the partner's routes list its workspaces. Internal: no
 * middleware, so only the in-process InternalApi serves it.
 */
export class Tenancy extends Domain.Query(
  "Tenancy",
  { input: { partnerId: WorkspaceId }, success: Tenant },
  {
    description:
      "A partner account by its home workspace: its opening, return origins and workspaces, or that it is not open.",
  },
) {}

export const TenancyLive = Tenancy.toLayer(
  Effect.gen(function* () {
    const partners = yield* Partner;

    return Effect.fn(function* (input) {
      const state = yield* partners.get(Partner.ref(input.partnerId));

      return state._tag === "Open"
        ? {
            _tag: "Open" as const,
            generation: state.generation,
            name: state.name,
            logoUrl: state.logoUrl,
            accentColor: state.accentColor,
            returnOrigins: state.returnOrigins,
            ...(state.connectOrigin === undefined ? {} : { connectOrigin: state.connectOrigin }),
            customers: state.customers,
          }
        : { _tag: "NotOpen" as const };
    });
  }),
);
