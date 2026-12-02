import { DateTime } from "effect";
import type { AccountListed } from "peal-domain-ads/AdAccount/Accounts.query";
import type { AccountStatus } from "peal-domain-ads/AdAccount/AccountStatus";
import type { NetworkOffer } from "peal-domain-ads/AdAccount/Networks.query";
import type { SignInListed } from "peal-domain-ads/AdAccount/SignIns.view";
import type { BoostRow } from "peal-domain-ads/Boost/BoostIndex";
import type { Asked } from "peal-domain-ads/Boost/BoostState";
import type { CeilingState } from "peal-domain-ads/Ceiling/CeilingState";
import { committedIn } from "peal-domain-ads/Ceiling/CeilingState";
import { Month } from "peal-domain-ads/Ceiling/Month";
import type { Network } from "peal-domain-ads/Network";
import { networkOf, traits } from "peal-domain-ads/Network";

import { digitsOfCurrency } from "./money.ts";
import type { MinorUnitDigits } from "./money.ts";

// What the ads screens draw, from the ads model's answers: an ad account
// is its row of `Accounts` with its ceiling (`Spending`), a sign-in its
// entry of `SignIns` with what the server offers of its network
// (`Networks`), a boost its row of `Boosts` with what it was asked
// (`Details`).

/** A connected ad account as the screens show it. */
export interface AdAccount {
  readonly id: string;
  readonly networkAccountId: string;
  readonly network: Network;
  readonly name: string;
  readonly currency: string;
  readonly timeZone: string;
  readonly status: AccountStatus;
  readonly minorUnitDigits: MinorUnitDigits;
  /** Whether boosts may be made on it here: its network takes them (Google Ads is read only), and this server spends on it (`Networks`). */
  readonly boosts: boolean;
  /** Whether its network takes boosts but this server only reads it (its mode is `read`). */
  readonly serverReadsOnly: boolean;
  /** Whether an owner of this workspace allowed it to spend through Peal. */
  readonly spendingEnabled: boolean;
  /** The most its boosts may commit each calendar month, in minor units. */
  readonly monthlyCeiling: number | null;
  /** What its boosts commit in the current month of its time zone. */
  readonly committedThisMonth: number | null;
  /** Its ceiling and what each boost commits, where the model answers it. */
  readonly ceiling: CeilingState | null;
  /** The spend cap set at its network, in minor units; null when none, or not read yet. */
  readonly spendCap: number | null;
  /** What it spent against that cap, as last read; null when the network does not say. */
  readonly amountSpent: number | null;
  /** When the server last read it from its network; null until the first read. */
  readonly syncedAt: DateTime.Utc | null;
}

/** A sign-in to an ad network, as the ads page lists it. */
export interface AdSignIn {
  readonly id: string;
  readonly network: Network;
  readonly access: SignInListed["access"];
  readonly signedInAt: DateTime.Utc;
  /** Whether making and running ads goes through it here: its network spends, and this server spends on it. */
  readonly maySpend: boolean;
}

/**
 * The workspace's sign-ins, newest first, from the `SignIns` view and
 * what this server offers of each network: a network the operator turned
 * off since is left out, as nothing is read through it.
 */
export const signInsOf = (
  signIns: Readonly<Record<string, SignInListed>>,
  offers: readonly NetworkOffer[]
): readonly AdSignIn[] =>
  Object.entries(signIns)
    .flatMap(([id, signIn]): readonly AdSignIn[] => {
      const offer = offers.find(({ network }) => network === signIn.network);

      return offer === undefined || offer.mode === "off"
        ? []
        : [
            {
              access: signIn.access,
              id,
              maySpend: offer.spends && offer.mode === "spend",
              network: signIn.network,
              signedInAt: signIn.signedInAt,
            },
          ];
    })
    .toSorted(
      (a, b) =>
        DateTime.toEpochMillis(b.signedInAt) -
          DateTime.toEpochMillis(a.signedInAt) || a.id.localeCompare(b.id)
    );

