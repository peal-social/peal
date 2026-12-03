import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";

/** Billing's two meters of the assistant, in billing's words. */
export const Meter = Schema.Literals(["assistantRequests", "assistantImages"]);
export type Meter = typeof Meter.Type;

const Args = { claimId: Schema.String, workspaceId: WorkspaceId, meter: Meter, units: Schema.Int };

/**
 * Billing's monthly meters, as the assistant needs them once a metered
 * request ended: the claim itself was made by the `Terms` middleware under
 * `request:<requestId>` before the request opened. The server implements it
 * with billing's internal Api, each command's id derived from the claim's,
 * so asking twice changes billing once.
 *
 * - `release`: give the claim back, free: the provider never ran it
 *   (billing's `ReturnUsage`).
 * - `forgive`: the provider had it and failed: free while the month's
 *   forgiven usage stays within what is included, counted past it
 *   (billing's `ForgiveUsage`).
 */
export class Allowance extends Domain.ExternalSystem(
  "Allowance",
  {
    release: { args: Args, success: {} },
    forgive: { args: Args, success: {} },
  },
  {
    description:
      "Billing's monthly meters of the assistant: claims given back or forgiven once a request ended.",
  },
) {}

/** The claim a metered request made, named after it. */
export const claimIdOf = (requestId: string): string => `request:${requestId}`;
