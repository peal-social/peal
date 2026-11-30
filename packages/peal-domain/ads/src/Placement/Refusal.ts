import * as Schema from "effect/Schema";
import type { FailureReason } from "../Boost/BoostState.ts";

/**
 * Why the network did not do what it was asked, in the model's words:
 *
 * - `unavailable`: for now (an outage, a rate limit): tried again later.
 * - `tokenRejected`: the connection's token was refused: sign in again.
 * - `accountUnusable`, `budgetTooLow`, `permission`, `postNotPromotable`:
 *   the network's reasons the boost cannot be made.
 * - `other`: a refusal of the network's own, kept by its code.
 */
export const RefusalKind = Schema.Literals([
  "unavailable",
  "tokenRejected",
  "accountUnusable",
  "budgetTooLow",
  "permission",
  "postNotPromotable",
  "other",
]);
export type RefusalKind = typeof RefusalKind.Type;

/** Whether a refusal is for now: the next attempt tries again. */
export const isForNow = (kind: string): boolean => kind === "unavailable";

/** Why a boost fails on a refusal that is not for now. */
export const failureOf = (kind: string): FailureReason =>
  kind === "tokenRejected"
    ? "reconnectNeeded"
    : kind === "accountUnusable"
      ? "accountUnusable"
      : kind === "budgetTooLow"
        ? "budgetTooLow"
        : kind === "permission"
          ? "permissionMissing"
          : kind === "postNotPromotable"
            ? "postNotPromotable"
            : "refused";
