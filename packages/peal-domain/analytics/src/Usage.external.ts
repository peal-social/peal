import * as Domain from "@alchemy.run/domain";
import * as DateTime from "effect/DateTime";
import * as Schema from "effect/Schema";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import type { Platform } from "./Platform.ts";

/**
 * The workspace does not read this platform: on a server that bills, it
 * did not turn X's reads on. The refresh is passed over as paused, and
 * nothing is claimed.
 */
export class ReadsOff extends Domain.Rejection("ReadsOff", {}) {}

/**
 * The workspace's allowance has no room for this read today (no payment
 * method, the spend cap, the operator's daily allowance): the refresh
 * waits for its next turn as unpaid. A spent allowance never holds back
 * the social account's other posts, whose reads were paid for already.
 */
export class NoRoom extends Domain.Rejection("NoRoom", {}) {}

/**
 * The reads a platform bills Peal for, each resource once a UTC day (X):
 * claimed before the platform is asked, and given back when it returned
 * nothing, since it bills only what it returns. The server implements it
 * with billing's internal Api (`ClaimUsage` on the `xApi` meter, its
 * command id the claim's name; `ReturnUsage` to give back), or, where the
 * server does not bill, with the operator's daily allowance per workspace
 * (`X_ANALYTICS_DAILY_READS`), which a give-back leaves counted.
 *
 * A claim is named after the workspace, the resource and the day, so
 * claiming the same resource again that day answers as the first time
 * (`fresh: false`), and giving it back twice gives it back once.
 */
export class Usage extends Domain.ExternalSystem(
  "Usage",
  {
    /** Count this read for today, or refuse. `fresh` when this claim counted it, not an earlier one that day. */
    claim: {
      args: {
        claim: Schema.String,
        workspaceId: WorkspaceId,
        kind: Schema.Literals(["post", "socialAccount"]),
      },
      success: { fresh: Schema.Boolean },
      error: [ReadsOff, NoRoom],
    },
    /** Take back a fresh claim the platform returned nothing for. */
    giveBack: {
      args: { claim: Schema.String, workspaceId: WorkspaceId },
      success: {},
    },
  },
  { description: "The reads a platform bills, claimed from billing before they are made." },
) {}

/** Whether a platform bills each read. */
export const isMetered = (platform: Platform): boolean => platform === "x";

/** The name of a claim: one resource of one workspace on one UTC day. */
export const claimOf = (
  workspaceId: string,
  platform: Platform,
  kind: "post" | "socialAccount",
  resource: string,
  due: DateTime.Utc,
): string => `${workspaceId}/${platform}:${kind}:${resource}@${DateTime.formatIsoDateUtc(due)}`;
