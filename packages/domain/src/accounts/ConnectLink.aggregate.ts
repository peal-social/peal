import * as Domain from "@alchemy.run/domain";
import { ConnectLinkId, WorkspaceId } from "@peal/shared/Ids";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import { requireHumanOwner } from "../shared/Authorization.ts";
import { CurrentActor } from "../shared/CurrentActor.context.ts";
import { Forbidden } from "../shared/Rejections.ts";
import { IssuedShareLink, requireShareLinkExpiry } from "../shared/ShareLink.ts";
import {
  AllowedAdNetworks,
  AllowedPlatforms,
  ConnectLinkAlreadyExists,
  ConnectLinkCreated,
  ConnectLinkExhausted,
  ConnectLinkExpired,
  ConnectLinkLabel,
  ConnectLinkNotFound,
  ConnectLinkRevoked,
  ConnectLinkRevokedError,
  ConnectLinkUsed,
  ConnectTokenDigest,
  CreateConnectLink,
  InvalidConnectToken,
  RecordConnectLinkUse,
  RevokeConnectLink,
} from "./ConnectLink.command.ts";

export const matchesConnectToken = (
  expectedDigest: Redacted.Redacted<string>,
  cmdTokenDigest: string,
  visitorTokenDigest: string | null,
): boolean => {
  const expected = Redacted.value(expectedDigest);

  return (
    cmdTokenDigest === expected && (visitorTokenDigest === null || visitorTokenDigest === expected)
  );
};

export const ConnectLinkState = Schema.Union([
  Schema.TaggedStruct("Absent", {}),
  Schema.TaggedStruct("Open", {
    allowedAdNetworks: AllowedAdNetworks,
    allowedPlatforms: AllowedPlatforms,
    connectLinkId: ConnectLinkId,
    expiresAt: Schema.DateTimeUtc,
    label: ConnectLinkLabel,
    maxUses: Schema.Int,
    tokenDigest: ConnectTokenDigest,
    uses: Schema.Int,
    workspaceId: WorkspaceId,
  }),
  Schema.TaggedStruct("Revoked", {
    workspaceId: WorkspaceId,
  }),
]);
export type ConnectLinkState = typeof ConnectLinkState.Type;

/** `WorkspaceConnections` lists what every link allows, so a request can't repeat a network. */
export const eachOnce = <Name extends string>(names: readonly Name[]): readonly Name[] => [
  ...new Set(names),
];

export class ConnectLink extends Domain.Aggregate("ConnectLink", {
  commands: [CreateConnectLink, RecordConnectLinkUse, RevokeConnectLink],
  decide: {
    CreateConnectLink: Effect.fn(function* (state, cmd) {
      const actor = yield* requireHumanOwner(cmd.workspaceId, "create a client connect link");

      if (
        actor._tag === "Member" &&
        actor.entitlements !== undefined &&
        !actor.entitlements.clientConnectLinksIncluded
      ) {
        return yield* new Forbidden({
          reason: "Client connect links require the Agency plan or higher (or self-hosted mode).",
        });
      }

      if (state._tag !== "Absent") {
        return yield* new ConnectLinkAlreadyExists();
      }

      yield* requireShareLinkExpiry(cmd.expiresAt);
      const link = yield* IssuedShareLink;

      return [
        new ConnectLinkCreated({
          allowedAdNetworks: eachOnce(cmd.allowedAdNetworks),
          allowedPlatforms: eachOnce(cmd.allowedPlatforms),
          connectLinkId: cmd.connectLinkId,
          expiresAt: cmd.expiresAt,
          label: cmd.label,
          maxUses: cmd.maxUses,
          tokenDigest: Redacted.make(link.digest),
          workspaceId: cmd.workspaceId,
        }),
      ];
    }),
    RecordConnectLinkUse: Effect.fn(function* (state, cmd) {
      const actor = yield* CurrentActor;

      if (actor._tag !== "Visitor" && actor._tag !== "System") {
        return yield* new Forbidden({
          reason: "Only a visitor or system may redeem connect links.",
        });
      }

      if (state._tag === "Absent") {
        return yield* new ConnectLinkNotFound();
      }

      if (state._tag === "Revoked") {
        return yield* new ConnectLinkRevokedError();
      }

      if (
        !matchesConnectToken(
          state.tokenDigest,
          cmd.tokenDigest,
          actor._tag === "Visitor" ? actor.tokenDigest : null,
        )
      ) {
        return yield* new InvalidConnectToken();
      }

      const now = yield* DateTime.now;

      if (DateTime.isGreaterThanOrEqualTo(now, state.expiresAt)) {
        return yield* new ConnectLinkExpired();
      }

      if (state.uses >= state.maxUses) {
        return yield* new ConnectLinkExhausted();
      }

      return [
        new ConnectLinkUsed({
          connectedLabel: cmd.connectedLabel,
          connectLinkId: cmd.connectLinkId,
          usesAfter: state.uses + 1,
          workspaceId: state.workspaceId,
        }),
      ];
    }),
    RevokeConnectLink: Effect.fn(function* (state, cmd) {
      yield* requireHumanOwner(cmd.workspaceId, "revoke a client connect link");

      if (state._tag === "Absent" || state.workspaceId !== cmd.workspaceId) {
        return yield* new ConnectLinkNotFound();
      }

      if (state._tag === "Revoked") {
        return [];
      }

      return [
        new ConnectLinkRevoked({
          connectLinkId: cmd.connectLinkId,
          workspaceId: cmd.workspaceId,
        }),
      ];
    }),
  },
  evolve: {
    ConnectLinkCreated: (_, event) => ({
      _tag: "Open" as const,
      allowedAdNetworks: event.allowedAdNetworks,
      allowedPlatforms: event.allowedPlatforms,
      connectLinkId: event.connectLinkId,
      expiresAt: event.expiresAt,
      label: event.label,
      maxUses: event.maxUses,
      tokenDigest: event.tokenDigest,
      uses: 0,
      workspaceId: event.workspaceId,
    }),
    ConnectLinkRevoked: (_, event) => ({
      _tag: "Revoked" as const,
      workspaceId: event.workspaceId,
    }),
    ConnectLinkUsed: (state, event) =>
      state._tag === "Open" ? { ...state, uses: event.usesAfter } : state,
  },
  id: ConnectLinkId,
  initial: { _tag: "Absent" },
  invariants: {
    UsesNeverExceedMaxUses: (state) => state._tag !== "Open" || state.uses <= state.maxUses,
  },
  keyOf: (cmd) => cmd.connectLinkId,
  reply: {
    CreateConnectLink: (state) => ({
      connectLinkId: state._tag === "Open" ? state.connectLinkId : ConnectLinkId.make("absent"),
    }),
  },
  state: ConnectLinkState,
  transitions: {
    RevokedLinkStaysRevoked: ({ after, before }) =>
      before._tag !== "Revoked" || after._tag === "Revoked",
  },
}) {}
