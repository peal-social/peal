import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { memberWith } from "peal-domain-shared/Permission";
import { Session } from "peal-domain-shared/Session.middleware";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { readWebhooks } from "../Permissions.ts";
import { Endpoint } from "./Endpoint.aggregate.ts";
import { EndpointNotFound } from "./EndpointNotFound.rejection.ts";

/**
 * How an endpoint stands, beside its listing: since when every attempt to
 * it has failed (null since one went through), and until when the secret
 * it signed with before its last rotation still signs beside the new one
 * (null when it was never rotated). Never a secret's handle.
 */
export const StandingState = Schema.Struct({
  workspaceId: WorkspaceId,
  failingSince: Schema.NullOr(Schema.DateTimeUtc),
  previousSecretExpiresAt: Schema.NullOr(Schema.DateTimeUtc),
});
export type StandingState = typeof StandingState.Type;

const whileKnown = (
  s: StandingState | null,
  f: (known: StandingState) => StandingState,
): StandingState | null => (s === null ? null : f(s));

/** One endpoint's standing, as its workspace's members read it to warn about it. */
export class Standing extends Domain.View(
  "Standing",
  {
    from: [Endpoint],
    key: Endpoint,
    middleware: [Session],
    rejects: [MissingPermission, EndpointNotFound],
    state: Schema.NullOr(StandingState),
    initial: null,
    evolve: {
      EndpointCreated: (_, e) => ({
        workspaceId: e.workspaceId,
        failingSince: null,
        previousSecretExpiresAt: null,
      }),
      EndpointUpdated: (s, e) =>
        whileKnown(s, (known) => ({ ...known, failingSince: e.failingSince })),
      EndpointFailing: (s, e) => whileKnown(s, (known) => ({ ...known, failingSince: e.since })),
      EndpointRecovered: (s) => whileKnown(s, (known) => ({ ...known, failingSince: null })),
      SecretRotated: (s, e) =>
        whileKnown(s, (known) => ({
          ...known,
          previousSecretExpiresAt: e.secret.previous?.until ?? null,
        })),
      EndpointDeleted: () => null,
    },
  },
  {
    description:
      "How an endpoint stands: since when every attempt to it has failed (null since one went through; Peal disables it after five days), and until when its previous secret still signs beside the new one after a rotation. Needs webhooks:read.",
  },
) {}

/** A member of the endpoint's workspace with webhooks:read. */
export const StandingLive = Standing.toLayer(
  Effect.succeed(
    Effect.fn(function* (request, state) {
      if (state === null) return yield* EndpointNotFound.make({ endpointId: request.key.id });
      yield* memberWith(readWebhooks, state.workspaceId);
    }),
  ),
);
