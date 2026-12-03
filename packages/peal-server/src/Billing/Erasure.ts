import * as Effect from "effect/Effect";
import { ContractRequestId } from "peal-domain-billing/Contract/ContractRequest.id";
import { InternalApi as BillingInternalApi } from "peal-domain-billing/InternalApi.api";
import type { WorkspaceId } from "peal-domain-shared/Workspace.id";

/**
 * Billing's step of a workspace's erasure, over billing's in-process
 * internal client, as the system:
 *
 * 1. each contract request tied to the workspace lets its sender go
 *    (`ReleaseSender`, `release:<request>`);
 * 2. the customer the workspace is (a paying workspace's id is its
 *    customer's) is closed (`CloseCustomer`, `erase:<workspace>`): every
 *    subscription the payment provider might still bill is ended there at
 *    once, without proration, by the model's `Closing` policy, which runs
 *    again until the provider answers, and the customer takes no more
 *    orders. A workspace billed to another customer, or never billed,
 *    closes nothing.
 *
 * Every command is named after the request or the workspace, so a step
 * run again acts once. Whether the person agreed to end what still bills
 * is the access model's to ask before the erasure starts.
 */
export const eraseWorkspace = Effect.fn("Peal.billing.eraseWorkspace")(function* (
  workspaceId: WorkspaceId,
) {
  const billing = yield* BillingInternalApi.Client;
  const tied = yield* billing.TiedSenders.get(workspaceId, { atLeast: [] }).pipe(Effect.orDie);
  for (const requestId of tied?.requestIds ?? []) {
    yield* billing
      .ReleaseSender(
        { requestId: ContractRequestId.make(requestId), customerId: workspaceId },
        { commandId: `release:${requestId}` },
      )
      .pipe(Effect.orDie);
  }
  yield* billing
    .CloseCustomer({ customerId: workspaceId }, { commandId: `erase:${workspaceId}` })
    .pipe(Effect.orDie);
});
