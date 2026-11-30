import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import { DropHold } from "./DropHold.rewrite.ts";
import { HoldExpired } from "./ExpireHold.command.ts";
import { Hold } from "./Hold.aggregate.ts";
import { accountSubject, identitySubject } from "./Identification.ts";
import { HoldTrimmed } from "./TrimHold.command.ts";

/**
 * Ends what a hold no longer keeps, in two stages. After its first year,
 * the key its sign-in identifiers and payment references are sealed under
 * is shredded: every copy of them, in its events, the snapshots and the
 * database's backups, stops opening at once. After its fifth, the identity's
 * key goes too, then a rewrite removes the hold, its events and its row in
 * the index. Shredding twice and rewriting under the hold's own id are safe
 * to repeat.
 */
export class HoldPurge extends Domain.Policy(
  "HoldPurge",
  { from: Hold, on: [HoldTrimmed, HoldExpired] },
  { description: "Shreds what a closed account's hold no longer keeps, then removes the hold after five years." },
) {}

export const HoldPurgeLive = HoldPurge.toLayer(
  Effect.gen(function* () {
    const holds = yield* Hold;
    const vault = yield* Domain.Vault;
    return Effect.fn(function* ({ source, event }) {
      yield* vault.shred(accountSubject(source.id)).pipe(Effect.orDie);
      if (event._tag !== "HoldExpired") return;
      yield* vault.shred(identitySubject(source.id)).pipe(Effect.orDie);
      yield* holds.rewrite(source, new DropHold(), { rewriteId: `drop:${source.id}` }).pipe(Effect.orDie);
    });
  }),
);