/** The month an instant falls in, in a time zone: `2026-11`. */
export const monthIn = (now: DateTime.Utc, timeZone: string): Month => {
  const parts = new Intl.DateTimeFormat("en-CA", {
    month: "2-digit",
    timeZone,
    year: "numeric",
  }).formatToParts(new Date(DateTime.toEpochMillis(now)));

  const part = (type: string) =>
    parts.find((each) => each.type === type)?.value ?? "";

  return Month.make(`${part("year")}-${part("month")}`);
};

/**
 * An account from its row, its ceiling, which the model answers only
 * to the workspace that holds its spending (`null` otherwise, or while
 * spending is off), and what this server offers of its network: boosts
 * only where the network takes them and the server spends on it.
 */
export const adAccountOf = (
  row: AccountListed,
  ceiling: CeilingState | null,
  offers: readonly NetworkOffer[],
  workspaceId: string,
  now: DateTime.Utc
): AdAccount => {
  const network = networkOf(row.networkAccountId);
  const { spends } = traits[network];

  const serverSpends = offers.some(
    (offer) => offer.network === network && offer.mode === "spend"
  );

  const held =
    ceiling !== null &&
    ceiling.spending._tag === "On" &&
    ceiling.spending.workspaceId === workspaceId;

  return {
    amountSpent: row.amountSpent,
    boosts: spends && serverSpends,
    ceiling,
    committedThisMonth:
      ceiling === null
        ? null
        : committedIn(ceiling, monthIn(now, row.timeZone), null),
    currency: row.currency,
    id: row.adAccountId,
    minorUnitDigits: digitsOfCurrency(row.currency),
    monthlyCeiling:
      held && ceiling.spending._tag === "On"
        ? ceiling.spending.ceiling.amount
        : null,
    name: row.name,
    network,
    networkAccountId: row.networkAccountId,
    spendCap: row.spendCap,
    spendingEnabled: held,
    serverReadsOnly: spends && !serverSpends,
    status: row.status,
    syncedAt: row.readAt,
    timeZone: row.timeZone,
  };
};

/** Where a boost stands, in the screens' words. */
export type BoostState =
  | "requested"
  | "active"
  | "paused"
  | "unconfirmed"
  | "ended"
  | "stopped"
  | "failed";

const states: Readonly<Record<BoostRow["status"], BoostState>> = {
  Active: "active",
  Completed: "ended",
  Failed: "failed",
  Paused: "paused",
  Requested: "requested",
  Stopped: "stopped",
  Unconfirmed: "unconfirmed",
};

/** A boost as the post's page shows it. */
export interface Boost {
  readonly id: string;
  readonly accountId: string;
  readonly targetId: string | null;
  readonly state: BoostState;
  readonly currency: string;
  /** Its budget, once its details are read. */
  readonly budget: {
    readonly amount: number;
    readonly kind: "daily" | "total";
  } | null;
  readonly committed: number;
  readonly endsAt: DateTime.Utc;
  readonly failureReason: string | null;
  readonly networkCode: string | null;
  /** Whether a stop was asked and the network has not confirmed it yet. */
  readonly stopping: boolean;
}

/** A boost from its row, and its details where they were read. */
export const boostOf = (row: BoostRow, details: Asked | null): Boost => ({
  accountId: row.adAccountId,
  budget:
    details === null
      ? null
      : {
          amount: details.order.budget.amount,
          kind: details.order.budget._tag === "Daily" ? "daily" : "total",
        },
  committed: details?.committed ?? row.committed,
  currency: row.currency,
  endsAt: row.endsAt,
  failureReason:
    details?.status._tag === "Failed" ? details.status.reason : null,
  id: row.boostId,
  networkCode: details?.status._tag === "Failed" ? details.status.code : null,
  state: states[details?.status._tag ?? row.status],
  stopping: details?.stopAsked !== null && details?.stopAsked !== undefined,
  targetId: details?.order.targetId ?? null,
});
