import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { connectHostOf } from "./Details.ts";
import { Partner } from "./Partner.aggregate.ts";

/** Lowercase hostname of a partner's custom connect domain (e.g. `connect.example.com`). */
export const ConnectHost = Schema.NonEmptyString.check(Schema.isMaxLength(255)).pipe(
  Schema.brand("ConnectHost"),
);
export type ConnectHost = typeof ConnectHost.Type;

export const ConnectDomainState = Schema.Union([
  Schema.TaggedStruct("Absent", {}),
  Schema.TaggedStruct("Active", {
    partnerId: WorkspaceId,
    origin: Schema.String,
  }),
]);
export type ConnectDomainState = typeof ConnectDomainState.Type;

/**
 * O(1) lookup from a custom connect hostname to the open partner account that
 * registered it, used by the server's on-demand TLS verification endpoint
 * (`GET /api/connect-domains/verify?domain=...`). Internal only.
 */
export class ConnectDomain extends Domain.View(
  "ConnectDomain",
  {
    from: [Partner],
    key: ConnectHost,
    keyOf: {
      PartnerChanged: {
        release: ({ event }) =>
          event.previousConnectOrigin !== undefined &&
          event.previousConnectOrigin !== null &&
          event.previousConnectOrigin !== event.connectOrigin
            ? ConnectHost.make(connectHostOf(event.previousConnectOrigin))
            : undefined,
        claim: ({ event }) =>
          event.connectOrigin !== undefined && event.connectOrigin !== null
            ? ConnectHost.make(connectHostOf(event.connectOrigin))
            : undefined,
      },
      PartnerClosed: ({ event }) =>
        event.previousConnectOrigin !== undefined && event.previousConnectOrigin !== null
          ? ConnectHost.make(connectHostOf(event.previousConnectOrigin))
          : undefined,
    },
    state: ConnectDomainState,
    initial: { _tag: "Absent" },
    evolve: {
      PartnerChanged: {
        release: (state, _, { source }) =>
          state._tag === "Active" && state.partnerId === WorkspaceId.make(source.id)
            ? { _tag: "Absent" as const }
            : state,
        claim: (state, e, { source }) => {
          const partnerId = WorkspaceId.make(source.id);
          if (e.connectOrigin === undefined || e.connectOrigin === null) return state;
          // Never allow another partner to hijack an already-active custom domain.
          if (state._tag === "Active" && state.partnerId !== partnerId) return state;
          return { _tag: "Active" as const, partnerId, origin: e.connectOrigin };
        },
      },
      PartnerClosed: (state, _, { source }) =>
        state._tag === "Active" && state.partnerId === WorkspaceId.make(source.id)
          ? { _tag: "Absent" as const }
          : state,
    },
  },
  {
    description:
      "The open partner account that registered a custom connect hostname, for on-demand TLS verification.",
  },
) {}
