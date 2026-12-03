import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { memberWith } from "peal-domain-shared/Permission";
import { Session } from "peal-domain-shared/Session.middleware";
import { UserId } from "peal-domain-shared/User.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { Network } from "../Network.ts";
import { readAds } from "../Permissions.ts";
import { Connection } from "./Connection.aggregate.ts";

/**
 * One sign-in as the workspace's list shows it: its network, who signed
 * in, whether the network still takes it, and when it was last made.
 * Never its token.
 */
export const SignInListed = Schema.Struct({
  network: Network,
  userId: UserId,
  access: Schema.Literals(["working", "reconnectNeeded"]),
  signedInAt: Schema.DateTimeUtc,
});
export type SignInListed = typeof SignInListed.Type;

/**
 * A workspace's sign-ins to ad networks, by connection id: what its ad
 * accounts are read and spent through. Signing in again renews one, with
 * its time; a refused token marks it for its person.
 */
export class SignIns extends Domain.View(
  "SignIns",
  {
    from: [Connection],
    key: WorkspaceId,
    keyOf: {
      SignedIn: ({ event }) => event.workspaceId,
      ReconnectNeeded: ({ event }) => event.workspaceId,
      SignInRemoved: ({ event }) => event.workspaceId,
    },
    middleware: [Session],
    rejects: [MissingPermission],
    state: Schema.Struct({ signIns: Schema.Record(Schema.String, SignInListed) }),
    initial: { signIns: {} },
    evolve: {
      SignedIn: (v, e, { at, source }) => ({
        signIns: {
          ...v.signIns,
          [source.id]: {
            network: e.network,
            userId: e.userId,
            access: "working" as const,
            signedInAt: at,
          },
        },
      }),
      ReconnectNeeded: (v, _, { source }) => {
        const signIn = v.signIns[source.id];
        return signIn === undefined
          ? v
          : {
              signIns: {
                ...v.signIns,
                [source.id]: { ...signIn, access: "reconnectNeeded" as const },
              },
            };
      },
      SignInRemoved: (v, _, { source }) => ({
        signIns: Object.fromEntries(
          Object.entries(v.signIns).filter(([connectionId]) => connectionId !== source.id),
        ),
      }),
    },
  },
  {
    description:
      "The workspace's sign-ins to ad networks by connection id: each one's network, who signed in, whether the network still takes it, and when it was made. Never a token. Needs ads:read.",
  },
) {}

/** A member of that workspace with ads:read. */
export const SignInsLive = SignIns.toLayer(
  Effect.succeed(
    Effect.fn(function* (request) {
      yield* memberWith(readAds, request.key);
    }),
  ),
);
