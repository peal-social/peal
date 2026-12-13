import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { memberWith } from "peal-domain-shared/Permission";
import { UserId } from "peal-domain-shared/User.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { CurrentModes } from "../CurrentModes.context.ts";
import { reads } from "../Mode.ts";
import { Network } from "../Network.ts";
import { manageAds } from "../Permissions.ts";
import { AdsUnavailable } from "./ConnectAdAccount.command.ts";
import { ConnectionId } from "./Connection.id.ts";
import { RecordSignIn, SignedIn } from "./RecordSignIn.command.ts";
import { ReconnectNeeded, RejectToken } from "./RejectToken.command.ts";
import { RemoveSignIn, SignInRemoved } from "./RemoveSignIn.command.ts";
import { SignInNotFound } from "./SignInNotFound.rejection.ts";

/** A connection: never signed in, or signed in and working or waiting for its person. */
export const ConnectionState = Schema.Union([
  Schema.TaggedStruct("Absent", {}),
  Schema.TaggedStruct("SignedIn", {
    workspaceId: WorkspaceId,
    network: Network,
    userId: UserId,
    access: Schema.Literals(["working", "reconnectNeeded"]),
  }),
]);
export type ConnectionState = typeof ConnectionState.Type;

/**
 * One person's sign-in to one network for one workspace: what its ad
 * accounts are read and spent through. Never the token, which the server's
 * store keeps sealed under the connection's id.
 */
export class Connection extends Domain.Aggregate(
  "Connection",
  {
    id: ConnectionId,
    state: ConnectionState,
    initial: { _tag: "Absent" },
    commands: [RecordSignIn, RejectToken, RemoveSignIn],
    keyOf: (cmd) => cmd.connectionId,
    decide: {
      RecordSignIn: Effect.fn(function* (s, cmd) {
        const modes = yield* CurrentModes;
        if (!reads(modes, cmd.network)) return yield* AdsUnavailable.make({ network: cmd.network });

        if (s._tag === "SignedIn" && s.access === "working") return [];
        return [
          SignedIn.make({ workspaceId: cmd.workspaceId, network: cmd.network, userId: cmd.userId }),
        ];
      }),
      RejectToken: (s) =>
        s._tag === "SignedIn" && s.access === "working"
          ? [ReconnectNeeded.make({ workspaceId: s.workspaceId })]
          : [],
      RemoveSignIn: Effect.fn(function* (s, cmd) {
        if (s._tag !== "SignedIn")
          return yield* SignInNotFound.make({ connectionId: cmd.connectionId });
        yield* memberWith(manageAds, s.workspaceId);

        return [SignInRemoved.make({ workspaceId: s.workspaceId })];
      }),
    },
    evolve: {
      SignedIn: (_, e) => ({
        _tag: "SignedIn" as const,
        workspaceId: e.workspaceId,
        network: e.network,
        userId: e.userId,
        access: "working" as const,
      }),
      ReconnectNeeded: (s) =>
        s._tag === "SignedIn" ? { ...s, access: "reconnectNeeded" as const } : s,
      SignInRemoved: () => ({ _tag: "Absent" as const }),
    },
  },
  {
    description:
      "A person's sign-in to an ad network for a workspace: working, or waiting for them to sign in again.",
  },
) {}
