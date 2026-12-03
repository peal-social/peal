import * as Schema from "effect/Schema";
import { UserId } from "peal-domain-shared/User.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { BoostId } from "../Boost/Boost.id.ts";
import { Amount, Money } from "../Money.ts";
import { Month } from "./Month.ts";

/**
 * Where a boost's commitment stands, for what it holds besides money:
 *
 * - `open`: the boost is requested, active or unconfirmed: it spends, or may.
 * - `paused`: a member paused it; it can run again.
 * - `closed`: it completed, was stopped or failed: it never runs again.
 *
 * Every standing counts what it commits; a failed boost commits nothing.
 */
export const Standing = Schema.Literals(["open", "paused", "closed"]);
export type Standing = typeof Standing.Type;

/** What one boost commits against the ceiling, in every month its run touches. */
export const Commitment = Schema.Struct({
  boostId: BoostId,
  workspaceId: WorkspaceId,
  months: Schema.Array(Month),
  committed: Amount,
  standing: Standing,
});
export type Commitment = typeof Commitment.Type;

/**
 * Whether the account may spend through Peal: `Off` until an owner allows
 * it, then `On` with the most the boosts made through Peal may commit in
 * one calendar month, in the account's currency, held by the workspace
 * whose owner allowed it.
 */
export const Spending = Schema.Union([
  Schema.TaggedStruct("Off", {}),
  Schema.TaggedStruct("On", { workspaceId: WorkspaceId, ceiling: Money, by: UserId }),
]);
export type Spending = typeof Spending.Type;

/** A network account's ceiling, and everything committed against it. */
export const CeilingState = Schema.Struct({
  spending: Spending,
  commitments: Schema.Array(Commitment),
});
export type CeilingState = typeof CeilingState.Type;

/** What the boosts other than `except` commit in `month`. */
export const committedIn = (s: CeilingState, month: Month, except: BoostId | null): number => {
  let total = 0;
  for (const commitment of s.commitments) {
    if (commitment.boostId === except) continue;
    if (commitment.months.includes(month)) total += commitment.committed;
  }
  return total;
};

/** What the boosts other than `except` commit in the fullest of `months`. */
export const fullestOf = (
  s: CeilingState,
  months: ReadonlyArray<Month>,
  except: BoostId | null,
): number => {
  let most = 0;
  for (const month of months) {
    const total = committedIn(s, month, except);
    if (total > most) most = total;
  }
  return most;
};

/** What the boosts that may still spend commit, other than `except`: what the network's own spend cap must leave room for. */
export const outstanding = (s: CeilingState, except: BoostId | null): number => {
  let total = 0;
  for (const commitment of s.commitments) {
    if (commitment.boostId !== except && commitment.standing !== "closed")
      total += commitment.committed;
  }
  return total;
};

/** Whether a boost of `workspaceId` on the account still runs, or may: what holds a disconnection. */
export const heldBy = (s: CeilingState, workspaceId: WorkspaceId): boolean =>
  s.commitments.some((each) => each.workspaceId === workspaceId && each.standing !== "closed");

/** Whether a boost on the account spends or may: what holds turning spending off. */
export const isSpending = (s: CeilingState): boolean =>
  s.commitments.some((each) => each.standing === "open");

/** The commitment of a boost, if it has one. */
export const commitmentOf = (s: CeilingState, boostId: BoostId): Commitment | undefined =>
  s.commitments.find((each) => each.boostId === boostId);

/**
 * Whether every month a commitment touches stays within the ceiling: what
 * the ceiling promises when the commitment is added. A ceiling lowered
 * later may leave running boosts above it; nothing new is added then.
 */
export const withinCeiling = (s: CeilingState, commitment: Commitment): boolean =>
  s.spending._tag === "On" &&
  commitment.months.every(
    (month) =>
      committedIn(s, month, null) <= (s.spending._tag === "On" ? s.spending.ceiling.amount : 0),
  );
