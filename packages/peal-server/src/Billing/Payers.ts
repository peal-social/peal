import { InternalApi as BillingInternalApi } from "peal-domain-billing/InternalApi.api";
import type { WorkspaceId } from "peal-domain-shared/Workspace.id";
import * as Effect from "effect/Effect";

/**
 * The customer that pays for a workspace, as billing says (`Payer`). A
 * workspace billed to none yet is opened as its own customer first
 * (`AddWorkspace` to itself, under a command id named after it, so it
 * happens once however many ports ask at once): the workspace's first
 * billing customer, made when a model first claims or counts for it
 * rather than when the access model creates the workspace (see the
 * hosting report). A workspace another customer took meanwhile is that
 * customer's.
 */
export const payerOf = Effect.fn("Peal.payerOf")(function* (workspaceId: WorkspaceId) {
  const billing = yield* BillingInternalApi.Client;
  const known = yield* billing.Payer.get(workspaceId).pipe(Effect.orDie);
  if (known !== null && known.customerId !== null) return known.customerId;
  return yield* billing
    .AddWorkspace({ workspaceId, customerId: workspaceId }, { commandId: `enrol:${workspaceId}`, consistency: "strong" })
    .pipe(
      Effect.as(workspaceId),
      Effect.catchTag("BilledElsewhere", ({ customerId }) => Effect.succeed(customerId)),
      // A partner enrolled it meanwhile under the same id, with its own customer: read who pays.
      Effect.catchTag("CommandIdReused", () =>
        billing.Payer.get(workspaceId).pipe(
          Effect.flatMap((payer) =>
            payer === null || payer.customerId === null ? Effect.die("an enrolled workspace has no payer") : Effect.succeed(payer.customerId),
          ),
        ),
      ),
      Effect.orDie,
    );
});

/** The workspaces a customer pays for; the workspace itself when billing knows none yet. */
export const poolOf = Effect.fn("Peal.poolOf")(function* (workspaceId: WorkspaceId) {
  const billing = yield* BillingInternalApi.Client;
  const customerId = yield* payerOf(workspaceId);
  const pool = yield* billing.Pool.get(customerId).pipe(Effect.orDie);
  const workspaces = pool?.workspaces ?? [];
  return { customerId, workspaces: workspaces.includes(workspaceId) ? workspaces : [...workspaces, workspaceId] };
});
