import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";

/**
 * Why a link no longer shows its post: the link `expired` or was `revoked`,
 * or the post was `published` (or is going out), `cancelled` or `deleted`.
 * Stored nowhere; add a reason, never rename one, as clients show each.
 */
export const Closure = Schema.Literals(["expired", "revoked", "published", "cancelled", "deleted"]);
export type Closure = typeof Closure.Type;

/** The link no longer works, and why: nothing more of the workspace is said. */
export class LinkClosed extends Domain.Rejection(
  "LinkClosed",
  { reason: Closure },
  {
    httpApiStatus: 410,
    description:
      "The link no longer works: it expired or was revoked, or its post went out, was cancelled or deleted.",
  },
) {}
