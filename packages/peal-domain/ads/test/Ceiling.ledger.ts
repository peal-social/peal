import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { BoostId } from "../src/Boost/Boost.id.ts";
import {
  BoostExists,
  CeilingExceeded,
  SpendCommitted,
  SpendingOff,
} from "../src/Boost/RequestBoost.command.ts";
import { AdjustCommitment } from "../src/Ceiling/AdjustCommitment.command.ts";
import { admit } from "../src/Ceiling/Admission.ts";
import { HeldElsewhere } from "../src/Ceiling/AllowSpending.command.ts";
import {
  adjust,
  adjusted,
  closing,
  commitmentsOnlyGoDown,
  committed,
  nothingIsAddedPastTheCeiling,
  oneCommitmentPerBoost,
} from "../src/Ceiling/CeilingFold.ts";
import { CeilingState } from "../src/Ceiling/CeilingState.ts";
import { CommitmentAdjusted } from "../src/Ceiling/CommitmentAdjusted.event.ts";
import { Month } from "../src/Ceiling/Month.ts";
import { CurrencyMismatch } from "../src/CurrencyMismatch.rejection.ts";
import { Amount, Currency } from "../src/Money.ts";
import { NetworkAccountId } from "../src/Network.ts";

// The ceiling, as its proof reads it: the same state, folds and rules as
// `Ceiling`, with each step another decision takes on it as a command of
// its own. `Admit` is what `Booking` decides on the ceiling (`admit`), and
// `Close` what `Activation` records on it when a boost is refused at its
// last check (`closing`). The rest of those decisions (the actor, the ad
// account, the plan) records nothing on the ceiling, and is in their stories.

/** `Booking`'s step on the ceiling: the ask it hands `admit`. */
export class Admit extends Domain.Command(
  "Admit",
  {
    input: {
      networkAccountId: NetworkAccountId,
      boostId: BoostId,
      workspaceId: WorkspaceId,
      currency: Currency,
      months: Schema.Array(Month),
      committed: Amount,
    },
    events: [SpendCommitted],
    rejects: [BoostExists, SpendingOff, HeldElsewhere, CurrencyMismatch, CeilingExceeded],
  },
  { description: "Booking's step on the ceiling, for its proof." },
) {}

/** `SpendingReservation`'s step on the ceiling: standalone ad / hierarchy spend reservation via `admit`. */
export class Reserve extends Domain.Command(
  "Reserve",
  {
    input: {
      networkAccountId: NetworkAccountId,
      commitmentId: BoostId,
      workspaceId: WorkspaceId,
      currency: Currency,
      months: Schema.Array(Month),
      committed: Amount,
    },
    events: [SpendCommitted],
    rejects: [BoostExists, SpendingOff, HeldElsewhere, CurrencyMismatch, CeilingExceeded],
  },
  { description: "SpendingReservation's step on the ceiling, for its proof." },
) {}

/** `Activation`'s step on the ceiling, for a boost refused at its last check. */
export class Close extends Domain.Command(
  "Close",
  { input: { networkAccountId: NetworkAccountId, boostId: BoostId }, events: [CommitmentAdjusted] },
  { description: "Activation's step on the ceiling, for its proof." },
) {}

export class Ledger extends Domain.Aggregate(
  "Ledger",
  {
    id: NetworkAccountId,
    state: CeilingState,
    initial: { spending: { _tag: "Off" }, commitments: [] },
    commands: [Admit, Reserve, Close, AdjustCommitment],
    events: [],
    keyOf: (cmd) => cmd.networkAccountId,
    decide: {
      Admit: (s, cmd) => {
        const admitted = admit(s, cmd);
        return admitted._tag === "SpendCommitted" ? [admitted] : admitted;
      },
      Reserve: (s, cmd) => {
        const admitted = admit(s, {
          boostId: cmd.commitmentId,
          workspaceId: cmd.workspaceId,
          currency: cmd.currency,
          months: cmd.months,
          committed: cmd.committed,
        });
        return admitted._tag === "SpendCommitted" ? [admitted] : admitted;
      },
      Close: (_, cmd) => [closing(cmd.boostId)],
      AdjustCommitment: adjust,
    },
    evolve: {
      SpendCommitted: committed,
      CommitmentAdjusted: adjusted,
    },
    invariants: {
      OneCommitmentPerBoost: oneCommitmentPerBoost,
    },
    transitions: {
      NothingIsAddedPastTheCeiling: nothingIsAddedPastTheCeiling,
      CommitmentsOnlyGoDown: commitmentsOnlyGoDown,
    },
  },
  {
    description:
      "The ceiling's state and rules, with the steps other decisions take on it, for its proof.",
  },
) {}
