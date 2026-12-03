import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import { SocialAccount } from "./SocialAccount.aggregate.ts";
import { SocialAccountBroughtForward } from "./SocialAccountBroughtForward.event.ts";

/** How many events a social account keeps before its history is replaced by its state: about eight months of daily turns. */
export const condenseAfter = 500;

/**
 * Replaces a tracked social account's history with one event carrying its state.
 * A social account is refreshed every day for as long as it is connected, two
 * events a turn, with no period the business names to close: its log is
 * rolled up instead.
 */
export class Condense extends Domain.Compaction(
  "Condense",
  {
    of: SocialAccount,
    rollup: (socialAccount) => [SocialAccountBroughtForward.make({ state: socialAccount })],
  },
  { description: "Replaces a tracked social account's history with its state." },
) {}

/**
 * The replaced events are let go (ids and due times only; the metrics are
 * in the `Snapshots` store), and each social account compacts by itself once it
 * holds `condenseAfter` events.
 */
export const CondenseLive = Condense.toLayer(
  Effect.succeed(() => Effect.void),
  {
    after: { events: condenseAfter },
  },
);
