import { RuntimeContext } from "alchemy";
import * as Effect from "effect/Effect";
import { InternalApi as AccessInternalApi } from "peal-domain-access/InternalApi.api";
import { Holders } from "peal-domain-billing/Contract/Holders.external";
import { manageBilling } from "peal-domain-billing/Grants";
import { UserId } from "peal-domain-shared/User.id";
import { AuthHandle } from "../Auth/AuthHandle.ts";
import { roleTable } from "../Auth/Roles.ts";

/**
 * Billing's `Holders`, over sign-in and the access model: the account a
 * form's address signs in to, as Better Auth finds it, then the workspaces
 * the access model says it belongs to with a role that holds
 * billing:manage. None for an address no account signs in to. What it
 * finds is never answered to the form's sender.
 */
export const HoldersLive = Holders.toLayer(
  Effect.gen(function* () {
    const handle = yield* AuthHandle;
    const access = yield* AccessInternalApi.Client;

    return {
      managedBy: ({ email }) =>
        Effect.gen(function* () {
          const auth = yield* handle.auth;
          const instance = yield* auth.auth;
          const context = yield* Effect.promise(() => instance.$context);
          const found = yield* Effect.promise(() =>
            context.internalAdapter.findUserByEmail(email.toLowerCase()),
          );
          if (found === null || found === undefined) return { workspaceIds: [] };
          const { workspaces } = yield* access
            .WorkspacesOf({ userId: UserId.make(found.user.id) })
            .pipe(Effect.orDie);

          return {
            workspaceIds: workspaces
              .filter(({ role }) =>
                (roleTable[role] as ReadonlyArray<string>).includes(manageBilling),
              )
              .map(({ workspaceId }) => workspaceId),
          };
        }).pipe(Effect.provide(RuntimeContext.phantom), Effect.scoped),
    };
  }),
);
