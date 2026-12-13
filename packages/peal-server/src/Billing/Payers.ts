import type * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import { InternalApi as BillingInternalApi } from "peal-domain-billing/InternalApi.api";
import type { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { Partners } from "./Partners.ts";

/** What `payerOf` reads with: billing's internal client, and whose customer a workspace is (`Partners`). */
export type PayerClients = Domain.Api.ClientKey<"billing-internal"> | Partners;

/**
 * The command id of billing a workspace to a customer: one per pair.
 * `AddWorkspace` is a decision, which answers an id sent before with that
 * send's receipt whatever the new send asks: under one id per workspace,
 * the second of two callers enrolling it to different customers would
 * hear that its own customer won. Under one id per pair, the second is
 * decided, and answered `BilledElsewhere` with the customer that pays.
 */
export const enrolId = (workspaceId: WorkspaceId, customerId: WorkspaceId) =>
  `enrol:${workspaceId}:${customerId}`;

/**
 * Bills a workspace to `customerId` (`AddWorkspace` under `enrolId`, so
 * one pair is enrolled once however many ask at once), answering the
 * customer that pays: `customerId`, or the one it was billed to first
 * (`BilledElsewhere`), which keeps it.
 */
export const enrol = (workspaceId: WorkspaceId, customerId: WorkspaceId) =>
  Effect.gen(function* () {
    const billing = yield* BillingInternalApi.Client;
    return yield* billing
      .AddWorkspace(
        { workspaceId, customerId },
        { commandId: enrolId(workspaceId, customerId), consistency: "strong" },
      )
      .pipe(
        Effect.as(customerId),
        Effect.catchTag("BilledElsewhere", ({ customerId: payer }) => Effect.succeed(payer)),
        Effect.orDie,
      );
  });

// How far a workspace's partner is followed (a partner's home made for another partner): a
// loop, which access never makes, ends there with the workspace billed to itself.
const partnerDepth = 4;

const payerAt = (
  workspaceId: WorkspaceId,
  depth: number,
): Effect.Effect<WorkspaceId, never, PayerClients> =>
  Effect.gen(function* () {
    const billing = yield* BillingInternalApi.Client;
    const partners = yield* Partners;
    const known = yield* billing.Payer.get(workspaceId).pipe(Effect.orDie);
    if (known !== null && known.customerId !== null) return known.customerId;
    const partnerId = yield* partners.partnerOf(workspaceId);
    const customerId =
      partnerId === null || depth >= partnerDepth
        ? workspaceId
        : yield* payerAt(partnerId, depth + 1);
    return yield* enrol(workspaceId, customerId);
  });

/**
 * The customer that pays for a workspace, as billing says (`Payer`). A
 * workspace billed to none yet is enrolled first (`enrol`): a partner's
 * customer's workspace (`CustomerOf`) with whoever pays for the partner's
 * home workspace, any other as its own customer. That happens when a
 * model first claims or counts for it, or when the partner's route makes
 * it, whichever comes first: both enrol the same pair, so it is billed
 * once and always to the partner. A workspace already billed (staff moved
 * it) stays with its customer.
 */
export const payerOf = Effect.fn("Peal.payerOf")(function* (workspaceId: WorkspaceId) {
  return yield* payerAt(workspaceId, 0);
});

/** The workspaces a customer pays for; the workspace itself when billing knows none yet. */
export const poolOf = Effect.fn("Peal.poolOf")(function* (workspaceId: WorkspaceId) {
  const billing = yield* BillingInternalApi.Client;
  const customerId = yield* payerOf(workspaceId);
  const pool = yield* billing.Pool.get(customerId).pipe(Effect.orDie);

  const workspaces = pool?.workspaces ?? [];
  return {
    customerId,
    workspaces: workspaces.includes(workspaceId) ? workspaces : [...workspaces, workspaceId],
  };
});
