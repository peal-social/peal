import { InternalApi as BillingInternalApi } from "peal-domain-billing/InternalApi.api";
import type { WorkspaceId } from "peal-domain-shared/Workspace.id";
import * as Effect from "effect/Effect";

/**
 * The command id of billing a workspace to a customer: one per pair.
 * `AddWorkspace` is a decision, which answers an id sent before with that
 * send's receipt whatever the new send asks: under one id per workspace,
 * the second of two callers enrolling it to different customers would
 * hear that its own customer won. Under one id per pair, the second is
 * decided, and answered `BilledElsewhere` with the customer that pays.
 */
export const enrolId = (workspaceId: WorkspaceId, customerId: string) => `enrol:${workspaceId}:${customerId}`;

/**
 * The customer that pays for a workspace, as billing says (`Payer`). A
 * workspace billed to none yet is opened as its own customer first
 * (`AddWorkspace` to itself, under `enrolId`, so it happens once however
 * many ports ask at once): the workspace's first billing customer, made
 * when a model first claims or counts for it rather than when the access
 * model creates the workspace (see the hosting report). A workspace
 * another customer took meanwhile (a partner's) is that customer's.
 */
export const payerOf = Effect.fn("Peal.payerOf")(function* (workspaceId: WorkspaceId) {
  const billing = yield* BillingInternalApi.Client;
  const known = yield* billing.Payer.get(workspaceId).pipe(Effect.orDie);
  if (known !== null && known.customerId !== null) return known.customerId;
  return yield* billing
    .AddWorkspace({ workspaceId, customerId: workspaceId }, { commandId: enrolId(workspaceId, workspaceId), consistency: "strong" })
    .pipe(
      Effect.as(workspaceId),
      Effect.catchTag("BilledElsewhere", ({ customerId }) => Effect.succeed(customerId)),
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
