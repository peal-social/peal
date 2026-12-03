import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";

/** Billing has no room for another outbound message this month (its reason, as billing's `LimitReached` says). */
export class LimitReached extends Domain.Rejection("LimitReached", { reason: Schema.String }) {}

/**
 * Billing's outbound messages, as the inbox spends them: every reply, from
 * a member or an automation, is one (`outboundMessages`). Reading is never
 * metered. The server implements it with billing's internal Api:
 *
 * - `claim` sends `ClaimUsage` for one unit of `outboundMessages` in the
 *   month of `at` (UTC), to the customer billing's `Payer` names, with the
 *   command id `claimId`: asked again, it counts once. A server that does
 *   not bill grants everything.
 * - `release` sends `ReturnUsage` for that claim (same month, same
 *   customer), under the claim's own return id: released again, it gives
 *   back once. It gives back only what the claim counted: a release that
 *   comes before its claim (a reply handed over while billing was slow)
 *   leaves the late claim counting nothing.
 */
export class Allowance extends Domain.ExternalSystem(
  "Allowance",
  {
    claim: {
      args: { claimId: Schema.String, workspaceId: WorkspaceId, at: Schema.DateTimeUtc },
      success: {},
      error: LimitReached,
    },
    release: {
      args: { claimId: Schema.String, workspaceId: WorkspaceId, at: Schema.DateTimeUtc },
      success: {},
    },
  },
  {
    description:
      "Billing's outbound messages: one claimed for each reply, given back when it never goes out.",
  },
) {}
